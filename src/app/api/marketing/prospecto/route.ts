// ═══════════════════════════════════════════════════════════════════════════
// EL CONTACTO DE LA CALCULADORA → prospecto con fuente 'landing'.
//
// La única ruta pública de escritura del marketing. Candados, en orden:
//  1. Límite de tasa por IP (5 / 10 min), antes de leer el stream.
//  2. Tope de cuerpo (10 KB) durante la lectura del formulario.
//  3. Honeypot (`sitioWeb`): si viene lleno, se contesta 200 SIN escribir —
//     avisarle al bot que lo cachamos es enseñarle a esquivarlo. Se deja log.
//  4. La validación REAL es la del pipeline (`validarProspecto`): misma
//     regla, mismos mensajes — no una segunda validación que divergiría.
//  5. El correo O el WhatsApp: sin al menos uno no hay a quién mandarle su
//     copia, que es exactamente lo que el visitante pidió.
//  6. F29: el correo, además, tiene que TENER FORMA de correo (sin `? & = % # , ;`…): va a
//     `prospecto.correo` y de ahí a un `mailto:` del CRM.
//  7. F10 (escaneo 2-dic-2026): los TOPES de lo que una petición anónima puede escribir, ya validada. El presupuesto diario por IP
//     rechaza; los otros dos (por contacto y el cupo global) guardan la fila POR REVISAR en vez de descartarla (F78, F81: 24-dic-2026;
//     el porqué, en `lib/seguridad/cupos_formularios_publicos.ts`).
//
// Lo que el visitante calculó viaja en `notas` (el descubrimiento del demo
// arranca con datos en lugar de con preguntas — blueprint del lead magnet), y
// el aviso a Javier sale el mismo día vía `alertarOperador`, AGRUPADO por ventana de una hora
// (F55, `lib/seguridad/aviso_prospecto_landing.ts`): el detalle pasa por
// `redactarTexto` antes de viajar, como todo lo del operador.
//
// RESIDUAL (decisión de Javier, no de esta ruta): con IPs y contactos rotativos un script sigue pudiendo crear filas por revisar
// (sin aviso por fila). Cerrarlo exige verificar que quien envía es una persona
// (Turnstile en modo BLOQUEO para 'calculadora', con el widget en el sitio de marketing) o verificar el correo antes de crear el prospecto.
// ═══════════════════════════════════════════════════════════════════════════
import { NextResponse } from 'next/server';
import { rateLimit, clientIp } from '@/lib/ratelimit';
import { leerTextoAcotado } from '@/lib/http/cuerpo_acotado';
import { crearProspecto, validarProspecto } from '@/lib/likida/vendedores';
import type { MotivoRevision } from '@/lib/likida/prospectos/por_revisar';
import { DatoInvalido, datoInvalido, textoDeDato } from '@/lib/likida/errores';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { atribucionDe, canalDe } from '@/lib/marketing/atribucion';
import { getT } from '@/lib/i18n/servidor';
import { verificarTurnstile } from '@/lib/seguridad/turnstile';
import { correoConFormaDeCorreo } from '@/lib/seguridad/forma_correo_publico';
import { avisarProspectoLanding, avisarTopeGlobalLanding } from '@/lib/seguridad/aviso_prospecto_landing';
import {
  DIA_MS, ALTAS_POR_IP_DIA, ENVIOS_POR_CONTACTO_DIA, LLAVE_TOPE_ALTAS_CALCULADORA, TOPE_ALTAS_CALCULADORA_DIA,
  llaveIpDiaCalculadora, llaveCorreoCalculadora, llaveTelefonoCalculadora,
} from '@/lib/seguridad/cupos_formularios_publicos';

/** El traductor, pedido SOLO cuando hay un texto que decir. */
const T = () => getT('mensajes');

export const dynamic = 'force-dynamic';

interface Cuerpo {
  nombre?: unknown; empresa?: unknown; correo?: unknown; telefono?: unknown;
  sitioWeb?: unknown;
  turnstile_token?: unknown;
  /** utm_*, click id, referrer y ruta que el cliente leyó de la URL (F16). Se filtra a las claves conocidas. */
  atribucion?: unknown;
  cifras?: {
    litrosDieselMes?: unknown; gastoDieselMesMxn?: unknown;
    gastoCasetasMesMxn?: unknown; unidades?: unknown;
  };
}

const s = (v: unknown): string => (typeof v === 'string' ? v : '');
const n = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;

