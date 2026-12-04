import { NextResponse } from 'next/server';
import { atribucionDe as atribucion, canalDe as canal } from '@/lib/marketing/atribucion';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { rateLimit, limiteAgotado, clientIp } from '@/lib/ratelimit';
import { leerTextoAcotado } from '@/lib/http/cuerpo_acotado';
import { logger } from '@/lib/logger';
import { verificarTurnstile } from '@/lib/seguridad/turnstile';
import { alertarOperador } from '@/lib/observability/alerta';
import { correoConFormaDeCorreo } from '@/lib/seguridad/forma_correo_publico';
import {
  TOPE_ALTAS_LEAD_DIA, LLAVE_TOPE_ALTAS, DIA_MS, MINUTO_MS, LEADS_POR_IP_MIN, ALTAS_POR_IP_DIA, llaveIpDiaLead, huellaDeContacto,
} from '@/lib/seguridad/cupos_formularios_publicos';

// ═══════════════════════════════════════════════════════════════════════════
// EL LEAD DE `/getdemo` — lo que impide que un prospecto se pierda por no
// llegar al calendario, y lo que le pega la etiqueta de DÓNDE vino.
//
// Hasta hoy el formulario capturaba seis campos y al embed de Cal.com solo le
// pasaba tres (nombre, apellido, correo). `empresa`, `unidades` y `whatsapp`
// —los que califican— se tiraban, y quien cerraba la pestaña antes de agendar
// no dejaba rastro de haber existido.
//
// SE GUARDA ANTES DEL CALENDARIO, NO DESPUÉS. Es el punto entero: la mitad del
// valor está en el que NO agenda. Si esto corriera al confirmar la cita, se
// perdería exactamente al prospecto que se quiere recuperar.
//
// El calendario puede abrirse independientemente, pero la persistencia NO
// devuelve un 200 falso: un 503 permite al formulario reintentar y evita
// perder el lead detrás de una respuesta aparentemente exitosa.
//
// LA LANDING VIVE EN OTRO DOMINIO (likida.ai) que la app (app.likida.ai), así
// que esto necesita CORS. La lista de orígenes es cerrada a propósito: un `*`
// en un endpoint que ESCRIBE en la base deja que cualquier página del mundo
// llene `prospecto` de basura desde el navegador de sus visitantes. (Contra
// `curl` no protege nada — eso lo acota el rate limit, no el CORS.)
// ═══════════════════════════════════════════════════════════════════════════

export const runtime = 'nodejs';

/** Quién puede escribirle. Nada de `*`: esto inserta filas. */
const ORIGENES = new Set(['https://likida.ai', 'https://www.likida.ai']);

/** Un lead son unos cuantos campos cortos. 8 KB es holgado y acota el abuso. */
const MAX_BODY = 8 * 1024;

/**
 * Los tres dominios cerrados, espejo de los `check` de la 0137 y la 0276.
 *
 * Se validan aquí ADEMÁS de en la base por una razón concreta: si llega un
 * valor fuera del dominio, la base rebotaría el INSERT ENTERO y se perdería el
 * lead completo por un campo secundario. Filtrando aquí, un `urgencia` raro se
 * cae solo y el prospecto se guarda igual — que es lo que importa.
 */
const UNIDADES = new Set(['5-30', '31-100', '101-250', '250+']);
const EMPLEADOS = new Set(['1-3', '4-10', '11-30', '30+']);
const URGENCIAS = new Set(['inmediata', 'trimestre', 'explorando']);

