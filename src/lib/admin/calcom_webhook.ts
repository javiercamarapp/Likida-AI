// ═══════════════════════════════════════════════════════════════════════════
// EL HANDLER DEL WEBHOOK DE CAL.COM, EN `lib` (ARQ-B1, auditoría 28).
//
// Antes vivía en `src/app/api/webhook/calcom/route.ts` y `calcom.ts` lo
// invocaba con un `import()` dinámico + un `Request` fabricado a mano — una
// dependencia invertida (lib → app → lib) invisible al `grep` estático por
// ser dinámica. `route.ts` seguía importando `calcomConfig`/
// `secretoCalcomConfigurado`/`verificarFirmaCalcom` de aquí (app → lib), así
// que el ciclo completo cruzaba la frontera dos veces.
//
// Ahora el handler ES código de `lib`: `route.ts` solo lo re-exporta como
// `POST`, y `calcom.ts` lo importa ESTÁTICAMENTE para la entrega local. La
// entrega local sigue pasando por ESTA MISMA función — no por un atajo que
// repita la validación a mano — precisamente para que un endurecimiento
// futuro del webhook público (otro esquema de firma, un campo más exigido)
// se aplique a los dos caminos a la vez, sin que la entrega local se entere
// tarde de que dejó de cumplir el contrato.
// ═══════════════════════════════════════════════════════════════════════════
import { instanteRFC3339 } from '@/lib/formato';
import { NextResponse } from 'next/server';
import { leerTextoAcotado } from '@/lib/http/cuerpo_acotado';
import { logger } from '@/lib/logger';
import { rateLimit, clientIp } from '@/lib/ratelimit';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { calcomConfig, secretoCalcomConfigurado, verificarFirmaCalcom } from './calcom';

const MAX_BODY = 256 * 1024;
const LIMITE_CALCOM_POR_MIN = 120;
const EVENTOS_SOPORTADOS = new Set([
  'BOOKING_CREATED',
  'BOOKING_REQUESTED',
  'BOOKING_RESCHEDULED',
  'BOOKING_CANCELLED',
  'BOOKING_REJECTED',
  'BOOKING_NO_SHOW_UPDATED',
  // Nombre histórico aceptado por compatibilidad. El provisionamiento nuevo
  // sólo pide BOOKING_NO_SHOW_UPDATED, que es el trigger oficial de Cal.com.
  'BOOKING_NO_SHOW',
]);

/** Los que dejan una cita en pie: son los que una persona tiene que confirmar. */
const EVENTOS_QUE_AGENDAN = new Set(['BOOKING_CREATED', 'BOOKING_REQUESTED', 'BOOKING_RESCHEDULED']);

type CalcomEvent = {
  triggerEvent?: string;
  /** Instante del webhook en el sobre oficial de Cal.com. Forma parte del
   * cuerpo cuya firma se verificó antes de parsearlo. */
  createdAt?: string;
  id?: string;
  bookingId?: string | number;
  payload?: Record<string, unknown>;
};

type ProspectoActual = { id: string };
type VinculoProspecto = {
  prospecto: ProspectoActual | null;
  correo: string | null;
  error: 'sin_correo' | 'sin_prospecto' | 'correo_ambiguo' | 'reserva_ambigua' | 'correo_sin_verificar' | null;
  /** El prospecto cuyo correo tecleó quien agendó: se le anota una cita por confirmar, sin mover nada más. */
  porConfirmar?: string;
};
type ResultadoRpc = { resultado?: string; estado_prospecto?: string | null };

function texto(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 320) : null;
}



type IdentidadReserva = { canonica: string; aliases: string[] };

function identidad(prefijo: 'uid' | 'id', valor: unknown): string | null {
  if (valor === undefined || valor === null) return null;
  const limpio = String(valor).trim();
  return limpio ? `${prefijo}:${limpio}` : null;
}

function unicas(valores: Array<string | null>): string[] {
  return [...new Set(valores.filter((v): v is string => v !== null))];
}

/** Todos los payloads se convierten al mismo espacio: UID cuando Cal.com lo
 * entrega, `id:` sólo como alias/fallback. Así bookingId=201 nunca se compara
 * accidentalmente con rescheduleUid=A. Conserva las formas antiguas de la
 * ruta (bookingId/id en el sobre o payload) como fallback namespaced. */
function reserva(evt: CalcomEvent): IdentidadReserva | null {
  const p = evt.payload ?? {};
  const uid = identidad('uid', p.uid ?? p.bookingUid);
  const id = identidad('id', p.bookingId ?? evt.bookingId ?? p.id ?? evt.id);
  const aliases = unicas([uid, id]);
  return aliases.length ? { canonica: uid ?? aliases[0], aliases } : null;
}

