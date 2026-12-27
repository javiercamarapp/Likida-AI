import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '../presupuesto';
import { exigir, traerPorIds } from '../pg';
import { variantesTelefono } from '../telefono_variantes';
import { logger } from '@/lib/logger';
import { cargarContactosTrafico, COLUMNAS_VIAJE_CTX, filaAViajeCtx, type ViajeContexto } from './repo';
import { contieneDatoDeSeguridad } from './guardia_seguridad';
import { telefonoAlcanzable } from './preflight_piloto';
import { TIPOS_HITO, type TipoHito } from './tipos';
import type { AvisoHilo, ContactoAtencion, EntranteHilo, EscalacionHilo, EventoHilo, HitoEstadoConv, HitoHilo, MensajeOficinaHilo, MotivoFalloOficina, ValidacionHilo, ViajeConv } from './conversaciones';
import { claseDeEntrante, contactosDeAtencion } from './conversaciones';

// ═══════════════════════════════════════════════════════════════════════════
// DATOS DE «CONVERSACIONES». Siempre de UN tenant, y los lectores del hilo LANZAN si la base no contesta (una base caída no es «no hay
// conversaciones»): viaje, viaje_hito, viaje_hito_aviso, viaje_hito_validacion, viaje_hito_evento, orquestador_escalacion y
// conductor_contacto_trafico.
//
// Lo de la 1044 (mensajes de la oficina y su interruptor) y los entrantes de la bandeja durable (0119) son un añadido: si fallan o la
// tabla aún no existe, el hilo de siempre se sigue viendo y la pantalla dice qué parte no se pudo leer.
// ═══════════════════════════════════════════════════════════════════════════

type Fila = Record<string, unknown>;
const s = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VIVOS = ['abierto', 'en_cuadre'];
const esTipo = (v: unknown): v is TipoHito => (TIPOS_HITO as readonly string[]).includes(String(v));

/** Techo de cada lectura de la lista. Si se rebasa, la pantalla lo dice (no esconde el resto). */
export const TOPE_CONVERSACIONES = 300;
const TOPE_SIN_AVISO = 200;

const COLUMNAS = 'id, folio, origen, destino, operador_id, terminal_id, avisado_en, aceptado_en, aceptado_origen, escalado_en, avisos_enviados, cita_origen_en, cita_destino_en, operador:operador_id(nombre, telefono), terminal:terminal_id(nombre)';

const nombreDe = (rel: unknown): string | null => {
  const r = Array.isArray(rel) ? rel[0] : rel;
  return r && typeof r === 'object' && typeof (r as { nombre?: unknown }).nombre === 'string' ? (r as { nombre: string }).nombre : null;
};
function sinTelefonoDe(rel: unknown): boolean | null {
  const r = Array.isArray(rel) ? rel[0] : rel;
  if (!r || typeof r !== 'object' || !('telefono' in r)) return null;
  const tel = (r as { telefono?: unknown }).telefono;
  return typeof tel !== 'string' || !telefonoAlcanzable(tel);
}

function telefonoDe(rel: unknown): string | null {
  const r = Array.isArray(rel) ? rel[0] : rel;
  const tel = r && typeof r === 'object' ? (r as { telefono?: unknown }).telefono : null;
  return typeof tel === 'string' && telefonoAlcanzable(tel) ? tel : null;
}

export function filaAViajeConv(f: Fila): ViajeConv {
  return {
    id: String(f.id), folio: s(f.folio), origen: s(f.origen), destino: s(f.destino), operadorId: String(f.operador_id),
    operadorNombre: nombreDe(f.operador), terminalId: s(f.terminal_id), terminalNombre: nombreDe(f.terminal),
    avisadoEn: s(f.avisado_en), aceptadoEn: s(f.aceptado_en), aceptadoOrigen: s(f.aceptado_origen), escaladoEn: s(f.escalado_en),
    avisosEnviados: num(f.avisos_enviados) ?? 0, citaOrigenEn: s(f.cita_origen_en), citaDestinoEn: s(f.cita_destino_en),
    operadorSinTelefono: sinTelefonoDe(f.operador),
  };
}