function cors(origen: string | null): Record<string, string> {
  // Solo se refleja un origen de la lista. Reflejar el que venga es igual que
  // poner `*`, pero disfrazado.
  if (!origen || !ORIGENES.has(origen)) return {};
  return {
    'Access-Control-Allow-Origin': origen,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Turnstile-Token',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export async function OPTIONS(req: Request) {
  return new NextResponse(null, { status: 204, headers: cors(req.headers.get('origin')) });
}

/** Texto de formulario: se recorta y se acota. `''` cuenta como ausente. */
function texto(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim().slice(0, max);
  return t.length ? t : null;
}

/** The value used by the durable unique index (0181). */
function claveNatural(empresa: string, correo: string | null): string {
  const valor = (correo ?? empresa).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .trim().toLowerCase().replace(/\s+/g, ' ');
  return `${correo ? 'correo:' : 'empresa:'}${valor}`;
}

function deDominio(v: unknown, dominio: Set<string>): string | null {
  const t = texto(v, 40);
  return t && dominio.has(t) ? t : null;
}

export async function POST(req: Request) {
  const cabeceras = cors(req.headers.get('origin'));
  // La cita y el lead son dos resultados distintos. Un 200 solo significa
  // `accepted: true` cuando la fila fue insertada o actualizada (incluido un
  // duplicado legítimo); nunca se usa para esconder una caída de la base.
  const ok = () => NextResponse.json({ ok: true, accepted: true }, { headers: cabeceras });
  const noConfirmado = () => NextResponse.json(
    {
      ok: false,
      accepted: false,
      retryable: true,
      error: 'lead_no_confirmado',
      message: 'No se pudo registrar el lead. Intenta de nuevo.',
    },
    { status: 503, headers: cabeceras },
  );

  if (!(await rateLimit(`lead:${clientIp(req)}`, LEADS_POR_IP_MIN, MINUTO_MS))) {
    return NextResponse.json({ error: 'demasiadas peticiones' }, { status: 429, headers: cabeceras });
  }
  const lectura = await leerTextoAcotado(req, MAX_BODY);
  if (!lectura.ok) {
    return NextResponse.json(
      { error: lectura.motivo === 'demasiado_grande' ? 'payload muy grande' : 'no se pudo leer el cuerpo' },
      { status: lectura.motivo === 'demasiado_grande' ? 413 : 400, headers: cabeceras },
    );
  }

  const crudo = lectura.texto;

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(crudo) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'JSON inválido' }, { status: 400, headers: cabeceras });
  }

  // S-03: Turnstile (APAGADO por omision; ver `lib/seguridad/turnstile.ts`). El token viaja en el JSON como
  // `turnstile_token` o en la cabecera `x-turnstile-token`. La landing aun no lo manda, asi que esta superficie corre en
  // OBSERVACION (verifica y registra) hasta que 'lead' se agregue a TURNSTILE_SUPERFICIES.
  const turnstile = await verificarTurnstile({
    token: texto(body.turnstile_token, 2100) ?? req.headers.get('x-turnstile-token'),
    superficie: 'lead',
  });
  if (!turnstile.ok) {
    return NextResponse.json({ error: 'verificacion_fallida' }, { status: 403, headers: cabeceras });
  }

  const empresa = texto(body.empresa, 200);
  // `empresa` es lo único que hace a un prospecto un prospecto: la tabla lo
  // exige no vacío y sin él la fila no sirve para llamar a nadie.
  if (!empresa) return NextResponse.json({ error: 'Falta la empresa.' }, { status: 400, headers: cabeceras });

  const atr = atribucion(body.atribucion);

  // F29 (escaneo 2-dic-2026): el correo lo escribe un anónimo, se guarda en `prospecto.correo` y el CRM de /admin lo pone en un
  // `mailto:`. Sin forma de correo (`a@b.com?bcc=…&body=…`) NO se guarda: el lead entra igual, por la empresa, y queda constancia
  // sin el valor. (El enlace del CRM además lo codifica: cerebro.tsx, `hrefMailtoSeguro`.)
  const correoCrudo = texto(body.correo, 160);
  const correo = correoCrudo !== null && correoConFormaDeCorreo(correoCrudo) ? correoCrudo : null;
  // N-3: formulario público y anónimo → `info`: un `warn` se replica a Sentry y, con IPs rotativas, solo lo frenaría el tope por IP (10/min).
  if (correoCrudo !== null && correo === null) logger.info('lead.correo_descartado', { canal: canal(atr) });

  // ── DOBLE CLIC (AUDITORÍA 18, B3) ──────────────────────────────────────
  // `prospecto` no tiene unique por correo ni por empresa (la 0139 explica por
  // qué: 1,227 grupos duplicados vivos), así que el "leer y luego escribir"
  // de abajo tiene una carrera: dos POST con 150 ms de diferencia leen `[]`
  // los dos e insertan dos filas — dos primeros toques generados, dos
  // mensajes al mismo decisor. Sin llave natural en la base, la llave vive
  // aquí: UNA escritura por (correo | empresa) cada 10 s. El segundo clic
  // contesta 200 igual (el visitante sigue a su calendario) y no escribe: el
  // primero ya lleva los mismos datos.
  const llaveNatural = correo ?? empresa;
  if (!(await rateLimit(`lead:llave:${huellaDeContacto(llaveNatural.trim().toLowerCase())}`, 1, 10_000))) {
    logger.info('lead.duplicado_en_vuelo', { empresa, canal: canal(atr) });
    return ok();
  }

  // ── LOS CUPOS (F1, escaneo 2-dic-2026) ─────────────────────────────────
  // El cupo GLOBAL de altas (C33) lo cobra solo quien ya pasó la validación, el tope por minuto, la deduplicación y el
  // presupuesto DIARIO de su IP; el orden y el porqué están en `lib/seguridad/cupos_formularios_publicos.ts`.
  //  · El presupuesto diario por IP se cobra AQUÍ, antes de saber si el prospecto existe: uno que existe y uno que no
  //    consumen igual, y el 429 no dice cuál es cuál (sin oráculo de «¿ya está en el CRM?»).
  //  · El cupo global se MIRA aquí (sin cobrar) y se cobra justo antes del INSERT. Con el cupo lleno contestan 429 el que
  //    existe y el que no.
  if (!(await rateLimit(llaveIpDiaLead(clientIp(req)), ALTAS_POR_IP_DIA, DIA_MS))) {
    logger.warn('lead.tope_ip_dia', { canal: canal(atr) });
    return NextResponse.json({ error: 'demasiadas peticiones' }, { status: 429, headers: cabeceras });
  }
  const topeGlobal = async () => {
    logger.error('lead.tope_global', { tope: TOPE_ALTAS_LEAD_DIA, canal: canal(atr) });
    await alertarOperador('lead.tope_global', { tope: TOPE_ALTAS_LEAD_DIA, ventana_h: 24, codigo: 'lead_tope_global' });
    return NextResponse.json(
      { ok: false, accepted: false, retryable: false, error: 'tope_global' },
      { status: 429, headers: { ...cabeceras, 'Retry-After': String(DIA_MS / 1000) } },
    );
  };
  if (await limiteAgotado(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA, DIA_MS)) return topeGlobal();

  const campos: Record<string, unknown> = {
    empresa,
    contacto_nombre: [texto(body.nombre, 80), texto(body.apellido, 80)].filter(Boolean).join(' ') || null,
    correo,
    telefono: texto(body.whatsapp, 40),
    unidades: deDominio(body.unidades, UNIDADES),
    empleados: deDominio(body.empleados, EMPLEADOS),
    urgencia: deDominio(body.urgencia, URGENCIAS),
    atribucion: atr,
    updated_at: new Date().toISOString(),
  };
  campos.lead_clave = claveNatural(empresa, correo);

  try {
    const db = supabaseAdmin();

    // Un visitante que manda el formulario dos veces —o que vuelve otro día—
    // no es dos prospectos. Se busca por correo, que es lo único estable que
    // deja; sin correo se cae a la empresa. Solo se necesita saber SI existe:
    // se pide `id`, que existe en cualquier base (no una lista de columnas
    // que una 0137 sin correr haría fallar).
    const filtro = correo
      ? db.from('prospecto').select('id').eq('correo', correo)
      : db.from('prospecto').select('id').eq('empresa', empresa);
    const { data: previos, error: eLeer } = await filtro.limit(1);
    if (eLeer) throw new Error(eLeer.message);

    // F20 (escaneo 2-dic-2026): UN PROSPECTO QUE YA EXISTE NO SE TOCA. Ver «LO QUE UN FORMULARIO PÚBLICO PUEDE Y NO PUEDE HACERLE
    // A UN PROSPECTO», abajo. La respuesta es la MISMA que la de un alta: quien manda el formulario no aprende si ya existía.
    if (previos && previos.length > 0) {
      logger.info('lead.existente_sin_cambios', { empresa, canal: canal(atr) });
      return ok();
    }

    if (!(await rateLimit(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA, DIA_MS))) return topeGlobal();

    try {
      await escribir(db, { ...campos, fuente: canal(atr), estado: 'nuevo' });
    } catch (err) {
      // Two instances can both miss the read above.  The 0181 unique index
      // is the durable winner: la violación MISMA prueba que la fila ya existe
      // (la creó la otra petición), así que no hay nada más que escribir.
      if (!esViolacionUnica(err)) throw err;
      logger.info('lead.duplicado_durable', { empresa, canal: canal(atr) });
      return ok();
    }
    logger.info('lead.nuevo', { empresa, canal: canal(atr), urgencia: campos.urgencia });
    return ok();
  } catch (err) {
    // El calendario puede seguir siendo visible, pero el cliente debe saber
    // que el lead NO quedó confirmado y ofrecer reintento/fallback. Ocultar
    // este error producía una conversión falsa y pérdida silenciosa.
    logger.error('lead.fallo', { err: String(err) });
    return noConfirmado();
  }
}

