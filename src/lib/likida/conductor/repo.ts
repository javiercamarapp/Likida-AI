import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { getZonaHorariaTenant } from '../repo';
import { acotada } from '../presupuesto';
import { IDS_POR_TANDA, exigir, traerHastaTope, traerPorIds, traerTodoPorLlave, type RespuestaPg } from '../pg';
import {
  TIPOS_HITO, MINUTOS_SILENCIO_JEFE, MINUTOS_SILENCIO_RECUPERADA,
  type Contacto, type FuenteHito, type HitoFila, type InterpretacionHito, type TipoHito,
} from './tipos';
import type { LegadoSello } from './maquina';
import { CONFIG_CONDUCTOR_DEFAULT, COHORTES_PILOTO, aplicarPisoDePerfil, configPorOmisionDePerfil, validarConfigConductor, zonaOCdmx, type CohortePiloto, type ConfigConductor, type PerfilSeguimiento } from './config';
import { MOTIVO_FUERA_DE_PERFIL, hitoEnPerfil } from './perfil';
import { contieneDatoDeSeguridad } from './guardia_seguridad';
import { aHitoApi, EVENTOS_FEED, detalleDeFeed, type EventoApi, type FiltrosHitos, type HitoApi, type CambioCitas } from './lectura';
import type { AvisoReclamado } from './planificador';
import type { ContactoTrafico } from './escalamiento';
import { avisosFallidosAlChofer, type EpisodioFila } from './senal_vida';
import type { EstadoTransito } from './estados_transito';
import type { MotivoSenalVida } from './solicitudes';
import { esMotivoParada, type MotivoParada, type ParadaFila } from './paradas';
import { esPasoCiclo, esServicio, filasDeSemilla, type CicloServicioFila, type Servicio } from './ciclo_servicio';
import { planificarRutas, type RutaCsv, type RutaExistente } from './rutas';
import { MAX_DOCUMENTOS_POR_CLIENTE, esTipoDocumento, type DocumentoCliente, type EntradaDocumento } from './documentos_cliente';
import type { RespuestaSenalVida } from './tipos';
import type { FiltrosTablero } from './repo_validacion';
import type { ViajeConstancia } from './constancia';
import type { EventoHuerfano, EventoNuevo, UltimoCruce } from './huerfanos';
import type { UnidadDeViaje } from './ciclo_gps';
import type { CriterioSitio } from './sitio_derivado';
import { HORAS_GPS_RECIENTE, type DatosPreflight } from './preflight_piloto';

// ═══════════════════════════════════════════════════════════════════════════
// EL ACCESO A DATOS DEL AGENTE 5 (viaje_hito y sus bitácoras, 0380).
//
// Todo UPDATE es CONDICIONAL (`... WHERE estado IN (...)` y, donde importa, el
// ciclo): el candado vive en Postgres, no en lo que este proceso leyó hace un
// momento. Cero filas afectadas NO es un error: es que otro mensaje u otra
// corrida ganó, y se reporta como `carrera`.
//
// supabase-js reporta los errores POR VALOR: aquí se comprueban todos. Las
// lecturas LANZAN (una base caída no es «no hay hitos»); las escrituras devuelven
// 'fallo' para que quien responde no finja una anotación que no existió.
// ═══════════════════════════════════════════════════════════════════════════

type Fila = Record<string, unknown>;

export const COLUMNAS_HITO =
  'id, tenant_id, viaje_id, tipo, estado, ciclo, fuente, interpretacion, mensaje_en, recibido_en, contacto_nombre, contacto_area, sin_contacto, ' +
  'lat, lng, evidencia_ruta, validado_en, validado_por, omitido_motivo, pospuesto_hasta, pospuesto_veces, correcciones, solicitado_en, ' +
  'recordatorios_enviados, ultimo_aviso_en, escalado_en, escalacion_nivel, escalacion_atendida_en';

const s = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function filaAHito(f: Fila): HitoFila {
  return {
    id: String(f.id),
    tenantId: String(f.tenant_id),
    viajeId: String(f.viaje_id),
    tipo: f.tipo as TipoHito,
    estado: f.estado as HitoFila['estado'],
    ciclo: Number(f.ciclo ?? 1),
    fuente: s(f.fuente) as FuenteHito | null,
    interpretacion: s(f.interpretacion) as InterpretacionHito | null,
    mensajeEn: s(f.mensaje_en),
    recibidoEn: s(f.recibido_en),
    contactoNombre: s(f.contacto_nombre),
    contactoArea: s(f.contacto_area),
    sinContacto: f.sin_contacto === true,
    lat: n(f.lat),
    lng: n(f.lng),
    evidenciaRuta: s(f.evidencia_ruta),
    validadoEn: s(f.validado_en),
    validadoPor: s(f.validado_por) as HitoFila['validadoPor'],
    omitidoMotivo: s(f.omitido_motivo),
    pospuestoHasta: s(f.pospuesto_hasta),
    pospuestoVeces: Number(f.pospuesto_veces ?? 0),
    correcciones: Number(f.correcciones ?? 0),
    solicitadoEn: s(f.solicitado_en),
    recordatoriosEnviados: Number(f.recordatorios_enviados ?? 0),
    ultimoAvisoEn: s(f.ultimo_aviso_en),
    escaladoEn: s(f.escalado_en),
    escalacionNivel: Number(f.escalacion_nivel ?? 0),
    escalacionAtendidaEn: s(f.escalacion_atendida_en),
  };
}

const ordenar = (hs: HitoFila[]) => [...hs].sort((a, b) => TIPOS_HITO.indexOf(a.tipo) - TIPOS_HITO.indexOf(b.tipo));

export async function cargarHitos(tenantId: string, viajeId: string): Promise<HitoFila[]> {
  const res = await acotada(supabaseAdmin()
    .from('viaje_hito').select(COLUMNAS_HITO)
    .eq('tenant_id', tenantId).eq('viaje_id', viajeId), 'conductor.hitos');
  const filas = (exigir(res as never, 'conductor.hitos') ?? []) as unknown as Fila[];
  return ordenar(filas.map(filaAHito));
}

/** El perfil de la flota. Sin fila, sin la columna (0801 sin aplicar) o con un valor desconocido: `completo`, el comportamiento de siempre. */
async function leerPerfilSeguimiento(tenantId: string): Promise<PerfilSeguimiento> {
  const res = await acotada(supabaseAdmin()
    .from('agente_conductor_config').select('perfil_seguimiento').eq('tenant_id', tenantId).maybeSingle(), 'conductor.perfil');
  if (res.error) return 'completo';
  const v = (res.data as { perfil_seguimiento?: string | null } | null)?.perfil_seguimiento;
  return v === 'esenciales' ? 'esenciales' : 'completo';
}

/** Los cinco hitos del viaje, creándolos si faltan (idempotente: unique (viaje, tipo)). */
export async function asegurarHitos(tenantId: string, viajeId: string): Promise<HitoFila[]> {
  const actuales = await cargarHitos(tenantId, viajeId);
  if (actuales.length >= TIPOS_HITO.length) return actuales;
  const faltan = TIPOS_HITO.filter((t) => !actuales.some((h) => h.tipo === t));
  // T-A5-08: los hitos que el perfil de la flota no sigue nacen omitidos (igual que la siembra de SQL, 0801).
  const perfil = await leerPerfilSeguimiento(tenantId);
  const res = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .upsert(faltan.map((tipo) => (hitoEnPerfil(perfil, tipo)
      ? { tenant_id: tenantId, viaje_id: viajeId, tipo }
      : { tenant_id: tenantId, viaje_id: viajeId, tipo, estado: 'omitido', omitido_motivo: MOTIVO_FUERA_DE_PERFIL })),
    { onConflict: 'viaje_id,tipo', ignoreDuplicates: true }), 'conductor.asegurar');
  if (res.error) throw new Error(`conductor.asegurar: ${res.error.message}`);
  return cargarHitos(tenantId, viajeId);
}

export interface ViajeContexto {
  id: string;
  tenantId: string;
  folio: string | null;
  origen: string | null;
  destino: string | null;
  estatus: string;
  operadorId: string;
  operadorNombre: string | null;
  operadorTelefono: string | null;
  /**
   * A37-A5-03: `false` = el operador está dado de baja o tiene una oposición ARCO vigente (`operador.oposicion_automatizada`). Un
   * operador así NO recibe nada proactivo aunque su viaje siga abierto. Ausente (doble de prueba, lectura vieja) = no se sabe → activo.
   */
  operadorAvisable?: boolean;
  /**
   * A39-A5-02 (0800): `false` = el operador NO es voluntario del piloto (o se dio de baja): el agente no le escribe ni le persigue el
   * viaje, lo haya aceptado por importación, por su propia actividad o por la oficina. Ausente (doble de prueba, lectura vieja) = no se sabe.
   */
  operadorVoluntario?: boolean;
  terminalId: string | null;
  unidadId: string | null;
  aceptadoEn: string | null;
  /** 'importacion' = el viaje entró por archivo/TMS y lo acepta el sistema (T-A5-05: el motor no inventa anclas para él). */
  aceptadoOrigen?: string | null;
  citaOrigenEn: string | null;
  citaDestinoEn: string | null;
  etaOrigenEn: string | null;
  etaDestinoEn: string | null;
  /** T-A5-14 (0802): referencia de despacho del TMS, normalizada; con ella el GPS se liga al viaje sin adivinar por unidad + ventana. */
  despachoRef?: string | null;
  /**
   * T-A5-42: el tipo de servicio del viaje (importación / exportación / nacional), si la base lo trae. Hoy `viaje` no tiene esa
   * columna: sin ella es `undefined` y el motor sigue el ciclo actual. Quién lo escribe (TMS, oficina o el chofer) está pendiente de decisión.
   */
  servicio?: Servicio;
  /**
   * T-A5-44: el «Entregar en» del requerimiento (texto). Hoy `viaje` no tiene esa columna (BLOQUEO EXTERNO: qué campo del TMS lo trae):
   * sin ella es `undefined` y el patio esperado cae al `destino`. Quien lo escriba lo hace aquí, sin tocar el resto.
   */
  entregarEn?: string | null;
  /** T-A5-45: el cliente del viaje (`viaje.cliente_id`); con él se elige el umbral de estadía de descarga POR CLIENTE. */
  clienteId?: string | null;
  /** T-A5-49: el sitio (geocerca) ligado al origen y al destino, si el viaje ya tiene uno; con su código se busca la ruta autorizada. */
  origenSitioId?: string | null;
  destinoSitioId?: string | null;
}

export const COLUMNAS_VIAJE_CTX =
  'id, tenant_id, folio, origen, destino, estatus, operador_id, terminal_id, unidad_id, aceptado_en, aceptado_origen, cita_origen_en, cita_destino_en, eta_origen_en, eta_destino_en, despacho_ref, cliente_id, origen_geocerca_id, destino_geocerca_id, operador:operador_id(nombre, telefono, activo, oposicion_automatizada, agente_voluntario)';

export function filaAViajeCtx(f: Fila): ViajeContexto {
  type OpRel = { nombre?: string; telefono?: string; activo?: boolean | null; oposicion_automatizada?: string | null; agente_voluntario?: boolean | null };
  const rel = f.operador as OpRel | OpRel[] | null;
  const op = Array.isArray(rel) ? rel[0] : rel;
  return {
    id: String(f.id),
    tenantId: String(f.tenant_id),
    folio: s(f.folio),
    origen: s(f.origen),
    destino: s(f.destino),
    estatus: String(f.estatus ?? ''),
    operadorId: String(f.operador_id),
    operadorNombre: op?.nombre ?? null,
    operadorTelefono: op?.telefono ?? null,
    operadorAvisable: op ? op.activo !== false && !op.oposicion_automatizada : true,
    // A39-A5-02: fail-closed — solo `true` explícito cuenta como voluntario (una lectura sin la columna no escribe a nadie).
    ...(op ? { operadorVoluntario: op.agente_voluntario === true } : {}),
    terminalId: s(f.terminal_id),
    unidadId: s(f.unidad_id),
    aceptadoEn: s(f.aceptado_en),
    aceptadoOrigen: s(f.aceptado_origen),
    citaOrigenEn: s(f.cita_origen_en),
    citaDestinoEn: s(f.cita_destino_en),
    etaOrigenEn: s(f.eta_origen_en),
    etaDestinoEn: s(f.eta_destino_en),
    despachoRef: s(f.despacho_ref),
    clienteId: s(f.cliente_id),
    origenSitioId: s(f.origen_geocerca_id),
    destinoSitioId: s(f.destino_geocerca_id),
    ...(esServicio(f.servicio) ? { servicio: f.servicio } : {}),
  };
}

/** El viaje SOLO si es de esa flota Y de ese chofer (los botones llegan como texto tecleable). */
export async function viajeDelOperador(tenantId: string, operadorId: string, viajeId: string): Promise<ViajeContexto | null> {
  const res = await acotada(supabaseAdmin()
    .from('viaje').select(COLUMNAS_VIAJE_CTX)
    .eq('id', viajeId).eq('tenant_id', tenantId).eq('operador_id', operadorId)
    .maybeSingle(), 'conductor.viaje_operador');
  const f = exigir(res as never, 'conductor.viaje_operador') as Fila | null;
  return f ? filaAViajeCtx(f) : null;
}

/**
 * T-A5-47: el número de caja del viaje, o `null` si no hay forma segura de saberlo. `viaje` no trae la caja: sale del programa de despacho
 * con la regla que ya usa el Vigía (fila del MISMO cliente y de la MISMA unidad; dos cajas distintas el mismo día = no se adivina).
 * Sin cliente o sin unidad asignada no hay con qué cruzar. Lanza si la base falla (el llamador manda las instrucciones con «por confirmar»).
 * Import perezoso: el Vigía lee el estatus del Conductor, y un import estático haría un ciclo.
 */
export async function leerCajaDelViaje(v: Pick<ViajeContexto, 'id' | 'tenantId' | 'clienteId' | 'unidadId'>): Promise<string | null> {
  if (!v.clienteId || !v.unidadId) return null;
  const { leerDatosUnidad } = await import('../vigia/repo');
  const d = await leerDatosUnidad({ tenantId: v.tenantId, clienteId: v.clienteId, viajeId: v.id, unidadId: v.unidadId });
  return d.caja;
}

export type ResultadoAceptarPorBoton = 'aceptado' | 'ya_aceptado' | 'sin_aviso' | 'no_encontrado' | 'fallo';

/**
 * T-A5-47 (R02/R05): el botón «Acepto el viaje» de la plantilla N01. Escribe `aceptado_en` con `aceptado_origen = 'chofer'` (el valor que
 * la 0800 reserva para «el chofer, por WhatsApp»; el dominio de la columna NO admite 'whatsapp').
 *
 * UN solo UPDATE condicionado a lo que la 0058 exige (`viaje_aceptado_requiere_aviso`: no hay `aceptado_en` sin `avisado_en`), así que
 * la restricción nunca se viola: un botón de un viaje que jamás se avisó no escribe nada y se distingue de «ya estaba aceptado». La hora que
 * vale es la primera (`aceptado_en is null`): aceptar dos veces no la reescribe. Acotado por flota Y por operador (el id viene de un payload
 * que un chofer puede teclear a mano). Nunca lanza.
 */
export async function aceptarPorBoton(tenantId: string, viajeId: string, operadorId: string, ahora: Date = new Date()): Promise<ResultadoAceptarPorBoton> {
  try {
    const { data, error } = await acotada(supabaseAdmin()
      .from('viaje')
      .update({ aceptado_en: ahora.toISOString(), aceptado_origen: 'chofer' })
      .eq('id', viajeId)
      .eq('tenant_id', tenantId)
      .eq('operador_id', operadorId)
      .eq('estatus', 'abierto')
      .is('aceptado_en', null)
      .not('avisado_en', 'is', null)
      .select('id'), 'conductor.aceptar_por_boton');
    if (error) {
      logger.warn('conductor.boton_no_se_marcó_aceptado', { viajeId, err: error.message });
      return 'fallo';
    }
    if ((data ?? []).length > 0) return 'aceptado';

    // Ninguna fila cambió: ¿ya estaba aceptado, nunca se avisó, o no es suyo / ya no está abierto?
    const { data: previo, error: errLectura } = await acotada(supabaseAdmin()
      .from('viaje')
      .select('aceptado_en, avisado_en')
      .eq('id', viajeId).eq('tenant_id', tenantId).eq('operador_id', operadorId)
      .maybeSingle(), 'conductor.aceptar_por_boton_previo');
    if (errLectura) return 'fallo';
    if (!previo) return 'no_encontrado';
    if (previo.aceptado_en) return 'ya_aceptado';
    if (!previo.avisado_en) return 'sin_aviso';
    return 'no_encontrado'; // abierto = falso (cerrado o cancelado)
  } catch (e) {
    logger.warn('conductor.boton_aceptar_falló', { viajeId, err: e instanceof Error ? e.message : String(e) });
    return 'fallo';
  }
}


export async function cargarViajeContexto(tenantId: string, viajeId: string): Promise<ViajeContexto | null> {
  const res = await acotada(supabaseAdmin()
    .from('viaje').select(COLUMNAS_VIAJE_CTX)
    .eq('id', viajeId).eq('tenant_id', tenantId).maybeSingle(), 'conductor.viaje');
  const f = exigir(res as never, 'conductor.viaje') as Fila | null;
  return f ? filaAViajeCtx(f) : null;
}

// ── Bitácora de eventos (feed de /v1) ───────────────────────────────────────

export type EventoHito =
  | 'solicitado' | 'recibido' | 'validado' | 'omitido' | 'escalado' | 'corregido' | 'pospuesto' | 'atendido' | 'contacto'
  | 'validacion' | 'evidencia' | 'captura_manual' | 'alerta_estadia' | 'alerta_llegada_sin_confirmar';

/**
 * Como `registrarEvento`, pero devuelve si quedó guardado (A37-S36-03): quien PERSISTE un estado que luego acusa al chofer («Anotado»)
 * debe mirarlo. SIN datos personales en `detalle`.
 */