export interface FiltrosConv { terminalId?: string; operadorId?: string }

export interface DatosLista { viajes: ViajeConv[]; hitos: HitoEstadoConv[]; hayMas: boolean }

/**
 * Los viajes vivos a los que el agente ya les escribió (`avisado_en`), más los vivos sin aviso cuyo operador no tiene un
 * teléfono al que escribir (esos nunca se avisan y son justo los que tráfico debe ver). Con sus hitos (solo estado).
 */
export async function leerListaConversaciones(tenantId: string, f: FiltrosConv = {}): Promise<DatosLista> {
  const base = () => {
    let q = supabaseAdmin().from('viaje').select(COLUMNAS).eq('tenant_id', tenantId).in('estatus', VIVOS);
    if (f.terminalId && UUID.test(f.terminalId)) q = q.eq('terminal_id', f.terminalId);
    if (f.operadorId && UUID.test(f.operadorId)) q = q.eq('operador_id', f.operadorId);
    return q;
  };
  const [avisados, sinAviso] = await Promise.all([
    acotada(base().not('avisado_en', 'is', null).order('avisado_en', { ascending: true }).order('id').limit(TOPE_CONVERSACIONES + 1), 'conversaciones.avisados'),
    acotada(base().is('avisado_en', null).order('id').limit(TOPE_SIN_AVISO + 1), 'conversaciones.sin_aviso'),
  ]);
  const a = (exigir(avisados as never, 'conversaciones.avisados') ?? []) as unknown as Fila[];
  const b = (exigir(sinAviso as never, 'conversaciones.sin_aviso') ?? []) as unknown as Fila[];
  const hayMas = a.length > TOPE_CONVERSACIONES || b.length > TOPE_SIN_AVISO;
  const viajes = [...a.slice(0, TOPE_CONVERSACIONES), ...b.slice(0, TOPE_SIN_AVISO)].map(filaAViajeConv);
  const ids = viajes.map((v) => v.id);
  const hs = ids.length === 0 ? [] : await traerPorIds<Fila>(ids, (t) => acotada(supabaseAdmin()
    .from('viaje_hito').select('viaje_id, tipo, estado').eq('tenant_id', tenantId).in('viaje_id', t), 'conversaciones.hitos') as never, 'conversaciones.hitos');
  const hitos: HitoEstadoConv[] = hs.filter((h) => esTipo(h.tipo)).map((h) => ({ viajeId: String(h.viaje_id), tipo: h.tipo as TipoHito, estado: String(h.estado) }));
  return { viajes, hitos, hayMas };
}

export interface DatosConversacion {
  viaje: ViajeConv;
  hitos: HitoHilo[];
  avisos: AvisoHilo[];
  validaciones: ValidacionHilo[];
  eventos: EventoHilo[];
  escalaciones: EscalacionHilo[];
  atencion: ContactoAtencion[];
  /** Lo que la oficina le escribió (1044). `null` = no se pudo leer. */
  oficina: MensajeOficinaHilo[] | null;
  /** Lo que el operador mandó por WhatsApp y sigue en la bandeja durable (30 días). `null` = no se pudo leer. */
  entrantes: EntranteHilo[] | null;
}