function esViolacionUnica(err: unknown): boolean {
  const texto = err instanceof Error ? err.message : String(err);
  return /duplicate key|unique constraint|23505|prospecto_lead_clave_unica/i.test(texto);
}

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE UN FORMULARIO PÚBLICO PUEDE Y NO PUEDE HACERLE A UN PROSPECTO.
//
// AUDITORÍA PROD (22-ago-2026) · SEG-2, y escaneo Claude Security (2-dic-2026) · F20. Este endpoint no tiene sesión: basta
// con acertarle al correo de un prospecto —o a su nombre de empresa— para llegar a su fila. La primera regla (SEG-2) fue «un
// lead solo AGREGA: rellena huecos y lo que llega distinto se anota en `notas`». No alcanzó: rellenar un hueco con lo que
// diga el anónimo es dejarle escribir el teléfono AL QUE LLAMA EL VENDEDOR en la fila de otro, y la nota «sin verificar»
// se anteponía a las notas del vendedor y las recortaba a 4,000 caracteres (el vendedor perdía las suyas en unas cuantas
// peticiones).
//
// La regla de ahora, que es la que cierra de verdad: **una petición pública solo puede CREAR una fila; nunca escribe en una
// que ya existe**. Un lead sobre un prospecto existente no cambia nada (ni `notas`, ni los huecos, ni `updated_at`) y
// contesta 200 como cualquier alta —sin oráculo de existencia—; lo único que deja es una línea de log. Lo que un visitante
// legítimo quiera corregir sobre sí mismo lo hace por el calendario o con su vendedor, no reescribiendo el CRM.
//
// RESIDUAL conocido: quien llega PRIMERO con un correo ajeno crea la fila con los datos que quiera (es un alta normal de
// un anónimo). Eso solo se cierra verificando que el correo es de quien lo manda (un enlace de confirmación) o con
// Turnstile en modo bloqueo para `lead` (S-03, `lib/seguridad/turnstile.ts`): decisión de producto, no de esta ruta.
// ═══════════════════════════════════════════════════════════════════════════

