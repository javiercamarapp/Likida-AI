// ═══════════════════════════════════════════════════════════════════════════
// EL SERVICIO DEL VIGÍA — la orquestación de punta a punta.
//
//   atenderMensajeCliente    el webhook: un mensaje de un CLIENTE autorizado
//   aprobarMensaje / rechazarMensaje / tomarConversacion / devolverConversacion /
//   responderComoHumano / cerrarConversacion    los botones del gerente y el tablero
//   barridoVigia             el cron: SLA, escalera por niveles, atorados, retención
//   atenderDecisionVigia     el botón de WhatsApp (vig_ok / vig_no / vig_tomo)
//
// ── POR QUÉ PASA POR AQUÍ Y NO POR EL PIPELINE DEL CHOFER ───────────────────
// Un cliente no es un operador: no tiene viaje que cerrar, ni fotos de tickets,
// ni liquidación. Comparte con el resto de Likida solo el webhook (idempotencia
// por `waMessageId`, kill switch global, ventana de 24 h). El processor llama a
// `atenderMensajeCliente` en el punto donde antes decía «no te tengo registrado»,
// y SOLO responde eso si esta función contesta `no_es_cliente`.
//
// ── QUÉ GARANTIZA ───────────────────────────────────────────────────────────
//   · el tenant y el cliente salen del CONTACTO autorizado, nunca del texto;
//   · cada mensaje del cliente tiene a lo más UN borrador del agente (la base lo
//     impone) y a lo más UN envío (reclamo condicional de estado);
//   · una respuesta del agente nace pendiente de aprobación; solo sale sola en el
//     modo de la flota y cuando la política (politica.ts) lo permite;
//   · lo que no se pudo contestar con un dato real escala; lo que quedó sin
//     respuesta pasado el SLA escala; ambos con bitácora y sin repetirse;
//   · después de guardar el mensaje del cliente, nada de lo que falle lo pierde:
//     el reloj del SLA ya corre y el cron lo escalará a un humano.
// ═══════════════════════════════════════════════════════════════════════════
import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { appUrl } from '@/lib/env';
import { normalizarTelefonoWa } from '@/lib/likida/wa_ventana';
import { sendDocument } from '@/lib/meta/client';
import { canalDeEnvio } from '@/lib/meta/canal_envio';
import { enviarAlCliente, MAX_TEXTO_AL_CLIENTE } from './enviar';
import { nombreDeAdjunto } from './adjuntos';
import { textoDerivado, avisarAprobacion, avisarEscalamiento, interpretarBoton, textoSinDatoUnidad, type DecisionBoton } from './avisos';
import { generarAvisos } from './aviso/generar';
import { procesarCambios } from './aviso/cambios';
import { entregarAviso } from './aviso/entrega';
import { contarPendientesViejos, TOPE_PENDIENTES_LEIDOS } from './aviso/cola';
import { clasificar } from './clasificador';
import { clasificarPorReglas } from './intencion';
import { sinTenantsDePerfil } from './sin_flotas';
import { esSpam, limpiarTexto } from './entrada';
import { claveServicio, DIAS_CICLO_INACTIVO, destinoDelDisparo, evaluarEscalamiento, faltantesDeUnidad, minutosEsperando, type AccionEscalamiento } from './escalamiento';
import { resolverViaje, type ResumenViaje } from './estatus_viaje';
import { evaluarMolestia } from './molestia';
import { prioridadDe } from './prioridad';
import { decidirEnvio } from './politica';
import { claveCorreo, debeRespaldarPorCorreo, hashCorreo, reintentarCorreosVencidos, respaldarPorCorreo, unirDestinatarios } from './respaldo_correo';
import { textoDerivacion, pulirBorrador, redactarBorrador, type ViajeParaRedactar } from './redactor';
import { elegirRespuestaRapida } from './respuestas_rapidas';
import { evaluarDecisionSombra, type DecisionSombra } from './sombra';
import type { ContextoAvisosFlota, DepsVigia, GuardaConversacion, RepoVigia } from './puertos';
import { configParaCliente, INTENCIONES_DE_DATO, INTENCIONES_DESDE_0798 } from './tipos';
import type {
  AdjuntoRef, Clasificacion, ConfigVigia, Contacto, Conversacion, DatosAvisoCorreo, DestinatarioAviso, MensajeVigia, MotivoEscalamiento, NivelDirector,
} from './tipos';

export interface MensajeEntrante {
  from: string;
  type: 'text' | 'image' | 'document' | 'location' | 'audio' | 'other';
  text?: string;
  waMessageId?: string;
  timestampMs?: number;
}

export type ResultadoEntrante = 'no_es_cliente' | 'atendido' | 'reintentar';

export function hashTelefono(telefono: string): string {
  return createHash('sha256').update(normalizarTelefonoWa(telefono)).digest('hex');
}

const TIPOS: Record<MensajeEntrante['type'], string> = {
  text: 'texto', image: 'imagen', document: 'documento', location: 'ubicacion', audio: 'audio', other: 'otro',
};

const ahoraDe = (d: DepsVigia): Date => (d.ahora ? d.ahora() : new Date());

const MENSAJE_BAJA = 'Listo: ya no te escribiremos por este medio. Si más adelante quieres volver a recibir mensajes, pídeselo a tu ejecutivo en la flota. Gracias.';

// ═══════════════════════════════════════════════════════════════════════════
// 1. EL MENSAJE DE UN CLIENTE
// ═══════════════════════════════════════════════════════════════════════════

