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
  TOPE_ALTAS_LEAD_DIA, LLAVE_TOPE_ALTAS, DIA_MS, MINUTO_MS, LEADS_POR_IP_MIN, ALTAS_POR_IP_DIA, DOBLE_CLIC_MS, llaveIpDiaLead, llaveEnvioLead,
} from '@/lib/seguridad/cupos_formularios_publicos';
import { notaPorRevisar, type MotivoRevision } from '@/lib/likida/prospectos/por_revisar';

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

/** Cuánto espera el segundo clic a que el primero confirme su fila, y cada cuánto pregunta. */
const ESPERA_DOBLE_CLIC_MS = 3_000;
const PASO_DOBLE_CLIC_MS = 300;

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
  // `accepted: true` cuando hay una fila guardada con este envío; nunca se usa
  // para esconder una caída de la base ni un envío descartado (F72, F103).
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
  const correo = correoCrudo !== null && correoConFormaDeCorreo(correoCrudo) ? correoCrudo.toLowerCase() : null;
  // N-3: formulario público y anónimo → `info`: un `warn` se replica a Sentry y, con IPs rotativas, solo lo frenaría el tope por IP (10/min).
  if (correoCrudo !== null && correo === null) logger.info('lead.correo_descartado', { canal: canal(atr) });

  // ── EL PRESUPUESTO DEL ORIGEN (F1) ─────────────────────────────────────
  // Se cobra antes de saber si el prospecto existe: uno que existe y uno que no consumen igual, y el 429 no dice cuál es cuál.
  // Es el único tope diario que rechaza, y solo alcanza a la red que lo gastó.
  const ip = clientIp(req);
  if (!(await rateLimit(llaveIpDiaLead(ip), ALTAS_POR_IP_DIA, DIA_MS))) {
    logger.warn('lead.tope_ip_dia', { canal: canal(atr) });
    return NextResponse.json({ error: 'demasiadas peticiones' }, { status: 429, headers: cabeceras });
  }

  // ── DOBLE CLIC (AUDITORÍA 18, B3) ──────────────────────────────────────
  // Dos POST con 150 ms de diferencia leen `[]` los dos e insertan dos filas. La llave es el envío ENTERO desde la misma red (F103):
  // con el correo a secas, cualquiera que lo conociera la ocupaba y el envío verdadero recibía un 200 sin guardarse. El segundo
  // clic solo contesta 200 cuando el primero ya CONFIRMÓ su fila; si no lo hace a tiempo, este envío sigue y se guarda él.
  const { turnstile_token: _token, ...envio } = body;
  const llaveEnvio = llaveEnvioLead(ip, JSON.stringify(envio));
  const llaveGuardado = `${llaveEnvio}:guardado`;
  if (!(await rateLimit(llaveEnvio, 1, DOBLE_CLIC_MS))) {
    for (let esperado = 0; ; esperado += PASO_DOBLE_CLIC_MS) {
      if (await limiteAgotado(llaveGuardado, 1, DOBLE_CLIC_MS)) {
        logger.info('lead.duplicado_en_vuelo', { canal: canal(atr) });
        return ok();
      }
      if (esperado >= ESPERA_DOBLE_CLIC_MS) break;
      await new Promise((listo) => setTimeout(listo, PASO_DOBLE_CLIC_MS));
    }
  }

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

    // Se busca por correo, que es lo único estable que deja; sin correo se cae a la empresa. Solo se necesita saber SI existe: se
    // pide `id`, que existe en cualquier base. La columna normalizada empareja «Ana@X.mx» con «ana@x.mx» (F121).
    const filtro = correo
      ? db.from('prospecto').select('id').eq('correo_normalizado', correo)
      : db.from('prospecto').select('id').eq('empresa', empresa);
    const { data: previos, error: eLeer } = await filtro.limit(1);
    if (eLeer) throw new Error(eLeer.message);
    const previo = (previos?.[0] as { id?: string } | undefined)?.id ?? null;

    // F20/F72: al prospecto que ya existe NO SE LE TOCA; el envío se guarda APARTE, marcado para revisión. Ver «LO QUE UN
    // FORMULARIO PÚBLICO PUEDE Y NO PUEDE HACERLE A UN PROSPECTO», abajo. La respuesta es la MISMA que la de un alta.
    const motivoRepetido: MotivoRevision = correo ? 'repetido' : 'empresa_repetida';
    let motivo: MotivoRevision | null = previo ? motivoRepetido : null;

    // F77: el cupo global no rechaza a nadie. Lo cobra solo un alta nueva; lleno, se guarda por revisar y se avisa al operador,
    // salvo que Turnstile haya comprobado que envía una persona.
    if (motivo === null && !(await rateLimit(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA, DIA_MS)) && turnstile.motivo !== 'verificado') {
      motivo = 'sobre_cupo';
      logger.error('lead.tope_global', { tope: TOPE_ALTAS_LEAD_DIA, canal: canal(atr) });
      await alertarOperador('lead.tope_global', { tope: TOPE_ALTAS_LEAD_DIA, ventana_h: 24, codigo: 'lead_tope_global' });
    }

    const fila = { ...campos, fuente: canal(atr), estado: 'nuevo' };
    try {
      await escribir(db, motivo ? porRevisar(fila, motivo, previo) : fila);
    } catch (err) {
      // Dos instancias pueden leer vacío a la vez; el índice único de la 0181 prueba que la otra ya creó la fila. Este envío pudo
      // traer otros datos: se guarda aparte, no se tira.
      if (!esViolacionUnica(err)) throw err;
      motivo = motivoRepetido;
      await escribir(db, porRevisar(fila, motivo, null));
    }
    await rateLimit(llaveGuardado, 1, DOBLE_CLIC_MS);
    logger.info(motivo ? 'lead.por_revisar' : 'lead.nuevo', { empresa, canal: canal(atr), ...(motivo ? { motivo } : { urgencia: campos.urgencia }) });
    return ok();
  } catch (err) {
    // El calendario puede seguir siendo visible, pero el cliente debe saber
    // que el lead NO quedó confirmado y ofrecer reintento/fallback. Ocultar
    // este error producía una conversión falsa y pérdida silenciosa.
    logger.error('lead.fallo', { err: String(err) });
    return noConfirmado();
  }
}