/** Cal.com manda el uid anterior al reprogramar. Sólo se usa para enlazar la
 * reserva nueva con la que sigue vigente; jamás como sustituto del bookingId
 * del evento. */
function reservaAnterior(evt: CalcomEvent): IdentidadReserva | null {
  const p = evt.payload ?? {};
  const uid = identidad('uid', p.rescheduleUid ?? p.oldBookingUid ?? p.previousBookingUid);
  const id = identidad('id', p.rescheduleId ?? p.oldBookingId ?? p.previousBookingId);
  const aliases = unicas([uid, id]);
  return aliases.length ? { canonica: uid ?? aliases[0], aliases } : null;
}

type ParticipanteEvento = { email: string | null; noShow: boolean | null };

/** En NO_SHOW_UPDATED el booleano y el correo son una sola observación. Para
 * citas grupales se prefiere el attendee señalado por payload.email; si no lo
 * hay, Cal.com entrega el attendee modificado y usamos ese mismo objeto. */
function participanteDelEvento(evt: CalcomEvent, tipo: string): ParticipanteEvento {
  const p = evt.payload ?? {};
  const attendees = Array.isArray(p.attendees) ? p.attendees : [];
  if (tipo === 'BOOKING_NO_SHOW_UPDATED') {
    const candidatos = attendees
      .filter((a): a is Record<string, unknown> => Boolean(a) && typeof a === 'object')
      .filter((a) => typeof a.noShow === 'boolean' && texto(a.email) !== null);
    const emailPreferido = texto(p.email)?.toLowerCase() ?? null;
    const elegido = candidatos.find((a) => texto(a.email)?.toLowerCase() === emailPreferido)
      ?? candidatos[0];
    return {
      email: texto(elegido?.email),
      noShow: typeof elegido?.noShow === 'boolean' ? elegido.noShow : null,
    };
  }
  const first = attendees[0] as Record<string, unknown> | undefined;
  return {
    email: texto(p.email) ?? texto(first?.email) ?? texto((p.booking as Record<string, unknown> | undefined)?.email),
    noShow: tipo === 'BOOKING_NO_SHOW' ? true : null,
  };
}

/** El tipo de evento de Cal.com que trae el sobre; `null` si no lo dice (payloads antiguos). */
function tipoDeEventoCalcom(evt: CalcomEvent): string | null {
  const p = evt.payload ?? {};
  const anidado = p.eventType && typeof p.eventType === 'object' ? (p.eventType as Record<string, unknown>).id : undefined;
  const v = p.eventTypeId ?? anidado;
  return typeof v === 'number' || typeof v === 'string' ? String(v).trim() || null : null;
}

/** Solo acepta el `createdAt` del sobre firmado, nunca startTime (hora de la
 * cita) ni un reloj local. Un payload antiguo sin este campo sigue entrando,
 * pero queda sujeto a la precedencia conservadora de estado. */
function instanteFirmado(evt: CalcomEvent): string | null {
  return instanteRFC3339(evt.createdAt);
}

/** El handler real del webhook de Cal.com — `route.ts` lo re-exporta como
 * `POST` y `calcom.ts` lo llama para la entrega local (mismo Request+HMAC,
 * misma validación, mismo resultado). Ver la cabecera del archivo. */