export async function atenderMensajeCliente(msg: MensajeEntrante, deps: DepsVigia): Promise<ResultadoEntrante> {
  const { repo } = deps;
  const ahora = ahoraDe(deps);

  // ── ¿Es un cliente autorizado? ───────────────────────────────────────────
  // Si la búsqueda FALLA (la base, o una migración 0400 aún sin aplicar), se devuelve
  // `no_es_cliente`: el número cae a la regla de siempre («no te tengo registrado») en
  // vez de quedarse el webhook reintentando para siempre. Se loguea como error: es
  // una alerta, no un caso normal.
  let contacto: Contacto | null;
  try {
    contacto = await repo.contactoPorTelefono(normalizarTelefonoWa(msg.from));
  } catch (e) {
    logger.error('vigia.contacto_no_resuelto', { err: e instanceof Error ? e.message : String(e) });
    return 'no_es_cliente';
  }
  if (!contacto) return 'no_es_cliente';

  // PERFIL DE LA FLOTA (fase 1): el Vigía está en «Próximamente». Un cliente conocido NO recibe respuesta ni se guarda su
  // mensaje ni se escala a nadie (y tampoco se le dice «no te tengo registrado», que sería falso). Si el perfil no se
  // puede leer se falla cerrado (`perfilDeTenant`).
  if (deps.enStandBy && (await deps.enStandBy(contacto.tenantId).catch(() => true))) {
    logger.info('vigia.stand_by_perfil', { tenant: contacto.tenantId });
    // A39-S59-02: la BAJA es una orden del cliente y no depende de que la flota use el agente.
    if (await bajaExpresaSinAtencion(msg, contacto, deps, ahora) === 'reintentar') return 'reintentar';
    return 'atendido';
  }

  // Ya es un cliente conocido: desde aquí, si la base falla, se REINTENTA (no se le
  // dice «no te tengo registrado» a quien sí tenemos).
  let config: ConfigVigia;
  try {
    config = await repo.config(contacto.tenantId);
    // 0484: un cliente con grupo crítico se atiende con el plazo corto (la lectura nunca lanza hacia aquí).
    config = configParaCliente(config, await repo.clienteCritico(contacto.tenantId, contacto.clienteId).catch(() => false));
  } catch (e) {
    logger.error('vigia.config_no_leida', { tenant: contacto.tenantId, err: e instanceof Error ? e.message : String(e) });
    return 'reintentar';
  }

  // El contacto es de la allowlist, pero su flota apagó el agente, o él pidió la
  // baja: no se le contesta y TAMPOCO se le dice «no te tengo registrado» (sí lo
  // tenemos). Se calla y queda en el log.
  if (!config.habilitado || contacto.estado !== 'activo') {
    logger.info('vigia.contacto_sin_atencion', { tenant: contacto.tenantId, contacto: contacto.id, habilitado: config.habilitado, estado: contacto.estado });
    // A39-S59-02: con el agente apagado la BAJA tampoco se descarta (si ya estaba de baja, no hay nada que registrar).
    if (await bajaExpresaSinAtencion(msg, contacto, deps, ahora) === 'reintentar') return 'reintentar';
    return 'atendido';
  }

  const tenantId = contacto.tenantId;
  const tipo = TIPOS[msg.type] ?? 'otro';
  const texto = msg.type === 'text' ? limpiarTexto(msg.text) : limpiarTexto(msg.text ?? '');
  const momento = msg.timestampMs && Number.isFinite(msg.timestampMs) ? new Date(msg.timestampMs) : ahora;

  let recibido;
  try {
    recibido = await repo.recibir({ tenantId, contactoId: contacto.id, wamid: msg.waMessageId ?? null, tipo, texto, ahora: momento });
  } catch (e) {
    logger.error('vigia.recibir_fallo', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    return 'reintentar';
  }
  // Meta reentregó el mismo mensaje: ya se procesó, no se duplica nada.
  if (recibido.duplicado) return 'atendido';

  // ── Desde aquí el mensaje YA está guardado y el reloj del SLA corre ──────
  try {
    await procesarEntrante({ msg, tipo, texto, tenantId, contacto, config, recibido, ahora }, deps);
  } catch (e) {
    logger.error('vigia.procesar_fallo', { tenant: tenantId, conversacion: recibido.conversacionId, err: e instanceof Error ? e.message : String(e) });
    await escalarPorFallo(tenantId, recibido.conversacionId, contacto, config, deps);
  }
  return 'atendido';
}

/**
 * A39-S59-02: «BAJA» llega a una flota que NO está atendiendo con el Vigía (agente apagado o módulo en stand-by).
 * Antes el mensaje se descartaba antes de leerlo y el cliente que pidió que no le escribieran seguía en la lista (LFPDPPP:
 * el opt-out no depende de la configuración del proveedor). Aquí solo se REGISTRA el opt-out —la misma regla determinista
 * de `procesarEntrante`, sin modelo—: no se guarda el mensaje, no se abre hilo ni se avisa a nadie, y NO se acusa al cliente
 * (la flota no está usando el agente: el acuse sería un mensaje que ella no autorizó). Si el registro falla se REINTENTA:
 * perder una baja es peor que repetirla (`registrarOptOut` es idempotente).
 */
async function bajaExpresaSinAtencion(msg: MensajeEntrante, contacto: Contacto, deps: DepsVigia, ahora: Date): Promise<'ok' | 'reintentar'> {
  if (contacto.estado !== 'activo' || msg.type !== 'text') return 'ok';
  const porRegla = clasificarPorReglas(limpiarTexto(msg.text));
  if (porRegla?.intencion !== 'baja') return 'ok';
  try {
    await deps.repo.registrarOptOut(contacto.tenantId, contacto.id, ahora);
    await deps.repo.evento(contacto.tenantId, { tipo: 'optout', destinatarioHash: hashTelefono(contacto.telefono), detalle: { sin_atencion: true } });
  } catch (e) {
    logger.error('vigia.baja_sin_atencion_fallo', { tenant: contacto.tenantId, err: e instanceof Error ? e.message : String(e) });
    return 'reintentar';
  }
  return 'ok';
}

interface ContextoEntrante {
  msg: MensajeEntrante;
  tipo: string;
  texto: string;
  tenantId: string;
  contacto: Contacto;
  config: ConfigVigia;
  recibido: { mensajeId: string; conversacionId: string; duplicado: boolean };
  ahora: Date;
}

/** El opt-out se registra PRIMERO, se cierra el hilo y se acusa UNA vez. Idempotente en la base (`registrarOptOut`). */
async function registrarBaja(c: ContextoEntrante, conversacionId: string, deps: DepsVigia): Promise<void> {
  const { repo } = deps;
  const { tenantId, contacto, config, ahora } = c;
  await repo.registrarOptOut(tenantId, contacto.id, ahora);
  await repo.evento(tenantId, { conversacionId, tipo: 'optout', destinatarioHash: hashTelefono(contacto.telefono) });
  await repo.cerrarConversacion(tenantId, conversacionId, ahora);
  const nombreFlota = await repo.nombreFlota(tenantId);
  const enviarCliente = deps.enviarCliente ?? enviarAlCliente;
  const r = await enviarCliente({
    tenantId, contacto: { ...contacto, estado: 'baja', optoutEn: ahora.toISOString() },
    texto: MENSAJE_BAJA, nombreFlota, agenteHabilitado: config.habilitado,
  }, deps.enviar, { confirmacionDeBaja: true });
  if (!r.ok) logger.warn('vigia.acuse_baja_no_enviado', { tenant: tenantId, motivo: r.motivo });
}

async function procesarEntrante(c: ContextoEntrante, deps: DepsVigia): Promise<void> {
  const { repo } = deps;
  const { tenantId, contacto, config, recibido, ahora } = c;

  const conv = await repo.conversacion(tenantId, recibido.conversacionId);
  if (!conv) throw new Error('conversación inexistente tras recibir');
  const inicioCiclo = conv.sinRespuestaDesde ?? ahora.toISOString();

  // ── BAJA DETERMINISTA, ANTES de cualquier filtro (A37-S59-01) ────────────
  // «BAJA» es una orden expresa del cliente: ni el filtro de spam ni el control humano del hilo (el gerente lo tomó) pueden
  // tragársela. La regla es la misma de la clasificación (mensaje corto, no «la baja de la unidad 12»); no usa modelo.
  if (c.tipo === 'texto') {
    const porRegla = clasificarPorReglas(c.texto);
    if (porRegla?.intencion === 'baja') {
      await repo.anotarClasificacion(tenantId, recibido.mensajeId, porRegla);
      await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'entrante', detalle: { intencion: 'baja', clasificador: porRegla.clasificador, control: conv.control } });
      await registrarBaja(c, conv.id, deps);
      return;
    }
  }

  // ── SPAM: ráfagas y repeticiones no abren consultas ni avisos ───────────
  const recientes = await repo.entrantesRecientes(tenantId, conv.id, new Date(ahora.getTime() - 10 * 60_000), 25);
  // Solo cuentan los mensajes SIN responder: quien repite la misma pregunta cada vez que
  // se le contesta (pregunta, respuesta, otra vez la pregunta) no es spam.
  const sinResponder = recientes.slice(-Math.max(1, conv.entradasSinRespuesta));
  const spam = esSpam(
    sinResponder.map((m) => ({ texto: m.texto ?? '', en: Date.parse(m.creadoEn) })),
    conv.entradasSinRespuesta, ahora.getTime(),
  );
  if (spam) {
    // UN registro por ciclo de espera, no uno por mensaje de spam.
    await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'spam', clave: `${conv.id}:spam:${Date.parse(inicioCiclo)}`, detalle: { motivo: spam } });
    return;
  }

  // ── Prioridad (0798): el hilo toma el MÁXIMO de sus mensajes sin responder ───────────────────────
  // Solo ordena el tablero y la cola del barrido: no cambia umbrales ni dispara envíos. Sin la migración 0798 no se escribe
  // (la columna no existe) y una falla aquí nunca tumba el mensaje del cliente.
  if (deps.datosUnidad) {
    try {
      const p = prioridadDe(c.texto, { adjunto: c.msg.type !== 'text' && c.msg.type !== 'other' });
      if (p.nivel > (conv.prioridad ?? 0)) {
        await repo.actualizarConversacion(tenantId, conv.id, { prioridad: p.nivel });
        conv.prioridad = p.nivel;
      }
    } catch (e) {
      logger.warn('vigia.prioridad_no_guardada', { tenant: tenantId, conversacion: conv.id, err: e instanceof Error ? e.message : String(e) });
    }
  }

  // ── Un humano lleva el hilo: el agente solo registra ────────────────────
  if (conv.control === 'humano') {
    await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'entrante', detalle: { control: 'humano' } });
    return;
  }

  // ── Clasificación ───────────────────────────────────────────────────────
  let cl: Clasificacion & { textoLimpio?: string };
  if (c.tipo !== 'texto') {
    // Una foto, un audio o un pin del cliente: el agente no los lee. Una persona los ve.
    cl = { intencion: 'otro', secundarias: [], confianza: 0, clasificador: 'ninguno', senales: ['no_texto'] };
  } else {
    cl = await clasificar(c.texto, deps.modelo, tenantId);
  }
  // 0798: «datos de la unidad» solo existe en la base desde esa migración. Mientras `deps.datosUnidad` no diga que ya está
  // aplicada, guardarla violaría el CHECK de `vigia_mensaje.intencion` y se perdería el mensaje del cliente: se degrada a
  // `otro` (lo ve una persona) y la pregunta no se pierde.
  if (!deps.datosUnidad) {
    if (INTENCIONES_DESDE_0798.includes(cl.intencion)) {
      cl = { ...cl, intencion: 'otro', secundarias: [], confianza: 0, senales: [...cl.senales, 'datos_unidad_sin_0798'] };
    } else if (cl.secundarias.some((i) => INTENCIONES_DESDE_0798.includes(i))) {
      cl = { ...cl, secundarias: cl.secundarias.filter((i) => !INTENCIONES_DESDE_0798.includes(i)) };
    }
  }
  await repo.anotarClasificacion(tenantId, recibido.mensajeId, cl);
  await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'entrante', detalle: { intencion: cl.intencion, clasificador: cl.clasificador } });
  if (cl.senales.includes('inyeccion')) {
    await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'inyeccion', clave: `${recibido.mensajeId}:inyeccion` });
  }

  // ── BAJA: el opt-out se registra PRIMERO y se acusa después ─────────────
  if (cl.intencion === 'baja') {
    await registrarBaja(c, conv.id, deps);
    return;
  }

  // ── Molestia (lenguaje + insistencia + tiempo) ──────────────────────────
  const espera = minutosEsperando(conv.sinRespuestaDesde, ahora.getTime());
  const molestia = evaluarMolestia({
    texto: c.texto, intencion: cl.intencion, entradasSinRespuesta: conv.entradasSinRespuesta,
    minutosEsperando: espera, slaRespuestaMin: config.slaRespuestaMin,
  });
  const convActual: Conversacion = { ...conv };
  if (molestia.nivel > conv.molestiaNivel) {
    await repo.actualizarConversacion(tenantId, conv.id, {
      molestiaNivel: molestia.nivel, molestiaMotivos: molestia.motivos, molestiaEn: ahora.toISOString(),
    });
    convActual.molestiaNivel = molestia.nivel;
    convActual.molestiaMotivos = molestia.motivos;
    convActual.molestiaEn = ahora.toISOString();
    if (molestia.nivel >= 2) {
      await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'molestia', nivel: molestia.nivel, detalle: { motivos: molestia.motivos, puntos: molestia.puntos } });
    }
  }

  // ── Viaje: SOLO entre los viajes en curso de ESTE cliente ───────────────
  let viaje: ViajeParaRedactar = { tipo: 'ninguno' };
  const senales = [...cl.senales];
  let viajeEnFoco: string | null = conv.viajeId;
  const pideDato = INTENCIONES_DE_DATO.includes(cl.intencion);
  const pideDatosUnidad = cl.intencion === 'datos_unidad' || cl.secundarias.includes('datos_unidad');
  if (pideDato) {
    const viajes: ResumenViaje[] = await repo.estatus.viajesEnCurso({ tenantId, clienteId: contacto.clienteId });
    const res = resolverViaje(c.texto, viajes, conv.viajeId);
    if (res.tipo === 'uno') {
      const est = await repo.estatus.estatus({ tenantId, clienteId: contacto.clienteId, viajeId: res.viajeId, ...(pideDatosUnidad ? { datosUnidad: true } : {}) });
      viaje = est ? { tipo: 'uno', estatus: est } : { tipo: 'ninguno' };
      viajeEnFoco = est ? est.viajeId : null;
    } else if (res.tipo === 'ambiguo') {
      viaje = { tipo: 'ambiguo', viajes: res.viajes };
    } else if (res.tipo === 'folio_no_encontrado') {
      viaje = { tipo: 'folio_no_encontrado' };
      senales.push('folio_ajeno');
      // Ni el folio ni su dueño se anotan: solo que alguien preguntó por uno que no es suyo.
      await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'otro_cliente', clave: `${recibido.mensajeId}:folio_ajeno` });
    }
    if (viajeEnFoco !== conv.viajeId) await repo.actualizarConversacion(tenantId, conv.id, { viajeId: viajeEnFoco });
  }

  // ── 0798 «solo avisar»: ni borrador ni envío; se conservan clasificación, prioridad y escalera ──────
  if (config.habilitado && config.soloAvisar === true) {
    const nombre = await repo.nombreCliente(tenantId, contacto.clienteId);
    // T-A4-27: preguntaron por la unidad/caja y el estatus no la trae. Sin borrador no hay «faltantes» del redactor: salen del estatus.
    const faltantesUnidad = pideDatosUnidad && viaje.tipo === 'uno' ? faltantesDeUnidad(viaje.estatus) : [];
    let disparo: Extract<MotivoEscalamiento, 'pide_humano' | 'sin_dato' | 'folio_ajeno'> | null =
      senales.includes('folio_ajeno') ? 'folio_ajeno' : cl.intencion === 'pide_humano' ? 'pide_humano' : faltantesUnidad.length > 0 ? 'sin_dato' : null;
    const ctx = { tenantId, conv: convActual, contacto, config, nombreCliente: nombre ?? contacto.nombre };
    if (disparo === 'sin_dato') {
      await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'sin_dato', clave: `${recibido.mensajeId}:sin_dato`, detalle: { faltantes: faltantesUnidad } });
      if (await avisoAServicioCubre(ctx, faltantesUnidad, viaje.tipo === 'uno' ? viaje.estatus.folio : null, deps)) disparo = null;
    }
    const aviso = evaluarEscalamiento({
      conversacion: { ...convActual, id: conv.id, estado: 'activa', sinRespuestaDesde: conv.sinRespuestaDesde ?? ahora.toISOString() },
      config, ahoraMs: ahora.getTime(), disparoInmediato: disparo,
    });
    if (aviso) {
      // Sin borrador no hay «aviso de aprobación» que ya fuera la alerta del gerente: si el hilo salta directo al nivel 2
      // (molestia crítica), el gerente (nivel 1) también se entera. La clave `…:n1` es la misma que usaría el barrido: no se duplica.
      if (aviso.nivel === 2 && convActual.escalamientoNivel < 1 && !convActual.atendidaEn) {
        await ejecutarEscalamiento({ ...aviso, nivel: 1, clave: aviso.clave.replace(/:n2$/, ':n1') }, ctx, deps);
      }
      await ejecutarEscalamiento(aviso, ctx, deps);
    }
    return;
  }

  // ── Borrador con datos reales (o con «lo consulto») ─────────────────────
  const [nombreFlota, nombreCliente] = await Promise.all([repo.nombreFlota(tenantId), repo.nombreCliente(tenantId, contacto.clienteId)]);
  // 0647: lo que el Vigía no entendió, pero se parece a una pregunta cuya respuesta el gerente ya aprobó. Si leerlas falla, el
  // borrador sale como siempre: una respuesta rápida es un atajo, nunca un requisito para atender al cliente.
  let respuestaRapida: ReturnType<typeof elegirRespuestaRapida> = null;
  if (cl.intencion === 'otro' && c.tipo === 'texto' && !senales.includes('inyeccion')) {
    try { respuestaRapida = elegirRespuestaRapida(c.texto, await repo.respuestasRapidas(tenantId)); }
    catch (e) { logger.warn('vigia.respuestas_rapidas_no_leidas', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) }); }
  }
  let borrador = redactarBorrador({
    clasificacion: { intencion: cl.intencion, secundarias: cl.secundarias, senales },
    nombreContacto: contacto.nombre, nombreFlota, viaje, ahora,
    primerContacto: !contacto.avisoPrivacidadEn, avisoPrivacidadUrl: config.avisoPrivacidadUrl ?? `${appUrl()}/privacidad`,
    respuestaRapida, directo: config.modoAprobacion === 'directo',
  });
  const folio = viaje.tipo === 'uno' ? viaje.estatus.folio : null;
  // En `directo` nadie lee el texto antes que el cliente: sale la plantilla, sin que un modelo la reescriba.
  const pulido = await pulirBorrador(borrador, c.texto, folio, config.modoAprobacion === 'directo' ? null : deps.pulir, tenantId);
  borrador = pulido.borrador;
  if (pulido.motivoDescartado) logger.info('vigia.pulido_descartado', { tenant: tenantId, motivo: pulido.motivoDescartado });

  // ── Política: ¿sale sola o la aprueba el gerente? ───────────────────────
  const aprobaciones = await repo.aprobacionesSinEditar(tenantId, cl.intencion);
  const decision = decidirEnvio({
    config, clasificacion: { intencion: cl.intencion, secundarias: cl.secundarias, confianza: cl.confianza, senales },
    borrador, conversacion: convActual, aprobacionesSinEditar: aprobaciones,
  });
  if (decision.accion === 'ninguna') return;
  if (decision.accion === 'derivar') {
    const disparo = senales.includes('folio_ajeno') ? 'folio_ajeno' : cl.intencion === 'pide_humano' ? 'pide_humano' : 'sin_dato';
    await derivarAlGrupo({
      ctx: { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre, detalle: textoDerivado(c.tipo === 'texto' ? c.texto : null) },
      mensajeId: recibido.mensajeId, intencion: cl.intencion, senales, disparo, motivo: decision.motivo, nombreFlota,
      primerContacto: !contacto.avisoPrivacidadEn, avisoPrivacidadUrl: config.avisoPrivacidadUrl ?? `${appUrl()}/privacidad`,
    }, deps);
    return;
  }

  // ¿Ya hay otra respuesta esperando al gerente en este hilo? Entonces el cliente que escribe varias
  // veces seguidas no le dispara un aviso por cada mensaje: ya fue avisado y el tablero las junta.
  const hayPendientePrevio = (await repo.pendientesDeHilo(tenantId, conv.id)).length > 0;
  const saliente = await repo.crearSaliente(tenantId, {
    conversacionId: conv.id, respuestaA: recibido.mensajeId, autor: 'agente', texto: borrador.texto,
    estado: decision.accion === 'autoenviar' ? 'aprobado' : 'pendiente_aprobacion',
    intencion: cl.intencion, riesgo: borrador.riesgo, datosRespaldo: borrador.respaldo, senales,
    autoenviado: decision.accion === 'autoenviar', aprobadoPor: null,
  });
  // Otra pasada (reintento, carrera) ya redactó la respuesta de este mensaje.
  if (!saliente.creado) return;
  if (borrador.origen === 'respuesta_rapida' && respuestaRapida) await repo.usarRespuestaRapida(tenantId, respuestaRapida.id).catch(() => {});
  // Modo sombra (apagado por omisión): solo anota lo que `decidirAccion` sugeriría. No altera texto, prioridad ni envío.
  let sombra: DecisionSombra | undefined;
  if (deps.decisionSombra?.(tenantId) === true) {
    sombra = evaluarDecisionSombra({
      texto: c.texto, datosDisponibles: Object.keys(borrador.respaldo ?? {}),
      contexto: { emisor: 'cliente', canal: 'whatsapp', borrador: borrador.texto },
    });
  }
  await repo.evento(tenantId, {
    conversacionId: conv.id, tipo: 'borrador',
    detalle: { intencion: cl.intencion, riesgo: borrador.riesgo, decision: decision.motivo, faltantes: borrador.faltantes, tareas: borrador.tareas, origen: borrador.origen, ...(respuestaRapida ? { respuestaRapidaId: respuestaRapida.id } : {}), ...(sombra ? { sombra } : {}) },
  });

  // ── Lo que falta o lo que pide humano: ESCALA (spec: «consultará y escala») ─
  let disparo: Extract<MotivoEscalamiento, 'pide_humano' | 'sin_dato' | 'folio_ajeno'> | null = null;
  if (senales.includes('folio_ajeno')) disparo = 'folio_ajeno';
  else if (cl.intencion === 'pide_humano') disparo = 'pide_humano';
  else if (borrador.faltantes.length > 0 || borrador.requiereHumano) disparo = 'sin_dato';
  if (disparo === 'sin_dato') {
    await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'sin_dato', clave: `${recibido.mensajeId}:sin_dato`, detalle: { faltantes: borrador.faltantes } });
  }
  // T-A4-27: el «sin dato» de la unidad/caja avisa PRIMERO, en privado, a servicio al cliente. Un autoenvío no se toca (no aplica a esta intención).
  let cubreServicio = false;
  if (disparo === 'sin_dato' && decision.accion !== 'autoenviar' && pideDatosUnidad && viaje.tipo === 'uno') {
    cubreServicio = await avisoAServicioCubre(
      { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre }, borrador.faltantes, viaje.estatus.folio, deps,
    );
    if (cubreServicio) disparo = null;
  }

  const accion = evaluarEscalamiento({
    conversacion: { ...convActual, id: conv.id, estado: 'activa', sinRespuestaDesde: conv.sinRespuestaDesde ?? ahora.toISOString() },
    config, ahoraMs: ahora.getTime(), disparoInmediato: disparo,
  });

  if (cubreServicio) {
    // El borrador queda pendiente en el tablero y el gerente NO recibe aviso por esto: servicio al cliente tiene el caso. Si no
    // contesta en `escalarNivel2Min`, el barrido lo sube al nivel 1 (el aviso de siempre). Molestia/sin respuesta siguen su curso.
    if (accion) await ejecutarEscalamiento(accion, { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre }, deps);
    return;
  }

  if (decision.accion === 'autoenviar') {
    await enviarSaliente({ tenantId, mensajeId: saliente.id, texto: borrador.texto, contacto, config, conversacionId: conv.id, nombreFlota, autoenviado: true, adjuntos: [] }, deps);
    if (accion) await ejecutarEscalamiento(accion, { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre }, deps);
    return;
  }

  if (hayPendientePrevio && decision.accion === 'aprobar') {
    // Ya se le avisó por un mensaje anterior de este hilo: este borrador queda en el tablero.
    if (accion && accion.nivel === 2) await ejecutarEscalamiento(accion, { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre }, deps);
    else if (accion) await ejecutarEscalamiento(accion, { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre }, deps, { enviar: false });
    return;
  }

  // Aprobación: el aviso al gerente YA es su alerta de nivel 1; si además corresponde
  // escalar a ese mismo nivel, solo se registra (no se le manda un segundo mensaje igual).
  const gerente = await repo.destinatarioNivel(tenantId, contacto, 1);
  if (!gerente) {
    await repo.evento(tenantId, { conversacionId: conv.id, tipo: 'sin_destinatario', clave: `${recibido.mensajeId}:sin_destinatario`, nivel: 1 });
    return;
  }
  const advertencia = advertenciaDeBorrador(borrador, senales);
  const r = await avisarAprobacion({
    tenantId, telefonoGerente: gerente.telefono, mensajeId: saliente.id, nombreCliente: nombreCliente ?? contacto.nombre ?? 'Un cliente',
    mensajeCliente: c.tipo === 'texto' ? c.texto : `(${c.tipo}: el cliente mandó un archivo)`, borrador: borrador.texto, advertencia,
  }, deps.enviar);
  if (r.ok) await repo.marcarAvisoGerente(tenantId, saliente.id, ahora);
  else logger.warn('vigia.aviso_aprobacion_fallo', { tenant: tenantId, motivo: r.motivo });
  if (accion) {
    await ejecutarEscalamiento(accion, { tenantId, conv: convActual, contacto, config, nombreCliente: nombreCliente ?? contacto.nombre }, deps, { enviar: accion.nivel !== 1 || !r.ok });
  }
}