export async function POST(req: Request) {
  if (!(await rateLimit(`marketing-prospecto:${clientIp(req)}`, 5, 10 * 60_000))) {
    return NextResponse.json({ error: (await T()).t('mk.intentos') }, { status: 429 });
  }
  const lectura = await leerTextoAcotado(req, 10_000);
  if (!lectura.ok) {
    return NextResponse.json(
      { error: (await T()).t(lectura.motivo === 'demasiado_grande' ? 'mk.cuerpo_grande' : 'mk.cuerpo_invalido') },
      { status: lectura.motivo === 'demasiado_grande' ? 413 : 400 },
    );
  }

  let c: Cuerpo;
  try {
    c = JSON.parse(lectura.texto) as Cuerpo;
  } catch {
    return NextResponse.json({ error: (await T()).t('mk.cuerpo_invalido') }, { status: 400 });
  }

  // Honeypot: 200 sin escribir. El log queda para medir el ruido.
  if (s(c.sitioWeb).trim() !== '') {
    logger.info('marketing.honeypot', { pagina: 'calculadora' });
    return NextResponse.json({ ok: true });
  }

  // Apagado u observando por omisión: la página aún no carga el widget, y bloquear sin él dejaría fuera a los visitantes reales.
  const turnstile = await verificarTurnstile({
    token: s(c.turnstile_token).slice(0, 2100) || req.headers.get('x-turnstile-token'), superficie: 'calculadora',
  });
  if (!turnstile.ok) return NextResponse.json({ error: (await T()).t('mk.intentos') }, { status: 403 });

  const correo = s(c.correo).trim();
  const telefono = s(c.telefono).trim();
  if (correo === '' && telefono === '') {
    return NextResponse.json(
      { error: (await T()).t('mk.sin_contacto') },
      { status: 400 },
    );
  }

  // Las cifras que el visitante YA calculó — van a notas, citables, sin
  // inventar las ausentes (null se dice "sin dato", jamás 0).
  const litros = n(c.cifras?.litrosDieselMes);
  const gastoDiesel = n(c.cifras?.gastoDieselMesMxn);
  const casetas = n(c.cifras?.gastoCasetasMesMxn);
  const unidades = n(c.cifras?.unidades);
  const nota = [
    'Llegó por la calculadora pública.',
    `Litros diésel/mes: ${litros ?? 'sin dato'}${litros === null && gastoDiesel !== null ? ` (dio gasto: $${gastoDiesel}/mes)` : ''}.`,
    `Casetas/mes: ${casetas === null ? 'sin dato' : `$${casetas}`}.`,
    `Unidades: ${unidades ?? 'sin dato'}.`,
  ].join(' ');

  try {
    const valido = validarProspecto({
      empresa: s(c.empresa),
      contactoNombre: s(c.nombre),
      telefono,
      correo,
      ciudad: '',
      vacante: '',
      notas: nota,
      vendedorId: '',
    });
    // F29: `validarProspecto` solo pide «sin espacios ni comillas, con @ y punto»: `a@b.com?bcc=x%40evil.com` pasa. El correo
    // va a un `mailto:` del CRM; sin forma de correo se rechaza con el mismo mensaje que cualquier correo mal escrito.
    if (valido.correo !== null && !correoConFormaDeCorreo(valido.correo)) {
      throw datoInvalido('vendedores.no_se_ve_como_un', { correo: valido.correo });
    }

    // ── LOS TOPES (F10) ──────────────────────────────────────────────────
    // Después de validar (una petición inválida no gasta nada) y antes de escribir. El cupo GLOBAL va al final: lo cobra
    // solo quien ya pasó el presupuesto diario de su IP y el tope de su contacto, así una IP no lo vacía sola.
    if (!(await rateLimit(llaveIpDiaCalculadora(clientIp(req)), ALTAS_POR_IP_DIA, DIA_MS))) {
      logger.warn('marketing.tope_ip_dia', { pagina: 'calculadora' });
      return NextResponse.json({ error: (await T()).t('mk.intentos') }, { status: 429 });
    }
    // F81: el tope por contacto lo puede gastar cualquiera que conozca el correo, así que no descarta: pasado el tope, el envío se
    // guarda como repetido por revisar.
    let revision: MotivoRevision | null = null;
    for (const llave of [
      valido.correo ? llaveCorreoCalculadora(valido.correo) : null,
      valido.telefono ? llaveTelefonoCalculadora(valido.telefono) : null,
    ]) {
      if (llave && !(await rateLimit(llave, ENVIOS_POR_CONTACTO_DIA, DIA_MS))) revision = 'repetido';
    }
    // F78: el cupo global tampoco rechaza. Pasado el cupo se guarda por revisar y sin aviso por fila, salvo que Turnstile haya
    // comprobado que envía una persona. Un repetido no lo gasta.
    if (revision === null && !(await rateLimit(LLAVE_TOPE_ALTAS_CALCULADORA, TOPE_ALTAS_CALCULADORA_DIA, DIA_MS))
      && turnstile.motivo !== 'verificado') {
      revision = 'sobre_cupo';
      logger.warn('marketing.tope_global', { tope: TOPE_ALTAS_CALCULADORA_DIA });
      await avisarTopeGlobalLanding(TOPE_ALTAS_CALCULADORA_DIA);
    }

    // F16: el canal sale de la atribución (antes iba fijo 'landing' y un lead de anuncio contaba como orgánico).
    const atr = atribucionDe(c.atribucion);
    if (revision === null) await crearProspecto(valido, canalDe(atr), atr);
    else {
      await crearProspecto(valido, canalDe(atr), atr, revision);
      logger.info('marketing.prospecto_por_revisar', { pagina: 'calculadora', motivo: revision });
      return NextResponse.json({ ok: true });
    }

    // La conversión del embudo — mejor esfuerzo: la analítica jamás tumba
    // la captura que sí importa.
    const { error: errEvento } = await supabaseAdmin()
      .from('sitio_evento')
      .insert({ pagina: 'calculadora', evento: 'conversion' });
    if (errEvento) logger.warn('marketing.evento_fallo', { error: errEvento.message });

    // El aviso del mismo día (blueprint: "notificación a Javier el mismo
    // día"). El umbral de calificación automática quedó como DECISIÓN DE
    // JAVIER en el blueprint — por eso aquí se avisa SIEMPRE, sin umbral; lo
    // que se agrupa (F55) es el CORREO, no el aviso: ver `aviso_prospecto_landing.ts`.
    await avisarProspectoLanding({ unidades, litros, casetas });

    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof DatoInvalido) {
      const tr = await T();
      return NextResponse.json({ error: textoDeDato(e, tr.idioma) }, { status: 400 });
    }
    const error = e instanceof Error ? e.message : String(e);
    logger.error('marketing.prospecto_fallo', { error });
    return NextResponse.json(
      { error: (await T()).t('mk.falla') },
      { status: 500 },
    );
  }
}