export async function procesarWebhookCalcom(req: Request): Promise<Response> {
  // Ronda 4 (seguridad): techo por IP ANTES de leer el cuerpo ni verificar el HMAC (hasta 256 KB de CPU para quien sondee la ruta
  // pública). Va aquí y no en un envoltorio porque `route.ts` debe re-exportar ESTA función tal cual. La entrega local (`calcom.ts`)
  // comparte la cubeta «desconocida» con las peticiones sin cabecera de IP: su volumen (dev/pruebas) queda muy por debajo del techo.
  // `fallaCerrado: false`: si Redis cae se degrada al Map local en vez de perder reservas firmadas.
  if (!(await rateLimit(`calcom-webhook:ip:${clientIp(req)}`, LIMITE_CALCOM_POR_MIN, 60_000, { fallaCerrado: false }))) {
    return new NextResponse('Demasiadas peticiones', { status: 429, headers: { 'Retry-After': '60' } });
  }
  const config = calcomConfig();
  if (!secretoCalcomConfigurado(config.webhookSecret)) {
    return new NextResponse('Cal.com webhook no configurado de forma segura', { status: 503 });
  }
  const lectura = await leerTextoAcotado(req, MAX_BODY);
  if (!lectura.ok) {
    return new NextResponse(
      lectura.motivo === 'demasiado_grande' ? 'Payload too large' : 'Could not read payload',
      { status: lectura.motivo === 'demasiado_grande' ? 413 : 400 },
    );
  }
  const raw = lectura.texto;
  const firma = req.headers.get('x-cal-signature-256')
    ?? req.headers.get('x-cal-webhook-signature')
    ?? req.headers.get('cal-signature')
    ?? req.headers.get('x-cal-signature');
  if (!verificarFirmaCalcom(raw, firma, config.webhookSecret)) {
    logger.warn('calcom.webhook.firma_invalida', {});
    return new NextResponse('Firma inválida', { status: 401 });
  }

  let evt: CalcomEvent;
  try { evt = JSON.parse(raw) as CalcomEvent; } catch { return new NextResponse('JSON inválido', { status: 400 }); }
  const tipo = texto(evt.triggerEvent)?.toUpperCase();
  const actual = reserva(evt);
  if (!tipo || !actual) return new NextResponse('Evento Cal.com incompleto', { status: 400 });
  if (!EVENTOS_SOPORTADOS.has(tipo)) return new NextResponse('Evento Cal.com no soportado', { status: 400 });
  const ocurridoEn = instanteFirmado(evt);
  // El reloj del sobre firmado es obligatorio: startTime pertenece a la cita,
  // no al evento, y sin createdAt no se puede ordenar ni aplicar de forma
  // segura. Rechazar antes del lookup/RPC evita crear efectos parciales.
  if (!ocurridoEn) return new NextResponse('Evento Cal.com sin createdAt válido', { status: 400 });
  // F112: la misma cuenta puede publicar otras agendas; solo cuenta la configurada.
  const tipoEvento = tipoDeEventoCalcom(evt);
  if (config.eventTypeId && tipoEvento && tipoEvento !== config.eventTypeId.trim()) {
    return NextResponse.json({ ok: true, resultado: 'ignorado', motivo: 'otra_agenda' });
  }
  const participante = participanteDelEvento(evt, tipo);
  if (tipo === 'BOOKING_NO_SHOW_UPDATED' && (participante.noShow === null || !participante.email)) {
    return new NextResponse('Evento Cal.com sin attendee/noShow coherente', { status: 400 });
  }
  const noShow = participante.noShow;
  const anterior = reservaAnterior(evt);
  const clave = tipo === 'BOOKING_NO_SHOW_UPDATED'
    ? `calcom:${tipo}:${actual.canonica}:${ocurridoEn ?? 'sin-reloj'}:${String(noShow)}`
    : `calcom:${tipo}:${actual.canonica}`;

  try {
    // Lookup is inside the retryable path too: a transient CRM read failure
    // must be a loud 500, never an unhandled rejection or a false 2xx.
    const vinculo = await encontrarProspecto(participante.email, actual, anterior);
    // Antes de la RPC: si esto falla se contesta 500 y Cal.com reintenta; al revés, la reentrega saldría «repetida» sin la anotación.
    if (vinculo.porConfirmar) await actualizarCitaPorConfirmar(vinculo.porConfirmar, tipo, actual, evt);
    // 0323: ledger, orden, vínculo de booking y cambio de embudo viven en UNA
    // transacción PostgreSQL. Un error/rollback nunca queda sellado como 200 y
    // un duplicado concurrente espera a saber si el dueño hizo COMMIT.
    const { data, error } = await supabaseAdmin().rpc('aplicar_evento_calcom_tx', {
      p_clave: clave,
      p_tipo: tipo,
      p_externo: actual.canonica,
      p_prospecto: vinculo.prospecto?.id ?? null,
      p_payload: evt.payload ?? {},
      p_creado_en: ocurridoEn,
      p_externo_anterior: anterior?.canonica ?? null,
      p_externos: actual.aliases,
      p_externos_anteriores: anterior?.aliases ?? [],
      p_no_show: noShow,
      p_vinculo_correo: vinculo.correo,
      p_error_vinculo: vinculo.error,
    });
    if (error) throw new Error(`calcom tx: ${error.message}`);
    const fila = (Array.isArray(data) ? data[0] : data) as ResultadoRpc | null;
    if (!fila?.resultado) throw new Error('calcom tx: respuesta vacía');
    if (fila.resultado === 'repetido') {
      return NextResponse.json({ ok: true, repetido: true, resultado: fila.resultado });
    }
    if (fila.resultado === 'sin_prospecto' || fila.resultado === 'cuarentena') {
      // Ya existe una fila durable con correo/createdAt original y el barrido
      // propio de 0323 puede reclamarla. Confirmamos recepción con 202: la
      // recuperación no depende de que Cal.com interprete/reintente un 503.
      return NextResponse.json(
        { ok: true, recuperable: true, resultado: fila.resultado },
        { status: 202 },
      );
    }
    return NextResponse.json({
      ok: true,
      resultado: fila.resultado,
      prospectoId: vinculo.prospecto?.id ?? null,
    });
  } catch (error) {
    logger.error('calcom.webhook.fallo', { tipo, externo: actual.canonica, err: String(error) });
    return new NextResponse('Error al aplicar evento', { status: 500 });
  }
}