/**
 * Si algo falló DESPUÉS de guardar el mensaje (la base de viajes, el modelo, el
 * aviso), el cliente no se queda esperando al SLA: se le avisa al gerente ya.
 * Todo con su propia red: si ni esto puede, el cron lo recoge por el reloj.
 */
async function escalarPorFallo(tenantId: string, conversacionId: string, contacto: Contacto, config: ConfigVigia, deps: DepsVigia): Promise<void> {
  try {
    const conv = await deps.repo.conversacion(tenantId, conversacionId);
    if (!conv) return;
    await deps.repo.evento(tenantId, { conversacionId, tipo: 'sin_dato', detalle: { causa: 'fallo_interno' } });
    const accion = evaluarEscalamiento({ conversacion: conv, config, ahoraMs: ahoraDe(deps).getTime(), disparoInmediato: 'sin_dato' });
    if (!accion) return;
    const nombre = await deps.repo.nombreCliente(tenantId, contacto.clienteId).catch(() => null);
    await ejecutarEscalamiento(accion, { tenantId, conv, contacto, config, nombreCliente: nombre ?? contacto.nombre }, deps);
  } catch (e) {
    logger.error('vigia.escalar_por_fallo_fallo', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
  }
}

/**
 * Etiqueta de cada `tarea` (Borrador.tareas) para el aviso de aprobación. `entrega_de_archivo` es
 * la única que existe hoy (redactor.ts: `seccionFacturaPod`, cuando el POD no se puede adjuntar);
 * cualquier tarea nueva que se agregue ahí debe tener su entrada aquí para no caer en el genérico.
 */
const ETIQUETA_TAREA: Record<string, string> = {
  entrega_de_archivo: 'el texto le promete al cliente que tu ejecutivo le hace llegar un archivo (p. ej. el POD) — nadie lo hace de forma automática, dale seguimiento tú',
};

function advertenciaDeBorrador(
  b: { faltantes: string[]; tareas: string[]; requiereHumano: boolean; adjuntos?: Array<AdjuntoRef['clave']>; origen?: string },
  senales: string[],
): string | null {
  const partes: string[] = [];
  if (b.origen === 'respuesta_rapida') partes.push('es una respuesta rápida que tú aprobaste para una pregunta parecida: revisa que conteste lo que preguntó el cliente');
  if (b.adjuntos && b.adjuntos.length > 0) partes.push(`adjuntará: ${b.adjuntos.map(nombreDeAdjunto).join(', ')} (solo si la ventana de 24 h del cliente sigue abierta)`);
  if (senales.includes('inyeccion')) partes.push('el mensaje del cliente trae instrucciones raras; revisa bien antes de enviar');
  if (senales.includes('folio_ajeno')) partes.push('preguntó por un folio que no es suyo');
  if (senales.includes('no_texto')) partes.push('mandó un archivo que el agente no lee');
  if (b.faltantes.length > 0) partes.push(`falta información real: ${b.faltantes.join(', ')}`);
  // T-A4-vigía (21-oct): una `tarea` NO es un dato faltante (el texto ya contesta con datos reales) ni
  // necesariamente `requiereHumano` (no siempre dispara el escalamiento por SLA de `evaluarEscalamiento`
  // en servicio.ts) — es una promesa de seguimiento MANUAL que hoy no tiene cola ni recordatorio en el
  // resto del ciclo (solo decide autoenvío en `politica.ts`). Sin este aviso explícito, el gerente podía
  // aprobar con un toque un mensaje que compromete una entrega sin que quede rastro de que alguien debe
  // hacerla. Se resuelve aquí, en el aviso de aprobación que YA es obligatorio para este caso (`politica.ts`
  // fuerza 'aprobar' cuando hay tareas, nunca 'autoenviar'), en vez de inventar un `MotivoEscalamiento` nuevo:
  // eso reportaría la bitácora `sin_dato` con `faltantes: []` (falso) y dispararía el flujo de
  // `avisoAServicioCubre`, pensado para datos de unidad ausentes, no para esto.
  if (b.tareas.length > 0) partes.push(b.tareas.map((t) => ETIQUETA_TAREA[t] ?? `hay una tarea manual pendiente sin seguimiento automatizado: ${t}`).join('; '));
  if (b.requiereHumano && partes.length === 0) partes.push('este caso lo debe atender una persona');
  return partes.length > 0 ? partes.join('; ') : null;
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. ENVIAR UNA RESPUESTA YA APROBADA (o autoenviada)
// ═══════════════════════════════════════════════════════════════════════════

interface EntradaEnviarSaliente {
  tenantId: string;
  mensajeId: string;
  texto: string;
  contacto: Contacto;
  config: ConfigVigia;
  conversacionId: string;
  nombreFlota: string;
  autoenviado: boolean;
  /** Archivos que salen JUNTO con el texto, si la ventana lo permite. */
  adjuntos: AdjuntoRef[];
}

export type ResultadoSalida = { ok: true; via: 'texto' | 'botones' | 'plantilla' } | { ok: false; motivo: string };

async function enviarSaliente(e: EntradaEnviarSaliente, deps: DepsVigia): Promise<ResultadoSalida> {
  const { repo } = deps;
  const ahora = ahoraDe(deps);
  const enviarCliente = deps.enviarCliente ?? enviarAlCliente;
  const r = await enviarCliente({
    tenantId: e.tenantId, contacto: e.contacto, texto: e.texto, nombreFlota: e.nombreFlota, agenteHabilitado: e.config.habilitado,
    registro: { conversacionId: e.conversacionId, mensajeId: e.mensajeId },
  }, deps.enviar);
  if (r.ok) {
    await repo.marcarEnviado(e.tenantId, e.mensajeId, { via: r.via, wamid: r.id, ahora });
    // A39-S59-01: lo que se contestó llega hasta que se REDACTÓ el mensaje; lo que el cliente escribió después sigue sin responder.
    // A60-OP-01: un ERROR al leerlo no es «no hubo nada después». Sin corte, `marcarRespondida` apaga el reloj del SLA, la
    // insistencia y la escalera SIN condición, así que una base caída apagaba la alarma de «sin respuesta» en silencio. Se dice
    // y no se toca el reloj: una alarma que suena de más se atiende; una que no suena, no. Lo único que se pierde en ese camino
    // degradado es la marca de `ultima_salida_en`, y el evento `enviado` de abajo deja constancia de que el texto sí salió.
    let corteLeido = true;
    const redactado = await repo.mensaje(e.tenantId, e.mensajeId).catch((err) => {
      corteLeido = false;
      logger.error('vigia.corte_de_respuesta_no_leido', {
        tenant: e.tenantId, mensaje: e.mensajeId, conversacion: e.conversacionId,
        err: err instanceof Error ? err.message : String(err),
      });
      return null;
    });
    if (corteLeido) await repo.marcarRespondida(e.tenantId, e.conversacionId, ahora, redactado?.createdAt);
    if (!e.contacto.avisoPrivacidadEn) await repo.marcarAvisoPrivacidad(e.tenantId, e.contacto.id, ahora);
    await repo.evento(e.tenantId, { conversacionId: e.conversacionId, tipo: e.autoenviado ? 'autoenviado' : 'enviado', detalle: { via: r.via, ventana: r.ventana } });
    // Los archivos son un EXTRA: que fallen no deshace el texto que ya salió (queda a la vista del gerente).
    if (e.adjuntos.length > 0) {
      await entregarAdjuntos(e, r.via, deps).catch((err) => logger.error('vigia.adjuntos_fallo', { tenant: e.tenantId, err: err instanceof Error ? err.message : String(err) }));
    }
    return { ok: true, via: r.via };
  }
  await repo.marcarFallido(e.tenantId, e.mensajeId, `${r.motivo}: ${r.mensaje}`.slice(0, 300));
  await repo.evento(e.tenantId, { conversacionId: e.conversacionId, tipo: 'fallo_envio', detalle: { motivo: r.motivo, reintentable: r.reintentable } });
  return { ok: false, motivo: r.mensaje };
}

/** El archivo sale por la MISMA línea que el texto (el de la flota, si tiene); con esa línea caída no sale por otra. */
function documentoPorLaLinea(tenantId: string): NonNullable<DepsVigia['enviarDocumento']> {
  return async (telefono, link, nombre, pie) => {
    const c = await canalDeEnvio(tenantId);
    if ('error' in c) return { ok: false, error: c.error };
    return c.canal ? sendDocument(telefono, link, nombre, pie, { canal: c.canal }) : sendDocument(telefono, link, nombre, pie);
  };
}

/**
 * Los archivos que acompañan a la respuesta. Reglas (ver adjuntos.ts): solo dentro de la ventana de 24 h —si el texto
 * salió como PLANTILLA, el archivo queda pendiente a la vista del gerente—, el archivo se busca por (flota, cliente,
 * viaje) con el cliente del CONTACTO, y cada resultado queda en la bitácora sin teléfono ni ruta.
 */
async function entregarAdjuntos(e: EntradaEnviarSaliente, via: 'texto' | 'botones' | 'plantilla', deps: DepsVigia): Promise<void> {
  const { repo } = deps;
  const base = { conversacionId: e.conversacionId, destinatarioHash: hashTelefono(e.contacto.telefono) };
  for (const adj of e.adjuntos) {
    const clave = `${e.mensajeId}:adjunto:${adj.clave}`;
    if (via === 'plantilla') {
      await repo.evento(e.tenantId, { ...base, tipo: 'adjunto_pendiente', clave, detalle: { adjunto: adj.clave, motivo: 'ventana_cerrada' } });
      continue;
    }
    const archivo = await repo.archivoAdjunto({ tenantId: e.tenantId, clienteId: e.contacto.clienteId, viajeId: adj.viajeId, clave: adj.clave });
    if (!archivo) {
      await repo.evento(e.tenantId, { ...base, tipo: 'adjunto_fallo', detalle: { adjunto: adj.clave, motivo: 'archivo_no_disponible' } });
      continue;
    }
    const mandar = deps.enviarDocumento ?? documentoPorLaLinea(e.tenantId);
    const r = await mandar(e.contacto.telefono, archivo.url, archivo.nombre, archivo.pie);
    if (r.ok) await repo.evento(e.tenantId, { ...base, tipo: 'adjunto_enviado', clave, detalle: { adjunto: adj.clave } });
    else await repo.evento(e.tenantId, { ...base, tipo: 'adjunto_fallo', detalle: { adjunto: adj.clave, motivo: 'rechazado', codigo: r.codigo ?? null } });
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. ESCALAMIENTO (nivel 1 = responsable, nivel 2 = dueño), CON BITÁCORA
// ═══════════════════════════════════════════════════════════════════════════

interface ContextoEscalamiento {
  /** 1039: lo que lee el coordinador en vez del motivo genérico. */
  detalle?: string;
  tenantId: string;
  conv: Pick<Conversacion, 'id' | 'sinRespuestaDesde'>;
  contacto: Contacto;
  config: ConfigVigia;
  nombreCliente: string | null;
}

/** `obsoleto`: el hilo ya no esperaba (o cambió de ciclo) cuando el barrido llegó a escribir; no se avisa ni se toca. */
export type ResultadoEscalamiento = 'avisado' | 'registrado' | 'sin_destinatario' | 'duplicado' | 'fallo_envio' | 'obsoleto';

/** Cada cuánto, como mucho, se le repite al mismo cliente que lo pida en su grupo (el coordinador sí se entera de cada ciclo). */
const REPETIR_DERIVACION_MS = 10 * 60_000;

/**
 * Modo `directo`: no hay dato confirmado (o es algo que decide una persona). PRIMERO se avisa al coordinador y después se le contesta al
 * cliente: contestar cierra el ciclo de espera, y un aviso que no salió tiene que poder reintentarlo el barrido. Si nadie recibió el
 * aviso, el texto no dice que se avisó.
 */
async function derivarAlGrupo(e: {
  ctx: Omit<ContextoEscalamiento, 'conv'> & { conv: Conversacion }; mensajeId: string; intencion: Clasificacion['intencion']; senales: string[]; motivo: string; nombreFlota: string;
  disparo: Extract<MotivoEscalamiento, 'pide_humano' | 'sin_dato' | 'folio_ajeno'>; primerContacto: boolean; avisoPrivacidadUrl: string;
}, deps: DepsVigia): Promise<void> {
  const { repo } = deps;
  const { tenantId, conv, contacto, config } = e.ctx;
  const ahora = ahoraDe(deps);
  const accion = evaluarEscalamiento({
    conversacion: { ...conv, estado: 'activa', sinRespuestaDesde: conv.sinRespuestaDesde ?? ahora.toISOString() },
    config, ahoraMs: ahora.getTime(), disparoInmediato: e.disparo,
  });
  let avisado = false;
  if (accion) {
    // Una molestia crítica salta al nivel 2: el coordinador (nivel 1) también se entera, con la misma clave que usaría el barrido.
    if (accion.nivel === 2 && conv.escalamientoNivel < 1 && !conv.atendidaEn) {
      avisado = (await ejecutarEscalamiento({ ...accion, nivel: 1, clave: accion.clave.replace(/:n2$/, ':n1') }, e.ctx, deps)) === 'avisado';
    }
    avisado = (await ejecutarEscalamiento(accion, e.ctx, deps)) === 'avisado' || avisado;
  }
  const primera = await repo.evento(tenantId, {
    conversacionId: conv.id, tipo: 'sin_dato', clave: `${conv.id}:derivada:${Math.floor(ahora.getTime() / REPETIR_DERIVACION_MS)}`, detalle: { decision: 'derivar', motivo: e.motivo, avisado },
  });
  if (!primera) return;
  const texto = textoDerivacion({ nombreContacto: contacto.nombre, nombreFlota: e.nombreFlota, primerContacto: e.primerContacto, avisoPrivacidadUrl: e.avisoPrivacidadUrl }, avisado);
  const saliente = await repo.crearSaliente(tenantId, {
    conversacionId: conv.id, respuestaA: e.mensajeId, autor: 'agente', texto, estado: 'aprobado', intencion: e.intencion, riesgo: 'bajo',
    datosRespaldo: { derivada: true }, senales: e.senales, autoenviado: true, aprobadoPor: null,
  });
  if (!saliente.creado) return;
  await enviarSaliente({ tenantId, mensajeId: saliente.id, texto, contacto, config, conversacionId: conv.id, nombreFlota: e.nombreFlota, autoenviado: true, adjuntos: [] }, deps);
}

async function ejecutarEscalamiento(
  a: AccionEscalamiento, c: ContextoEscalamiento, deps: DepsVigia, opciones: { enviar: boolean; guardaCiclo?: boolean } = { enviar: true },
): Promise<ResultadoEscalamiento> {
  const { repo } = deps;
  const ahora = ahoraDe(deps);

  // `guardaCiclo` (solo el barrido; la ruta en caliente actúa sobre el hilo que acaba de tocar y a veces escala TRAS responder): el barrido lee las filas UNA vez y escribe después de varias idas a la base: si mientras tanto el gerente contestó
  // (`marcarRespondida` deja `sin_respuesta_desde` en null) o el cliente abrió otro ciclo, esa lectura es vieja. Toda
  // escritura va condicionada al mismo ciclo de espera que se leyó; si ya no coincide, no se avisa por algo ya atendido
  // ni se deja un nivel heredado que silenciaría el siguiente ciclo.
  if (opciones.guardaCiclo && !c.conv.sinRespuestaDesde) return 'obsoleto';
  const guarda = (nivelMenorA: number): GuardaConversacion | undefined =>
    (opciones.guardaCiclo && c.conv.sinRespuestaDesde ? { sinRespuestaDesde: c.conv.sinRespuestaDesde, nivelMenorA } : undefined);

  // El SELLO: la clave es única por flota. Solo quien la inserta primero avisa.
  const nuevo = await repo.evento(c.tenantId, {
    conversacionId: c.conv.id, tipo: 'escalada', clave: a.clave, nivel: a.nivel,
    detalle: { motivo: a.motivo, minutos: a.minutosEsperando },
  });
  if (!nuevo) {
    // El sello ya existía pero la conversación sigue en un nivel menor: una pasada anterior murió entre el sello y la
    // actualización. Se sube el nivel aquí; si no, el hilo se quedaría en la cola para siempre sin poder avisar.
    const subido = await repo.actualizarConversacion(c.tenantId, c.conv.id, { escalamientoNivel: a.nivel }, guarda(a.nivel));
    // Y se RETOMA la lista: si la pasada murió a media lista, el resto no se avisó. Las personas ya reclamadas se saltan.
    if (subido && opciones.enviar) await avisarLista(a, c, deps).catch((e) => logger.error('vigia.escalamiento_retomar_fallo', { tenant: c.tenantId, err: e instanceof Error ? e.message : String(e) }));
    return 'duplicado';
  }

  const aplicado = await repo.actualizarConversacion(c.tenantId, c.conv.id, { escalamientoNivel: a.nivel, escaladoEn: ahora.toISOString() }, guarda(a.nivel));
  if (!aplicado) return 'obsoleto';
  if (!opciones.enviar) return 'registrado';

  return avisarLista(a, c, deps);
}

/**
 * Avisa a la lista del nivel. CADA PERSONA se reclama y se procesa por separado: se reclama con su propia llave (`:d:<huella>`,
 * única por flota) ANTES de mandar, y un fallo con una persona (la base, WhatsApp, el correo) se registra y NO corta a las demás.
 * Si la pasada murió a media lista, la reentrada (el sello ya existe) retoma por aquí: las personas ya reclamadas se saltan.
 */
async function avisarLista(a: AccionEscalamiento, c: ContextoEscalamiento, deps: DepsVigia): Promise<ResultadoEscalamiento> {
  const { repo } = deps;
  const destinos = await destinatariosDe(repo, c.tenantId, c.contacto, a.nivel, c.config.respaldoCorreo);
  if (destinos.length === 0) {
    await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'sin_destinatario', clave: `${a.clave}:sin_destinatario`, nivel: a.nivel });
    return 'sin_destinatario';
  }
  const ultimo = await repo.ultimoEntranteId(c.tenantId, c.conv.id);
  if (!ultimo) return 'registrado';
  const datosCorreo: DatosAvisoCorreo = { cliente: c.nombreCliente ?? 'Un cliente', motivo: a.motivo, minutos: a.minutosEsperando, nivel: a.nivel };

  let entregado = false;
  let reclamados = 0;
  for (const d of destinos) {
    try {
      const r = await avisarADestinatario(d, a, c, deps, ultimo, datosCorreo);
      if (r === 'saltado') continue;
      reclamados += 1;
      if (r === 'entregado') entregado = true;
    } catch (e) {
      reclamados += 1;
      logger.error('vigia.escalamiento_destinatario_fallo', { tenant: c.tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
  if (reclamados === 0) return 'duplicado';   // todos ya estaban reclamados por otra pasada: aquí no se avisó a nadie
  return entregado ? 'avisado' : 'fallo_envio';
}

/**
 * Una persona de la lista, por su canal: WhatsApp si tiene teléfono; correo de respaldo si el WhatsApp no salió (y la flota lo
 * encendió) o si solo tiene correo. Lo que ya está en camino (cola de reintento de Meta) NO se duplica por correo.
 * `saltado`: otra pasada ya reclamó a esta persona para este aviso.
 */
async function avisarADestinatario(
  d: DestinatarioAviso, a: AccionEscalamiento, c: ContextoEscalamiento, deps: DepsVigia, ultimo: string, datosCorreo: DatosAvisoCorreo,
  /** T-A4-27: aviso en privado a servicio al cliente (sin nivel; sin correo, que hoy solo sabe decir «nivel 1/2»). */
  servicio?: { detalle: string },
): Promise<'entregado' | 'no_entregado' | 'saltado'> {
  const { repo } = deps;
  const nivelEv = servicio ? null : a.nivel;
  const hash = d.telefono ? hashTelefono(d.telefono) : d.correo ? hashCorreo(d.correo) : null;
  if (hash) {
    const reclamo = await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'escalada', clave: `${a.clave}:d:${hash.slice(0, 16)}`, nivel: nivelEv, detalle: { destinatario: true } });
    if (!reclamo) return 'saltado';
  }
  let entregado = false;
  let porCorreo = !d.telefono;
  if (d.telefono) {
    const r = await avisarEscalamiento({
      tenantId: c.tenantId, telefonoDestino: d.telefono, mensajeId: ultimo, nombreCliente: c.nombreCliente ?? 'Un cliente',
      motivo: a.motivo, minutosEsperando: a.minutosEsperando, nivel: a.nivel, ...(servicio ? { servicio } : {}), ...(c.detalle ? { detalle: c.detalle } : {}),
      referencia: {
        tipo: 'vigia_escalamiento', conversacionId: c.conv.id, nivel: nivelEv, destinatarioHash: hash, servicio: Boolean(servicio),
        correo: !servicio && d.correo && c.config.respaldoCorreo
          ? { clave: claveCorreo(a.clave, d.correo), directorId: d.directorId, correo: d.correo, datos: datosCorreo } : null,
      },
    }, deps.enviar);
    if (r.ok) {
      entregado = true;
      await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'escalada', nivel: nivelEv, destinatarioHash: hash, actorUserId: d.userId, detalle: { entregado: true, canal: 'whatsapp', ...(servicio ? { destino: 'servicio' } : {}) } });
    } else {
      await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'fallo_envio', nivel: nivelEv, destinatarioHash: hash, detalle: { motivo: r.motivo, aviso: 'escalamiento', ...(servicio ? { destino: 'servicio' } : {}) } });
      porCorreo = debeRespaldarPorCorreo(r);
    }
  }
  if (servicio) {
    // Sin correo para servicio al cliente (el correo de apoyo de hoy dice «nivel 1/2»): si solo tenía correo, queda a la vista, no en silencio.
    if (!d.telefono && d.correo) await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'fallo_envio', nivel: null, destinatarioHash: hash, detalle: { motivo: 'correo_no_soportado_servicio', aviso: 'escalamiento', destino: 'servicio' } });
    return entregado ? 'entregado' : 'no_entregado';
  }
  if (!porCorreo || !d.correo) return entregado ? 'entregado' : 'no_entregado';
  if (!c.config.respaldoCorreo) {
    // Solo tiene correo y el respaldo está apagado: no hay por dónde avisarle, y se deja a la vista (no en silencio).
    if (!d.telefono) await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'fallo_envio', nivel: a.nivel, destinatarioHash: hash, detalle: { motivo: 'correo_apagado', aviso: 'escalamiento' } });
    return entregado ? 'entregado' : 'no_entregado';
  }
  const res = await respaldarPorCorreo({
    tenantId: c.tenantId, conversacionId: c.conv.id, clave: claveCorreo(a.clave, d.correo), nivel: a.nivel, directorId: d.directorId, correo: d.correo, datos: datosCorreo,
  }, deps);
  return entregado || res === 'enviado' ? 'entregado' : 'no_entregado';
}