/** Las columnas que la 0137 y la 0276 agregan y que pueden no existir todavía. */
const DE_LA_0137 = new Set(['unidades', 'urgencia', 'atribucion', 'empleados']);

/**
 * LA RED DE SEGURIDAD DE LA 0137 (generalizada a la 0276).
 *
 * Si este endpoint se despliega ANTES de que la migración corra, Postgres
 * rebota por columna desconocida y —con el catch de arriba— el lead se
 * perdería EN SILENCIO, que es exactamente lo que esta ruta existe para
 * impedir. Se reintenta sin la columna que faltó y lo que traía se anota en
 * `notas`, que siempre existió (la fila es NUEVA: no hay notas de nadie que
 * pisar). Se repite porque pueden faltar varias a la vez y Postgres solo
 * nombra UNA por intento.
 *
 * Solo se sacrifican columnas de la 0137/0276: si lo que falta fuera `empresa`,
 * eso no es "todavía no migra", es que la tabla no es la que se cree, y ahí sí
 * hay que gritar en vez de guardar una fila coja.
 */
async function escribir(
  db: ReturnType<typeof supabaseAdmin>,
  fila: Record<string, unknown>,
): Promise<void> {
  let actual = { ...fila };
  const perdidas: string[] = [];

  for (let intento = 0; intento <= DE_LA_0137.size; intento++) {
    const { error } = await db.from('prospecto').insert(actual);
    if (!error) {
      if (perdidas.length) logger.warn('lead.sin_columnas_de_0137', { perdidas });
      return;
    }

    // DOS REDACCIONES, DOS CAPAS DISTINTAS. Postgres dice «column
    // prospecto.unidades does not exist»; PostgREST, que es quien contesta el
    // INSERT, dice «Could not find the 'unidades' column of 'prospecto' in the
    // schema cache». Esta ruta se probó primero contra el texto de Postgres y
    // en producción se perdió un lead entero: el INSERT real nunca usa esa
    // redacción. Las dos van aquí, y las dos tienen prueba.
    const m = /column prospecto\.([a-z_]+) does not exist/.exec(error.message)
      ?? /column "?([a-z_]+)"? of relation/.exec(error.message)
      ?? /find the '([a-z_]+)' column/.exec(error.message);
    const falta = m?.[1];
    if (!falta || !DE_LA_0137.has(falta) || !(falta in actual)) throw new Error(error.message);

    const valor = actual[falta];
    if (valor !== null && valor !== undefined) {
      perdidas.push(`${falta}=${typeof valor === 'string' ? valor : JSON.stringify(valor)}`);
    }
    const { [falta]: _fuera, ...resto } = actual;
    actual = resto;
    if (perdidas.length) actual.notas = `De /getdemo: ${perdidas.join('; ')}`;
  }
  throw new Error('lead: demasiadas columnas ausentes');
}