/**
 * F112: LA FIRMA PRUEBA QUE EL AVISO ES DE CAL.COM, NO QUE QUIEN AGENDÓ SEA DUEÑO DEL CORREO QUE TECLEÓ.
 *
 * Un prospecto solo se mueve solo por una reserva que YA es suya (`calcom_booking_aliases`): se ligó antes o una persona la confirmó.
 * Si el único vínculo es el correo, el evento queda en el ledger y el prospecto recibe una «cita por confirmar» visible en el CRM;
 * ni su etapa ni su reserva vigente cambian hasta que alguien mueve la ficha a «cita» (`cambiarEstadoProspecto` liga la reserva).
 */
async function encontrarProspecto(
  email: string | null, actual: IdentidadReserva, anterior: IdentidadReserva | null,
): Promise<VinculoProspecto> {
  // orden-no-importa: limit(2) sólo distingue cero, una o varias coincidencias; se rechaza si hay más de una.
  const { data: ligados, error: errLigados } = await supabaseAdmin().from('prospecto').select('id')
    .overlaps('calcom_booking_aliases', [...actual.aliases, ...(anterior?.aliases ?? [])])
    .is('duplicado_de', null).limit(2);
  if (errLigados) throw new Error(`prospecto lookup (reserva): ${errLigados.message}`);
  const conReserva = (ligados ?? []) as ProspectoActual[];
  const correo = email?.trim().toLowerCase() || null;
  if (conReserva.length === 1) return { prospecto: conReserva[0], correo, error: null };
  if (conReserva.length > 1) {
    logger.warn('calcom.webhook.reserva_ambigua', { reserva: actual.canonica });
    return { prospecto: null, correo, error: 'reserva_ambigua' };
  }

  if (!correo) return { prospecto: null, correo: null, error: 'sin_correo' };
  // Dos filas bastan para distinguir 0/1/ambiguo. Nunca se decide por
  // `updated_at`: con correos duplicados eso vinculaba una cita a una empresa
  // arbitraria. Las filas por revisar (envíos repetidos) no hacen ambiguo al prospecto que ya se trabaja.
  // orden-no-importa: limit(2) sólo distingue cero, una o varias coincidencias; se rechaza si hay más de una.
  const { data, error } = await supabaseAdmin().from('prospecto').select('id')
    .eq('correo_normalizado', correo).is('duplicado_de', null).is('por_revisar', null).limit(2);
  if (error) throw new Error(`prospecto lookup: ${error.message}`);
  const filas = (data ?? []) as ProspectoActual[];
  if (filas.length === 1) return { prospecto: null, correo, error: 'correo_sin_verificar', porConfirmar: filas[0].id };
  if (filas.length > 1) {
    // A37-S22-06: sin el correo del contacto (PII innecesaria): bastan la reserva y el conteo.
    logger.warn('calcom.webhook.correo_ambiguo', { reserva: actual.canonica, coincidencias: filas.length });
    return { prospecto: null, correo, error: 'correo_ambiguo' };
  }
  return { prospecto: null, correo, error: 'sin_prospecto' };
}

async function actualizarCitaPorConfirmar(
  prospectoId: string, tipo: string, reservaDelEvento: IdentidadReserva, evt: CalcomEvent,
): Promise<void> {
  if (!EVENTOS_QUE_AGENDAN.has(tipo)) {
    if (tipo !== 'BOOKING_CANCELLED' && tipo !== 'BOOKING_REJECTED') return;
    // Se canceló ESA reserva: ya no hay nada que confirmar. Otra que siga en pie no se toca.
    const { error } = await supabaseAdmin().from('prospecto').update({ cita_por_confirmar: null })
      .eq('id', prospectoId).eq('cita_por_confirmar->>reserva', reservaDelEvento.canonica);
    if (error) throw new Error(`cita por confirmar: ${error.message}`);
    return;
  }
  const { error } = await supabaseAdmin().from('prospecto').update({
    cita_por_confirmar: {
      reserva: reservaDelEvento.canonica,
      aliases: reservaDelEvento.aliases,
      inicio: instanteRFC3339(evt.payload?.startTime),
      en: new Date().toISOString(),
    },
  }).eq('id', prospectoId).is('duplicado_de', null);
  if (error) throw new Error(`cita por confirmar: ${error.message}`);
  logger.info('calcom.webhook.cita_por_confirmar', { prospecto: prospectoId, reserva: reservaDelEvento.canonica });
}