/** La misma fila, marcada para que la vea una persona. Sin `lead_clave` cuando repite: esa llave es del prospecto original. */
function porRevisar(fila: Record<string, unknown>, motivo: MotivoRevision, coincideCon: string | null): Record<string, unknown> {
  return {
    ...fila,
    lead_clave: motivo === 'sobre_cupo' ? fila.lead_clave : null,
    por_revisar: motivo,
    coincide_con: coincideCon,
    notas: notaPorRevisar(motivo, null),
  };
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
// que ya existe**. Un lead sobre un prospecto existente no cambia nada de él.
//
// F72 (24-dic-2026): tampoco se tira. Descartarlo con un 200 hacía que bastara llegar primero con un correo ajeno para que el
// envío verdadero de su dueño desapareciera. Ahora entra como fila APARTE, `por_revisar`, ligada con `coincide_con` y visible en
// el CRM; una persona las compara. La respuesta es la misma que la de un alta, sin oráculo de existencia.
//
// RESIDUAL conocido: quien llega PRIMERO con un correo ajeno crea la fila con los datos que quiera (es un alta normal de
// un anónimo). Eso solo se cierra verificando que el correo es de quien lo manda (un enlace de confirmación) o con
// Turnstile en modo bloqueo para `lead` (S-03, `lib/seguridad/turnstile.ts`): decisión de producto, no de esta ruta.
// ═══════════════════════════════════════════════════════════════════════════

/** Las columnas que la 0137, la 0276 y la 1061 agregan y que pueden no existir todavía. */
const DE_LA_0137 = new Set(['unidades', 'urgencia', 'atribucion', 'empleados', 'por_revisar', 'coincide_con']);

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
 * Solo se sacrifican columnas de la 0137/0276/1061: si lo que falta fuera `empresa`,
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
    // Las de la 1061 ya van explicadas en la nota.
    if (valor !== null && valor !== undefined && falta !== 'por_revisar' && falta !== 'coincide_con') {
      perdidas.push(`${falta}=${typeof valor === 'string' ? valor : JSON.stringify(valor)}`);
    }
    const { [falta]: _fuera, ...resto } = actual;
    actual = resto;
    if (perdidas.length) actual.notas = [fila.notas, `De /getdemo: ${perdidas.join('; ')}`].filter(Boolean).join('\n');
  }
  throw new Error('lead: demasiadas columnas ausentes');
}