/** El hilo de UN viaje de la flota; `null` si el viaje no es de esta flota (o no existe). */
export async function leerConversacion(tenantId: string, viajeId: string): Promise<DatosConversacion | null> {
  if (!UUID.test(viajeId)) return null;
  // orden-no-importa: filtra por `id` exacto, la consulta ya deja una sola fila
  const rv = await acotada(supabaseAdmin().from('viaje').select(COLUMNAS).eq('tenant_id', tenantId).eq('id', viajeId).limit(1), 'conversaciones.viaje');
  const fv = ((exigir(rv as never, 'conversaciones.viaje') ?? []) as unknown as Fila[])[0];
  if (!fv) return null;
  const viaje = filaAViajeConv(fv);
  const telefono = telefonoDe(fv.operador);
  const pOficina = leerMensajesOficina(tenantId, viajeId);
  const pEntrantes = telefono ? leerEntrantesDelOperador(tenantId, telefono, viaje.avisadoEn) : Promise.resolve([]);
  const [rh, ra, rval, rev, resc, contactos] = await Promise.all([
    acotada(supabaseAdmin().from('viaje_hito')
      .select('id, tipo, estado, fuente, mensaje_en, recibido_en, texto_chofer, lat, lng, evidencia_ruta, contacto_nombre, sin_contacto, validado_en, validado_por, omitido_motivo, escalado_en, escalacion_nivel, escalacion_atendida_en')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('created_at', { ascending: true }).order('id').limit(20), 'conversaciones.hitos_viaje'),
    acotada(supabaseAdmin().from('viaje_hito_aviso')
      .select('id, viaje_hito_id, clase, nivel, ok, canal, motivo, destinatario_ult4, created_at')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('created_at', { ascending: true }).order('id').limit(200), 'conversaciones.avisos'),
    acotada(supabaseAdmin().from('viaje_hito_validacion')
      .select('viaje_hito_id, resultado, motivo, fuente, distancia_m, tolerancia_m, radio_m, medida_en, created_at')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('created_at', { ascending: true }).order('id').limit(50), 'conversaciones.validaciones'),
    acotada(supabaseAdmin().from('viaje_hito_evento')
      .select('id, tipo_hito, evento, created_at')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('id').limit(200), 'conversaciones.eventos'),
    acotada(supabaseAdmin().from('orquestador_escalacion')
      .select('id, destino, motivo, estado, resumen, creada_en, atendida_en, nota_atencion')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('creada_en', { ascending: true }).order('id').limit(50), 'conversaciones.escalaciones'),
    cargarContactosTrafico(tenantId),
  ]);
  const filasHito = (exigir(rh as never, 'conversaciones.hitos_viaje') ?? []) as unknown as Fila[];
  const hitos: HitoHilo[] = filasHito.filter((h) => esTipo(h.tipo)).map((h) => ({
    id: String(h.id), tipo: h.tipo as TipoHito, estado: String(h.estado), fuente: s(h.fuente), mensajeEn: s(h.mensaje_en), recibidoEn: s(h.recibido_en),
    texto: s(h.texto_chofer), lat: num(h.lat), lng: num(h.lng), conFoto: s(h.evidencia_ruta) !== null, contacto: s(h.contacto_nombre), sinContacto: h.sin_contacto === true,
    validadoEn: s(h.validado_en), validadoPor: s(h.validado_por), omitidoMotivo: s(h.omitido_motivo), escaladoEn: s(h.escalado_en),
    escalacionNivel: num(h.escalacion_nivel) ?? 0, atendidaEn: s(h.escalacion_atendida_en),
  }));
  const tipoDe = new Map(hitos.map((h) => [h.id, h.tipo] as const));
  const avisos: AvisoHilo[] = ((exigir(ra as never, 'conversaciones.avisos') ?? []) as unknown as Fila[]).map((a) => ({
    id: String(a.id), hitoTipo: tipoDe.get(String(a.viaje_hito_id)) ?? null, clase: String(a.clase), nivel: num(a.nivel) ?? 0,
    ok: typeof a.ok === 'boolean' ? a.ok : null, canal: s(a.canal), motivo: s(a.motivo), ult4: s(a.destinatario_ult4), en: String(a.created_at),
  }));
  const validaciones: ValidacionHilo[] = ((exigir(rval as never, 'conversaciones.validaciones') ?? []) as unknown as Fila[]).map((x) => ({
    hitoId: String(x.viaje_hito_id), resultado: x.resultado === 'validado' || x.resultado === 'sin_coincidencia' ? x.resultado : 'sin_dato', motivo: s(x.motivo), fuente: s(x.fuente),
    distanciaM: num(x.distancia_m), toleranciaM: num(x.tolerancia_m) ?? 0, radioM: num(x.radio_m), medidaEn: s(x.medida_en), en: String(x.created_at),
  }));
  const eventos: EventoHilo[] = ((exigir(rev as never, 'conversaciones.eventos') ?? []) as unknown as Fila[]).filter((x) => esTipo(x.tipo_hito)).map((x) => ({
    id: Number(x.id), hitoTipo: x.tipo_hito as TipoHito, evento: String(x.evento), en: String(x.created_at),
  }));
  const escalaciones: EscalacionHilo[] = ((exigir(resc as never, 'conversaciones.escalaciones') ?? []) as unknown as Fila[]).map((x) => ({
    id: String(x.id), destino: String(x.destino), motivo: String(x.motivo), estado: x.estado === 'atendida' ? 'atendida' : 'abierta',
    resumen: String(x.resumen), en: String(x.creada_en), atendidaEn: s(x.atendida_en), nota: s(x.nota_atencion),
  }));
  const atencion = contactosDeAtencion(contactos.map((c) => ({ nombre: c.nombre, nivel: c.nivel, terminalId: c.terminalId, ult4: c.telefono.slice(-4) })), viaje.terminalId);
  const [oficina, entrantes] = await Promise.all([pOficina, pEntrantes]);
  return { viaje, hitos, avisos, validaciones, eventos, escalaciones, atencion, oficina, entrantes };
}