/**
 * T-A4-27: «sin dato / sin caja» → PRIMERO a la lista de servicio al cliente, en privado, con «Yo me encargo». Devuelve `true` si
 * servicio al cliente quedó con el aviso (entonces el llamador NO sube al nivel 1 por ahora; el plazo `escalarNivel2Min` lo sube
 * después si nadie contesta). Devuelve `false` —y el llamador sigue la escalera de siempre, al nivel 1— si la lista está vacía o
 * no se puede leer, o si a nadie de la lista se le pudo entregar el aviso (nunca silencio). Nunca lanza.
 *
 * Idempotente: el sello es la llave `<conv>:<inicio del ciclo>:srv` en la bitácora (sufijo propio, no choca con `:n1`/`:n2`) y cada
 * persona se reclama con su llave `:d:<huella>`, como la escalera. NO toca `escalamiento_nivel`; solo anota `escalado_en` (el reloj).
 */
async function avisoAServicioCubre(c: ContextoEscalamiento, faltantes: readonly string[], folio: string | null, deps: DepsVigia): Promise<boolean> {
  const { repo } = deps;
  try {
    let lista: DestinatarioAviso[] = [];
    try { lista = unirDestinatarios(await repo.destinatariosServicioCliente(c.tenantId, c.contacto.clienteId)); }
    catch (e) { logger.warn('vigia.servicio_lista_fallo', { tenant: c.tenantId, err: e instanceof Error ? e.message : String(e) }); }
    if (destinoDelDisparo({ disparo: 'sin_dato', faltantes, hayListaServicio: lista.length > 0 }) !== 'servicio') return false;

    const ahora = ahoraDe(deps);
    const clave = claveServicio(c.conv.id, c.conv.sinRespuestaDesde ?? ahora.toISOString());
    const sello = await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'escalada', clave, nivel: null, detalle: { motivo: 'sin_dato', destino: 'servicio', faltantes: [...faltantes] } });
    if (sello) await repo.actualizarConversacion(c.tenantId, c.conv.id, { escaladoEn: ahora.toISOString() });
    const ultimo = await repo.ultimoEntranteId(c.tenantId, c.conv.id);
    if (!ultimo) return false;

    const accion: AccionEscalamiento = { nivel: 1, motivo: 'sin_dato', clave, minutosEsperando: 0 };
    const datosCorreo: DatosAvisoCorreo = { cliente: c.nombreCliente ?? 'Un cliente', motivo: 'sin_dato', minutos: 0, nivel: 1 };
    const servicio = { detalle: textoSinDatoUnidad(faltantes, folio) };
    let entregado = false;
    let yaReclamados = 0;
    for (const d of lista) {
      try {
        const r = await avisarADestinatario(d, accion, c, deps, ultimo, datosCorreo, servicio);
        if (r === 'saltado') yaReclamados += 1;
        else if (r === 'entregado') entregado = true;
      } catch (e) {
        logger.error('vigia.servicio_destinatario_fallo', { tenant: c.tenantId, err: e instanceof Error ? e.message : String(e) });
      }
    }
    // Reentrada (otra pasada ya los reclamó): el aviso ya salió o está en camino; no se sube al nivel 1 por eso.
    if (!sello && yaReclamados > 0) return true;
    if (entregado) return true;
    // Nadie lo recibió: no se queda esperando el plazo de servicio; el llamador sube al nivel 1 YA y se borra el reloj de servicio.
    await repo.evento(c.tenantId, { conversacionId: c.conv.id, tipo: 'sin_destinatario', clave: `${clave}:sin_entrega`, nivel: null, detalle: { destino: 'servicio' } });
    if (sello) await repo.actualizarConversacion(c.tenantId, c.conv.id, { escaladoEn: null });
    return false;
  } catch (e) {
    logger.error('vigia.servicio_aviso_fallo', { tenant: c.tenantId, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/**
 * A quiénes se avisa en un nivel (lista de directores y, si no hay, el destino de siempre). Si la lista no se puede leer, cae al
 * destino de siempre. Con el respaldo por correo APAGADO, quien solo tiene correo no tiene canal: si nadie de la lista tiene
 * teléfono, el nivel se completa con el destino de siempre (gerente con teléfono o jefe de flota), como antes de P14. Los que solo
 * tienen correo se conservan para que quede el evento `correo_apagado` (no en silencio).
 */
async function destinatariosDe(repo: RepoVigia, tenantId: string, contacto: Contacto, nivel: NivelDirector, respaldoCorreo: boolean): Promise<DestinatarioAviso[]> {
  try {
    const lista = unirDestinatarios(await repo.destinatariosNivel(tenantId, contacto, nivel));
    if (!respaldoCorreo && !lista.some((d) => d.telefono)) {
      const d = await repo.destinatarioNivel(tenantId, contacto, nivel);
      if (d) return unirDestinatarios([{ userId: d.userId, directorId: null, nombre: null, telefono: d.telefono, correo: null }, ...lista]);
    }
    return lista;
  } catch (e) {
    logger.warn('vigia.destinatarios_lista_fallo', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    const d = await repo.destinatarioNivel(tenantId, contacto, nivel);
    return d ? [{ userId: d.userId, directorId: null, nombre: null, telefono: d.telefono, correo: null }] : [];
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 4. LAS DECISIONES DEL GERENTE (botón de WhatsApp y tablero)
// ═══════════════════════════════════════════════════════════════════════════

export interface Actor { tenantId: string; userId: string }

/** Quien toma un hilo: una cuenta, o alguien de la lista de avisos sin cuenta (`userId` null; queda su nombre en la bitácora). */
export interface ActorToma { tenantId: string; userId: string | null; porAviso?: { nombre: string | null; destinatarioHash: string } }

export type ResultadoDecision =
  | { ok: true; mensaje: string }
  | { ok: false; motivo: 'no_encontrado' | 'ya_atendido' | 'texto_invalido' | 'agente_apagado' | 'envio_fallido' | 'contacto'; mensaje: string };

const ESTADOS_DECIDIBLES = ['pendiente_aprobacion', 'borrador'] as const;

async function cargarContexto(actor: Actor, mensaje: MensajeVigia, deps: DepsVigia) {
  const [contacto, config, nombreFlota] = await Promise.all([
    deps.repo.contactoDe(actor.tenantId, mensaje.conversacionId),
    deps.repo.config(actor.tenantId),
    deps.repo.nombreFlota(actor.tenantId),
  ]);
  return { contacto, config, nombreFlota };
}

/** Aprueba (con un toque) y ENVÍA. `textoEditado` = el gerente corrigió el texto. */
export async function aprobarMensaje(actor: Actor, mensajeId: string, deps: DepsVigia, opciones: { textoEditado?: string } = {}): Promise<ResultadoDecision> {
  const { repo } = deps;
  const m = await repo.mensaje(actor.tenantId, mensajeId);
  if (!m || m.direccion !== 'saliente' || m.autor !== 'agente') {
    return { ok: false, motivo: 'no_encontrado', mensaje: 'No encuentro ese mensaje en tu flota.' };
  }
  let texto: string | undefined;
  if (opciones.textoEditado !== undefined) {
    texto = limpiarTexto(opciones.textoEditado).slice(0, MAX_TEXTO_AL_CLIENTE);
    if (!texto) return { ok: false, motivo: 'texto_invalido', mensaje: 'El mensaje editado está vacío.' };
  }
  const { contacto, config, nombreFlota } = await cargarContexto(actor, m, deps);
  if (!contacto) return { ok: false, motivo: 'contacto', mensaje: 'Ese contacto ya no existe.' };

  // El reclamo condicional es lo que impide el doble envío (dos toques, o el botón y el tablero a la vez).
  const reclamado = await repo.reclamarEstado(actor.tenantId, mensajeId, [...ESTADOS_DECIDIBLES], 'aprobado', {
    aprobadoPor: actor.userId, editado: texto !== undefined && texto !== limpiarTexto(m.texto ?? '').slice(0, MAX_TEXTO_AL_CLIENTE), ...(texto !== undefined ? { texto } : {}),
  });
  if (!reclamado) {
    const actual = await repo.mensaje(actor.tenantId, mensajeId);
    return { ok: false, motivo: 'ya_atendido', mensaje: `Ese mensaje ya estaba atendido (${actual?.estado ?? 'sin estado'}).` };
  }
  await repo.evento(actor.tenantId, { conversacionId: m.conversacionId, tipo: 'aprobado', actorUserId: actor.userId, detalle: { editado: reclamado.editado } });

  const r = await enviarSaliente({
    tenantId: actor.tenantId, mensajeId, texto: reclamado.texto ?? '', contacto, config, conversacionId: m.conversacionId, nombreFlota, autoenviado: false,
    // Los archivos salen con lo APROBADO: el gerente los vio en el aviso («adjuntará: …»).
    adjuntos: reclamado.adjuntos ?? m.adjuntos ?? [],
  }, deps);
  if (r.ok) return { ok: true, mensaje: `Listo, se envió la respuesta a ${contacto.nombre ?? 'tu cliente'}.` };
  return { ok: false, motivo: 'envio_fallido', mensaje: `No se pudo enviar: ${r.motivo}. Quedó en el tablero.` };
}

export async function rechazarMensaje(actor: Actor, mensajeId: string, deps: DepsVigia, motivo?: string): Promise<ResultadoDecision> {
  const { repo } = deps;
  const m = await repo.mensaje(actor.tenantId, mensajeId);
  if (!m || m.direccion !== 'saliente') return { ok: false, motivo: 'no_encontrado', mensaje: 'No encuentro ese mensaje en tu flota.' };
  const r = await repo.reclamarEstado(actor.tenantId, mensajeId, [...ESTADOS_DECIDIBLES], 'rechazado', { aprobadoPor: actor.userId, motivoRechazo: (motivo ?? 'rechazado por el gerente').slice(0, 200) });
  if (!r) return { ok: false, motivo: 'ya_atendido', mensaje: 'Ese mensaje ya estaba atendido.' };
  await repo.evento(actor.tenantId, { conversacionId: m.conversacionId, tipo: 'rechazado', actorUserId: actor.userId });
  return { ok: true, mensaje: 'Entendido, no se envió. El cliente sigue esperando: respóndele desde el tablero o toca «Yo me encargo».' };
}

/** «Yo me encargo»: el hilo pasa a manos humanas y el agente deja de redactar. */
export async function tomarConversacion(actor: ActorToma, conversacionId: string, deps: DepsVigia): Promise<ResultadoDecision> {
  const { repo } = deps;
  const conv = await repo.conversacion(actor.tenantId, conversacionId);
  if (!conv || conv.estado !== 'activa') return { ok: false, motivo: 'no_encontrado', mensaje: 'No encuentro esa conversación activa en tu flota.' };
  const ahora = ahoraDe(deps).toISOString();
  await repo.actualizarConversacion(actor.tenantId, conv.id, {
    control: 'humano', tomadaPor: actor.userId, tomadaEn: ahora, atendidaEn: ahora, atendidaPor: actor.userId,
  });
  // Los borradores pendientes de ese hilo quedan sin efecto: ya los lleva una persona.
  await descartarPendientes(actor.tenantId, conv.id, deps);
  await repo.evento(actor.tenantId, { conversacionId: conv.id, tipo: 'tomada', actorUserId: actor.userId,
    ...(actor.porAviso ? { destinatarioHash: actor.porAviso.destinatarioHash, detalle: { via: 'aviso_whatsapp', nombre: actor.porAviso.nombre } } : {}) });
  // Sin cuenta no hay tablero que abrir: se le dice qué sigue, no una liga que le va a negar el paso.
  if (!actor.userId) return { ok: true, mensaje: 'Listo, el hilo es tuyo: el agente ya no contesta ahí. Atiende al cliente directamente; quedó registrado que lo tomaste.' };
  return { ok: true, mensaje: `Listo, el hilo es tuyo: el agente ya no redacta ahí. Contesta desde ${appUrl()}/dashboard/agentes/vigia.` };
}

async function descartarPendientes(tenantId: string, conversacionId: string, deps: DepsVigia): Promise<void> {
  for (const id of await deps.repo.pendientesDeHilo(tenantId, conversacionId)) {
    await deps.repo.reclamarEstado(tenantId, id, ['pendiente_aprobacion', 'borrador'], 'descartado', { motivoRechazo: 'el gerente tomó la conversación' });
  }
}

export async function devolverConversacion(actor: Actor, conversacionId: string, deps: DepsVigia): Promise<ResultadoDecision> {
  const { repo } = deps;
  const conv = await repo.conversacion(actor.tenantId, conversacionId);
  if (!conv || conv.estado !== 'activa') return { ok: false, motivo: 'no_encontrado', mensaje: 'No encuentro esa conversación activa en tu flota.' };
  // `tomarConversacion` pone `atendidaEn` para frenar el nivel 1 de la escalera mientras el gerente «se encarga». Si lo devuelve
  // sin que el cliente recibiera una respuesta real, hay que apagar esa marca: si no, el nivel 1 queda bloqueado el resto del
  // ciclo (`evaluarEscalamiento` en escalamiento.ts:135) aunque nadie haya atendido al cliente. `marcarRespondida` (una respuesta
  // real sí salió) ya la limpia por su cuenta, así que esto es correcto en los dos casos: con o sin respuesta previa.
  await repo.actualizarConversacion(actor.tenantId, conv.id, { control: 'agente', tomadaPor: null, tomadaEn: null, atendidaEn: null });
  await repo.evento(actor.tenantId, { conversacionId: conv.id, tipo: 'devuelta', actorUserId: actor.userId });
  return { ok: true, mensaje: 'El agente vuelve a redactar en este hilo (con tu aprobación, según el modo de tu flota).' };
}

/** El gerente contesta él mismo desde el tablero. Pasa por los mismos límites que todo envío al cliente. */
export async function responderComoHumano(actor: Actor, conversacionId: string, textoCrudo: string, deps: DepsVigia): Promise<ResultadoDecision> {
  const { repo } = deps;
  const conv = await repo.conversacion(actor.tenantId, conversacionId);
  if (!conv || conv.estado !== 'activa') return { ok: false, motivo: 'no_encontrado', mensaje: 'No encuentro esa conversación activa en tu flota.' };
  const texto = limpiarTexto(textoCrudo).slice(0, MAX_TEXTO_AL_CLIENTE);
  if (!texto) return { ok: false, motivo: 'texto_invalido', mensaje: 'Escribe el mensaje.' };
  const [contacto, config, nombreFlota] = await Promise.all([
    repo.contactoDe(actor.tenantId, conv.id), repo.config(actor.tenantId), repo.nombreFlota(actor.tenantId),
  ]);
  if (!contacto) return { ok: false, motivo: 'contacto', mensaje: 'Ese contacto ya no existe.' };
  const creado = await repo.crearSaliente(actor.tenantId, {
    conversacionId: conv.id, respuestaA: null, autor: 'humano', texto, estado: 'aprobado', intencion: null, riesgo: null,
    datosRespaldo: null, senales: [], autoenviado: false, aprobadoPor: actor.userId,
  });
  const r = await enviarSaliente({ tenantId: actor.tenantId, mensajeId: creado.id, texto, contacto, config, conversacionId: conv.id, nombreFlota, autoenviado: false, adjuntos: [] }, deps);
  return r.ok
    ? { ok: true, mensaje: 'Enviado.' }
    : { ok: false, motivo: 'envio_fallido', mensaje: r.motivo };
}

export async function cerrarConversacion(actor: Actor, conversacionId: string, deps: DepsVigia): Promise<ResultadoDecision> {
  const conv = await deps.repo.conversacion(actor.tenantId, conversacionId);
  if (!conv || conv.estado !== 'activa') return { ok: false, motivo: 'no_encontrado', mensaje: 'No encuentro esa conversación activa en tu flota.' };
  await deps.repo.cerrarConversacion(actor.tenantId, conv.id, ahoraDe(deps));
  await deps.repo.evento(actor.tenantId, { conversacionId: conv.id, tipo: 'cerrada', actorUserId: actor.userId });
  return { ok: true, mensaje: 'Conversación cerrada.' };
}

export interface CuentaGerente { tenantId: string | null; rol: string; userId: string }

const ROLES_QUE_DECIDEN: readonly string[] = ['flota_admin', 'encargado'];

/**
 * El botón de WhatsApp. `null` = este texto no es de un botón del Vigía (el
 * llamador sigue con el resto de los comandos de oficina). El tenant sale de la
 * CUENTA, no del id: un id de otra flota no se encuentra.
 */
export async function atenderDecisionVigia(cuenta: CuentaGerente, texto: string, deps: DepsVigia): Promise<string | null> {
  const b: DecisionBoton | null = interpretarBoton(texto);
  if (!b) return null;
  if (!cuenta.tenantId || !ROLES_QUE_DECIDEN.includes(cuenta.rol)) {
    return 'Tu rol no puede aprobar respuestas a clientes. Pídeselo al encargado o al dueño de la flota.';
  }
  // PERFIL DE LA FLOTA (fase 1): botón de un módulo en «Próximamente» (un aviso viejo): se consume sin tocar nada.
  // '' = no contestar (el processor no envía cadenas vacías).
  if (deps.enStandBy && (await deps.enStandBy(cuenta.tenantId).catch(() => true))) {
    logger.info('vigia.decision_stand_by_perfil', { tenant: cuenta.tenantId });
    return '';
  }
  const actor: Actor = { tenantId: cuenta.tenantId, userId: cuenta.userId };
  try {
    if (b.accion === 'aprobar') return (await aprobarMensaje(actor, b.id, deps)).mensaje;
    if (b.accion === 'rechazar') return (await rechazarMensaje(actor, b.id, deps)).mensaje;
    // «Yo me encargo»: el id puede ser el de un borrador o el de un entrante; ambos resuelven al hilo.
    const m = await deps.repo.mensaje(actor.tenantId, b.id);
    if (!m) return 'No encuentro esa conversación en tu flota.';
    return (await tomarConversacion(actor, m.conversacionId, deps)).mensaje;
  } catch (e) {
    logger.error('vigia.decision_fallo', { tenant: actor.tenantId, accion: b.accion, err: e instanceof Error ? e.message : String(e) });
    return 'No pude completar eso ahora. Inténtalo otra vez o hazlo desde el tablero de Servicio al cliente.';
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 5. EL BARRIDO (cron cada 5 minutos)
// ═══════════════════════════════════════════════════════════════════════════

export interface ResultadoBarrido {
  revisadas: number;
  escaladas: number;
  duplicadas: number;
  sinDestinatario: number;
  fallosEnvio: number;
  atorados: number;
  purgadas: number;
  /** Hilos de ciclo muerto que se cerraron (ver `DIAS_CICLO_INACTIVO`). */
  expiradas: number;
  /** 0674: correos de respaldo cuyo arriendo venció y se retomaron. */
  correosRetomados: number;
  /** T-A4-21: avisos de viaje creados / enviados (o avisados al ejecutivo) / fallidos / omitidos o diferidos en esta pasada. */
  avisosCreados: number;
  avisosEnviados: number;
  avisosFallidos: number;
  avisosOmitidos: number;
  /** T-A4-42: avisos en `pendiente_confirmacion` con más de 2 h cuya cita aún no pasa (cola atorada esperando a un humano). */
  avisosPendientesViejos: number;
  /** El módulo de avisos lanzó (una flota o toda la pasada): el barrido de escalamiento NO se tumba, pero el latido es `parcial`. */
  avisosConError: boolean;
  cortadoPorReloj: boolean;
}

/** Un aprobado sin enviar tras este tiempo se da por interrumpido (NO se reenvía: podría haber salido). */
export const MINUTOS_APROBADO_ATORADO = 5;

/**
 * `mantenimiento: false` salta lo que no corre contra el reloj de un cliente (atorados, expiración, retención): el cron pasa cada
 * minuto para que la alerta de 10 min salga a tiempo, y eso solo hace falta cada pocos minutos.
 */
export async function barridoVigia(deps: DepsVigia, opciones: {
  limite?: number; vencePorReloj?: number; mantenimiento?: boolean;
  /** Reloj propio de la pasada de avisos (una entrega cuesta más que un escalamiento). Sin él, usa `vencePorReloj`. */
  vencenAvisos?: number;
  /** Flotas con perfil (A4 en «Próximamente», fase 1): NINGUNA pasada del barrido las mira, les manda ni les cierra nada. */
  saltar?: ReadonlySet<string>;
} = {}): Promise<ResultadoBarrido> {
  const { repo } = deps;
  const saltar: ReadonlySet<string> = opciones.saltar ?? new Set<string>();
  const ahora = ahoraDe(deps);
  const r: ResultadoBarrido = { revisadas: 0, escaladas: 0, duplicadas: 0, sinDestinatario: 0, fallosEnvio: 0, atorados: 0, purgadas: 0, expiradas: 0, correosRetomados: 0, avisosCreados: 0, avisosEnviados: 0, avisosFallidos: 0, avisosOmitidos: 0, avisosPendientesViejos: 0, avisosConError: false, cortadoPorReloj: false };

  // La selección (quién entra y los umbrales) ya viene decidida por vencimiento; la prioridad alta solo adelanta el ORDEN de revisión.
  // `sort` es estable: dentro de cada grupo se conserva el orden por vencimiento.
  const filas = sinTenantsDePerfil(await repo.conversacionesEnEspera(opciones.limite ?? 100, ahora), saltar, (f) => f.config.tenantId)
    .sort((a, b) => Number((b.conversacion.prioridad ?? 0) >= 2) - Number((a.conversacion.prioridad ?? 0) >= 2));
  for (const f of filas) {
    if (opciones.vencePorReloj && Date.now() >= opciones.vencePorReloj) { r.cortadoPorReloj = true; break; }
    r.revisadas += 1;
    try {
      const conv = f.conversacion;
      // La molestia por TIEMPO: el cliente que espera sube de nivel aunque no vuelva a escribir.
      const espera = minutosEsperando(conv.sinRespuestaDesde, ahora.getTime());
      const molestia = evaluarMolestia({
        texto: '', intencion: 'otro', entradasSinRespuesta: conv.entradasSinRespuesta, minutosEsperando: espera, slaRespuestaMin: f.config.slaRespuestaMin,
      });
      const convActual = { ...conv };
      if (molestia.nivel > conv.molestiaNivel) {
        const aplicada = conv.sinRespuestaDesde
          ? await repo.actualizarConversacion(f.config.tenantId, conv.id, { molestiaNivel: molestia.nivel, molestiaMotivos: molestia.motivos, molestiaEn: ahora.toISOString() }, { sinRespuestaDesde: conv.sinRespuestaDesde })
          : false;
        if (!aplicada) continue;   // ya contestada (o ciclo nuevo) desde que se leyó la fila: nada que subir ni avisar
        convActual.molestiaNivel = molestia.nivel;
        convActual.molestiaMotivos = molestia.motivos;
        convActual.molestiaEn = ahora.toISOString();
      }
      const accion = evaluarEscalamiento({ conversacion: convActual, config: f.config, ahoraMs: ahora.getTime() });
      if (!accion) continue;
      const nombreCliente = await repo.nombreCliente(f.config.tenantId, conv.clienteId);
      const res = await ejecutarEscalamiento(accion, { tenantId: f.config.tenantId, conv, contacto: f.contacto, config: f.config, nombreCliente: nombreCliente ?? f.contacto.nombre }, deps, { enviar: true, guardaCiclo: true });
      if (res === 'avisado' || res === 'registrado') r.escaladas += 1;
      else if (res === 'duplicado') r.duplicadas += 1;
      else if (res === 'obsoleto') continue;
      else if (res === 'sin_destinatario') r.sinDestinatario += 1;
      else r.fallosEnvio += 1;
    } catch (e) {
      r.fallosEnvio += 1;
      logger.error('vigia.barrido_fila_fallo', { conversacion: f.conversacion.id, err: e instanceof Error ? e.message : String(e) });
    }
  }

  if (opciones.mantenimiento === false) return r;

  // 0674: los correos de respaldo que la corrida anterior dejó a medias (arriendo vencido). Mismo reclamo: si otra corrida los retomó, no se repiten.
  r.correosRetomados = await reintentarCorreosVencidos(deps, 20, saltar);

  const atorados = sinTenantsDePerfil(await repo.aprobadosAtorados(new Date(ahora.getTime() - MINUTOS_APROBADO_ATORADO * 60_000), 50), saltar, (a) => a.tenantId);
  for (const a of atorados) {
    await repo.marcarFallido(a.tenantId, a.id, 'envío interrumpido: no se sabe si salió, revísalo antes de reenviar').catch(() => {});
    r.atorados += 1;
  }
  // Ciclos muertos: cerrados con su huella en la bitácora (sin texto ni teléfono). Una falla aquí no tira el barrido.
  try {
    const cerradas = await repo.expirarCiclosInactivos(new Date(ahora.getTime() - DIAS_CICLO_INACTIVO * 86_400_000), 100, ahora, [...saltar]);
    for (const x of cerradas) {
      await repo.evento(x.tenantId, { conversacionId: x.id, tipo: 'cerrada', detalle: { motivo: 'ciclo_inactivo', dias: DIAS_CICLO_INACTIVO } }).catch(() => false);
    }
    r.expiradas = cerradas.length;
  } catch (e) {
    logger.error('vigia.expirar_ciclos_fallo', { err: e instanceof Error ? e.message : String(e) });
  }
  r.purgadas = await repo.purgar(500).catch((e) => {
    logger.error('vigia.purga_fallo', { err: e instanceof Error ? e.message : String(e) });
    return 0;
  });
  // T-A4-21: la pasada de avisos va AL FINAL (después del escalamiento, que es lo que corre contra el reloj de un cliente) y
  // respeta su propio reloj (`vencenAvisos`). Aislada: un error aquí no tumba nada de lo anterior.
  await pasadaAvisos(deps, ahora, r, opciones.vencenAvisos ?? opciones.vencePorReloj, saltar);
  return r;
}

/** Aviso por flota por pasada: acota la lectura de aprobados (la entrega vuelve a verificar el estado de cada uno). */
export const MAX_AVISOS_ENTREGADOS_POR_FLOTA = 50;
const MAX_FLOTAS_AVISOS = 100;

async function pasadaAvisos(deps: DepsVigia, ahora: Date, r: ResultadoBarrido, vencePorReloj?: number, saltar: ReadonlySet<string> = new Set()): Promise<void> {
  if (!deps.avisos) return;
  const sinTiempo = () => !!vencePorReloj && Date.now() >= vencePorReloj;
  try {
    const flotas = sinTenantsDePerfil(await deps.avisos.flotas(MAX_FLOTAS_AVISOS), saltar, (f) => f.tenantId);
    if (deps.avisos.huboError?.()) r.avisosConError = true;
    for (const f of flotas) {
      if (sinTiempo()) { r.cortadoPorReloj = true; return; }
      try {
        // A37-A4-09: generar y entregar NO se acoplan por flota: si generar lanza de forma persistente, los avisos que una
        // persona ya confirmó se entregan igual (el error queda en `avisosConError`).
        try {
          const g = await generarAvisos(f.tenantId, ahora, f.generar);
          r.avisosCreados += g.creados;
        } catch (err) {
          r.avisosConError = true;
          logger.error('vigia.aviso.generar_fallo', { tenant: f.tenantId, codigo: codigoDeError(err) });
        }
        // Antes de entregar: lo que cambió o se canceló en el programa no debe salir con los datos viejos. Si esta revisión falla,
        // la entrega sigue: `aprobados` no lista un aviso cuya fila ya no coincide.
        if (f.cambios && !sinTiempo()) {
          try {
            const c = await procesarCambios(f.tenantId, ahora, { ...f.generar, cambios: f.cambios });
            r.avisosCreados += c.reenvios + c.cancelaciones;
          } catch (err) {
            r.avisosConError = true;
            logger.error('vigia.aviso.cambios_fallo', { tenant: f.tenantId, codigo: codigoDeError(err) });
          }
        }
        if (sinTiempo()) { r.cortadoPorReloj = true; return; }
        const aprobados = await f.aprobados(MAX_AVISOS_ENTREGADOS_POR_FLOTA);
        for (const a of aprobados) {
          if (sinTiempo()) { r.cortadoPorReloj = true; return; }
          try {
            const e = await entregarAviso(a, f.entrega, 'automatico');
            if (e.estado === 'enviado' || e.estado === 'avisado_ejecutivo') r.avisosEnviados += 1;
            else if (e.estado === 'fallido') r.avisosFallidos += 1;
            else r.avisosOmitidos += 1;
          } catch (err) {
            r.avisosFallidos += 1; r.avisosConError = true;
            // Solo el código: el mensaje de un error de base puede traer la fila (texto, teléfono) que no se pudo escribir.
            logger.error('vigia.aviso.entrega_fallo', { tenant: f.tenantId, codigo: codigoDeError(err) });
          }
        }
        r.avisosPendientesViejos += await contarCola(f, ahora);
      } catch (err) {
        r.avisosConError = true;
        logger.error('vigia.aviso.flota_fallo', { tenant: f.tenantId, codigo: codigoDeError(err) });
      }
    }
  } catch (err) {
    r.avisosConError = true;
    logger.error('vigia.aviso.pasada_fallo', { codigo: codigoDeError(err) });
  }
}

/** T-A4-42: la cola atorada de UNA flota. Un fallo al contarla no tumba la pasada: se registra por código y cuenta como cero. */
async function contarCola(f: ContextoAvisosFlota, ahora: Date): Promise<number> {
  const repo = f.generar.repo as ContextoAvisosFlota['generar']['repo'] | undefined;
  if (!repo?.pendientesConfirmacion) return 0;
  try {
    return contarPendientesViejos(await repo.pendientesConfirmacion(f.tenantId, TOPE_PENDIENTES_LEIDOS), ahora);
  } catch (err) {
    logger.error('vigia.aviso.cola_fallo', { tenant: f.tenantId, codigo: codigoDeError(err) });
    return 0;
  }
}