export async function registrarEventoConfirmado(
  h: Pick<HitoFila, 'id' | 'tenantId' | 'viajeId' | 'tipo'>, evento: EventoHito, detalle: Record<string, string | number | boolean | null> = {},
): Promise<boolean> {
  try {
    const { error } = await acotada(supabaseAdmin().from('viaje_hito_evento').insert({
      tenant_id: h.tenantId, viaje_id: h.viajeId, viaje_hito_id: h.id, tipo_hito: h.tipo, evento, detalle,
    }), 'conductor.evento');
    if (error) { logger.warn('conductor.evento_no_guardado', { evento, hito: h.id, err: error.message }); return false; }
    return true;
  } catch (e) {
    logger.warn('conductor.evento_no_guardado', { evento, hito: h.id, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/** Best-effort: perder un renglón de bitácora no puede romper el registro del hito. SIN datos personales en `detalle`. */
export async function registrarEvento(
  h: Pick<HitoFila, 'id' | 'tenantId' | 'viajeId' | 'tipo'>, evento: EventoHito, detalle: Record<string, string | number | boolean | null> = {},
): Promise<void> {
  await registrarEventoConfirmado(h, evento, detalle);
}

// ── Escrituras de estado ────────────────────────────────────────────────────

export type ResultadoEscritura = 'ok' | 'carrera' | 'fallo';

export interface DatosRegistro {
  hito: HitoFila;
  fuente: FuenteHito;
  interpretacion: InterpretacionHito;
  confianza: number | null;
  waMessageId: string | null;
  mensajeEn: Date;
  ahora: Date;
  texto: string | null;
  contacto: Contacto | null;
  omitir: HitoFila[];
}

/** Registra el hito (esperado/escalado/omitido → recibido) y marca como omitidos a los anteriores pendientes. */
export async function registrarHito(d: DatosRegistro): Promise<ResultadoEscritura> {
  const admin = supabaseAdmin();
  const { data, error } = await acotada(admin
    .from('viaje_hito')
    .update({
      estado: 'recibido',
      fuente: d.fuente,
      interpretacion: d.interpretacion,
      confianza: d.confianza,
      wa_message_id: d.waMessageId,
      mensaje_en: d.mensajeEn.toISOString(),
      recibido_en: d.ahora.toISOString(),
      texto_chofer: d.texto && !contieneDatoDeSeguridad(d.texto) ? d.texto.slice(0, 240) : null, // T-A5-58: defensa en profundidad
      contacto_nombre: d.contacto?.nombre ?? null,
      contacto_area: d.contacto?.area ?? null,
      sin_contacto: false,
      omitido_motivo: null,
      pospuesto_hasta: null,
      updated_at: d.ahora.toISOString(),
    })
    .eq('id', d.hito.id).eq('tenant_id', d.hito.tenantId)
    .in('estado', ['esperado', 'escalado', 'omitido'])
    .select('id'), 'conductor.registrar');
  if (error) {
    // 23505: ese mensaje de WhatsApp ya registró un hito (reentrega del webhook).
    if ((error as { code?: string }).code === '23505') return 'carrera';
    logger.error('conductor.registrar_fallo', { hito: d.hito.id, err: error.message });
    return 'fallo';
  }
  if (!data || data.length === 0) return 'carrera';

  if (d.omitir.length > 0) {
    const { error: e2 } = await acotada(admin
      .from('viaje_hito')
      .update({ estado: 'omitido', omitido_motivo: `inferido_por_${d.hito.tipo}`, updated_at: d.ahora.toISOString() })
      .in('id', d.omitir.map((h) => h.id)).eq('tenant_id', d.hito.tenantId)
      .in('estado', ['esperado', 'escalado'])
      .select('id'), 'conductor.omitir');
    if (e2) logger.error('conductor.omitir_fallo', { hito: d.hito.id, err: e2.message });
  }
  return 'ok';
}

/** Sella los tres campos de la 0090 (el primero gana). Mantiene vivos la espera en patio y el tablero que ya existen. */
export async function sincronizarLegado(tenantId: string, viajeId: string, sellos: LegadoSello[], cuando: Date): Promise<void> {
  const col: Record<LegadoSello, string> = { llegada: 'llegada_en', descarga: 'descarga_en', regreso: 'regreso_en' };
  for (const sello of sellos) {
    try {
      const { error } = await acotada(supabaseAdmin()
        .from('viaje').update({ [col[sello]]: cuando.toISOString() })
        .eq('id', viajeId).eq('tenant_id', tenantId).is(col[sello], null).select('id'), 'conductor.legado');
      if (error) logger.warn('conductor.legado_fallo', { viaje: viajeId, sello, err: error.message });
    } catch (e) {
      logger.warn('conductor.legado_fallo', { viaje: viajeId, sello, err: e instanceof Error ? e.message : String(e) });
    }
  }
}

export async function guardarContacto(h: HitoFila, contacto: Contacto, ahora: Date): Promise<ResultadoEscritura> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({ contacto_nombre: contacto.nombre, contacto_area: contacto.area, sin_contacto: false, updated_at: ahora.toISOString() })
    .eq('id', h.id).eq('tenant_id', h.tenantId).in('estado', ['recibido', 'validado']).select('id'), 'conductor.contacto');
  if (error) { logger.error('conductor.contacto_fallo', { hito: h.id, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ok' : 'carrera';
}

export async function marcarSinContacto(h: HitoFila, ahora: Date): Promise<ResultadoEscritura> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({ sin_contacto: true, contacto_nombre: null, contacto_area: null, updated_at: ahora.toISOString() })
    .eq('id', h.id).eq('tenant_id', h.tenantId).in('estado', ['recibido', 'validado']).select('id'), 'conductor.sin_contacto');
  if (error) { logger.error('conductor.sin_contacto_fallo', { hito: h.id, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ok' : 'carrera';
}

/**
 * «Voy con retraso» / «sigo cargando»: aplaza el hito y REINICIA su escalera
 * (ciclo + 1: el claim de avisos es por ciclo). Si estaba escalado, vuelve a
 * `esperado`: el chofer contestó.
 */
export async function posponerHito(h: HitoFila, minutos: number, ahora: Date): Promise<ResultadoEscritura> {
  const hasta = new Date(ahora.getTime() + minutos * 60_000);
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({
      estado: 'esperado', pospuesto_hasta: hasta.toISOString(), pospuesto_veces: h.pospuestoVeces + 1,
      ciclo: h.ciclo + 1, recordatorios_enviados: 0, ultimo_aviso_en: null,
      escalado_en: null, escalacion_nivel: 0, escalacion_atendida_en: null, updated_at: ahora.toISOString(),
    })
    .eq('id', h.id).eq('tenant_id', h.tenantId).eq('ciclo', h.ciclo)
    .in('estado', ['esperado', 'escalado']).select('id'), 'conductor.posponer');
  if (error) { logger.error('conductor.posponer_fallo', { hito: h.id, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ok' : 'carrera';
}

/** Retira hitos (recibido u omitido-por-inferencia → esperado). `ciclo + 1`: la escalera empieza de nuevo. */
export async function retirarHitos(hs: HitoFila[], objetivo: TipoHito, ahora: Date, posponerMin: number | null): Promise<ResultadoEscritura> {
  const admin = supabaseAdmin();
  for (const h of hs) {
    const esObjetivo = h.tipo === objetivo;
    const hasta = esObjetivo && posponerMin ? new Date(ahora.getTime() + posponerMin * 60_000).toISOString() : null;
    const { data, error } = await acotada(admin
      .from('viaje_hito')
      .update({
        estado: 'esperado', fuente: null, interpretacion: null, confianza: null, wa_message_id: null, mensaje_en: null,
        recibido_en: null, texto_chofer: null, contacto_nombre: null, contacto_area: null, sin_contacto: false,
        lat: null, lng: null, evidencia_ruta: null, omitido_motivo: null, pospuesto_hasta: hasta,
        solicitado_en: null, recordatorios_enviados: 0, ultimo_aviso_en: null, escalado_en: null, escalacion_nivel: 0,
        escalacion_atendida_en: null, ciclo: h.ciclo + 1, correcciones: esObjetivo ? h.correcciones + 1 : h.correcciones,
        updated_at: ahora.toISOString(),
      })
      .eq('id', h.id).eq('tenant_id', h.tenantId).eq('ciclo', h.ciclo)
      .in('estado', ['recibido', 'omitido']).select('id'), 'conductor.retirar');
    if (error) { logger.error('conductor.retirar_fallo', { hito: h.id, err: error.message }); return 'fallo'; }
    if (!data || data.length === 0) return 'carrera';
  }
  return 'ok';
}

/** Pasa un hito recibido a `validado` (oficina, GPS o sistema). Idempotente: validar lo validado no lo mueve. */
export async function validarHito(h: HitoFila, por: 'oficina' | 'gps' | 'sistema', ahora: Date): Promise<ResultadoEscritura> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({ estado: 'validado', validado_en: ahora.toISOString(), validado_por: por, updated_at: ahora.toISOString() })
    .eq('id', h.id).eq('tenant_id', h.tenantId).eq('estado', 'recibido').select('id'), 'conductor.validar');
  if (error) { logger.error('conductor.validar_fallo', { hito: h.id, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ok' : 'carrera';
}

/**
 * Un pin de ubicación se ADJUNTA como evidencia al hito que el chofer acaba de
 * registrar (≤ `ventanaMin` min, sin coordenadas). Un pin NO registra ningún
 * hito por sí solo: el chofer comparte su posición cuando pasa algo, no solo al
 * llegar.
 */
export async function adjuntarUbicacion(
  tenantId: string, viajeId: string, lat: number, lng: number, ahora: Date, ventanaMin = 30,
): Promise<HitoFila | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const desde = new Date(ahora.getTime() - ventanaMin * 60_000).toISOString();
  const res = await acotada(supabaseAdmin()
    .from('viaje_hito').select(COLUMNAS_HITO)
    .eq('tenant_id', tenantId).eq('viaje_id', viajeId).eq('estado', 'recibido').is('lat', null)
    .gte('recibido_en', desde).order('recibido_en', { ascending: false }).order('id').limit(1), 'conductor.ubicacion_busca');
  const filas = (exigir(res as never, 'conductor.ubicacion_busca') ?? []) as unknown as Fila[];
  if (filas.length === 0) return null;
  const h = filaAHito(filas[0]);
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito').update({ lat, lng, updated_at: ahora.toISOString() })
    .eq('id', h.id).eq('tenant_id', tenantId).is('lat', null).select('id'), 'conductor.ubicacion');
  if (error) { logger.warn('conductor.ubicacion_fallo', { hito: h.id, err: error.message }); return null; }
  return data && data.length > 0 ? { ...h, lat, lng } : null;
}

/**
 * T-A5-40: las evidencias de sello vigentes (no purgadas) de un viaje de ESTA flota, de las últimas `horas` h. Lectura: una base caída
 * lanza (no es «no hay foto»). Solo tipo y hora: la ruta y la huella no salen de aquí.
 */
export async function leerEvidenciasSelloViaje(
  tenantId: string, viajeId: string, ahora: Date, horas = 12,
): Promise<Array<{ tipo: 'sello'; creadaEn: string }>> {
  const desde = new Date(ahora.getTime() - horas * 3_600_000).toISOString();
  const res = await acotada(supabaseAdmin()
    .from('viaje_hito_evidencia').select('tipo, created_at')
    .eq('tenant_id', tenantId).eq('viaje_id', viajeId).eq('tipo', 'sello').is('purgada_en', null)
    .gte('created_at', desde).order('created_at', { ascending: false }).limit(20), 'conductor.evidencia_sello');
  const filas = (exigir(res as never, 'conductor.evidencia_sello') ?? []) as unknown as Fila[];
  return filas.map((f) => ({ tipo: 'sello' as const, creadaEn: String(f.created_at) }));
}

/** Marca que el jefe/patio atendió la escalación de estos hitos (botón «Ya lo atiendo»). */
export async function marcarEscalacionAtendida(tenantId: string, viajeId: string, ahora: Date): Promise<HitoFila[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({ escalacion_atendida_en: ahora.toISOString(), updated_at: ahora.toISOString() })
    .eq('tenant_id', tenantId).eq('viaje_id', viajeId).eq('estado', 'escalado').is('escalacion_atendida_en', null)
    .select(COLUMNAS_HITO), 'conductor.atendida');
  if (error) { logger.error('conductor.atendida_fallo', { viaje: viajeId, err: error.message }); return []; }
  return ((data ?? []) as unknown as Fila[]).map(filaAHito);
}


// ═══════════════════════════════════════════════════════════════════════════
// TODO EL ACCESO A DATOS DEL MÓDULO, EN ESTE ARCHIVO.
//
// Config, contactos de tráfico, la cola de avisos con su claim, la siembra, la
// lectura de /v1 y el mantenimiento de privacidad viven aquí (y no repartidos en
// un archivo por tabla) por la misma razón que `liquidacion_externa/repo.ts`: la
// frontera de datos cuenta ARCHIVOS con `.from(`/`.rpc(` fuera de repo.ts, y un
// módulo no tiene por qué costar siete.
// ═══════════════════════════════════════════════════════════════════════════

/** 0801: un umbral numérico de la fila, o su valor de partida si la columna no existe (base sin migrar). */
const umbralOPartida = (v: unknown, partida: number): number => (v === undefined || v === null ? partida : Number(v));

/** La config de una flota. Sin fila = defaults. LANZA si la base no contesta: «no pude leer» no es «defaults». */
export async function leerConfigConductor(tenantId: string): Promise<ConfigConductor> {
  const [res, zonaCruda, perfil] = await Promise.all([
    acotada(supabaseAdmin()
      .from('agente_conductor_config').select('*').eq('tenant_id', tenantId).maybeSingle(), 'conductor.config'),
    getZonaHorariaTenant(tenantId),
    // CT-A345-29: ante un bache de lectura del perfil sin valor previo (instancia fria) se FALLA CERRADO ('restringir' = cinco_agentes): la
    // compuerta de movimiento encendida solo exige unidad detenida; asumir «sin perfil» la apagaba y dejaba escribir con la unidad en marcha.
    // Import dinamico (como en leerDatosPreflight): perfil_tenant arrastra next/navigation y este repo lo importa por cadena el script
    // Node de verificar-local.mjs (sin Next), que no resuelve ese especificador.
    import('@/lib/auth/perfil_tenant').then((m) => m.perfilDeTenant(tenantId, Date.now(), 'restringir')),
  ]);
  const perfilEfectivo = perfil === 'cinco_agentes' ? 'cinco_agentes' : null;
  const defaultsDelPerfil = (): ConfigConductor => configPorOmisionDePerfil(perfilEfectivo);
  const f = exigir(res as never, 'conductor.config') as Fila | null;
  // La zona es de la flota (tenant.zona_horaria), no de esta tabla. Inválida o ausente → la de México, con aviso (no truena el cron).
  const zonaHoraria = zonaOCdmx(zonaCruda);
  if (zonaCruda !== null && zonaCruda !== zonaHoraria) {
    logger.warn('conductor.zona_invalida', { tenant: tenantId, zona: String(zonaCruda).slice(0, 60) });
  }
  if (!f) return aplicarPisoDePerfil({ ...defaultsDelPerfil(), agenteChoferHabilitado: false, zonaHoraria }, perfilEfectivo);
  const v = validarConfigConductor({
    activo: f.activo as boolean,
    solicitudesMin: f.solicitudes_min as number[],
    escalarTrasMin: Number(f.escalar_tras_min),
    segundoNivelMin: Number(f.segundo_nivel_min),
    horaInicio: Number(f.hora_inicio),
    horaFin: Number(f.hora_fin),
    diasSemana: f.dias_semana as number[],
    topeDiarioChofer: Number(f.tope_diario_chofer),
    anticipoCitaMin: Number(f.anticipo_cita_min),
    esperaSinCitaMin: Number(f.espera_sin_cita_min),
    esperaCargaMin: Number(f.espera_carga_min),
    trayectoSinEtaMin: Number(f.trayecto_sin_eta_min),
    esperaDescargaMin: Number(f.espera_descarga_min),
    regresoMin: Number(f.regreso_min),
    posponerMin: Number(f.posponer_min),
    ventanaCorreccionMin: Number(f.ventana_correccion_min),
    usarLlm: f.usar_llm as boolean,
    avisarOficinaLlegada: f.avisar_oficina_llegada as boolean,
    avisarOficinaSalida: f.avisar_oficina_salida as boolean,
    confirmarAlChofer: f.confirmar_al_chofer as boolean,
    validarUbicacion: f.validar_ubicacion as boolean,
    toleranciaUbicacionM: Number(f.tolerancia_ubicacion_m),
    ventanaUbicacionMin: Number(f.ventana_ubicacion_min),
    pedirUbicacion: f.pedir_ubicacion as boolean,
    estadiaAlertaCargaMin: n(f.estadia_alerta_carga_min),
    estadiaAlertaDescargaMin: n(f.estadia_alerta_descarga_min),
    pedirFotoEvidencia: f.pedir_foto_evidencia as boolean,
    fotoRegistraHito: f.foto_registra_hito !== false,
    // 0604: la base sin migrar no trae las columnas; el aviso queda apagado y el margen en su valor de partida.
    avisarLlegadaSinConfirmar: f.avisar_llegada_sin_confirmar === true,
    margenAcercamientoM: f.margen_acercamiento_m === undefined || f.margen_acercamiento_m === null ? CONFIG_CONDUCTOR_DEFAULT.margenAcercamientoM : Number(f.margen_acercamiento_m),
    // 0635: la base sin migrar no trae las columnas; la detección sigue en su valor de partida (encendida) y la señal de vida apagada.
    detectarHitosGps: f.detectar_hitos_gps !== false,
    avisarSenalVida: f.avisar_senal_vida === true,
    // 0801: la base sin migrar no trae las columnas; cada una cae en su valor de partida (el comportamiento de siempre).
    perfilSeguimiento: (f.perfil_seguimiento ?? CONFIG_CONDUCTOR_DEFAULT.perfilSeguimiento) as ConfigConductor['perfilSeguimiento'],
    gpsObsoletoMin: umbralOPartida(f.gps_obsoleto_min, CONFIG_CONDUCTOR_DEFAULT.gpsObsoletoMin),
    detenidoMin: umbralOPartida(f.detenido_min, CONFIG_CONDUCTOR_DEFAULT.detenidoMin),
    segundoAvisoMin: umbralOPartida(f.segundo_aviso_min, CONFIG_CONDUCTOR_DEFAULT.segundoAvisoMin),
    escalarSenalMin: umbralOPartida(f.escalar_senal_min, CONFIG_CONDUCTOR_DEFAULT.escalarSenalMin),
    silencioRespuestaMin: umbralOPartida(f.silencio_respuesta_min, CONFIG_CONDUCTOR_DEFAULT.silencioRespuestaMin),
    // T-A5-37: umbral corto de detención y cadencia de poleo. Sin columna todavía (necesita un slot de migración que la ficha no trae):
    // la lectura es tolerante, así que una base con `detenido_aviso_min` / `poleo_min` / `poleo_por_clave_min` ya los usa y una sin ellas
    // cae en los defaults (15 / sin poleo = regla de T-A5-36).
    detenidoAvisoMin: umbralOPartida(f.detenido_aviso_min, CONFIG_CONDUCTOR_DEFAULT.detenidoAvisoMin ?? 15),
    poleoMin: f.poleo_min === undefined || f.poleo_min === null ? undefined : Number(f.poleo_min),
    poleoPorClaveMin: f.poleo_por_clave_min !== null && typeof f.poleo_por_clave_min === 'object' && !Array.isArray(f.poleo_por_clave_min)
      ? f.poleo_por_clave_min as Record<string, number> : undefined,
    // T-A5-64: la cohorte del piloto. Sin columna todavia (pide slot A5 0820-0829, ver preguntas-javier.md): la lectura es tolerante, asi que
    // una base con `cohorte_piloto` ya la usa y una sin ella (o con un valor fuera del catalogo) queda en «sin cohorte definida».
    ...(typeof f.cohorte_piloto === 'string' && (COHORTES_PILOTO as readonly string[]).includes(f.cohorte_piloto) ? { cohortePiloto: f.cohorte_piloto as CohortePiloto } : {}),
    // 0870 (A37-P-08): la compuerta «unidad detenida» se lee de la flota. La base sin migrar no trae las columnas → apagada y en sus
    // valores de partida (fail-closed: el comportamiento de siempre).
    // CT-A345-29: bajo `cinco_agentes` rige ENCENDIDA aunque la columna (NOT NULL default false) diga false o falte: no hay forma de
    // distinguir «nunca se tocó» de «la apagaron», y el requisito del cliente (no escribir con la unidad en marcha) no es opcional.
    compuertaMovimientoActiva: perfil === 'cinco_agentes' || f.compuerta_movimiento_activa === true,
    detenidaMetros: f.detenida_metros === undefined || f.detenida_metros === null ? CONFIG_CONDUCTOR_DEFAULT.detenidaMetros : Number(f.detenida_metros),
    detenidaVentanaMin: f.detenida_ventana_min === undefined || f.detenida_ventana_min === null ? CONFIG_CONDUCTOR_DEFAULT.detenidaVentanaMin : Number(f.detenida_ventana_min),
    sinGpsPermite: f.sin_gps_permite === true,
    // 0927 (A39-A5-06): las perillas de la fase 2 y la calibración. La base sin migrar no trae las columnas → cada una cae en su valor de partida.
    exigirSelloInicio: f.exigir_sello_inicio === true,
    patioEntregaActivo: f.patio_entrega_activo === true,
    patioQueManda: f.patio_que_manda === 'destino' ? 'destino' : 'entregar_en',
    estadiaDescargaInteractiva: f.estadia_descarga_interactiva === true,
    estadiaDescargaMinPorCliente: f.estadia_descarga_min_por_cliente !== null && typeof f.estadia_descarga_min_por_cliente === 'object' && !Array.isArray(f.estadia_descarga_min_por_cliente)
      ? f.estadia_descarga_min_por_cliente as Record<string, number> : {},
    estadiaDescargaSinRespuestaMin: umbralOPartida(f.estadia_descarga_sin_respuesta_min, CONFIG_CONDUCTOR_DEFAULT.estadiaDescargaSinRespuestaMin ?? 30),
    reporteLlegadaActivo: f.reporte_llegada_activo === true,
    constanciaReportesActiva: f.constancia_reportes_activa === true,
    resultadoDescargaActivo: f.resultado_descarga_activo === true,
    pedirDocumentosCierreActivo: f.pedir_documentos_cierre_activo === true,
    asignacionBotonesActiva: f.asignacion_botones_activa === true,
    gastosEtcActiva: f.gastos_etc_activa === true,
    deteccionParadaActiva: f.deteccion_parada_activa === true,
    ...(f.detencion_escala_sin_respuesta_min === undefined || f.detencion_escala_sin_respuesta_min === null ? {} : { detencionEscalaSinRespuestaMin: Number(f.detencion_escala_sin_respuesta_min) }),
    mostrarEstadosFrontera: f.mostrar_estados_frontera === true,
    aplicarSalidaDelTms: f.aplicar_salida_del_tms === true,
    lineaBaseLlamadasPorViaje: f.linea_base_llamadas_por_viaje === undefined || f.linea_base_llamadas_por_viaje === null ? null : Number(f.linea_base_llamadas_por_viaje),
    lineaBaseRegistradaEn: typeof f.linea_base_registrada_en === 'string' ? f.linea_base_registrada_en.slice(0, 10) : null,
    zonaHoraria,
  });
  if ('error' in v) {
    // La base tiene CHECKs equivalentes; llegar aquí es una fila corrupta. Se grita y se opera
    // con defaults, pero un `activo = false` explícito se respeta: encender por error un agente
    // que manda WhatsApp es peor que operar con la escalera de siempre.
    logger.error('conductor.config_invalida', { tenant: tenantId, err: v.error });
    return aplicarPisoDePerfil({ ...defaultsDelPerfil(), activo: f.activo !== false, agenteChoferHabilitado: false, zonaHoraria }, perfilEfectivo);
  }
  // 0859: el interruptor explícito del Agente 5. La base sin migrar no trae la columna → undefined → apagado.
  return aplicarPisoDePerfil({ ...v.ok, agenteChoferHabilitado: f.agente_chofer_habilitado === true }, perfilEfectivo);
}

/**
 * 0859: la compuerta EN BASE (`conductor_agente_chofer_habilitado`): ¿esta flota tiene al Agente 5 habilitado para escribirle a un chofer?
 * FALLA CERRADO: cualquier error (migración sin aplicar, función ausente, base caída) o un valor que no sea `true` = no habilitado.
 * Nunca lanza.
 */
export async function leerAgenteChoferHabilitado(tenantId: string): Promise<{ habilitado: boolean; razon: 'habilitado' | 'apagado' | 'compuerta_ilegible' }> {
  try {
    const res = await acotada(supabaseAdmin().rpc('conductor_agente_chofer_habilitado', { p_tenant: tenantId }), 'conductor.agente_chofer_habilitado');
    if (res.error) return { habilitado: false, razon: 'compuerta_ilegible' };
    return res.data === true ? { habilitado: true, razon: 'habilitado' } : { habilitado: false, razon: 'apagado' };
  } catch {
    return { habilitado: false, razon: 'compuerta_ilegible' };
  }
}

export async function cargarContactosTrafico(tenantId: string): Promise<ContactoTrafico[]> {
  const res = await acotada(supabaseAdmin()
    .from('conductor_contacto_trafico')
    .select('nombre, telefono, nivel, terminal_id')
    .eq('tenant_id', tenantId).eq('activo', true).order('created_at', { ascending: true }).order('id').limit(200), 'conductor.contactos');
  const filas = (exigir(res as never, 'conductor.contactos') ?? []) as unknown as Fila[];
  return filas.map((f) => ({
    nombre: String(f.nombre), telefono: String(f.telefono), nivel: Number(f.nivel) === 2 ? 2 : 1,
    terminalId: typeof f.terminal_id === 'string' ? f.terminal_id : null,
  }));
}

/** La última posición de la unidad en las últimas 12 h, o `null`. */
export async function ultimaPosicionUnidad(
  tenantId: string, unidadId: string, ahora: Date,
): Promise<{ lat: number; lng: number; medidaEn: string } | null> {
  const desde = new Date(ahora.getTime() - 12 * 3_600_000).toISOString();
  const res = await acotada(supabaseAdmin()
    .from('posicion').select('lat, lng, medida_en')
    .eq('tenant_id', tenantId).eq('unidad_id', unidadId).gte('medida_en', desde)
    .order('medida_en', { ascending: false }).order('id').limit(1), 'conductor.ubicacion_unidad');
  const f = ((exigir(res as never, 'conductor.ubicacion_unidad') ?? []) as unknown as Array<{ lat: number; lng: number; medida_en: string }>)[0];
  return f ? { lat: f.lat, lng: f.lng, medidaEn: f.medida_en } : null;
}

// ── La cola del cron ────────────────────────────────────────────────────────

export interface LlaveAviso {
  tenantId: string;
  hitoId: string;
  ciclo: number;
  clase: AvisoReclamado['clase'];
  nivel: number;
}

/** El CLAIM: insertar. `perdido` = otro corredor ya lo reclamó (ON CONFLICT DO NOTHING devuelve 0 filas). */
export async function reclamarAviso(a: LlaveAviso & { viajeId: string; operadorId: string | null }): Promise<'ganado' | 'perdido' | 'fallo'> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito_aviso')
    .upsert({
      tenant_id: a.tenantId, viaje_id: a.viajeId, viaje_hito_id: a.hitoId, operador_id: a.operadorId,
      ciclo: a.ciclo, clase: a.clase, nivel: a.nivel,
    }, { onConflict: 'viaje_hito_id,ciclo,clase,nivel', ignoreDuplicates: true })
    .select('id'), 'conductor.reclamar');
  if (error) { logger.error('conductor.reclamar_fallo', { hito: a.hitoId, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ganado' : 'perdido';
}

export async function cerrarAvisoReclamado(
  a: LlaveAviso, c: { ok: boolean; canal: 'texto' | 'botones' | 'plantilla' | 'ninguno'; motivo: string | null; ult4: string | null },
): Promise<void> {
  const { error } = await acotada(supabaseAdmin()
    .from('viaje_hito_aviso')
    .update({ ok: c.ok, canal: c.canal, motivo: c.motivo, destinatario_ult4: c.ult4 })
    .eq('viaje_hito_id', a.hitoId).eq('ciclo', a.ciclo).eq('clase', a.clase).eq('nivel', a.nivel).eq('tenant_id', a.tenantId), 'conductor.cerrar_aviso');
  if (error) logger.warn('conductor.cerrar_aviso_fallo', { hito: a.hitoId, err: error.message });
}

/** Suelta un claim que NO llegó a mandarse (solo si sigue sin resultado: `ok IS NULL`). */
export async function liberarAvisoReclamado(a: LlaveAviso): Promise<void> {
  const { error } = await acotada(supabaseAdmin()
    .from('viaje_hito_aviso').delete()
    .eq('viaje_hito_id', a.hitoId).eq('ciclo', a.ciclo).eq('clase', a.clase).eq('nivel', a.nivel).eq('tenant_id', a.tenantId).is('ok', null), 'conductor.liberar_aviso');
  if (error) logger.error('conductor.claim_no_liberado', { hito: a.hitoId, err: error.message });
}

/** Tras mandarle al chofer: sube el contador y fija la hora del primer aviso. */
export async function anotarAvisoAlChofer(h: HitoFila, ahora: Date): Promise<void> {
  const { error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({
      recordatorios_enviados: Math.min(h.recordatoriosEnviados + 1, 30),
      ultimo_aviso_en: ahora.toISOString(),
      solicitado_en: h.solicitadoEn ?? ahora.toISOString(),
      updated_at: ahora.toISOString(),
    })
    .eq('id', h.id).eq('tenant_id', h.tenantId).eq('ciclo', h.ciclo).in('estado', ['esperado', 'escalado']), 'conductor.anotar_aviso');
  if (error) logger.warn('conductor.anotar_aviso_fallo', { hito: h.id, err: error.message });
}

export async function marcarHitoEscalado(h: HitoFila, nivel: 1 | 2, ahora: Date): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje_hito')
    .update({
      estado: 'escalado', escalado_en: h.escaladoEn ?? ahora.toISOString(),
      escalacion_nivel: Math.max(h.escalacionNivel, nivel), updated_at: ahora.toISOString(),
    })
    .eq('id', h.id).eq('tenant_id', h.tenantId).eq('ciclo', h.ciclo).in('estado', ['esperado', 'escalado']).select('id'), 'conductor.marcar_escalado');
  if (error) { logger.error('conductor.marcar_escalado_fallo', { hito: h.id, err: error.message }); return false; }
  return Boolean(data && data.length > 0);
}

/** Retención de privacidad: anonimiza el dato personal viejo, purga la bitácora y desliga/encola la evidencia fotográfica vieja. Devuelve filas por función. */
export async function correrMantenimientoConductor(): Promise<Record<string, number | string>> {
  const salida: Record<string, number | string> = {};
  for (const rpc of ['anonimizar_conductor_hitos', 'purgar_conductor_auditoria', 'purgar_conductor_evidencia'] as const) {
    const { data, error } = await acotada(supabaseAdmin().rpc(rpc), `conductor.${rpc}`);
    if (error) {
      logger.error('conductor.mantenimiento_fallo', { rpc, err: error.message });
      salida[rpc] = `error: ${error.message}`;
    } else {
      salida[rpc] = Number(data ?? 0);
    }
  }
  // T-A5-66 (0820): la retención de los huérfanos (30 días). Una base sin la 0820 no tiene la función: no es un fallo, no hay nada que purgar.
  const huerfanos = await acotada(supabaseAdmin().rpc('purgar_eventos_geocerca_huerfanos', { p_dias: 30 }), 'conductor.purgar_eventos_geocerca_huerfanos');
  if (!huerfanos.error) salida.purgar_eventos_geocerca_huerfanos = Number(huerfanos.data ?? 0);
  else if (faltaEsquema(huerfanos.error, /purgar_eventos_geocerca_huerfanos/i) || (huerfanos.error as { code?: string }).code === 'PGRST202') salida.purgar_eventos_geocerca_huerfanos = 0;
  else {
    logger.error('conductor.mantenimiento_fallo', { rpc: 'purgar_eventos_geocerca_huerfanos', err: huerfanos.error.message });
    salida.purgar_eventos_geocerca_huerfanos = `error: ${huerfanos.error.message}`;
  }
  return salida;
}

// ── La lectura para /v1 y la escritura de citas ─────────────────────────────

export async function leerHitos(
  tenantId: string, f: FiltrosHitos, limite: number, desplazamiento: number,
): Promise<{ filas: HitoApi[]; hayMas: boolean }> {
  let viajeIds: string[] | null = f.viajeId ? [f.viajeId] : null;
  if (f.folio) {
    const r = await acotada(supabaseAdmin().from('viaje').select('id').eq('tenant_id', tenantId).eq('folio', f.folio).order('id').limit(50), 'v1.hitos_folio');
    viajeIds = ((exigir(r as never, 'v1.hitos_folio') ?? []) as unknown as Fila[]).map((x) => String(x.id));
    if (f.viajeId) viajeIds = viajeIds.filter((id) => id === f.viajeId);
    if (viajeIds.length === 0) return { filas: [], hayMas: false };
  }

  // SIEMPRE acotado por tenant: el filtro de viaje es adicional, nunca sustituto.
  let q = supabaseAdmin().from('viaje_hito').select(COLUMNAS_HITO).eq('tenant_id', tenantId);
  if (viajeIds) q = q.in('viaje_id', viajeIds);
  if (f.estado) q = q.eq('estado', f.estado);
  if (f.tipo) q = q.eq('tipo', f.tipo);
  if (f.desde) q = q.gte('updated_at', f.desde);
  // Una fila de más: `hayMas` es un hecho medido. El desempate por id evita saltar/repetir filas.
  q = q.order('updated_at', { ascending: false }).order('id', { ascending: false }).range(desplazamiento, desplazamiento + limite);
  const res = await acotada(q, 'v1.hitos');
  const filas = ((exigir(res as never, 'v1.hitos') ?? []) as unknown as Fila[]).map(filaAHito);
  const hayMas = filas.length > limite;
  const pagina = filas.slice(0, limite);

  const folios = new Map<string, string | null>();
  const ids = [...new Set(pagina.map((h) => h.viajeId))];
  if (ids.length > 0) {
    const rv = await acotada(supabaseAdmin().from('viaje').select('id, folio').eq('tenant_id', tenantId).in('id', ids), 'v1.hitos_folios');
    for (const v of (exigir(rv as never, 'v1.hitos_folios') ?? []) as unknown as Fila[]) {
      folios.set(String(v.id), typeof v.folio === 'string' && v.folio ? v.folio : null);
    }
  }
  return { filas: pagina.map((h) => aHitoApi(h, folios.get(h.viajeId) ?? null)), hayMas };
}

/**
 * El feed incremental: eventos con id > `despuesDeId`, del más viejo al más nuevo.
 * A37-S11-03: solo los 9 eventos del contrato y con `detalle` de lista blanca; los renglones internos de la bitácora no salen.
 * `ultimoIdLeido` es el cursor REAL (incluye lo omitido por no ser del contrato) para que el integrador no vuelva a leerlo.
 */
export async function leerEventos(tenantId: string, despuesDeId: number, limite: number): Promise<{ filas: EventoApi[]; hayMas: boolean; ultimoIdLeido: number | null }> {
  const res = await acotada(supabaseAdmin()
    .from('viaje_hito_evento')
    .select('id, viaje_id, viaje_hito_id, tipo_hito, evento, detalle, created_at')
    .eq('tenant_id', tenantId).in('evento', [...EVENTOS_FEED]).gt('id', despuesDeId).order('id', { ascending: true }).limit(limite + 1), 'v1.hitos_eventos');
  const filas = ((exigir(res as never, 'v1.hitos_eventos') ?? []) as unknown as Fila[]);
  const hayMas = filas.length > limite;
  const leidas = filas.slice(0, limite);
  const publicas: EventoApi[] = [];
  for (const f of leidas) {
    const detalle = detalleDeFeed(String(f.evento), f.detalle);
    if (detalle === null) continue;
    publicas.push({
      id: Number(f.id), viajeId: String(f.viaje_id), hitoId: String(f.viaje_hito_id), tipoHito: f.tipo_hito as TipoHito,
      evento: String(f.evento), detalle, creadoEn: String(f.created_at),
    });
  }
  return { hayMas, filas: publicas, ultimoIdLeido: leidas.length > 0 ? Number(leidas[leidas.length - 1].id) : null };
}

/** T-A5-44: un renglón de la bitácora del patio de entrega (`validacion` o `atendido` con `detalle.clase = 'patio_entrega'`). */
export interface EventoPatioFila {
  id: number;
  viajeId: string;
  hitoId: string;
  evento: 'validacion' | 'atendido';
  detalle: Record<string, unknown>;
  creadoEn: string;
}


/**
 * A37-S36-01: lee por `viaje_id` SIN mandar todos los ids en una sola URL (~200 UUID, 7.5 KB, es el techo del proxy: con más, la lectura
 * entera rebotaba y el módulo que la usaba dejaba de funcionar para esa flota sin alerta) y SIN el techo silencioso de `max_rows`
 * (la ventana `limit(2000)` ascendente descartaba los eventos MÁS NUEVOS al crecer la bitácora). Tandas de `IDS_POR_TANDA` y, dentro de
 * cada una, cursor por `id` hasta agotarla. El resultado vuelve ordenado por `id` ascendente (del más viejo al más nuevo). Lanza si la base falla.
 */
async function leerPorViajeIds<K extends string | number>(
  viajeIds: string[], pagina: (tanda: string[], despuesDe: K | null) => PromiseLike<RespuestaPg<Fila[]>>, comoLlave: (f: Fila) => K, consulta: string,
): Promise<Fila[]> {
  const todas: Fila[] = [];
  for (let i = 0; i < viajeIds.length; i += IDS_POR_TANDA) {
    const tanda = viajeIds.slice(i, i + IDS_POR_TANDA);
    todas.push(...await traerTodoPorLlave<Fila, K>((d) => pagina(tanda, d), comoLlave, consulta));
  }
  return todas.sort((a, b) => (comoLlave(a) < comoLlave(b) ? -1 : comoLlave(a) > comoLlave(b) ? 1 : 0));
}

/** T-A5-44: la bitácora del patio de entrega de esos viajes DE ESA FLOTA, del más viejo al más nuevo. Lanza si la base falla. */
export async function leerEventosPatio(tenantId: string, viajeIds: string[]): Promise<EventoPatioFila[]> {
  if (viajeIds.length === 0) return [];
  const filas = await leerPorViajeIds<number>(viajeIds, (tanda, despues) => acotada(supabaseAdmin().from('viaje_hito_evento')
    .select('id, viaje_id, viaje_hito_id, evento, detalle, created_at')
    .eq('tenant_id', tenantId).in('viaje_id', tanda).in('evento', ['validacion', 'atendido']).gt('id', despues ?? 0)
    .eq('detalle->>clase', 'patio_entrega').order('id', { ascending: true }).limit(1000), 'conductor.patio_eventos') as never, (f) => Number(f.id), 'conductor.patio_eventos');
  return filas.map((f) => ({
    id: Number(f.id), viajeId: String(f.viaje_id), hitoId: String(f.viaje_hito_id), evento: f.evento === 'atendido' ? 'atendido' as const : 'validacion' as const,
    detalle: (f.detalle ?? {}) as Record<string, unknown>, creadoEn: String(f.created_at),
  }));
}

// ── La respuesta de gastos/ETC (1043, `viaje_gastos_respuesta`) ─────────────

const TABLA_GASTOS = /viaje_gastos_respuesta|responder_gastos_viaje/i;
/** La base todavía no tiene la 1043 (tabla o función). */
const sin1043 = (e: { code?: string | null; message?: string | null } | null | undefined): boolean =>
  faltaEsquema(e, TABLA_GASTOS) || (!!e && (e.code === 'PGRST202' || e.code === '42883') && TABLA_GASTOS.test(e.message ?? ''));

/** Guarda la primera respuesta del viaje. La base comprueba flota, viaje y operador. `sin_almacen` = base sin la 1043. */
export async function guardarRespuestaGastos(
  tenantId: string, viajeId: string, operadorId: string, respuesta: 'si' | 'no', ahora: Date,
): Promise<'guardado' | 'ya_respondio' | 'no_encontrado' | 'sin_almacen' | 'fallo'> {
  const { data, error } = await acotada(supabaseAdmin().rpc('responder_gastos_viaje', {
    p_tenant: tenantId, p_viaje: viajeId, p_operador: operadorId, p_respuesta: respuesta, p_ahora: ahora.toISOString(),
  }), 'conductor.gastos_guardar');
  if (error) {
    if (sin1043(error)) return 'sin_almacen';
    logger.error('conductor.gastos_guardar_fallo', { viaje: viajeId, err: error.message });
    return 'fallo';
  }
  return data === 'guardado' || data === 'ya_respondio' || data === 'no_encontrado' ? data : 'fallo';
}

/** Reclama el aviso a la oficina: UNA vez por viaje, solo si pidió gastos y nadie lo ha atendido. */
export async function reclamarAvisoGastos(tenantId: string, viajeId: string, ahora: Date): Promise<'ganado' | 'perdido' | 'fallo'> {
  const { data, error } = await acotada(supabaseAdmin().from('viaje_gastos_respuesta').update({ aviso_reclamado_en: ahora.toISOString() })
    .eq('viaje_id', viajeId).eq('tenant_id', tenantId).eq('respuesta', 'si').is('aviso_reclamado_en', null).is('atendido_en', null).select('viaje_id'), 'conductor.gastos_reclamar');
  if (error) { logger.error('conductor.gastos_reclamar_fallo', { viaje: viajeId, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ganado' : 'perdido';
}

/** Deja en la fila si el aviso salió y, si no, por qué. */
export async function cerrarAvisoGastos(tenantId: string, viajeId: string, c: { ok: boolean; motivo: string | null }): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('viaje_gastos_respuesta').update({ aviso_ok: c.ok, aviso_motivo: c.motivo ? c.motivo.slice(0, 200) : null })
    .eq('viaje_id', viajeId).eq('tenant_id', tenantId).not('aviso_reclamado_en', 'is', null), 'conductor.gastos_cerrar_aviso');
  if (error) logger.warn('conductor.gastos_cerrar_aviso_fallo', { viaje: viajeId, err: error.message });
}

export interface GastosPendiente {
  viajeId: string;
  /** Cuándo lo pidió el chofer (ISO). */
  desde: string;
  /** `true` = el aviso a la oficina salió; `false` = no se pudo; `null` = sin resultado todavía. */
  avisoOk: boolean | null;
}

/** Los viajes de esa lista cuyo chofer pidió gastos y nadie ha atendido. Lanza si la base falla; sin la 1043, ninguno (nadie pudo responder). */
export async function leerGastosPendientes(tenantId: string, viajeIds: string[]): Promise<GastosPendiente[]> {
  if (viajeIds.length === 0) return [];
  const filas = await leerPorViajeIds<string>(viajeIds, async (tanda, despues) => {
    let q = supabaseAdmin().from('viaje_gastos_respuesta').select('viaje_id, respondido_en, aviso_ok')
      .eq('tenant_id', tenantId).in('viaje_id', tanda).eq('respuesta', 'si').is('atendido_en', null);
    if (despues) q = q.gt('viaje_id', despues);
    const r = await acotada(q.order('viaje_id', { ascending: true }).limit(1000), 'conductor.gastos_pendientes');
    return (r.error && sin1043(r.error) ? { data: [], error: null } : r) as never;
  }, (f) => String(f.viaje_id), 'conductor.gastos_pendientes');
  return filas.map((f) => ({ viajeId: String(f.viaje_id), desde: String(f.respondido_en), avisoOk: typeof f.aviso_ok === 'boolean' ? f.aviso_ok : null }));
}

/** T-A5-46: la bitácora del resultado de la descarga de esos viajes DE ESA FLOTA (mismo formato que la del patio), del más viejo al más nuevo. Lanza si la base falla. */
export async function leerEventosResultadoDescarga(tenantId: string, viajeIds: string[]): Promise<EventoPatioFila[]> {
  if (viajeIds.length === 0) return [];
  const filas = await leerPorViajeIds<number>(viajeIds, (tanda, despues) => acotada(supabaseAdmin().from('viaje_hito_evento')
    .select('id, viaje_id, viaje_hito_id, evento, detalle, created_at')
    .eq('tenant_id', tenantId).in('viaje_id', tanda).eq('evento', 'validacion').gt('id', despues ?? 0)
    .eq('detalle->>clase', 'resultado_descarga').order('id', { ascending: true }).limit(1000), 'conductor.resultado_descarga_eventos') as never, (f) => Number(f.id), 'conductor.resultado_descarga_eventos');
  return filas.map((f) => ({
    id: Number(f.id), viajeId: String(f.viaje_id), hitoId: String(f.viaje_hito_id), evento: 'validacion' as const,
    detalle: (f.detalle ?? {}) as Record<string, unknown>, creadoEn: String(f.created_at),
  }));
}

// ── T-A5-43: la bitácora de «con quién te reportaste» y la rampa ────────────
//
// Persistencia SIN migración (mismo Ruling que el patio de T-A5-44): renglones `validacion` de `viaje_hito_evento` con
// `detalle.clase = 'reporte_llegada'`, colgados del hito de llegada. SIN datos personales (la tabla lo prohíbe: la lee un feed ajeno y la
// cancelación ARCO no la reescribe): el NOMBRE del contacto vive donde ya vivía, en `viaje_hito.contacto_nombre`; aquí solo van pasos
// preguntados, estado y número de rampa, y el «¿cómo descargas?» ya limpio de teléfonos, correos y enlaces.

/** Un renglón de la bitácora del reporte de llegada. */
export interface EventoReporteFila {
  id: number;
  viajeId: string;
  hitoId: string;
  detalle: Record<string, unknown>;
  creadoEn: string;
}

/** La bitácora del reporte de llegada de esos viajes DE ESA FLOTA, del más viejo al más nuevo. Lanza si la base falla. */
export async function leerEventosReporte(tenantId: string, viajeIds: string[]): Promise<EventoReporteFila[]> {
  if (viajeIds.length === 0) return [];
  const filas = await leerPorViajeIds<number>(viajeIds, (tanda, despues) => acotada(supabaseAdmin().from('viaje_hito_evento')
    .select('id, viaje_id, viaje_hito_id, detalle, created_at')
    .eq('tenant_id', tenantId).in('viaje_id', tanda).eq('evento', 'validacion').gt('id', despues ?? 0)
    .eq('detalle->>clase', 'reporte_llegada').order('id', { ascending: true }).limit(1000), 'conductor.reporte_eventos') as never, (f) => Number(f.id), 'conductor.reporte_eventos');
  return filas.map((f) => ({
    id: Number(f.id), viajeId: String(f.viaje_id), hitoId: String(f.viaje_hito_id),
    detalle: (f.detalle ?? {}) as Record<string, unknown>, creadoEn: String(f.created_at),
  }));
}

/**
 * Escribe UN renglón del reporte de llegada. A diferencia de `registrarEvento` (mejor esfuerzo), aquí el resultado se devuelve: la
 * respuesta del chofer no se acusa como «anotada» si no quedó guardada.
 */
export async function guardarEventoReporte(
  h: Pick<HitoFila, 'id' | 'tenantId' | 'viajeId' | 'tipo'>, detalle: Record<string, string | number | boolean | null>,
): Promise<boolean> {
  try {
    const { error } = await acotada(supabaseAdmin().from('viaje_hito_evento').insert({
      tenant_id: h.tenantId, viaje_id: h.viajeId, viaje_hito_id: h.id, tipo_hito: h.tipo, evento: 'validacion',
      detalle: { clase: 'reporte_llegada', ...detalle },
    }), 'conductor.reporte_evento');
    if (error) { logger.error('conductor.reporte_evento_no_guardado', { hito: h.id, err: error.message }); return false; }
    return true;
  } catch (e) {
    logger.error('conductor.reporte_evento_no_guardado', { hito: h.id, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

// ── T-A5-39: la bitácora de «detención sin aviso» y las paradas recientes ───
//
// Persistencia SIN migración (mismo Ruling que el reporte de llegada, T-A5-43): renglones `validacion` de `viaje_hito_evento` con
// `detalle.clase = 'deteccion_parada'`, colgados de un hito del viaje. SIN datos personales ni coordenadas: solo pasos del episodio
// (pregunta, respuesta, apoyo, escalada, cierre) y minutos.

/** Un renglón de la bitácora de detención sin aviso. */
export interface EventoDetencionFila {
  id: number;
  viajeId: string;
  hitoId: string;
  detalle: Record<string, unknown>;
  creadoEn: string;
}

/** La bitácora de detención sin aviso de esos viajes DE ESA FLOTA, del más viejo al más nuevo. Lanza si la base falla. */
export async function leerEventosDetencion(tenantId: string, viajeIds: string[]): Promise<EventoDetencionFila[]> {
  if (viajeIds.length === 0) return [];
  const filas = await leerPorViajeIds<number>(viajeIds, (tanda, despues) => acotada(supabaseAdmin().from('viaje_hito_evento')
    .select('id, viaje_id, viaje_hito_id, detalle, created_at')
    .eq('tenant_id', tenantId).in('viaje_id', tanda).eq('evento', 'validacion').gt('id', despues ?? 0)
    .eq('detalle->>clase', 'deteccion_parada').order('id', { ascending: true }).limit(1000), 'conductor.detencion_eventos') as never, (f) => Number(f.id), 'conductor.detencion_eventos');
  return filas.map((f) => ({
    id: Number(f.id), viajeId: String(f.viaje_id), hitoId: String(f.viaje_hito_id),
    detalle: (f.detalle ?? {}) as Record<string, unknown>, creadoEn: String(f.created_at),
  }));
}

/** Escribe UN renglón de la bitácora de detención. Devuelve si quedó guardado: nada se acusa como «anotado» si no lo quedó. */
export async function guardarEventoDetencion(
  h: Pick<HitoFila, 'id' | 'tenantId' | 'viajeId' | 'tipo'>, detalle: Record<string, string | number | boolean | null>,
): Promise<boolean> {
  try {
    const { error } = await acotada(supabaseAdmin().from('viaje_hito_evento').insert({
      tenant_id: h.tenantId, viaje_id: h.viajeId, viaje_hito_id: h.id, tipo_hito: h.tipo, evento: 'validacion',
      detalle: { clase: 'deteccion_parada', ...detalle },
    }), 'conductor.detencion_evento');
    if (error) { logger.error('conductor.detencion_evento_no_guardado', { hito: h.id, err: error.message }); return false; }
    return true;
  } catch (e) {
    logger.error('conductor.detencion_evento_no_guardado', { hito: h.id, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/**
 * Las paradas de esos viajes DE ESA FLOTA que siguen abiertas o se cerraron desde `desde` (para no preguntar por una detención que el
 * chofer acaba de avisar). `[]` si no hay o la base aún no tiene la 0806. Lanza si la base falla por otra causa.
 */
export async function leerParadasRecientes(tenantId: string, viajeIds: string[], desde: Date): Promise<ParadaFila[]> {
  if (viajeIds.length === 0) return [];
  const filas = await leerPorViajeIds<string>(viajeIds, async (tanda, despues) => {
    const res = await acotada(supabaseAdmin().from('viaje_parada').select(COLUMNAS_PARADA)
      .eq('tenant_id', tenantId).in('viaje_id', tanda).or(`fin.is.null,fin.gte.${desde.toISOString()}`).gt('id', despues ?? '00000000-0000-0000-0000-000000000000')
      .order('id', { ascending: true }).limit(1000), 'conductor.parada_recientes');
    // La 0806 aún no está en la base: no hay paradas (no es un fallo).
    if (res.error && faltaEsquema(res.error, /viaje_parada/i)) return { data: [], error: null } as never;
    return res as never;
  }, (f) => String(f.id), 'conductor.parada_recientes');
  return filas.map(filaAParada).filter((p): p is ParadaFila => p !== null);
}

/** Guarda las citas del viaje DE ESA FLOTA. `no_encontrado` = no existe o es de otra flota (misma respuesta). */
export async function guardarCitas(tenantId: string, viajeId: string, cambio: CambioCitas): Promise<'ok' | 'no_encontrado'> {
  const res = await acotada(supabaseAdmin()
    .from('viaje').update(cambio).eq('id', viajeId).eq('tenant_id', tenantId).select('id'), 'v1.citas');
  const filas = exigir(res as never, 'v1.citas') as unknown[] | null;
  return filas && filas.length > 0 ? 'ok' : 'no_encontrado';
}

// ── La config y los contactos: escritura desde PUT /v1/conductor/config ──────

/** Guarda la config COMPLETA de la flota (ya validada) y, si viene, REEMPLAZA sus contactos de escalamiento. */
export async function guardarConfigConductor(
  tenantId: string, c: ConfigConductor, contactos: ContactoTrafico[] | undefined,
): Promise<'ok' | 'terminal_ajena'> {
  const fila = {
    tenant_id: tenantId, activo: c.activo, solicitudes_min: c.solicitudesMin, escalar_tras_min: c.escalarTrasMin,
    segundo_nivel_min: c.segundoNivelMin, hora_inicio: c.horaInicio, hora_fin: c.horaFin, dias_semana: c.diasSemana,
    tope_diario_chofer: c.topeDiarioChofer, anticipo_cita_min: c.anticipoCitaMin, espera_sin_cita_min: c.esperaSinCitaMin,
    espera_carga_min: c.esperaCargaMin, trayecto_sin_eta_min: c.trayectoSinEtaMin, espera_descarga_min: c.esperaDescargaMin,
    regreso_min: c.regresoMin, posponer_min: c.posponerMin, ventana_correccion_min: c.ventanaCorreccionMin, usar_llm: c.usarLlm,
    avisar_oficina_llegada: c.avisarOficinaLlegada, avisar_oficina_salida: c.avisarOficinaSalida,
    confirmar_al_chofer: c.confirmarAlChofer, validar_ubicacion: c.validarUbicacion,
    tolerancia_ubicacion_m: c.toleranciaUbicacionM, ventana_ubicacion_min: c.ventanaUbicacionMin, pedir_ubicacion: c.pedirUbicacion,
    estadia_alerta_carga_min: c.estadiaAlertaCargaMin, estadia_alerta_descarga_min: c.estadiaAlertaDescargaMin,
    pedir_foto_evidencia: c.pedirFotoEvidencia, foto_registra_hito: c.fotoRegistraHito, updated_at: new Date().toISOString(),
  };
  // 0604 y 0635 agregaron columnas. Contra la base SIN migrar se guarda lo demás si esas columnas están en su valor de
  // partida; si el dueño pidió algo distinto (aviso encendido, otro margen, detección apagada) se dice que falta la migración
  // en vez de callarlo. Cada grupo se retira solo cuando el error de la base nombra una de SUS columnas.
  const grupos: Array<{ mig: string; cols: Record<string, unknown>; esDePartida: boolean }> = [
    {
      // 0927 (A39-A5-01/04/06): calibración de la compuerta al GPS, cohorte y perillas de la fase 2 (todas apagadas por omisión).
      mig: '0927',
      cols: {
        poleo_min: c.poleoMin ?? null, poleo_por_clave_min: c.poleoPorClaveMin ?? null,
        detenido_aviso_min: c.detenidoAvisoMin ?? CONFIG_CONDUCTOR_DEFAULT.detenidoAvisoMin, cohorte_piloto: c.cohortePiloto ?? null,
        exigir_sello_inicio: c.exigirSelloInicio === true, patio_entrega_activo: c.patioEntregaActivo === true,
        patio_que_manda: c.patioQueManda === 'destino' ? 'destino' : 'entregar_en',
        estadia_descarga_interactiva: c.estadiaDescargaInteractiva === true,
        estadia_descarga_min_por_cliente: { ...(c.estadiaDescargaMinPorCliente ?? {}) },
        estadia_descarga_sin_respuesta_min: c.estadiaDescargaSinRespuestaMin ?? CONFIG_CONDUCTOR_DEFAULT.estadiaDescargaSinRespuestaMin,
        reporte_llegada_activo: c.reporteLlegadaActivo === true, constancia_reportes_activa: c.constanciaReportesActiva === true,
        resultado_descarga_activo: c.resultadoDescargaActivo === true, pedir_documentos_cierre_activo: c.pedirDocumentosCierreActivo === true,
        asignacion_botones_activa: c.asignacionBotonesActiva === true, gastos_etc_activa: c.gastosEtcActiva === true,
        deteccion_parada_activa: c.deteccionParadaActiva === true, detencion_escala_sin_respuesta_min: c.detencionEscalaSinRespuestaMin ?? null,
      },
      esDePartida: c.poleoMin === undefined && Object.keys(c.poleoPorClaveMin ?? {}).length === 0
        && (c.detenidoAvisoMin ?? CONFIG_CONDUCTOR_DEFAULT.detenidoAvisoMin) === CONFIG_CONDUCTOR_DEFAULT.detenidoAvisoMin
        && (c.cohortePiloto ?? null) === null && c.detencionEscalaSinRespuestaMin === undefined
        && (['exigirSelloInicio', 'patioEntregaActivo', 'estadiaDescargaInteractiva', 'reporteLlegadaActivo', 'constanciaReportesActiva', 'resultadoDescargaActivo', 'pedirDocumentosCierreActivo', 'asignacionBotonesActiva', 'gastosEtcActiva', 'deteccionParadaActiva'] as const)
          .every((k) => c[k] !== true)
        && (c.patioQueManda ?? 'entregar_en') === 'entregar_en'
        && Object.keys(c.estadiaDescargaMinPorCliente ?? {}).length === 0
        && (c.estadiaDescargaSinRespuestaMin ?? CONFIG_CONDUCTOR_DEFAULT.estadiaDescargaSinRespuestaMin) === CONFIG_CONDUCTOR_DEFAULT.estadiaDescargaSinRespuestaMin,
    },
    {
      // 0870 (A37-P-08): la compuerta «unidad detenida» por flota.
      mig: '0870',
      cols: { compuerta_movimiento_activa: c.compuertaMovimientoActiva === true, detenida_metros: c.detenidaMetros ?? CONFIG_CONDUCTOR_DEFAULT.detenidaMetros, detenida_ventana_min: c.detenidaVentanaMin ?? CONFIG_CONDUCTOR_DEFAULT.detenidaVentanaMin, sin_gps_permite: c.sinGpsPermite === true },
      esDePartida: c.compuertaMovimientoActiva !== true && c.sinGpsPermite !== true
        && (c.detenidaMetros ?? CONFIG_CONDUCTOR_DEFAULT.detenidaMetros) === CONFIG_CONDUCTOR_DEFAULT.detenidaMetros
        && (c.detenidaVentanaMin ?? CONFIG_CONDUCTOR_DEFAULT.detenidaVentanaMin) === CONFIG_CONDUCTOR_DEFAULT.detenidaVentanaMin,
    },
    {
      mig: '0801',
      cols: {
        perfil_seguimiento: c.perfilSeguimiento, gps_obsoleto_min: c.gpsObsoletoMin, detenido_min: c.detenidoMin,
        segundo_aviso_min: c.segundoAvisoMin, escalar_senal_min: c.escalarSenalMin, silencio_respuesta_min: c.silencioRespuestaMin,
        mostrar_estados_frontera: c.mostrarEstadosFrontera, aplicar_salida_del_tms: c.aplicarSalidaDelTms,
        linea_base_llamadas_por_viaje: c.lineaBaseLlamadasPorViaje, linea_base_registrada_en: c.lineaBaseRegistradaEn,
      },
      esDePartida: (['perfilSeguimiento', 'gpsObsoletoMin', 'detenidoMin', 'segundoAvisoMin', 'escalarSenalMin', 'silencioRespuestaMin', 'mostrarEstadosFrontera', 'aplicarSalidaDelTms', 'lineaBaseLlamadasPorViaje', 'lineaBaseRegistradaEn'] as const)
        .every((k) => c[k] === CONFIG_CONDUCTOR_DEFAULT[k]),
    },
    { mig: '0635', cols: { detectar_hitos_gps: c.detectarHitosGps, avisar_senal_vida: c.avisarSenalVida }, esDePartida: c.detectarHitosGps === CONFIG_CONDUCTOR_DEFAULT.detectarHitosGps && c.avisarSenalVida === CONFIG_CONDUCTOR_DEFAULT.avisarSenalVida },
    { mig: '0604', cols: { avisar_llegada_sin_confirmar: c.avisarLlegadaSinConfirmar, margen_acercamiento_m: c.margenAcercamientoM }, esDePartida: !c.avisarLlegadaSinConfirmar && c.margenAcercamientoM === CONFIG_CONDUCTOR_DEFAULT.margenAcercamientoM },
  ];
  let vigentes = grupos.slice();
  let error: { message: string; code?: string } | null = null;
  // MX-007 / API04-02 (0956): con contactos, config + contactos viajan en UNA transacción (RPC). Si la función aún no existe en la
  // base (42883 / PGRST202) se sigue por el camino de varios pasos de siempre: el código nuevo funciona contra la base sin migrar.
  let viaRpc = contactos !== undefined;
  let rpcAplicada = false;
  for (;;) {
    const columnas = { ...fila, ...Object.assign({}, ...vigentes.map((g) => g.cols)) };
    if (viaRpc) {
      ({ error } = await acotada(supabaseAdmin().rpc('guardar_conductor_config_y_contactos', {
        p_tenant: tenantId, p_config: columnas,
        p_contactos: (contactos ?? []).map((x) => ({ terminalId: x.terminalId, nivel: x.nivel, nombre: x.nombre, telefono: x.telefono })),
      }) as unknown as PromiseLike<{ error: { message: string; code?: string } | null }>, 'v1.conductor_config'));
      if (error && (error.code === '42883' || error.code === 'PGRST202')) {
        logger.warn('conductor.config_sin_0956', { tenant: tenantId });
        viaRpc = false;
        continue;
      }
      // La FK compuesta de la terminal (23503) revirtió TODO dentro de la RPC: nada quedó a medias.
      if (error && error.code === '23503') return 'terminal_ajena';
      if (!error) rpcAplicada = true;
    } else {
      ({ error } = await acotada(supabaseAdmin().from('agente_conductor_config').upsert(columnas, { onConflict: 'tenant_id' }), 'v1.conductor_config'));
    }
    const faltante = error ? vigentes.find((g) => Object.keys(g.cols).some((col) => error!.message.includes(col))) : undefined;
    if (!faltante) break;
    if (!faltante.esDePartida) {
      throw new Error(faltante.mig === '0927'
        ? 'v1.conductor_config: la calibración de la compuerta (poleo, umbral de detención), la cohorte del piloto y las perillas de la fase 2 necesitan la migración 0927 (aún no aplicada en esta base).'
        : faltante.mig === '0870'
        ? 'v1.conductor_config: la compuerta «unidad detenida» y sus metros/ventana necesitan la migración 0870 (aún no aplicada en esta base).'
        : faltante.mig === '0801'
        ? 'v1.conductor_config: el perfil de seguimiento, los umbrales de señal de vida y las perillas de frontera y TMS necesitan la migración 0801 (aún no aplicada en esta base).'
        : faltante.mig === '0604'
        ? 'v1.conductor_config: el aviso por llegada sin confirmar y el margen de acercamiento necesitan la migración 0604 (aún no aplicada en esta base).'
        : 'v1.conductor_config: la detección de hitos por GPS y el aviso de señal de vida necesitan la migración 0635 (aún no aplicada en esta base).');
    }
    logger.warn(`conductor.config_sin_${faltante.mig}`, { tenant: tenantId });
    vigentes = vigentes.filter((g) => g !== faltante);
  }
  if (error) throw new Error(`v1.conductor_config: ${error.message}`);
  if (contactos === undefined || rpcAplicada) return 'ok';

  const previos = await acotada(supabaseAdmin().from('conductor_contacto_trafico').select('id, nivel, telefono, terminal_id').eq('tenant_id', tenantId).order('id').limit(500), 'v1.conductor_contactos');
  const filas = (exigir(previos as never, 'v1.conductor_contactos') ?? []) as unknown as Fila[];
  const clave = (nivel: number, telefono: string, terminal: string | null) => `${terminal ?? ''}|${nivel}|${telefono}`;
  const nuevos = new Map(contactos.map((x) => [clave(x.nivel, x.telefono, x.terminalId), x]));
  const existentes = new Map(filas.map((f) => [clave(Number(f.nivel), String(f.telefono), typeof f.terminal_id === 'string' ? f.terminal_id : null), String(f.id)]));

  // Primero se agregan los nuevos (si una terminal es ajena, la FK compuesta lo dice y NO se borra nada),
  // y solo después se retiran los que ya no están.
  const aInsertar = contactos.filter((x) => !existentes.has(clave(x.nivel, x.telefono, x.terminalId)));
  if (aInsertar.length > 0) {
    const { error: e2 } = await acotada(supabaseAdmin().from('conductor_contacto_trafico').insert(
      aInsertar.map((x) => ({ tenant_id: tenantId, terminal_id: x.terminalId, nivel: x.nivel, nombre: x.nombre, telefono: x.telefono, activo: true })),
    ), 'v1.conductor_contactos_alta');
    if (e2) {
      if ((e2 as { code?: string }).code === '23503') return 'terminal_ajena';
      throw new Error(`v1.conductor_contactos_alta: ${e2.message}`);
    }
  }
  const aBorrar = [...existentes.entries()].filter(([k]) => !nuevos.has(k)).map(([, id]) => id);
  if (aBorrar.length > 0) {
    const { error: e3 } = await acotada(supabaseAdmin().from('conductor_contacto_trafico').delete().eq('tenant_id', tenantId).in('id', aBorrar), 'v1.conductor_contactos_baja');
    if (e3) throw new Error(`v1.conductor_contactos_baja: ${e3.message}`);
  }
  // Los que se conservan pueden haber cambiado de nombre.
  for (const [k, x] of nuevos) {
    const id = existentes.get(k);
    if (!id) continue;
    const { error: e4 } = await acotada(supabaseAdmin().from('conductor_contacto_trafico').update({ nombre: x.nombre, activo: true }).eq('tenant_id', tenantId).eq('id', id), 'v1.conductor_contactos_nombre');
    if (e4) throw new Error(`v1.conductor_contactos_nombre: ${e4.message}`);
  }
  return 'ok';
}

// ── 0635: los cruces de geocerca (el claim de «el GPS ya probó este hito») ───

export interface DatosCruce {
  tenantId: string;
  viajeId: string;
  geocercaId: string;
  hitoTipo: string;
  tipo: 'entrada' | 'salida';
  detectadoEn: Date;
  distanciaM: number;
}

export type ResultadoAceptarImportados =
  | { ok: true; aceptados: number }
  | { ok: false; motivo: 'sin_funcion' | 'fallo' };

/**
 * Pasa a «aceptados por importación» los viajes recién importados cuyo operador es voluntario del piloto (0800). Un solo
 * UPDATE en la base: falla cerrado (sin voluntario no escribe nada) y no toca un viaje que el chofer ya aceptó. `sin_funcion`
 * = base sin la 0800 (el import ya ocurrió: solo se queda sin seguimiento); `fallo` = cualquier otro error, también sin
 * seguimiento. Nunca lanza: el importador no debe caerse por el seguimiento.
 */
export async function aceptarViajesImportados(tenantId: string, viajeIds: string[], ahora?: Date): Promise<ResultadoAceptarImportados> {
  if (viajeIds.length === 0) return { ok: true, aceptados: 0 };
  try {
    const { data, error } = await acotada(
      supabaseAdmin().rpc('aceptar_viajes_importados', {
        p_tenant: tenantId, p_viaje_ids: viajeIds, ...(ahora ? { p_ahora: ahora.toISOString() } : {}),
      }),
      'conductor.aceptarViajesImportados',
    );
    if (error) {
      const sinFuncion = error.code === 'PGRST202' || error.code === '42883' || (/aceptar_viajes_importados/.test(error.message ?? '') && /does not exist|schema cache|could not find/i.test(error.message ?? ''));
      logger.warn('conductor.aceptar_importados_error', { tenantId, sinFuncion, err: error.message });
      return { ok: false, motivo: sinFuncion ? 'sin_funcion' : 'fallo' };
    }
    return { ok: true, aceptados: Array.isArray(data) ? data.length : 0 };
  } catch (e) {
    logger.warn('conductor.aceptar_importados_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return { ok: false, motivo: 'fallo' };
  }
}

/** El error es «esa tabla o columna no existe» (base sin la migración), no otro fallo cualquiera. */
export function faltaEsquema(e: { code?: string | null; message?: string | null } | null | undefined, objeto: RegExp): boolean {
  if (!e) return false;
  const msg = e.message ?? '';
  if (!objeto.test(msg)) return false;
  return e.code === '42P01' || e.code === '42703' || e.code === 'PGRST205' || e.code === 'PGRST204' || /does not exist|schema cache|could not find/i.test(msg);
}

/**
 * Reclama la detección de UN hito de UN viaje: insertar es reclamar (único por (viaje, hito)). `perdido` = otra corrida ya
 * la reclamó y la completó (o la lleva en curso); un claim SIN completar con más de `MINUTOS_CLAIM_VENCIDO` se retoma (la
 * corrida que lo tomó murió a media). `sin_tabla` = base sin la 0635: se sigue sin claim (el candado es el hito mismo).
 */
export async function reclamarCruce(d: DatosCruce, ahora: Date, minutosVencido: number): Promise<'ganado' | 'perdido' | 'sin_tabla' | 'fallo'> {
  const { error } = await acotada(supabaseAdmin().from('viaje_cruce_geocerca').insert({
    tenant_id: d.tenantId, viaje_id: d.viajeId, geocerca_id: d.geocercaId, hito_tipo: d.hitoTipo, tipo: d.tipo,
    detectado_en: d.detectadoEn.toISOString(), distancia_m: d.distanciaM, registrado_en: ahora.toISOString(),
  }), 'conductor.cruce_reclamar');
  if (!error) return 'ganado';
  if (faltaEsquema(error, /viaje_cruce_geocerca/i)) return 'sin_tabla';
  if ((error as { code?: string }).code !== '23505') {
    logger.error('conductor.cruce_reclamar_fallo', { viaje: d.viajeId, err: error.message });
    return 'fallo';
  }
  const vencido = new Date(ahora.getTime() - minutosVencido * 60_000).toISOString();
  const retomado = await acotada(supabaseAdmin().from('viaje_cruce_geocerca')
    .update({ registrado_en: ahora.toISOString(), detectado_en: d.detectadoEn.toISOString(), distancia_m: d.distanciaM })
    .eq('tenant_id', d.tenantId).eq('viaje_id', d.viajeId).eq('hito_tipo', d.hitoTipo).is('completado_en', null).lt('registrado_en', vencido).select('id'), 'conductor.cruce_retomar');
  if (retomado.error) { logger.error('conductor.cruce_retomar_fallo', { viaje: d.viajeId, err: retomado.error.message }); return 'fallo'; }
  return retomado.data && retomado.data.length > 0 ? 'ganado' : 'perdido';
}

/** Marca el cruce como completado (el hito quedó registrado, o ya lo estaba). Best-effort: sin esto el claim se retoma a los minutos y la transición condicional del hito lo frena. */
export async function completarCruce(d: Pick<DatosCruce, 'tenantId' | 'viajeId' | 'hitoTipo'>, ahora: Date): Promise<void> {
  try {
    const { error } = await acotada(supabaseAdmin().from('viaje_cruce_geocerca').update({ completado_en: ahora.toISOString() })
      .eq('tenant_id', d.tenantId).eq('viaje_id', d.viajeId).eq('hito_tipo', d.hitoTipo).is('completado_en', null), 'conductor.cruce_completar');
    if (error && !faltaEsquema(error, /viaje_cruce_geocerca/i)) logger.warn('conductor.cruce_completar_fallo', { viaje: d.viajeId, err: error.message });
  } catch (e) {
    logger.warn('conductor.cruce_completar_fallo', { viaje: d.viajeId, err: e instanceof Error ? e.message : String(e) });
  }
}

/** Suelta el claim cuando el hito NO se pudo registrar (así la siguiente pasada lo reintenta de inmediato en vez de esperar a que venza). */
export async function liberarCruce(d: Pick<DatosCruce, 'tenantId' | 'viajeId' | 'hitoTipo'>): Promise<void> {
  try {
    const { error } = await acotada(supabaseAdmin().from('viaje_cruce_geocerca').delete()
      .eq('tenant_id', d.tenantId).eq('viaje_id', d.viajeId).eq('hito_tipo', d.hitoTipo).is('completado_en', null), 'conductor.cruce_liberar');
    if (error && !faltaEsquema(error, /viaje_cruce_geocerca/i)) logger.warn('conductor.cruce_liberar_fallo', { viaje: d.viajeId, err: error.message });
  } catch (e) {
    logger.warn('conductor.cruce_liberar_fallo', { viaje: d.viajeId, err: e instanceof Error ? e.message : String(e) });
  }
}

// ── T-A5-66 (0820): eventos de geocerca SIN viaje abierto ───────────────────

const COLUMNAS_HUERFANO = 'id, tenant_id, unidad_id, geocerca_id, tipo, en, distancia_m, despacho_ref';
const TOPE_FILAS_ULTIMOS_CRUCES = 5000;

function filaAHuerfano(f: Fila): EventoHuerfano {
  return {
    id: String(f.id), tenantId: String(f.tenant_id), unidadId: String(f.unidad_id), geocercaId: String(f.geocerca_id),
    tipo: f.tipo === 'salida' ? 'salida' : 'entrada', en: new Date(String(f.en)), distanciaM: n(f.distancia_m), despachoRef: s(f.despacho_ref),
  };
}

/**
 * Las flotas con el Conductor activo que encendieron `registrar_geocerca_huerfana` (0820, apagado por omisión). Una base sin la columna
 * se lee como «ninguna»: sin la 0820 el barrido de huérfanos no hace nada.
 */
export async function leerFlotasConHuerfanos(): Promise<string[]> {
  const res = await acotada(supabaseAdmin().from('agente_conductor_config').select('tenant_id')
    .eq('activo', true).eq('registrar_geocerca_huerfana', true).order('tenant_id').range(0, 999), 'conductor.huerfanos_flotas');
  if (res.error) {
    if (faltaEsquema(res.error, /registrar_geocerca_huerfana/i)) return [];
    throw new Error(`conductor.huerfanos_flotas: ${res.error.message}`);
  }
  return ((res.data ?? []) as unknown as Fila[]).map((f) => String(f.tenant_id));
}

/**
 * El último cruce guardado por unidad (`<flota>|<unidad>`) y sitio, de la retención en adelante. De él depende qué cambio sigue (entrada tras
 * salida, salida tras entrada); una base sin la 0820 se lee como «ninguno».
 */
export async function leerUltimosCrucesHuerfanos(unidades: UnidadDeViaje[], ahora: Date = new Date()): Promise<Map<string, Map<string, UltimoCruce>>> {
  const salida = new Map<string, Map<string, UltimoCruce>>();
  if (unidades.length === 0) return salida;
  const tenants = [...new Set(unidades.map((u) => u.tenantId))];
  const pedidas = new Set(unidades.map((u) => `${u.tenantId}|${u.unidadId}`));
  const desde = new Date(ahora.getTime() - 30 * 86_400_000).toISOString();
  const ids = [...new Set(unidades.map((u) => u.unidadId))];
  for (let i = 0; i < ids.length; i += 100) {
    const res = await acotada(supabaseAdmin().from('evento_geocerca_huerfano').select('tenant_id, unidad_id, geocerca_id, tipo, en')
      .in('tenant_id', tenants).in('unidad_id', ids.slice(i, i + 100)).gte('en', desde)
      .order('en', { ascending: false }).order('id').limit(TOPE_FILAS_ULTIMOS_CRUCES), 'conductor.huerfanos_ultimos');
    if (res.error) {
      if (faltaEsquema(res.error, /evento_geocerca_huerfano/i)) return salida;
      throw new Error(`conductor.huerfanos_ultimos: ${res.error.message}`);
    }
    for (const f of (res.data ?? []) as unknown as Fila[]) {
      const k = `${String(f.tenant_id)}|${String(f.unidad_id)}`;
      if (!pedidas.has(k)) continue;
      const porSitio = salida.get(k) ?? new Map<string, UltimoCruce>();
      const sitio = String(f.geocerca_id);
      if (!porSitio.has(sitio)) porSitio.set(sitio, { tipo: f.tipo === 'salida' ? 'salida' : 'entrada', en: new Date(String(f.en)) }); // el primero leído es el más reciente
      salida.set(k, porSitio);
    }
  }
  return salida;
}

/** Guarda los cruces sin duplicar (misma flota, unidad, sitio, sentido y hora = la misma fila). Devuelve cuántos eran nuevos. Lanza si no se pudo: no se finge una anotación que no existió. */
export async function guardarEventosHuerfanos(eventos: EventoNuevo[]): Promise<number> {
  if (eventos.length === 0) return 0;
  const filas = eventos.map((e) => ({
    tenant_id: e.tenantId, unidad_id: e.unidadId, geocerca_id: e.geocercaId, tipo: e.tipo, en: e.en.toISOString(),
    distancia_m: e.distanciaM, despacho_ref: e.despachoRef,
  }));
  let guardados = 0;
  for (let i = 0; i < filas.length; i += 200) {
    const res = await acotada(supabaseAdmin().from('evento_geocerca_huerfano')
      .upsert(filas.slice(i, i + 200), { onConflict: 'tenant_id,unidad_id,geocerca_id,tipo,en', ignoreDuplicates: true }).select('id'), 'conductor.huerfanos_guardar');
    if (res.error) throw new Error(`conductor.huerfanos_guardar: ${res.error.message}`);
    guardados += ((res.data ?? []) as unknown[]).length;
  }
  return guardados;
}

/** Los huérfanos aún sin reconciliar de esas unidades (de la retención en adelante), de los más viejos a los más nuevos. Una base sin la 0820 = ninguno. */
export async function leerEventosHuerfanosPendientes(unidades: UnidadDeViaje[], limite: number, ahora: Date = new Date()): Promise<EventoHuerfano[]> {
  if (unidades.length === 0) return [];
  const tenants = [...new Set(unidades.map((u) => u.tenantId))];
  const pedidas = new Set(unidades.map((u) => `${u.tenantId}|${u.unidadId}`));
  const desde = new Date(ahora.getTime() - 30 * 86_400_000).toISOString();
  const ids = [...new Set(unidades.map((u) => u.unidadId))];
  const salida: EventoHuerfano[] = [];
  for (let i = 0; i < ids.length && salida.length < limite; i += 100) {
    const res = await acotada(supabaseAdmin().from('evento_geocerca_huerfano').select(COLUMNAS_HUERFANO)
      .in('tenant_id', tenants).in('unidad_id', ids.slice(i, i + 100)).is('reconciliado_en', null).gte('en', desde)
      .order('en', { ascending: true }).order('id').limit(limite), 'conductor.huerfanos_pendientes');
    if (res.error) {
      if (faltaEsquema(res.error, /evento_geocerca_huerfano/i)) return [];
      throw new Error(`conductor.huerfanos_pendientes: ${res.error.message}`);
    }
    for (const f of (res.data ?? []) as unknown as Fila[]) {
      if (pedidas.has(`${String(f.tenant_id)}|${String(f.unidad_id)}`)) salida.push(filaAHuerfano(f));
    }
  }
  return salida.slice(0, limite);
}

/** Marca esos huérfanos (de esa flota) como ligados al viaje. Solo toca los aún sin reconciliar: marcar dos veces es inocuo. Lanza si no se pudo. */
export async function marcarEventosHuerfanosReconciliados(tenantId: string, ids: string[], viajeId: string, ahora: Date): Promise<void> {
  if (ids.length === 0) return;
  const res = await acotada(supabaseAdmin().from('evento_geocerca_huerfano')
    .update({ reconciliado_en: ahora.toISOString(), viaje_id: viajeId }).eq('tenant_id', tenantId).in('id', ids).is('reconciliado_en', null), 'conductor.huerfanos_marcar');
  if (res.error) throw new Error(`conductor.huerfanos_marcar: ${res.error.message}`);
}

// ── 0637: asignar el sitio derivado a un viaje ───────────────────────────────

/**
 * Asigna al viaje el sitio derivado (lado `origen` o `destino`) SOLO si sigue sin él, y deja constancia de qué se derivó y por
 * qué (única por (viaje, lado): derivar es una sola vez). `ya` = otra corrida o la oficina llegaron primero. Contra una base sin
 * la 0637 se asigna igual, sin constancia (el UPDATE condicional «sigue sin sitio» es el candado).
 */
export async function asignarSitioDerivado(
  tenantId: string, viajeId: string, lado: 'origen' | 'destino', sitioId: string, criterio: CriterioSitio, ahora: Date,
): Promise<'ok' | 'ya' | 'fallo'> {
  const claim = await acotada(supabaseAdmin().from('viaje_sitio_derivado').insert({
    tenant_id: tenantId, viaje_id: viajeId, lado, geocerca_id: sitioId, criterio, derivado_en: ahora.toISOString(),
  }), 'conductor.sitio_derivado_reclamar');
  const sinTabla = faltaEsquema(claim.error, /viaje_sitio_derivado/i);
  if (claim.error && !sinTabla) {
    if ((claim.error as { code?: string }).code === '23505') return 'ya';
    logger.error('conductor.sitio_derivado_reclamar_fallo', { viaje: viajeId, err: claim.error.message });
    return 'fallo';
  }
  const columna = lado === 'origen' ? 'origen_geocerca_id' : 'destino_geocerca_id';
  const { data, error } = await acotada(supabaseAdmin().from('viaje').update({ [columna]: sitioId })
    .eq('id', viajeId).eq('tenant_id', tenantId).eq('estatus', 'abierto').is(columna, null).select('id'), 'conductor.sitio_derivado_asignar');
  if (error) {
    // No se asignó por un fallo: la constancia no debe quedar diciendo que sí (y bloquear un reintento legítimo).
    if (!sinTabla) await acotada(supabaseAdmin().from('viaje_sitio_derivado').delete().eq('tenant_id', tenantId).eq('viaje_id', viajeId).eq('lado', lado), 'conductor.sitio_derivado_soltar');
    logger.error('conductor.sitio_derivado_asignar_fallo', { viaje: viajeId, err: error.message });
    return 'fallo';
  }
  // Cero filas: alguien le puso sitio entre la lectura y este UPDATE. La constancia se queda (la derivación ya no aplica).
  if (!data || data.length === 0) return 'ya';
  return 'ok';
}

/**
 * La oficina declaró (equivalencia `sin_sitio`/`ignorar`, 0803) que el texto de ese lado NO es un lugar («VACIO …», «SALIR A RUTA …»).
 * Se deja constancia en la misma tabla de la 0637 con `geocerca_id` nulo y criterio `equivalencia_sin_sitio`: el viaje queda
 * «sin sitio, por decisión» y el barrido no lo vuelve a evaluar. No toca el viaje. Una base sin la 0803 (el CHECK no admite el
 * criterio) devuelve `fallo`: se reintenta cuando exista, sin inventar nada.
 */
export async function marcarSinSitioPorDecision(tenantId: string, viajeId: string, lado: 'origen' | 'destino', ahora: Date): Promise<'ok' | 'ya' | 'fallo'> {
  const { error } = await acotada(supabaseAdmin().from('viaje_sitio_derivado').insert({
    tenant_id: tenantId, viaje_id: viajeId, lado, geocerca_id: null, criterio: 'equivalencia_sin_sitio', derivado_en: ahora.toISOString(),
  }), 'conductor.sitio_sin_sitio_marcar');
  if (!error) return 'ok';
  if ((error as { code?: string }).code === '23505') return 'ya';
  logger.error('conductor.sitio_sin_sitio_marcar_fallo', { viaje: viajeId, err: error.message });
  return 'fallo';
}

// ── 0636: los episodios de «sin señal de vida» ───────────────────────────────

const COLUMNAS_EPISODIO = 'id, tenant_id, viaje_id, motivo, abierto_en, nivel_enviado, aviso_1_en, aviso_2_en, escalado_en, ultimo_error';

export function filaAEpisodio(f: Fila): EpisodioFila {
  return {
    id: String(f.id), tenantId: String(f.tenant_id), viajeId: String(f.viaje_id), motivo: f.motivo === 'gps_detenido' ? 'gps_detenido' : 'gps_obsoleto',
    abiertoEn: String(f.abierto_en), nivelEnviado: ([0, 1, 2, 3].includes(Number(f.nivel_enviado)) ? Number(f.nivel_enviado) : 0) as EpisodioFila['nivelEnviado'],
    aviso1En: s(f.aviso_1_en), aviso2En: s(f.aviso_2_en), escaladoEn: s(f.escalado_en), ultimoError: s(f.ultimo_error),
  };
}

/** Abre el episodio del viaje (único abierto: el índice parcial). `null` = otro lo abrió primero o la base no pudo (se loguea). */
export async function abrirEpisodioSenalVida(tenantId: string, viajeId: string, motivo: MotivoSenalVida, ahora: Date): Promise<EpisodioFila | null> {
  const { data, error } = await acotada(supabaseAdmin().from('viaje_senal_vida')
    .insert({ tenant_id: tenantId, viaje_id: viajeId, motivo, abierto_en: ahora.toISOString() }).select(COLUMNAS_EPISODIO).maybeSingle(), 'conductor.senal_abrir');
  if (error) {
    if ((error as { code?: string }).code !== '23505') logger.error('conductor.senal_abrir_fallo', { viaje: viajeId, err: error.message });
    return null;
  }
  return data ? filaAEpisodio(data as unknown as Fila) : null;
}

/** Reclama el nivel k del episodio: UPDATE condicional `nivel_enviado = k-1` y sin cerrar. Quien pierde no manda nada. */
export async function reclamarNivelSenalVida(ep: Pick<EpisodioFila, 'id' | 'tenantId'>, nivel: 1 | 2 | 3, ahora: Date): Promise<'ganado' | 'perdido' | 'fallo'> {
  const hora = ahora.toISOString();
  const cambio = nivel === 1 ? { nivel_enviado: 1, aviso_1_en: hora } : nivel === 2 ? { nivel_enviado: 2, aviso_2_en: hora } : { nivel_enviado: 3, escalado_en: hora };
  const { data, error } = await acotada(supabaseAdmin().from('viaje_senal_vida').update(cambio)
    .eq('id', ep.id).eq('tenant_id', ep.tenantId).eq('nivel_enviado', nivel - 1).is('cerrado_en', null).select('id'), 'conductor.senal_nivel');
  if (error) { logger.error('conductor.senal_nivel_fallo', { episodio: ep.id, err: error.message }); return 'fallo'; }
  return data && data.length > 0 ? 'ganado' : 'perdido';
}

export async function cerrarEpisodioSenalVida(
  ep: Pick<EpisodioFila, 'id' | 'tenantId'> & Partial<Pick<EpisodioFila, 'nivelEnviado'>>, motivo: 'senal_recuperada' | 'viaje_cerrado', ahora: Date,
): Promise<void> {
  // «Señal recuperada» de un episodio que ya avisó deja silencio: un GPS que reporta cada ~50 min alterna obsoleto/ok y, sin silencio,
  // el chofer recibiría el aviso 1 cada hora sin fin.
  const silencia = motivo === 'senal_recuperada' && (ep.nivelEnviado ?? 0) >= 1;
  const { error } = await acotada(supabaseAdmin().from('viaje_senal_vida').update({
    cerrado_en: ahora.toISOString(), cierre_motivo: motivo,
    ...(silencia ? { silenciado_hasta: new Date(ahora.getTime() + MINUTOS_SILENCIO_RECUPERADA * 60_000).toISOString() } : {}),
  })
    .eq('id', ep.id).eq('tenant_id', ep.tenantId).is('cerrado_en', null), 'conductor.senal_cerrar');
  if (error) logger.warn('conductor.senal_cerrar_fallo', { episodio: ep.id, err: error.message });
}

/** A37-S36-05: deshace el reclamo del nivel 3 (sin destinatario): vuelve a `nivel_enviado = 2` y sin `escalado_en`. Solo si sigue en 3 y abierto. */
export async function liberarNivelSenalVida(ep: Pick<EpisodioFila, 'id' | 'tenantId'>, nivel: 3): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('viaje_senal_vida').update({ nivel_enviado: nivel - 1, escalado_en: null })
    .eq('id', ep.id).eq('tenant_id', ep.tenantId).eq('nivel_enviado', nivel).is('cerrado_en', null), 'conductor.senal_nivel_liberar');
  if (error) logger.warn('conductor.senal_nivel_liberar_fallo', { episodio: ep.id, err: error.message });
}

export async function anotarFalloSenalVida(ep: Pick<EpisodioFila, 'id' | 'tenantId'>, texto: string): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('viaje_senal_vida').update({ ultimo_error: texto.slice(0, 200) }).eq('id', ep.id).eq('tenant_id', ep.tenantId), 'conductor.senal_error');
  if (error) logger.warn('conductor.senal_error_fallo', { episodio: ep.id, err: error.message });
}

/**
 * El chofer contestó un botón del «¿sigues bien?»: se cierra el episodio abierto del viaje con su respuesta y se SILENCIA para que
 * el mismo GPS mudo no abra otro enseguida. `sin_episodio` = ya estaba cerrado (un botón viejo): no se hace nada.
 */
export async function responderEpisodioSenalVida(
  tenantId: string, viajeId: string, respuesta: RespuestaSenalVida, silencioMin: number, ahora: Date,
): Promise<'cerrado' | 'sin_episodio' | 'fallo'> {
  const { data, error } = await acotada(supabaseAdmin().from('viaje_senal_vida').update({
    respondido_en: ahora.toISOString(), respuesta, cerrado_en: ahora.toISOString(), cierre_motivo: 'respondio',
    silenciado_hasta: new Date(ahora.getTime() + silencioMin * 60_000).toISOString(),
  }).eq('tenant_id', tenantId).eq('viaje_id', viajeId).is('cerrado_en', null).select('id'), 'conductor.senal_responder');
  if (error) {
    if (faltaEsquema(error, /viaje_senal_vida/i)) return 'sin_episodio';
    logger.error('conductor.senal_responder_fallo', { viaje: viajeId, err: error.message });
    return 'fallo';
  }
  return data && data.length > 0 ? 'cerrado' : 'sin_episodio';
}

/**
 * «Ya lo atiendo» del jefe: el episodio abierto del viaje se cierra Y SE SILENCIA (si no, la pasada siguiente abre otro con el mismo GPS
 * mudo, le repite el aviso 1 al chofer y reescala al jefe 45 min después de que dijo que lo atiende). Best-effort (una base sin la 0636
 * no tiene nada que cerrar).
 */
export async function cerrarEpisodioPorJefe(tenantId: string, viajeId: string, ahora: Date): Promise<number> {
  const { data, error } = await acotada(supabaseAdmin().from('viaje_senal_vida').update({
    cerrado_en: ahora.toISOString(), cierre_motivo: 'atendido_por_jefe', silenciado_hasta: new Date(ahora.getTime() + MINUTOS_SILENCIO_JEFE * 60_000).toISOString(),
  })
    .eq('tenant_id', tenantId).eq('viaje_id', viajeId).is('cerrado_en', null).select('id'), 'conductor.senal_jefe');
  if (error) {
    if (!faltaEsquema(error, /viaje_senal_vida/i)) logger.warn('conductor.senal_jefe_fallo', { viaje: viajeId, err: error.message });
    return 0;
  }
  return data?.length ?? 0;
}

// ═══════════════════════════════════════════════════════════════════════════
// LOS EPISODIOS DE «SIN SEÑAL DE VIDA» PARA LA PANTALLA (nota S de la re-auditoría, ronda 18). Viven en `repo.ts` (la frontera de datos),
// no en `repo_validacion.ts`: así no suben el techo de `frontera_datos_guardiana`.
//
// Hasta aquí vivían solo en la base y en los avisos por WhatsApp: el tablero mostraba el estado del GPS y la excepción «sin reporte», no la
// cadena «primer aviso → segundo aviso → jefe de tráfico → cómo terminó». Un jefe de tráfico que llegaba al turno no tenía dónde verlo.
// ═══════════════════════════════════════════════════════════════════════════

export interface EpisodioTablero {
  id: string;
  viajeId: string;
  folio: string | null;
  operador: string | null;
  motivo: 'gps_obsoleto' | 'gps_detenido';
  abiertoEn: string;
  nivelEnviado: 0 | 1 | 2 | 3;
  aviso1En: string | null;
  aviso2En: string | null;
  escaladoEn: string | null;
  /** A37-S36-05: el nivel 3 quedó tomado pero el aviso al jefe NO llegó (el episodio guarda el error). */
  sinAvisarAlJefe?: boolean;
  cerradoEn: string | null;
  cierreMotivo: 'respondio' | 'senal_recuperada' | 'viaje_cerrado' | 'atendido_por_jefe' | null;
  respuesta: 'estoy' | 'voy_a_cargar' | 'estoy_bien' | null;
}

const TOPE_EPISODIOS_TABLERO = 40;
/** Cuántos viajes de un filtro del tablero se pasan a la consulta de episodios/insights; más de esto se RECORTA y se declara `hayMas` (A37-S36-10). */
const TOPE_VIAJES_FILTRO = 1000;
const VIAJES_POR_TROZO = 150;
/** Cientos de uuid en un solo `in` pasan del largo de URL que acepta la base («URI too long») y tumbaban la sección: se lee por trozos. */
const enTrozosDeViajes = (ids: readonly string[]): string[][] =>
  Array.from({ length: Math.ceil(ids.length / VIAJES_POR_TROZO) }, (_, i) => ids.slice(i * VIAJES_POR_TROZO, (i + 1) * VIAJES_POR_TROZO));
/** Junta lo leído por trozos con lo más reciente primero. Un solo trozo ya viene ordenado por la base. */
const masRecientes = (partes: Fila[][], campo: string): Fila[] => (partes.length === 1 ? partes[0]
  : partes.flat().sort((x, y) => Date.parse(String(y[campo])) - Date.parse(String(x[campo])) || String(x.id).localeCompare(String(y.id))));
const UUID_FILTRO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Los episodios abiertos en [`desde`, ahora] de UNA flota, el más reciente primero, con el folio y el chofer de su viaje. Los filtros del
 * tablero (patio, cliente, chofer) se aplican a través del viaje. `null` = la base no tiene la 0636 (sin episodios, no un error);
 * una base caída LANZA (el llamador lo muestra como «no se pudo leer», no como «cero episodios»).
 */
export async function leerEpisodiosParaTablero(
  tenantId: string, desde: Date, f: FiltrosTablero = {}, limite: number = TOPE_EPISODIOS_TABLERO,
): Promise<{ episodios: EpisodioTablero[]; hayMas: boolean } | null> {
  let viajeIds: string[] | null = null;
  let recortadoPorViajes = false;
  if ((f.terminalId && UUID_FILTRO.test(f.terminalId)) || (f.clienteId && UUID_FILTRO.test(f.clienteId)) || (f.operadorId && UUID_FILTRO.test(f.operadorId))) {
    let q = supabaseAdmin().from('viaje').select('id').eq('tenant_id', tenantId);
    if (f.terminalId && UUID_FILTRO.test(f.terminalId)) q = q.eq('terminal_id', f.terminalId);
    if (f.clienteId && UUID_FILTRO.test(f.clienteId)) q = q.eq('cliente_id', f.clienteId);
    if (f.operadorId && UUID_FILTRO.test(f.operadorId)) q = q.eq('operador_id', f.operadorId);
    // A39-S36-01: `.limit(2000)` contra max_rows=1000 recortaba a 1000 y `recortadoPorViajes` nunca era true.
    const qv = q.gte('created_at', new Date(desde.getTime() - 45 * 86_400_000).toISOString()).order('id');
    viajeIds = (await traerHastaTope<Fila>((d, h) => acotada(qv.range(d, h), 'tablero.episodios_viajes') as never, TOPE_VIAJES_FILTRO + 1, 'tablero.episodios_viajes')).map((x) => String(x.id));
    if (viajeIds.length === 0) return { episodios: [], hayMas: false };
    recortadoPorViajes = viajeIds.length > TOPE_VIAJES_FILTRO;
  }
  const leer = (ids: readonly string[] | null) => {
    let q = supabaseAdmin().from('viaje_senal_vida')
      .select('id, viaje_id, motivo, abierto_en, nivel_enviado, aviso_1_en, aviso_2_en, escalado_en, cerrado_en, cierre_motivo, respuesta, ultimo_error')
      .eq('tenant_id', tenantId).gte('abierto_en', desde.toISOString());
    if (ids) q = q.in('viaje_id', [...ids]);
    return acotada(q.order('abierto_en', { ascending: false }).order('id').limit(limite + 1), 'tablero.episodios');
  };
  // Cada trozo trae sus `limite + 1` más recientes, así que los más recientes del total siempre están entre lo leído.
  const respuestas = await Promise.all(viajeIds ? enTrozosDeViajes(viajeIds.slice(0, TOPE_VIAJES_FILTRO)).map(leer) : [leer(null)]);
  const partes: Fila[][] = [];
  for (const r of respuestas) {
    if (r.error) {
      if (faltaEsquema(r.error, /viaje_senal_vida/i)) return null;
      throw new Error(`tablero.episodios: ${r.error.message}`);
    }
    partes.push((r.data ?? []) as unknown as Fila[]);
  }
  const filas = masRecientes(partes, 'abierto_en');
  const hayMas = filas.length > limite || recortadoPorViajes;
  const visibles = filas.slice(0, limite);
  if (visibles.length === 0) return { episodios: [], hayMas: recortadoPorViajes };

  const ids = [...new Set(visibles.map((x) => String(x.viaje_id)))];
  const viajes = await traerPorIds<Fila>(ids, (t) => acotada(supabaseAdmin().from('viaje').select('id, folio, operador_id').eq('tenant_id', tenantId).in('id', t), 'tablero.episodios_folios') as never, 'tablero.episodios_folios');
  const viajePorId = new Map(viajes.map((v) => [String(v.id), v] as const));
  const opIds = [...new Set(viajes.map((v) => v.operador_id).filter((x): x is string => typeof x === 'string'))];
  const ops = opIds.length === 0 ? [] : await traerPorIds<Fila>(opIds, (t) => acotada(supabaseAdmin().from('operador').select('id, nombre').eq('tenant_id', tenantId).in('id', t), 'tablero.episodios_choferes') as never, 'tablero.episodios_choferes');
  const nombrePorOp = new Map(ops.map((o) => [String(o.id), String(o.nombre)] as const));
  const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

  return {
    hayMas,
    episodios: visibles.map((x): EpisodioTablero => {
      const v = viajePorId.get(String(x.viaje_id));
      const nivel = Number(x.nivel_enviado);
      return {
        id: String(x.id), viajeId: String(x.viaje_id), folio: v ? str(v.folio) : null,
        operador: v && typeof v.operador_id === 'string' ? nombrePorOp.get(v.operador_id) ?? null : null,
        motivo: x.motivo === 'gps_detenido' ? 'gps_detenido' : 'gps_obsoleto',
        abiertoEn: String(x.abierto_en), nivelEnviado: (nivel === 1 || nivel === 2 || nivel === 3 ? nivel : 0),
        aviso1En: str(x.aviso_1_en), aviso2En: str(x.aviso_2_en), escaladoEn: str(x.escalado_en), cerradoEn: str(x.cerrado_en),
        // A37-S36-05: en el nivel 3, un `ultimo_error` que no es la marca de un aviso fallido al CHOFER es que el aviso al jefe no salió.
        sinAvisarAlJefe: nivel === 3 && typeof x.ultimo_error === 'string' && x.ultimo_error !== '' && avisosFallidosAlChofer(x.ultimo_error) === 0,
        cierreMotivo: (['respondio', 'senal_recuperada', 'viaje_cerrado', 'atendido_por_jefe'] as const).find((c) => c === x.cierre_motivo) ?? null,
        respuesta: (['estoy', 'voy_a_cargar', 'estoy_bien'] as const).find((c) => c === x.respuesta) ?? null,
      };
    }),
  };
}

// ── T-A5-32: lo que leen los insights de la pantalla ─────────────────────────
// Solo LECTURA y acotada por tenant, con los mismos filtros (patio, cliente, chofer) que el tablero. Una base caída LANZA; una tabla
// que aún no existe (cruces / señal de vida) deja esa parte vacía, nunca un error. `hayMas` declara que el tope recortó la lectura.

const TOPE_INSIGHTS = 5000;

export async function leerEntradaInsights(
  tenantId: string, desde: Date, f: FiltrosTablero = {},
): Promise<{ hitos: HitoFila[]; cruces: Array<{ detectadoEn: string; registradoEn: string }>; episodios: EpisodioTablero[]; hayMas: boolean }> {
  let viajeIds: string[] | null = null;
  let recortadoPorViajes = false;
  if ((f.terminalId && UUID_FILTRO.test(f.terminalId)) || (f.clienteId && UUID_FILTRO.test(f.clienteId)) || (f.operadorId && UUID_FILTRO.test(f.operadorId))) {
    let q = supabaseAdmin().from('viaje').select('id').eq('tenant_id', tenantId);
    if (f.terminalId && UUID_FILTRO.test(f.terminalId)) q = q.eq('terminal_id', f.terminalId);
    if (f.clienteId && UUID_FILTRO.test(f.clienteId)) q = q.eq('cliente_id', f.clienteId);
    if (f.operadorId && UUID_FILTRO.test(f.operadorId)) q = q.eq('operador_id', f.operadorId);
    const qv = q.gte('created_at', new Date(desde.getTime() - 45 * 86_400_000).toISOString()).order('id');
    const todos = (await traerHastaTope<Fila>((d, h) => acotada(qv.range(d, h), 'insights.viajes') as never, TOPE_VIAJES_FILTRO + 1, 'insights.viajes')).map((x) => String(x.id));
    recortadoPorViajes = todos.length > TOPE_VIAJES_FILTRO;
    viajeIds = todos.slice(0, TOPE_VIAJES_FILTRO);
    if (viajeIds.length === 0) return { hitos: [], cruces: [], episodios: [], hayMas: false };
  }
  // A39-S36-01: TOPE_INSIGHTS+1 (5,001) pasa de max_rows (1,000): se pagina para que `hayMas` y los porcentajes sean reales.
  const hitosDe = (ids: readonly string[] | null) => {
    let q = supabaseAdmin().from('viaje_hito').select(COLUMNAS_HITO).eq('tenant_id', tenantId).gte('updated_at', desde.toISOString());
    if (ids) q = q.in('viaje_id', [...ids]);
    const o = q.order('updated_at', { ascending: false }).order('id');
    return traerHastaTope<Fila>((d, h) => acotada(o.range(d, h), 'insights.hitos') as never, TOPE_INSIGHTS + 1, 'insights.hitos');
  };
  const crucesDe = (ids: readonly string[] | null) => {
    let q = supabaseAdmin().from('viaje_cruce_geocerca').select('detectado_en, registrado_en').eq('tenant_id', tenantId).gte('registrado_en', desde.toISOString());
    if (ids) q = q.in('viaje_id', [...ids]);
    const o = q.order('registrado_en', { ascending: false }).order('id');
    return traerHastaTope<Fila>((d, h) => acotada(o.range(d, h), 'insights.cruces') as never, TOPE_INSIGHTS + 1, 'insights.cruces');
  };
  const trozos: Array<readonly string[] | null> = viajeIds ? enTrozosDeViajes(viajeIds) : [null];
  const [filasH, filasCruces, ep] = await Promise.all([
    Promise.all(trozos.map(hitosDe)).then((x) => masRecientes(x, 'updated_at')),
    Promise.all(trozos.map(crucesDe))
      .then((x) => ({ filas: masRecientes(x, 'registrado_en'), error: null as Error | null }), (e: unknown) => ({ filas: [] as Fila[], error: e instanceof Error ? e : new Error(String(e)) })),
    leerEpisodiosParaTablero(tenantId, desde, f, 500),
  ]);
  let filasC: Fila[] = [];
  if (filasCruces.error) {
    // Sin la 0 de `viaje_cruce_geocerca` (tabla ausente) no hay cruces; cualquier otro fallo sube.
    if (!faltaEsquema({ message: filasCruces.error.message.replace(/^insights\.cruces: /, '') }, /viaje_cruce_geocerca/i)) throw filasCruces.error;
  } else filasC = filasCruces.filas;
  const hayMas = filasH.length > TOPE_INSIGHTS || filasC.length > TOPE_INSIGHTS || (ep?.hayMas ?? false) || recortadoPorViajes;
  return {
    hitos: filasH.slice(0, TOPE_INSIGHTS).map(filaAHito),
    cruces: filasC.slice(0, TOPE_INSIGHTS).map((c) => ({ detectadoEn: String(c.detectado_en), registradoEn: String(c.registrado_en) })),
    episodios: ep?.episodios ?? [],
    hayMas,
  };
}

// ── T-A5-67: la constancia de reportes por operador y periodo ────────────────
// Solo lectura sobre `viaje` y `viaje_hito`, acotada por tenant. Viajes creados en [desde, hasta) (los más recientes primero, hasta el tope);
// `hayMas` avisa que el periodo trae más viajes de los leídos (la constancia lo dice; no esconde el resto).
const TOPE_VIAJES_CONSTANCIA = 2000;

export async function leerDatosConstancia(
  tenantId: string, desde: Date, hasta: Date,
): Promise<{ viajes: ViajeConstancia[]; hitos: HitoFila[]; hayMas: boolean }> {
  // A39-S36-01: el tope (2,001) pasa de max_rows (1,000): se pagina, o `hayMas` nunca se enciende.
  const consultaViajes = supabaseAdmin().from('viaje').select('id, folio, estatus, operador_id, created_at, operador:operador_id(nombre)').eq('tenant_id', tenantId)
    .gte('created_at', desde.toISOString()).lt('created_at', hasta.toISOString()).order('created_at', { ascending: false }).order('id');
  const filas = await traerHastaTope<Fila>((d, h) => acotada(consultaViajes.range(d, h), 'constancia.viajes') as never, TOPE_VIAJES_CONSTANCIA + 1, 'constancia.viajes');
  const hayMas = filas.length > TOPE_VIAJES_CONSTANCIA;
  const viajes: ViajeConstancia[] = filas.slice(0, TOPE_VIAJES_CONSTANCIA).map((f) => {
    const rel = Array.isArray(f.operador) ? f.operador[0] : f.operador;
    return {
      id: String(f.id), folio: s(f.folio), operadorId: String(f.operador_id), estatus: String(f.estatus), creadoEn: String(f.created_at),
      operadorNombre: rel && typeof rel === 'object' ? s((rel as { nombre?: unknown }).nombre) : null,
    };
  });
  if (viajes.length === 0) return { viajes, hitos: [], hayMas };
  const hitos = await traerPorIds<Fila>(viajes.map((v) => v.id), (t) => acotada(
    supabaseAdmin().from('viaje_hito').select(COLUMNAS_HITO).eq('tenant_id', tenantId).in('viaje_id', t), 'constancia.hitos') as never, 'constancia.hitos');
  return { viajes, hitos: hitos.map(filaAHito), hayMas };
}

// ── 0800: los operadores voluntarios del piloto ──────────────────────────────
// Todo acotado por tenant. El tope y la marca viven en la base (0800); la REGLA (tope, teléfono, permiso) vive en
// `acciones_voluntarios.ts`, que usa estas primitivas. Sin la 0800 aplicada las lecturas lanzan un error en palabras.

export interface OperadorPiloto {
  id: string;
  nombre: string;
  /** Tal como está guardado en `operador.telefono`. */
  telefono: string;
  activo: boolean;
  voluntario: boolean;
  voluntarioDesde: string | null;
}

const COLUMNAS_PILOTO = 'id, nombre, telefono, activo, agente_voluntario, agente_voluntario_desde';
const SIN_0800 = 'El alta de voluntarios necesita la migración 0800 (aún no aplicada en esta base).';

function filaAOperadorPiloto(f: Fila): OperadorPiloto {
  return {
    id: String(f.id), nombre: String(f.nombre ?? ''), telefono: String(f.telefono ?? ''),
    activo: f.activo !== false, voluntario: f.agente_voluntario === true, voluntarioDesde: s(f.agente_voluntario_desde),
  };
}

function exigirPiloto(res: { error: { code?: string | null; message?: string | null } | null }, contexto: string): void {
  if (!res.error) return;
  if (faltaEsquema(res.error, /agente_voluntario|piloto_max_voluntarios|retirar_voluntario/) || res.error.code === 'PGRST202') throw new Error(SIN_0800);
  throw new Error(`${contexto}: ${res.error.message ?? 'error'}`);
}

/** Un operador DE ESTA flota (otra flota = `null`, como si no existiera). */
export async function leerOperadorPiloto(tenantId: string, operadorId: string): Promise<OperadorPiloto | null> {
  const res = await acotada(supabaseAdmin().from('operador').select(COLUMNAS_PILOTO).eq('tenant_id', tenantId).eq('id', operadorId).maybeSingle(), 'conductor.operadorPiloto');
  exigirPiloto(res as never, 'conductor.operadorPiloto');
  const f = (res as { data: Fila | null }).data;
  return f ? filaAOperadorPiloto(f) : null;
}

export async function listarVoluntarios(tenantId: string): Promise<OperadorPiloto[]> {
  const res = await acotada(supabaseAdmin().from('operador').select(COLUMNAS_PILOTO)
    .eq('tenant_id', tenantId).eq('agente_voluntario', true).order('agente_voluntario_desde', { ascending: true }).order('id').limit(200), 'conductor.voluntarios');
  exigirPiloto(res as never, 'conductor.voluntarios');
  return (((res as { data: Fila[] | null }).data) ?? []).map(filaAOperadorPiloto);
}

/** Operadores ACTIVOS que todavía no son voluntarios, por nombre o teléfono (el filtro de teléfono válido lo aplica quien llama). */
export async function buscarCandidatosVoluntarios(tenantId: string, texto: string, limite = 200): Promise<OperadorPiloto[]> {
  const t = texto.replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  let q = supabaseAdmin().from('operador').select(COLUMNAS_PILOTO).eq('tenant_id', tenantId).eq('activo', true).eq('agente_voluntario', false);
  if (t !== '') q = q.or(`nombre.ilike.%${t}%,telefono.ilike.%${t}%`);
  const res = await acotada(q.order('nombre', { ascending: true }).order('id').limit(limite), 'conductor.candidatosVoluntarios');
  exigirPiloto(res as never, 'conductor.candidatosVoluntarios');
  return (((res as { data: Fila[] | null }).data) ?? []).map(filaAOperadorPiloto);
}

export async function contarVoluntarios(tenantId: string): Promise<number> {
  const res = await acotada(supabaseAdmin().from('operador').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('agente_voluntario', true), 'conductor.contarVoluntarios');
  exigirPiloto(res as never, 'conductor.contarVoluntarios');
  return (res as { count: number | null }).count ?? 0;
}

/** T-A5-27: voluntarios activos de TODAS las flotas (solo el número, para el latido). Lanza si la base no tiene la 0800. */
export async function contarVoluntariosActivos(): Promise<number> {
  const res = await acotada(supabaseAdmin().from('operador').select('id', { count: 'exact', head: true }).eq('agente_voluntario', true).eq('activo', true), 'conductor.contarVoluntariosActivos');
  exigirPiloto(res as never, 'conductor.contarVoluntariosActivos');
  return (res as { count: number | null }).count ?? 0;
}

/** `piloto_max_voluntarios` de la flota (6 si todavía no tiene fila de configuración). */
export async function leerTopeVoluntarios(tenantId: string): Promise<number> {
  const res = await acotada(supabaseAdmin().from('agente_conductor_config').select('piloto_max_voluntarios').eq('tenant_id', tenantId).maybeSingle(), 'conductor.topeVoluntarios');
  exigirPiloto(res as never, 'conductor.topeVoluntarios');
  const v = ((res as { data: Fila | null }).data)?.piloto_max_voluntarios;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 ? v : 6;
}

/** Enciende la marca SOLO si el operador es de la flota, está activo y aún no era voluntario. `false` = nada cambió. */
export async function marcarVoluntario(tenantId: string, operadorId: string, porUsuarioId: string | null, ahora: Date): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('operador')
    .update({ agente_voluntario: true, agente_voluntario_desde: ahora.toISOString(), agente_voluntario_por: porUsuarioId })
    .eq('tenant_id', tenantId).eq('id', operadorId).eq('activo', true).eq('agente_voluntario', false).select('id'), 'conductor.marcarVoluntario');
  exigirPiloto(res as never, 'conductor.marcarVoluntario');
  return (((res as { data: unknown[] | null }).data) ?? []).length > 0;
}

/** Apaga la marca y devuelve a «sin aceptar» los viajes abiertos importados de ese operador (función atómica de la 0800). Devuelve cuántos viajes dejaron de seguirse. */
export async function retirarVoluntario(tenantId: string, operadorId: string): Promise<number> {
  const res = await acotada(supabaseAdmin().rpc('retirar_voluntario', { p_tenant: tenantId, p_operador: operadorId }), 'conductor.retirarVoluntario');
  exigirPiloto(res as never, 'conductor.retirarVoluntario');
  const d = (res as { data: unknown }).data;
  return typeof d === 'number' ? d : 0;
}

// ── T-A5-25: los datos del preflight del piloto (solo lectura) ───────────────

/** Lo que el preflight necesita de la base, de UNA flota. Solo LEE: no manda nada ni escribe. Lanza si la base no contesta. */
export async function leerDatosPreflight(tenantId: string, ahora: Date = new Date()): Promise<DatosPreflight> {
  const [config, zonaDeclarada, voluntarios, contactos, agenteChofer] = await Promise.all([
    leerConfigConductor(tenantId), getZonaHorariaTenant(tenantId), listarVoluntarios(tenantId), cargarContactosTrafico(tenantId),
    leerAgenteChoferHabilitado(tenantId),   // A5-01: nunca lanza; falla cerrado
  ]);
  const ids = voluntarios.map((o) => o.id);
  let viajes: DatosPreflight['viajes'] = [];
  const posicionesPorUnidad: DatosPreflight['posicionesPorUnidad'] = {};
  if (ids.length > 0) {
    // El piloto solo sigue viajes abiertos y aceptados de sus voluntarios.
    const rv = await acotada(supabaseAdmin().from('viaje').select('terminal_id, unidad_id, origen_geocerca_id, destino_geocerca_id')
      .eq('tenant_id', tenantId).eq('estatus', 'abierto').not('aceptado_en', 'is', null).in('operador_id', ids).order('id').limit(1000), 'conductor.preflight_viajes');
    const filas = (exigir(rv as never, 'conductor.preflight_viajes') ?? []) as unknown as Fila[];
    viajes = filas.map((f) => ({ terminalId: s(f.terminal_id), unidadId: s(f.unidad_id), conSitio: typeof f.origen_geocerca_id === 'string' && typeof f.destino_geocerca_id === 'string' }));
    const unidades = [...new Set(viajes.map((v) => v.unidadId).filter((u): u is string => u !== null))];
    if (unidades.length > 0) {
      const desde = new Date(ahora.getTime() - HORAS_GPS_RECIENTE * 3_600_000);
      const haceUnaHora = ahora.getTime() - 3_600_000;
      // A39-S36-01: `.limit(5000)` contra `max_rows = 1000` recortaba en silencio y el preflight contaba menos posiciones de las que hay.
      const qp = supabaseAdmin().from('posicion').select('unidad_id, medida_en')
        .eq('tenant_id', tenantId).in('unidad_id', unidades).neq('proveedor', 'whatsapp').gte('medida_en', desde.toISOString()).order('medida_en', { ascending: false }).order('id');
      const ps = (await traerHastaTope<Fila>((d, h) => acotada(qp.range(d, h), 'conductor.preflight_posiciones') as never, 5000, 'conductor.preflight_posiciones')) as unknown as Fila[];
      const mut = posicionesPorUnidad as Record<string, { ultimas2h: number; ultimaHora: number }>;
      for (const p of ps) {
        const u = String(p.unidad_id);
        const c = mut[u] ?? (mut[u] = { ultimas2h: 0, ultimaHora: 0 });
        c.ultimas2h += 1;
        if (new Date(String(p.medida_en)).getTime() > haceUnaHora) c.ultimaHora += 1;
      }
    }
  }
  return {
    config: { activo: config.activo, perfilSeguimiento: config.perfilSeguimiento, solicitudesMin: config.solicitudesMin, cohortePiloto: config.cohortePiloto ?? null, compuertaMovimientoActiva: config.compuertaMovimientoActiva },
    zonaDeclarada, voluntarios: voluntarios.map((o) => ({ telefono: o.telefono })), viajes, posicionesPorUnidad, contactos,
    agenteChoferHabilitado: agenteChofer.razon,
    // A37-S36-07: sin lectura del perfil se asume el restrictivo (falla cerrado: se exigen más plantillas, no menos).
    perfilPlantillas: (await (await import('@/lib/auth/perfil_tenant')).perfilDeTenant(tenantId)) === null ? 'piloto' : 'cinco_agentes',
  };
}

// ── T-A5-21: estado de tránsito (frontera) del tablero ──────────────────────

export interface TransitoViaje { estado: EstadoTransito; textoOrigen: string | null; actualizadoEn: string | null }

const ESTADOS_TRANSITO: readonly string[] = ['en_patio', 'en_ruta', 'pendiente_cruce', 'otro'];

/**
 * T-A5-21: lee el estado de tránsito de los viajes (columnas de la 0804). Solo se llama con la casilla encendida.
 * Si la lectura falla devuelve `undefined` (nunca inventa «sin estado»): la fila simplemente no pinta la columna.
 */
export async function leerTransitoViajes(tenantId: string, viajeIds: readonly string[]): Promise<Map<string, TransitoViaje> | undefined> {
  try {
    const filas = viajeIds.length === 0 ? [] : await traerPorIds<Fila>([...viajeIds], (t) => acotada(supabaseAdmin()
      .from('viaje').select('id, transito_estado, transito_actualizado_en, transito_texto_origen').eq('tenant_id', tenantId).in('id', t), 'tablero.transito') as never, 'tablero.transito');
    const m = new Map<string, TransitoViaje>();
    for (const f of filas) {
      const e = String(f.transito_estado ?? '');
      if (!ESTADOS_TRANSITO.includes(e)) continue;
      m.set(String(f.id), { estado: e as EstadoTransito, textoOrigen: s(f.transito_texto_origen), actualizadoEn: s(f.transito_actualizado_en) });
    }
    return m;
  } catch (e) {
    logger.warn('conductor.tablero_transito_no_leido', { err: e instanceof Error ? e.message : String(e) });
    return undefined;
  }
}

// ── T-A5-22: «Fecha Salida» sellada por el TMS (candidato a hito) ───────────

/**
 * T-A5-22: la marca de salida que el TMS selló en cada viaje (`viaje.tms_salida_en`, 0804), por id de viaje (ISO).
 * Solo trae los viajes que SÍ tienen marca. Si la lectura falla (p. ej. la 0804 aún no está aplicada) devuelve `undefined`:
 * el llamador no afirma nada y no registra nada.
 */
export async function leerSalidasTms(tenantId: string, viajeIds: readonly string[]): Promise<Map<string, string> | undefined> {
  try {
    const filas = viajeIds.length === 0 ? [] : await traerPorIds<Fila>([...viajeIds], (t) => acotada(supabaseAdmin()
      .from('viaje').select('id, tms_salida_en').eq('tenant_id', tenantId).in('id', t).not('tms_salida_en', 'is', null), 'conductor.salida_tms') as never, 'conductor.salida_tms');
    const m = new Map<string, string>();
    for (const f of filas) {
      const iso = s(f.tms_salida_en);
      if (iso && Number.isFinite(Date.parse(iso))) m.set(String(f.id), iso);
    }
    return m;
  } catch (e) {
    logger.warn('conductor.salida_tms_no_leida', { err: e instanceof Error ? e.message : String(e) });
    return undefined;
  }
}

// ── T-A5-57: viajes con Carta Porte ligada ──────────────────────────────────

/**
 * T-A5-57: ids de los viajes que ya tienen un complemento APROBADO ligado (`cp_documento.viaje_id`, 0420). Sirve para saber
 * si un viaje local abierto todavía está «sin Carta Porte». Si la lectura falla devuelve `undefined`: el tablero no afirma nada.
 */
export async function leerViajesConCartaPorte(tenantId: string, viajeIds: readonly string[]): Promise<Set<string> | undefined> {
  try {
    const filas = viajeIds.length === 0 ? [] : await traerPorIds<Fila>([...viajeIds], (t) => acotada(supabaseAdmin()
      .from('cp_documento').select('viaje_id').eq('tenant_id', tenantId).eq('estado', 'aprobado').in('viaje_id', t), 'conductor.ccp_ligada') as never, 'conductor.ccp_ligada');
    const ids = new Set<string>();
    for (const f of filas) { const id = s(f.viaje_id); if (id) ids.add(id); }
    return ids;
  } catch (e) {
    logger.warn('conductor.ccp_ligada_no_leida', { err: e instanceof Error ? e.message : String(e) });
    return undefined;
  }
}

// ── T-A5-38: la parada que inicia el chofer (0806) ──────────────────────────
//
// Una parada abierta por viaje como máximo (índice único parcial, 0806): abrir es insertar y la carrera la gana el índice, no esta
// lectura. Cerrar es un UPDATE condicional `fin is null`. Al liquidar el viaje la cierra un trigger de la base (origen `sistema`).
// Una base sin la 0806 (`sin_tabla`) no rompe nada: el chofer recibe «no pude anotarlo» y el módulo sigue como siempre.

const COLUMNAS_PARADA = 'id, tenant_id, viaje_id, inicio, fin, motivo, origen';

export function filaAParada(f: Fila): ParadaFila | null {
  if (!esMotivoParada(f.motivo)) return null;
  return {
    id: String(f.id), tenantId: String(f.tenant_id), viajeId: String(f.viaje_id), inicio: String(f.inicio),
    fin: s(f.fin), motivo: f.motivo, origen: f.origen === 'sistema' ? 'sistema' : 'chofer',
  };
}

/** La parada abierta del viaje, o `null` (no hay, o la base aún no tiene la 0806). Lanza si la base falla por otra causa. */
export async function leerParadaAbierta(tenantId: string, viajeId: string): Promise<ParadaFila | null> {
  const { data, error } = await acotada(supabaseAdmin().from('viaje_parada').select(COLUMNAS_PARADA)
    .eq('tenant_id', tenantId).eq('viaje_id', viajeId).is('fin', null).maybeSingle(), 'conductor.parada_leer');
  if (error) {
    if (faltaEsquema(error, /viaje_parada/i)) return null;
    throw new Error(`conductor.parada_leer: ${error.message}`);
  }
  return data ? filaAParada(data as unknown as Fila) : null;
}

/** Abre la parada. `duplicada` = ya había una abierta en el viaje (el índice único): no se abre otra. */
export async function abrirParada(
  tenantId: string, viajeId: string, motivo: MotivoParada, ahora: Date,
): Promise<'ok' | 'duplicada' | 'sin_tabla' | 'fallo'> {
  const { error } = await acotada(supabaseAdmin().from('viaje_parada')
    .insert({ tenant_id: tenantId, viaje_id: viajeId, motivo, inicio: ahora.toISOString(), origen: 'chofer' }), 'conductor.parada_abrir');
  if (!error) return 'ok';
  if ((error as { code?: string }).code === '23505') return 'duplicada';
  if (faltaEsquema(error, /viaje_parada/i)) return 'sin_tabla';
  logger.error('conductor.parada_abrir_fallo', { viaje: viajeId, err: error.message });
  return 'fallo';
}

/**
 * Cierra la parada abierta del viaje con `fin` (nunca antes de su `inicio`: el CHECK `fin >= inicio`) y deja `origen`.
 * `sin_parada` = no había una abierta o otro mensaje la cerró primero.
 */
export async function cerrarParada(
  tenantId: string, viajeId: string, fin: Date, origen: 'chofer' | 'sistema',
): Promise<'cerrada' | 'sin_parada' | 'sin_tabla' | 'fallo'> {
  let abierta: ParadaFila | null;
  try {
    abierta = await leerParadaAbierta(tenantId, viajeId);
  } catch (e) {
    logger.error('conductor.parada_cerrar_lectura_fallo', { viaje: viajeId, err: e instanceof Error ? e.message : String(e) });
    return 'fallo';
  }
  if (!abierta) return 'sin_parada';
  const finSeguro = new Date(Math.max(fin.getTime(), Date.parse(abierta.inicio) || 0));
  const { data, error } = await acotada(supabaseAdmin().from('viaje_parada')
    .update({ fin: finSeguro.toISOString(), origen })
    .eq('id', abierta.id).eq('tenant_id', tenantId).is('fin', null).select('id'), 'conductor.parada_cerrar');
  if (error) {
    if (faltaEsquema(error, /viaje_parada/i)) return 'sin_tabla';
    logger.error('conductor.parada_cerrar_fallo', { viaje: viajeId, err: error.message });
    return 'fallo';
  }
  return data && data.length > 0 ? 'cerrada' : 'sin_parada';
}

// ── T-A5-41: el ciclo de hitos por tipo de servicio (0807) ──────────────────
//
// Sin filas (o una base sin la 0807) = lista vacía = ciclo actual de cinco hitos: `cicloDelServicio` (ciclo_servicio.ts) decide. La
// semilla NO se aplica sola: `sembrarCicloServicio` la llama una persona (o una tarea posterior) para una flota concreta.

export function filaACiclo(f: Fila): CicloServicioFila | null {
  if (!esServicio(f.servicio) || !esPasoCiclo(f.hito)) return null;
  const orden = Number(f.orden);
  if (!Number.isInteger(orden) || orden < 1) return null;
  return { tenantId: String(f.tenant_id), servicio: f.servicio, orden, hito: f.hito, activo: f.activo !== false };
}

/** Las filas de ciclo de la flota (todas, activas o no). `[]` si no hay o la base aún no tiene la 0807. Lanza si la base falla por otra causa. */
export async function leerCicloServicio(tenantId: string): Promise<CicloServicioFila[]> {
  const { data, error } = await acotada(supabaseAdmin().from('ciclo_servicio').select('tenant_id, servicio, orden, hito, activo')
    .eq('tenant_id', tenantId).order('servicio').order('orden'), 'conductor.ciclo_servicio_leer');
  if (error) {
    if (faltaEsquema(error, /ciclo_servicio/i)) return [];
    throw new Error(`conductor.ciclo_servicio_leer: ${error.message}`);
  }
  return ((data ?? []) as unknown as Fila[]).map(filaACiclo).filter((c): c is CicloServicioFila => c !== null);
}

/** Siembra la propuesta de ciclos en una flota. Idempotente: lo que ya existe (mismo servicio y orden) no se toca. */
export async function sembrarCicloServicio(tenantId: string): Promise<'ok' | 'sin_tabla' | 'fallo'> {
  const { error } = await acotada(supabaseAdmin().from('ciclo_servicio')
    .upsert(filasDeSemilla(tenantId), { onConflict: 'tenant_id,servicio,orden', ignoreDuplicates: true }), 'conductor.ciclo_servicio_sembrar');
  if (!error) return 'ok';
  if (faltaEsquema(error, /ciclo_servicio/i)) return 'sin_tabla';
  logger.error('conductor.ciclo_servicio_sembrar_fallo', { err: error.message });
  return 'fallo';
}

// ── T-A5-48: el repositorio de rutas autorizadas (0808) ─────────────────────

const filaARuta = (f: Fila): RutaExistente | null => {
  const id = s(f.id); const corredor = s(f.corredor); const url = s(f.url);
  if (!id || !corredor || !url) return null;
  return { id, corredor, sitioOrigen: s(f.sitio_origen), sitioDestino: s(f.sitio_destino), url, vigenteHasta: s(f.vigente_hasta), revisadaEn: s(f.revisada_en) };
};

/** Las rutas autorizadas de la flota (todas, vigentes o no: quien las usa decide con `buscarRuta`). `[]` si no hay o la base aún no tiene la 0808. Lanza si la base falla por otra causa. */
export async function leerRutasAutorizadas(tenantId: string): Promise<RutaExistente[]> {
  const { data, error } = await acotada(supabaseAdmin().from('ruta_autorizada').select('id, corredor, sitio_origen, sitio_destino, url, vigente_hasta, revisada_en')
    .eq('tenant_id', tenantId).order('corredor').order('id'), 'conductor.rutas_leer');
  if (error) {
    if (faltaEsquema(error, /ruta_autorizada/i)) return [];
    throw new Error(`conductor.rutas_leer: ${error.message}`);
  }
  return ((data ?? []) as unknown as Fila[]).map(filaARuta).filter((r): r is RutaExistente => r !== null);
}

/** T-A5-49: id de sitio → su CÓDIGO del catálogo (para buscar la ruta autorizada). Solo de esa flota; un sitio sin código no aparece. Lanza si la base falla. */
export async function leerCodigosSitios(tenantId: string, sitioIds: readonly string[]): Promise<Map<string, string>> {
  const ids = [...new Set(sitioIds.filter((x) => x !== ''))];
  const codigos = new Map<string, string>();
  if (ids.length === 0) return codigos;
  const filas = await traerPorIds<Fila>(ids, (t) => acotada(supabaseAdmin().from('geocerca').select('id, codigo').eq('tenant_id', tenantId).in('id', t), 'conductor.sitios_codigo') as never, 'conductor.sitios_codigo');
  for (const f of filas) { const id = s(f.id); const c = s(f.codigo); if (id && c) codigos.set(id, c); }
  return codigos;
}

export interface ResultadoImportarRutas { guardadas: number; nuevas: number; actualizadas: number; sinCambios: number }

/**
 * Guarda las filas YA validadas (`parsearCsvRutas`) de una flota. Idempotente: lo que no cambió no se escribe, así que reimportar
 * el mismo archivo da 0 nuevas y 0 actualizadas. La base vuelve a exigir https y dominio de mapas (CHECK de la 0808).
 */
export async function importarRutas(tenantId: string, filas: readonly RutaCsv[]): Promise<ResultadoImportarRutas> {
  const plan = planificarRutas(filas, await leerRutasAutorizadas(tenantId));
  for (let i = 0; i < plan.nuevas.length; i += 200) {
    const lote = plan.nuevas.slice(i, i + 200).map((n) => ({
      tenant_id: tenantId, corredor: n.corredor, sitio_origen: n.sitioOrigen, sitio_destino: n.sitioDestino, url: n.url,
      vigente_hasta: n.vigenteHasta, revisada_en: n.revisadaEn,
    }));
    const res = await acotada(supabaseAdmin().from('ruta_autorizada').insert(lote), 'conductor.rutas_insertar');
    if (res.error) throw new Error(`conductor.rutas_insertar: ${res.error.message}`);
  }
  for (const c of plan.cambios) {
    const res = await acotada(supabaseAdmin().from('ruta_autorizada').update({ url: c.url, vigente_hasta: c.vigenteHasta, revisada_en: c.revisadaEn })
      .eq('id', c.id).eq('tenant_id', tenantId).select('id'), 'conductor.rutas_actualizar');
    if (res.error) throw new Error(`conductor.rutas_actualizar: ${res.error.message}`);
  }
  return { guardadas: plan.nuevas.length + plan.cambios.length, nuevas: plan.nuevas.length, actualizadas: plan.cambios.length, sinCambios: plan.sinCambios };
}

/**
 * T-A5-50: «Revisada». Pone `revisada_en` (AAAA-MM-DD de la flota) en UNA ruta de ESA flota. `true` si la ruta existía; `false` si no
 * (id inexistente o de otra flota: no se toca nada). No envía mensajes ni programa nada. Lanza si la base falla.
 */
export async function marcarRutaRevisada(tenantId: string, rutaId: string, dia: string): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('ruta_autorizada').update({ revisada_en: dia })
    .eq('id', rutaId).eq('tenant_id', tenantId).select('id'), 'conductor.rutas_revisar');
  if (res.error) throw new Error(`conductor.rutas_revisar: ${res.error.message}`);
  return ((res.data ?? []) as unknown[]).length > 0;
}

// ── T-A5-52: el catálogo de documentos por cliente (0809) ───────────────────

const filaADocumento = (f: Fila): DocumentoCliente | null => {
  const id = s(f.id); const clienteId = s(f.cliente_id); const nombre = s(f.nombre);
  if (!id || !clienteId || !nombre || !esTipoDocumento(f.tipo)) return null;
  return { id, clienteId, nombre, tipo: f.tipo, requiereFirma: f.requiere_firma === true, requiereSello: f.requiere_sello === true };
};

/** Los documentos que pide cada cliente de la flota. `[]` si no hay o la base aún no tiene la 0809. Lanza si la base falla por otra causa. */
export async function leerDocumentosCliente(tenantId: string): Promise<DocumentoCliente[]> {
  const { data, error } = await acotada(supabaseAdmin().from('cliente_documento_requerido').select('id, cliente_id, nombre, tipo, requiere_firma, requiere_sello')
    .eq('tenant_id', tenantId).order('nombre').order('id'), 'conductor.documentos_cliente_leer');
  if (error) {
    if (faltaEsquema(error, /cliente_documento_requerido/i)) return [];
    throw new Error(`conductor.documentos_cliente_leer: ${error.message}`);
  }
  return ((data ?? []) as unknown as Fila[]).map(filaADocumento).filter((d): d is DocumentoCliente => d !== null);
}

export type ResultadoAltaDocumento = 'ok' | 'duplicado' | 'cliente_inexistente' | 'tope';

/**
 * Da de alta UN documento ya validado (`validarDocumento`) para un cliente de la flota. La base decide lo que solo ella garantiza:
 * el mismo nombre no se repite dentro del cliente (23505 → `duplicado`) y el cliente tiene que ser de la misma flota (23503 →
 * `cliente_inexistente`). El tope por cliente se revisa antes. Lanza si la base falla por otra causa.
 */
export async function altaDocumentoCliente(tenantId: string, doc: EntradaDocumento): Promise<ResultadoAltaDocumento> {
  const previos = await acotada(supabaseAdmin().from('cliente_documento_requerido').select('id')
    .eq('tenant_id', tenantId).eq('cliente_id', doc.clienteId).limit(MAX_DOCUMENTOS_POR_CLIENTE), 'conductor.documentos_cliente_contar');
  if (previos.error) throw new Error(`conductor.documentos_cliente_contar: ${previos.error.message}`);
  if (((previos.data ?? []) as unknown[]).length >= MAX_DOCUMENTOS_POR_CLIENTE) return 'tope';
  const res = await acotada(supabaseAdmin().from('cliente_documento_requerido').insert({
    tenant_id: tenantId, cliente_id: doc.clienteId, nombre: doc.nombre, tipo: doc.tipo, requiere_firma: doc.requiereFirma, requiere_sello: doc.requiereSello,
  }), 'conductor.documentos_cliente_alta');
  if (res.error) {
    const code = (res.error as { code?: string }).code;
    if (code === '23505') return 'duplicado';
    if (code === '23503') return 'cliente_inexistente';
    throw new Error(`conductor.documentos_cliente_alta: ${res.error.message}`);
  }
  return 'ok';
}

/** Da de baja UN documento por id Y flota (un id de otra flota no toca nada). `true` si existía. Lanza si la base falla. */
export async function bajaDocumentoCliente(tenantId: string, id: string): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('cliente_documento_requerido').delete()
    .eq('id', id).eq('tenant_id', tenantId).select('id'), 'conductor.documentos_cliente_baja');
  if (res.error) throw new Error(`conductor.documentos_cliente_baja: ${res.error.message}`);
  return ((res.data ?? []) as unknown[]).length > 0;
}