// ═══════════════════════════════════════════════════════════════════════════
// RESPONDER AL OPERADOR (1044)
// ═══════════════════════════════════════════════════════════════════════════

/** Tabla o función que aún no existe (la 1044 sin aplicar): se trata como «apagado», nunca como error de pantalla. */
const SIN_1044 = new Set(['42P01', 'PGRST205', '42883', 'PGRST202']);
const falta1044 = (e: unknown): boolean => SIN_1044.has((e as { code?: string } | null)?.code ?? '');

const MOTIVOS_FALLO: readonly string[] = ['ventana', 'vencido', 'plan', 'linea', 'telefono', 'whatsapp'];
const TOPE_MENSAJES_HILO = 200;
const TOPE_ENTRANTES = 100;
/** Sin fecha de aviso no se sabe desde cuándo se habla de ESTE viaje: solo lo del último día. */
const HORAS_ENTRANTES_SIN_AVISO = 24;

/** Los mensajes de la oficina en un viaje, con el nombre ACTUAL de quien escribió (no se congela: respeta un borrado ARCO). `null` = no se pudo leer. */
export async function leerMensajesOficina(tenantId: string, viajeId: string): Promise<MensajeOficinaHilo[] | null> {
  try {
    const { data, error } = await acotada(supabaseAdmin().from('conductor_mensaje_oficina')
      .select('id, texto, estado, motivo, creado_en, vence_en, autor:autor_id(nombre, email)')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('creado_en', { ascending: false }).order('id').limit(TOPE_MENSAJES_HILO), 'conversaciones.oficina');
    if (error) {
      if (falta1044(error)) return [];
      throw new Error(error.message);
    }
    return ((data ?? []) as unknown as Fila[]).map((f) => {
      const rel = (Array.isArray(f.autor) ? f.autor[0] : f.autor) as { nombre?: unknown; email?: unknown } | null | undefined;
      const estado = f.estado === 'enviado' || f.estado === 'entregado' || f.estado === 'fallo' ? f.estado : 'en_cola';
      return {
        id: String(f.id), texto: String(f.texto), autor: s(rel?.nombre) ?? s(rel?.email), estado,
        motivo: MOTIVOS_FALLO.includes(String(f.motivo)) ? (f.motivo as MotivoFalloOficina) : null, en: String(f.creado_en), venceEn: String(f.vence_en),
      };
    });
  } catch (e) {
    logger.warn('conversaciones.oficina_ilegible', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/**
 * Lo que el operador mandó por WhatsApp desde que se le avisó del viaje, de la bandeja durable. Esa tabla no tiene `tenant_id`: un
 * mensaje cuenta solo si entró por la línea de ESTA flota, o por la de plataforma cuando ninguna otra flota tiene ese teléfono.
 * Un dato de seguridad (clave de amago) nunca se enseña: se dice que llegó y se omite. `null` = no se pudo leer.
 */
export async function leerEntrantesDelOperador(tenantId: string, telefono: string, avisadoEn: string | null, ahora: Date = new Date()): Promise<EntranteHilo[] | null> {
  try {
    const variantes = variantesTelefono(telefono);
    const desde = avisadoEn ?? new Date(ahora.getTime() - HORAS_ENTRANTES_SIN_AVISO * 3_600_000).toISOString();
    // Las tres tablas que ligan un teléfono con una flota: también puede ser de la oficina o de un cliente de otra.
    const ajenoEn = (tabla: 'operador' | 'app_user' | 'vigia_contacto') =>
      // orden-no-importa: solo comprueba si existe alguna fila de otra flota
      acotada(supabaseAdmin().from(tabla).select('id').neq('tenant_id', tenantId).in('telefono', variantes).limit(1), 'conversaciones.telefono_ajeno');
    const [operador, oficina, cliente, eventos] = await Promise.all([
      ajenoEn('operador'), ajenoEn('app_user'), ajenoEn('vigia_contacto'),
      acotada(supabaseAdmin().from('wa_evento_pendiente')
        .select('id, recibido_en, tipo:evento->>type, texto:evento->>text, flota:evento->>tenantId, hora:evento->timestampMs')
        .in('evento->>from', variantes).gte('recibido_en', desde).order('recibido_en', { ascending: false }).order('id').limit(TOPE_ENTRANTES), 'conversaciones.entrantes'),
    ]);
    const compartido = [operador, oficina, cliente].map((r) => ((exigir(r as never, 'conversaciones.telefono_ajeno') ?? []) as unknown[]).length).some((n) => n > 0);
    const filas = (exigir(eventos as never, 'conversaciones.entrantes') ?? []) as unknown as Fila[];
    return filas
      .filter((f) => (s(f.flota) === null ? !compartido : f.flota === tenantId))
      .map((f) => {
        const texto = s(f.texto);
        const reservado = contieneDatoDeSeguridad(texto);
        const hora = num(f.hora);
        const clase = claseDeEntrante(String(f.tipo), texto);
        return { id: String(f.id), clase, texto: reservado || clase === 'boton' ? null : texto, reservado, en: hora !== null && hora > 0 ? new Date(hora).toISOString() : String(f.recibido_en) };
      });
  } catch (e) {
    logger.warn('conversaciones.entrantes_ilegibles', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** ¿Esta flota encendió las respuestas de la oficina? `no_disponible` = la 1044 no está aplicada. Lanza si la base no contesta. */
export async function leerInterruptorOficina(tenantId: string): Promise<'encendido' | 'apagado' | 'no_disponible'> {
  const { data, error } = await acotada(supabaseAdmin().from('conductor_oficina_config').select('responde').eq('tenant_id', tenantId).maybeSingle(), 'conversaciones.interruptor');
  if (error) {
    if (falta1044(error)) return 'no_disponible';
    throw new Error(`conversaciones.interruptor: ${error.message}`);
  }
  return (data as { responde?: unknown } | null)?.responde === true ? 'encendido' : 'apagado';
}

export async function guardarInterruptorOficina(tenantId: string, responde: boolean, usuarioId: string): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('conductor_oficina_config')
    .upsert({ tenant_id: tenantId, responde, actualizado_por: usuarioId, actualizado_en: new Date().toISOString() }, { onConflict: 'tenant_id' }), 'conversaciones.interruptor_guardar');
  if (error) throw new Error(`conversaciones.interruptor_guardar: ${error.message}`);
}

export interface ViajeParaResponder { viaje: ViajeContexto; vivo: boolean; operadorActivo: boolean; operadorConOposicion: boolean }

/** El viaje y su operador tal como están AHORA en la base (nunca lo que dice el formulario); `null` si no es de esta flota. Lanza si no se puede leer. */
export async function leerViajeParaResponder(tenantId: string, viajeId: string): Promise<ViajeParaResponder | null> {
  if (!UUID.test(viajeId)) return null;
  const r = await acotada(supabaseAdmin().from('viaje').select(COLUMNAS_VIAJE_CTX).eq('tenant_id', tenantId).eq('id', viajeId).maybeSingle(), 'conversaciones.viaje_responder');
  const f = exigir(r as never, 'conversaciones.viaje_responder') as Fila | null;
  if (!f) return null;
  const op = (Array.isArray(f.operador) ? f.operador[0] : f.operador) as { activo?: unknown; oposicion_automatizada?: unknown } | null;
  return { viaje: filaAViajeCtx(f), vivo: VIVOS.includes(String(f.estatus)), operadorActivo: op?.activo === true, operadorConOposicion: Boolean(op?.oposicion_automatizada) };
}

export const RESULTADOS_ENCOLAR = ['encolado', 'repetido', 'llave_usada', 'apagado', 'viaje_no_disponible', 'operador_no_disponible', 'limite'] as const;
export type ResultadoEncolar = (typeof RESULTADOS_ENCOLAR)[number];

/** Guarda el mensaje y su salida de WhatsApp en UNA transacción. Lanza si la base no lo confirmó. */
export async function encolarMensajeOficina(e: { tenantId: string; viajeId: string; autorId: string; texto: string; llave: string; payload: Record<string, unknown>; venceEn: Date }): Promise<ResultadoEncolar> {
  const { data, error } = await acotada(supabaseAdmin().rpc('encolar_mensaje_oficina', {
    p_tenant: e.tenantId, p_viaje: e.viajeId, p_autor: e.autorId, p_texto: e.texto, p_llave: e.llave, p_payload: e.payload, p_vence_en: e.venceEn.toISOString(),
  }), 'conversaciones.encolar');
  if (error) throw new Error(`conversaciones.encolar: ${error.message}`);
  const r = (data as { resultado?: unknown } | null)?.resultado;
  const conocido = RESULTADOS_ENCOLAR.find((x) => x === r);
  if (!conocido) throw new Error('conversaciones.encolar: respuesta inválida');
  return conocido;
}

/** Tras un mensaje de la oficina, cuánto espera el agente antes de volver a escribirle por su cuenta al mismo operador. */
export const MINUTOS_PERSONA_ATENDIENDO = 30;

/**
 * ¿Una persona le escribió hace poco al operador con ESTE teléfono? Mientras tanto el agente no le manda solicitudes ni
 * recordatorios de hitos (lo demás no se toca). Sin la 1044 es `false`: el agente sigue como hoy. Lanza si no se puede leer (quien llama NO envía).
 */
export async function hayPersonaAtendiendo(tenantId: string, telefono: string, ahora: Date = new Date()): Promise<boolean> {
  const desde = new Date(ahora.getTime() - MINUTOS_PERSONA_ATENDIENDO * 60_000).toISOString();
  // orden-no-importa: solo comprueba si existe alguna fila
  const { data, error } = await acotada(supabaseAdmin().from('conductor_mensaje_oficina').select('id, operador:operador_id!inner(telefono)')
    .eq('tenant_id', tenantId).neq('estado', 'fallo').gte('creado_en', desde).in('operador.telefono', variantesTelefono(telefono)).limit(1), 'conversaciones.persona_atendiendo');
  if (error) {
    if (falta1044(error)) return false;
    throw new Error(`conversaciones.persona_atendiendo: ${error.message}`);
  }
  return (data ?? []).length > 0;
}
