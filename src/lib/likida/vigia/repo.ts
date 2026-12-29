// ═══════════════════════════════════════════════════════════════════════════
// EL ACCESO A DATOS DEL VIGÍA — todo en UN archivo (mig. 0400).
//
// Implementa `RepoVigia` (lo que el servicio necesita), el servicio de estatus
// de viaje REAL (`ServicioEstatusViaje`) y las lecturas/escrituras del tablero.
// Vive junto para que la frontera de datos (`frontera_datos_guardiana.test.ts`)
// cuente UN archivo nuevo y no uno por tabla.
//
// ── REGLAS QUE ESTE ARCHIVO CUMPLE (y `repo.test.ts` comprueba) ─────────────
//   1. TODA consulta a una tabla con `tenant_id` filtra por él. Las dos únicas
//      que cruzan flotas a propósito son `contactoPorTelefono` (el webhook solo
//      trae el número: el teléfono ES la llave y es único entre activos) y
//      `conversacionesEnEspera` (el cron barre todas las flotas con el agente
//      encendido); ambas devuelven filas que luego se usan CON su propio tenant.
//   2. Las consultas pasan por `acotada` (tope de tiempo) y un error de la base
//      LANZA: «no pude preguntar» nunca se lee como «no hay nada».
//   3. El estatus de viaje se arma SOLO con viajes de ese tenant Y de ese cliente.
//   4. Nada de texto de cliente ni teléfonos en los logs.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { envPuesta } from '@/lib/env';
import { logger } from '@/lib/logger';
import { rateLimit } from '@/lib/ratelimit';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { acotada } from '../presupuesto';
import { IDS_POR_TANDA } from '../pg';
import { telefonoDeUsuario, telefonoJefeDe } from '../contactos';
import { telefonosRechazados } from '../telefono_pendiente';
import { trMensajes } from '@/lib/i18n/mensajes_tr';
import { variantesRemitente } from '../telefono_variantes';
import { normalizarTelefonoWa } from '../wa_ventana';
import { hashTelefono } from './servicio';
import { MAX_DIRECTORES_POR_NIVEL, unirDestinatarios, type ValoresDirector } from './respaldo_correo';
import { seleccionarEnEspera } from './escalamiento';
import { aTurnoDirector, esFechaValida, esTurnoDirector, filtrarPorTurno, NOCHE_POR_OMISION, ZONA_POR_OMISION, type VentanaNoche } from './turnos';
import type { RespuestaRapida } from './respuestas_rapidas';
import {
  datosUnidadVisibles, etapaDeViaje, ultimoHitoDe, type DatosUnidadCrudos, type DatosUnidadViaje, type EstatusViaje, type ResumenViaje, type ServicioEstatusViaje,
} from './estatus_viaje';
import { camposVisibles } from './aviso/privacidad';
import { copiaConfigGuardadaPorOmision, normalizarFilaConfig, type ConfigGuardadaSinAtender } from './sin_atender/config_guardada';
import { normalizarAlias } from './aviso/equivalencias';
import { estatusViaje as estatusDelConductor } from '../conductor/servicios';
import type { EstatusViaje as EstatusConductor } from '../conductor/estatus_viaje';
import { mezclarEstatus, parteDelConductor } from './desde_conductor';
import { adjuntosDeRespaldo, nombreDeAdjunto, nombreDeArchivo, pieDeAdjunto, rutaEsDeLaFlota, SEGUNDOS_URL_ADJUNTO, type ArchivoParaEnviar } from './adjuntos';
import { hoyMx } from '@/lib/formato';
import type {
  CambioReclamo, CorreoVencido, Destinatario, FilaEnEspera, NuevoEvento, NuevoSaliente, QuienToma, RepoVigia, ResultadoRecibir,
} from './puertos';
import {
  configApagada, configParaCliente, type ConfigVigia, type Contacto, type Conversacion, type DatosAvisoCorreo, type DestinatarioAviso, type Director,
  esModoAprobacion, ROLES_QUE_TOMAN, type Intencion, type MensajeVigia, type ModoAprobacion, type NivelDirector,
} from './tipos';

type Fila = Record<string, unknown>;

function exigir<T>(op: string, r: { data: T | null; error: { message: string; code?: string } | null }): T | null {
  if (r.error) throw new Error(`vigia.${op}: ${r.error.message}`);
  return r.data;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

// ── Mapeos fila → dominio ───────────────────────────────────────────────────

export function aConfig(f: Fila): ConfigVigia {
  return {
    tenantId: String(f.tenant_id),
    habilitado: f.habilitado === true,
    modoAprobacion: esModoAprobacion(f.modo_aprobacion) ? f.modo_aprobacion : 'siempre',
    autoenviarMinAprobaciones: num(f.autoenviar_min_aprobaciones) || 5,
    slaRespuestaMin: num(f.sla_respuesta_min) || 30,
    escalarNivel2Min: num(f.escalar_nivel2_min) || 60,
    // 0484: sin migrar la columna no existe → el valor de siempre.
    slaCriticoMin: num(f.sla_critico_min) || 10,
    molestiaAvisoNivel: num(f.molestia_aviso_nivel) === 3 ? 3 : 2,
    retencionDias: num(f.retencion_dias) || 180,
    avisoPrivacidadUrl: str(f.aviso_privacidad_url),
    // 0673: sin migrar la columna no existe → apagado.
    respaldoCorreo: f.respaldo_correo === true,
    // 0798: sin migrar la columna no existe → false (el copiloto de siempre, comportamiento idéntico).
    // 1039: `directo` contesta, así que manda sobre «solo avisar» (que se conserva para cuando la flota salga de ese modo).
    soloAvisar: f.solo_avisar === true && f.modo_aprobacion !== 'directo',
  };
}

export function aContacto(f: Fila): Contacto {
  return {
    id: String(f.id), tenantId: String(f.tenant_id), clienteId: String(f.cliente_id), telefono: String(f.telefono),
    nombre: str(f.nombre), gerenteUserId: str(f.gerente_user_id),
    estado: (f.estado === 'baja' || f.estado === 'suprimido' || f.estado === 'pendiente' ? f.estado : 'activo') as Contacto['estado'],
    consentimientoEn: str(f.consentimiento_en), optoutEn: str(f.optout_en), avisoPrivacidadEn: str(f.aviso_privacidad_en),
  };
}

export function aConversacion(f: Fila): Conversacion {
  return {
    id: String(f.id), tenantId: String(f.tenant_id), contactoId: String(f.contacto_id), clienteId: String(f.cliente_id),
    viajeId: str(f.viaje_id), estado: f.estado === 'cerrada' ? 'cerrada' : 'activa',
    control: f.control === 'humano' ? 'humano' : 'agente', tomadaPor: str(f.tomada_por),
    ultimaEntradaEn: str(f.ultima_entrada_en), ultimaSalidaEn: str(f.ultima_salida_en),
    sinRespuestaDesde: str(f.sin_respuesta_desde), entradasSinRespuesta: num(f.entradas_sin_respuesta),
    molestiaNivel: num(f.molestia_nivel), molestiaMotivos: Array.isArray(f.molestia_motivos) ? (f.molestia_motivos as string[]) : [],
    molestiaEn: str(f.molestia_en), prioridad: num(f.prioridad), escalamientoNivel: num(f.escalamiento_nivel), escaladoEn: str(f.escalado_en), atendidaEn: str(f.atendida_en),
  };
}

export function aMensaje(f: Fila): MensajeVigia {
  return {
    id: String(f.id), tenantId: String(f.tenant_id), conversacionId: String(f.conversacion_id),
    direccion: f.direccion === 'saliente' ? 'saliente' : 'entrante',
    autor: (f.autor === 'agente' || f.autor === 'humano' ? f.autor : 'cliente') as MensajeVigia['autor'],
    wamid: str(f.wamid), tipo: String(f.tipo ?? 'texto'), texto: typeof f.texto === 'string' ? f.texto : null,
    intencion: str(f.intencion) as Intencion | null, estado: String(f.estado) as MensajeVigia['estado'],
    respuestaA: str(f.respuesta_a), riesgo: str(f.riesgo) as MensajeVigia['riesgo'], autoenviado: f.autoenviado === true,
    editado: f.editado === true, aprobadoPor: str(f.aprobado_por), enviadoEn: str(f.enviado_en),
    via: str(f.via) as MensajeVigia['via'], error: str(f.error), senales: Array.isArray(f.senales) ? (f.senales as string[]) : [],
    adjuntos: adjuntosDeRespaldo(f.datos_respaldo),
    createdAt: String(f.created_at),
  };
}

export const COLS_CONTACTO = 'id, tenant_id, cliente_id, telefono, nombre, gerente_user_id, estado, consentimiento_en, optout_en, aviso_privacidad_en';
const COLS_CONV = 'id, tenant_id, contacto_id, cliente_id, viaje_id, estado, control, tomada_por, ultima_entrada_en, ultima_salida_en, sin_respuesta_desde, entradas_sin_respuesta, molestia_nivel, molestia_motivos, molestia_en, escalamiento_nivel, escalado_en, atendida_en';
/**
 * 0798: la columna `prioridad` solo existe si esa migración ya está en la base. Se declara con la misma bandera que la intención
 * «datos de la unidad» (`LIKIDA_VIGIA_DATOS_UNIDAD=si`, ver deps.ts): sin ella no se lee ni se escribe y el Vigía funciona como siempre.
 */
export function prioridadEnBase(): boolean {
  return envPuesta('LIKIDA_VIGIA_DATOS_UNIDAD') && String(process.env.LIKIDA_VIGIA_DATOS_UNIDAD).trim().toLowerCase() === 'si';
}
const colsConv = (): string => (prioridadEnBase() ? `${COLS_CONV}, prioridad` : COLS_CONV);
const COLS_MSG = 'id, tenant_id, conversacion_id, direccion, autor, wamid, tipo, texto, intencion, estado, respuesta_a, riesgo, autoenviado, editado, aprobado_por, enviado_en, via, error, senales, datos_respaldo, created_at';

// ═══════════════════════════════════════════════════════════════════════════
// ESTATUS DE VIAJE REAL: viaje + posicion + pod + factura + lo del Agente 5 «Conductor»,
// de UN cliente en UNA flota
// ═══════════════════════════════════════════════════════════════════════════

const ESTATUS_EN_CURSO = ['abierto', 'en_cuadre'];

/** Lo que el estatus real necesita de afuera (inyectable para pruebas). */
export interface DepsEstatusReal {
  /** El estatus que calcula el Conductor (hitos, cita/ETA, andén) de un viaje de ESA flota; `null` si no existe. */
  conductor(tenantId: string, viajeId: string): Promise<EstatusConductor | null>;
  /** Unidad, caja y operador del viaje, ya filtrados por privacidad (T-A4-24); por omisión `leerDatosUnidad`. */
  datosUnidad?(a: { tenantId: string; clienteId: string; viajeId: string; unidadId: string | null }): Promise<DatosUnidadViaje>;
}

export function crearEstatusViajeReal(d: DepsEstatusReal): ServicioEstatusViaje {
  return {
  async viajesEnCurso({ tenantId, clienteId }) {
    const db = supabaseAdmin();
    const { data, error } = await acotada(db.from('viaje')
      .select('id, folio, origen, destino')
      .eq('tenant_id', tenantId).eq('cliente_id', clienteId).in('estatus', ESTATUS_EN_CURSO)
      // Sin `regreso_en`: un viaje que ya va de regreso se entregó.
      .is('regreso_en', null)
      .order('created_at', { ascending: false }).order('id').limit(10), 'vigia.viajes_en_curso');
    const filas = exigir('viajes_en_curso', { data, error }) ?? [];
    return (filas as Fila[]).map((f): ResumenViaje => ({ viajeId: String(f.id), folio: str(f.folio), origen: str(f.origen), destino: str(f.destino) }));
  },

  async estatus({ tenantId, clienteId, viajeId, datosUnidad }) {
    const db = supabaseAdmin();
    // El viaje SOLO si es de ese cliente en esa flota: es el candado de aislamiento.
    const v = exigir('estatus_viaje', await acotada(db.from('viaje')
      .select('id, folio, origen, destino, estatus, unidad_id, llegada_en, descarga_en, regreso_en, fecha_inicio, created_at')
      .eq('id', viajeId).eq('tenant_id', tenantId).eq('cliente_id', clienteId).maybeSingle(), 'vigia.estatus_viaje')) as Fila | null;
    if (!v) return null;

    const llegadaEn = str(v.llegada_en); const descargaEn = str(v.descarga_en); const regresoEn = str(v.regreso_en);

    // Posición: la última de la unidad del viaje (si tiene unidad y GPS). Un error NO es «sin GPS»: sube.
    let posicion: EstatusViaje['posicion'] = null;
    const unidadId = str(v.unidad_id);
    if (unidadId) {
      const p = exigir('estatus_posicion', await acotada(db.from('posicion')
        .select('lat, lng, medida_en')
        .eq('tenant_id', tenantId).eq('unidad_id', unidadId)
        .order('medida_en', { ascending: false }).order('id', { ascending: false }).limit(1), 'vigia.estatus_posicion')) as Fila[] | null;
      const fila = p?.[0];
      if (fila && typeof fila.lat === 'number' && typeof fila.lng === 'number' && typeof fila.medida_en === 'string') {
        posicion = { lat: fila.lat, lng: fila.lng, medidaEn: fila.medida_en };
      }
    }

    // POD y factura: `null` si no se pudo leer (≠ «no hay»).
    let podRecibido: boolean | null = null;
    let documentos: EstatusViaje['documentos'] = null;
    try {
      const pods = exigir('estatus_pod', await acotada(db.from('pod')
        .select('id').eq('tenant_id', tenantId).eq('viaje_id', viajeId).eq('estado', 'subido').order('id').limit(1), 'vigia.estatus_pod')) as Fila[] | null;
      podRecibido = (pods?.length ?? 0) > 0;
      documentos = [{ nombre: 'Comprobante de entrega (POD)', estado: podRecibido ? 'entregado' : 'pendiente' }];
    } catch (e) {
      logger.warn('vigia.estatus_pod_ilegible', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }
    let facturaEmitida: boolean | null = null;
    try {
      const f1 = exigir('estatus_factura', await acotada(db.from('factura_emitida')
        .select('id').eq('tenant_id', tenantId).eq('viaje_id', viajeId).in('estatus', ['emitida', 'pagada']).order('id').limit(1), 'vigia.estatus_factura')) as Fila[] | null;
      let hay = (f1?.length ?? 0) > 0;
      if (!hay) {
        const ligas = exigir('estatus_factura_viaje', await acotada(db.from('factura_viaje')
          .select('factura_id').eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('factura_id').limit(20), 'vigia.estatus_factura_viaje')) as Fila[] | null;
        const ids = (ligas ?? []).map((l) => String(l.factura_id));
        if (ids.length > 0) {
          const f2 = exigir('estatus_factura_2', await acotada(db.from('factura_emitida')
            .select('id').eq('tenant_id', tenantId).in('id', ids).in('estatus', ['emitida', 'pagada']).order('id').limit(1), 'vigia.estatus_factura_2')) as Fila[] | null;
          hay = (f2?.length ?? 0) > 0;
        }
      }
      facturaEmitida = hay;
    } catch (e) {
      logger.warn('vigia.estatus_factura_ilegible', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }

    // Lo del Agente 5 «Conductor»: los cinco hitos, la cita/ETA de cada punto y si el operador está en un andén. Si no se
    // pudo leer, el viaje dice lo que digan sus sellos y SIN ETA (no se rellena: el Vigía contesta «lo consulto» y escala).
    let delConductor: EstatusConductor | null = null;
    try {
      const c = await d.conductor(tenantId, viajeId);
      // El viaje ya se verificó contra el cliente arriba; que el Conductor hable del MISMO viaje es la segunda llave.
      if (c && c.viajeId === viajeId) delConductor = c;
    } catch (e) {
      logger.warn('vigia.estatus_conductor_ilegible', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }
    const parte = parteDelConductor(delConductor);
    const base = {
      etapa: etapaDeViaje({ estatus: str(v.estatus), llegadaEn, descargaEn, regresoEn }),
      ultimoHito: ultimoHitoDe({ llegadaEn, descargaEn, regresoEn }),
    };
    const mezcla = mezclarEstatus(base, parte);
    // Un viaje que ya llegó a descarga no tiene «hora estimada de llegada» por decir.
    const yaLlego = mezcla.etapa === 'cerrado' || ['en_destino', 'descargando', 'entregado', 'regresando'].includes(mezcla.etapa);

    // T-A4-24: solo si alguien preguntó por la unidad. Si no se puede leer, el dato queda vacío (nunca inventado) y el
    // Vigía contesta «lo consulto» y escala.
    let delaUnidad: DatosUnidadViaje | null = null;
    if (datosUnidad === true) {
      try {
        delaUnidad = await (d.datosUnidad ?? leerDatosUnidad)({ tenantId, clienteId, viajeId, unidadId });
      } catch (e) {
        logger.warn('vigia.datos_unidad_ilegibles', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
        delaUnidad = DATOS_UNIDAD_VACIOS;
      }
    }

    return {
      viajeId: String(v.id), folio: str(v.folio), origen: str(v.origen), destino: str(v.destino),
      etapa: mezcla.etapa, ultimoHito: mezcla.ultimoHito, posicion, abiertoDesde: str(v.fecha_inicio) ?? str(v.created_at),
      etaIso: yaLlego ? null : parte.etaIso, etaFuente: yaLlego ? null : parte.etaFuente,
      citaCarga: parte.citaCarga, enAnden: parte.enAnden,
      adjuntos: podRecibido === true ? [{ clave: 'pod', nombre: nombreDeAdjunto('pod') }] : [],
      documentos, podRecibido, facturaEmitida,
      ...(delaUnidad ?? {}),
    };
  },
  };
}

// ── Datos de la unidad (T-A4-24) ────────────────────────────────────────────

/** Tablas de las migraciones 0795/0796: si aún no están en la base, esa fuente simplemente no aporta. */
const FUENTE_SIN_MIGRAR = new Set(['42P01', 'PGRST205']);

/** Como `exigir`, pero «la tabla aún no existe» es `null` (no hay dato) y no un error. Cualquier otro error LANZA. */
function leerOpcional<T>(op: string, r: { data: T | null; error: { message: string; code?: string } | null }): T | null {
  if (r.error && r.error.code && FUENTE_SIN_MIGRAR.has(r.error.code)) return null;
  return exigir(op, r);
}

const DATOS_UNIDAD_VACIOS: DatosUnidadViaje = { caja: null, placasCaja: null, estadoCaja: null, unidad: null, placasUnidad: null, operador: null };

const mayus = (v: string) => v.trim().toUpperCase();
const variantes = (v: string) => [...new Set([v, v.trim(), v.trim().toUpperCase()])];
const diaIso = (d: Date) => hoyMx(d);   // día calendario de México (el programa de despacho se escribe en hora local)

/**
 * Qué unidad, caja y operador lleva UN viaje de UN cliente, listo para decírselo (ya filtrado por privacidad).
 *   · el viaje se verifica contra (flota, cliente) antes de leer nada más: es el candado de aislamiento;
 *   · unidad y operador salen del propio viaje (`unidad_id`, `operador_id`), nunca del texto del cliente;
 *   · la CAJA sale de la fila del programa de despacho (0795) de esa unidad cuyo cliente, normalizado, es EL MISMO que el
 *     nombre del cliente del viaje. Sin esa coincidencia exacta (o con dos cajas distintas) no se da caja: «lo consulto».
 *     Cuando exista la tabla de alias (T-A4-11) la comparación pasará por ella;
 *   · placas y estado: captura manual de la fila, y si no, catálogo de cajas (0796) / ficha de la unidad;
 *   · una tabla de la 0795/0796 que aún no existe no aporta dato; un error de lectura LANZA (quien llama lo trata como «sin dato»).
 * Toda consulta lleva `tenant_id`.
 */
export async function leerDatosUnidad(
  a: { tenantId: string; clienteId: string; viajeId: string; unidadId: string | null; ahora?: Date },
): Promise<DatosUnidadViaje> {
  const db = supabaseAdmin();
  const { tenantId, clienteId, viajeId } = a;
  const ahora = a.ahora ?? new Date();

  const viaje = exigir('datos_unidad_viaje', await acotada(db.from('viaje')
    .select('id, operador_id, unidad_id').eq('id', viajeId).eq('tenant_id', tenantId).eq('cliente_id', clienteId).maybeSingle(), 'vigia.datos_unidad_viaje')) as Fila | null;
  if (!viaje) return DATOS_UNIDAD_VACIOS;
  const unidadId = str(viaje.unidad_id) ?? a.unidadId;
  const operadorId = str(viaje.operador_id);

  const crudos: DatosUnidadCrudos = { caja: null, placasCaja: null, estadoCaja: null, unidad: null, placasUnidad: null, operadorNombre: null };

  if (unidadId) {
    const u = exigir('datos_unidad_unidad', await acotada(db.from('unidad')
      .select('numero_economico, placas').eq('id', unidadId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.datos_unidad_unidad')) as Fila | null;
    crudos.unidad = str(u?.numero_economico);
    crudos.placasUnidad = str(u?.placas);
  }
  if (operadorId) {
    const o = exigir('datos_unidad_operador', await acotada(db.from('operador')
      .select('nombre').eq('id', operadorId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.datos_unidad_operador')) as Fila | null;
    crudos.operadorNombre = str(o?.nombre);
  }

  // La caja: solo de una fila del programa que sea de ESTE cliente y de ESTA unidad.
  let filaId: string | null = null;
  if (crudos.unidad) {
    const cli = exigir('datos_unidad_cliente', await acotada(db.from('cliente')
      .select('nombre').eq('id', clienteId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.datos_unidad_cliente')) as Fila | null;
    const nombreCliente = normalizarAlias(str(cli?.nombre));
    const filas = nombreCliente === '' ? [] : (leerOpcional('datos_unidad_programa', await acotada(db.from('programa_despacho_fila')
      .select('id, fecha, cliente, caja, unidad').eq('tenant_id', tenantId).eq('visible', true)
      .gte('fecha', diaIso(new Date(ahora.getTime() - 86_400_000))).lt('fecha', diaIso(new Date(ahora.getTime() + 2 * 86_400_000)))
      .in('unidad', variantes(crudos.unidad)).order('fecha', { ascending: false }).order('id').limit(20), 'vigia.datos_unidad_programa')) as Fila[] | null) ?? [];
    const propias = filas.filter((f) => str(f.unidad) !== null && mayus(String(f.unidad)) === mayus(crudos.unidad as string)
      && normalizarAlias(str(f.cliente)) === nombreCliente && str(f.caja) !== null);
    const ultima = propias.length > 0 ? String(propias[0].fecha) : null;
    const delDia = propias.filter((f) => String(f.fecha) === ultima);
    const cajas = new Set(delDia.map((f) => mayus(String(f.caja))));
    // Dos cajas distintas para la misma unidad y cliente en el mismo día: no se adivina cuál es.
    if (cajas.size === 1) {
      crudos.caja = String(delDia[0].caja).trim();
      filaId = String(delDia[0].id);
    }
  }

  if (crudos.caja) {
    const cat = (leerOpcional('datos_unidad_caja', await acotada(db.from('vigia_caja')
      .select('numero, placas, estado').eq('tenant_id', tenantId).in('numero', variantes(crudos.caja)).order('id').limit(5), 'vigia.datos_unidad_caja')) as Fila[] | null) ?? [];
    const fila = cat.find((c) => mayus(String(c.numero)) === mayus(crudos.caja as string));
    crudos.placasCaja = str(fila?.placas);
    crudos.estadoCaja = str(fila?.estado);
  }
  if (filaId) {
    const m = leerOpcional('datos_unidad_manual', await acotada(db.from('vigia_dato_viaje_manual')
      .select('operador_nombre, placas_unidad, placas_caja, estado_caja').eq('tenant_id', tenantId).eq('fila_id', filaId).maybeSingle(), 'vigia.datos_unidad_manual')) as Fila | null;
    if (m) {
      crudos.placasCaja = str(m.placas_caja) ?? crudos.placasCaja;
      crudos.estadoCaja = str(m.estado_caja) ?? crudos.estadoCaja;
      crudos.placasUnidad = str(m.placas_unidad) ?? crudos.placasUnidad;
      crudos.operadorNombre = crudos.operadorNombre ?? str(m.operador_nombre);
    }
  }

  // Privacidad: hasta que T-A4-23 guarde la política de la flota, rige la de por defecto (solo los seis campos visibles).
  return datosUnidadVisibles(crudos, camposVisibles(null, clienteId));
}

export const estatusViajeReal: ServicioEstatusViaje = crearEstatusViajeReal({ conductor: (tenantId, viajeId) => estatusDelConductor(tenantId, viajeId) });

/**
 * El archivo a adjuntar, de ESE cliente en ESA flota, con URL firmada de 10 min. Se busca por (flota, cliente, viaje): el
 * POD de un viaje de otro cliente de la misma flota (o de otra flota) devuelve `null`. Si la base no contesta LANZA.
 */
export async function archivoAdjuntoReal(a: { tenantId: string; clienteId: string; viajeId: string; clave: 'pod' }): Promise<ArchivoParaEnviar | null> {
  const db = supabaseAdmin();
  const v = exigir('adjunto_viaje', await acotada(db.from('viaje')
    .select('id, folio').eq('id', a.viajeId).eq('tenant_id', a.tenantId).eq('cliente_id', a.clienteId).maybeSingle(), 'vigia.adjunto_viaje')) as Fila | null;
  if (!v) return null;
  const pods = exigir('adjunto_pod', await acotada(db.from('pod')
    .select('storage_path').eq('tenant_id', a.tenantId).eq('viaje_id', a.viajeId).eq('estado', 'subido').order('id').limit(1), 'vigia.adjunto_pod')) as Fila[] | null;
  const ruta = str(pods?.[0]?.storage_path);
  if (!ruta || !rutaEsDeLaFlota(a.tenantId, ruta)) return null;
  const { data, error } = await acotada(db.storage.from('comprobantes').createSignedUrl(ruta, SEGUNDOS_URL_ADJUNTO), 'vigia.adjunto_firma');
  if (error || !data?.signedUrl) {
    logger.warn('vigia.adjunto_no_firmado', { tenant: a.tenantId, err: error?.message ?? 'sin url' });
    return null;
  }
  const folio = str(v.folio);
  return { url: data.signedUrl, nombre: nombreDeArchivo(a.clave, folio, ruta), pie: pieDeAdjunto(a.clave, folio) };
}

// ═══════════════════════════════════════════════════════════════════════════
// EL REPO
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Los clientes con al menos un grupo CRÍTICO, como `tenant:cliente`. Una base sin la 0484 (tabla inexistente) o una lectura que
 * falla NO tira el barrido: sin el dato, el cliente se atiende con el plazo general (nunca con uno más laxo que el de siempre).
 */
async function clientesCriticos(tenants: string[]): Promise<Set<string>> {
  try {
    const { data, error } = await acotada(supabaseAdmin().from('vigia_grupo').select('tenant_id, cliente_id').in('tenant_id', tenants).eq('critico', true).order('id').limit(5000), 'vigia.clientes_criticos');
    if (error) throw new Error(error.message);
    return new Set(((data ?? []) as Fila[]).map((f) => `${String(f.tenant_id)}:${String(f.cliente_id)}`));
  } catch (e) {
    logger.warn('vigia.clientes_criticos_no_leidos', { err: e instanceof Error ? e.message : String(e) });
    return new Set();
  }
}

/** Cuántas flotas caben en un filtro `or` de la cola del barrido. */
const FLOTAS_POR_CONSULTA = 40;
/** Cuántas flotas encendidas se leen por página y el fusible total (una pasada del cron no recorre más). */
const PAGINA_CONFIG = 500;
const MAX_FLOTAS_EN_ESPERA = 20_000;
/** Páginas de `limite*3` conversaciones por tanda de flotas en una pasada del barrido (fusible). */
const MAX_PAGINAS_EN_ESPERA = 10;

/** La 0647 (y la 0673/0674) aún no están en la base: no hay tabla ni función. */
const SIN_0647 = new Set(['42P01', 'PGRST205', '42883', 'PGRST202']);
/** Tope de contactos de «servicio al cliente» por flota (el mismo de la RPC de 0798). */
export const MAX_SERVICIO_CLIENTE = 10;
const sinMigrar = (e: { code?: string } | null | undefined): boolean => !!e?.code && SIN_0647.has(e.code);

/** El destino de SIEMPRE (antes de la lista de directores): nivel 1 el gerente del cliente o el jefe de la flota, nivel 2 el dueño. */
async function destinoDeSiempre(tenantId: string, contacto: Contacto, nivel: 1 | 2): Promise<Destinatario | null> {
  if (nivel === 1) {
    if (contacto.gerenteUserId) {
      const tel = await telefonoDeUsuario(contacto.gerenteUserId, tenantId);
      if (tel) return { userId: contacto.gerenteUserId, telefono: normalizarTelefonoWa(tel) };
    }
    const jefe = await telefonoJefeDe(tenantId);
    return jefe ? { userId: null, telefono: normalizarTelefonoWa(jefe) } : null;
  }
  const f = exigir('destinatario_dueno', await acotada(supabaseAdmin().from('app_user')
    .select('id, telefono, activo').eq('tenant_id', tenantId).eq('rol', 'flota_admin')
    .or('activo.is.null,activo.eq.true').not('telefono', 'is', null).order('id').limit(5), 'vigia.destinatario_dueno')) as Fila[] | null;
  const dueno = (f ?? []).find((x) => x.activo !== false && str(x.telefono));
  return dueno ? { userId: String(dueno.id), telefono: normalizarTelefonoWa(String(dueno.telefono)) } : null;
}

function aDatosCorreo(d: unknown): DatosAvisoCorreo {
  const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
  const motivos = ['sin_respuesta', 'molestia', 'pide_humano', 'sin_dato', 'folio_ajeno'] as const;
  return {
    cliente: typeof o.cliente === 'string' && o.cliente ? o.cliente : 'Un cliente',
    motivo: (motivos as readonly string[]).includes(String(o.motivo)) ? (o.motivo as DatosAvisoCorreo['motivo']) : 'sin_respuesta',
    minutos: num(o.minutos), nivel: num(o.nivel) === 2 ? 2 : 1,
  };
}

export function aDirector(f: Fila): Director {
  return {
    id: String(f.id), nivel: num(f.nivel) === 2 ? 2 : 1, nombre: String(f.nombre ?? ''), telefono: str(f.telefono), correo: str(f.correo),
  };
}

/** La columna `turno` (0798) aún no existe en la base: se lee la lista como antes (todos «siempre»). */
const sinColumna = (e: { code?: string } | null | undefined): boolean => e?.code === '42703' || e?.code === 'PGRST204';

/** 0798: la zona IANA y los festivos de la flota para decidir turnos. Sin tabla/columna (base sin 0798) es la zona de omisión y sin festivos. */
async function contextoDeTurnos(tenantId: string): Promise<{ zona: string; festivos: string[]; noche: VentanaNoche }> {
  const z = await acotada(supabaseAdmin().from('tenant').select('zona_horaria').eq('id', tenantId).maybeSingle(), 'vigia.turnos_zona');
  if (z.error && !sinMigrar(z.error) && !sinColumna(z.error)) throw new Error(`vigia.turnos_zona: ${z.error.message}`);
  const zona = str((z.data as Fila | null)?.zona_horaria) ?? ZONA_POR_OMISION;
  const f = await acotada(supabaseAdmin().from('vigia_festivo').select('fecha').eq('tenant_id', tenantId).order('fecha').order('id').limit(400), 'vigia.turnos_festivos');
  if (f.error && !sinMigrar(f.error)) throw new Error(`vigia.turnos_festivos: ${f.error.message}`);
  const festivos = ((f.error ? [] : f.data ?? []) as Fila[]).map((x) => String(x.fecha ?? '').slice(0, 10)).filter(esFechaValida);
  return { zona, festivos, noche: await nocheDeLaFlota(tenantId) };
}

/**
 * 1005: la noche de la flota (`vigia_sin_atender_config.noche_*`). Sin fila, sin columnas (base sin la 1005) o a medias es `NOCHE_POR_OMISION` (20 a 7).
 * Un error distinto de «tabla o columna ausente» LANZA: no se decide a quién avisar de noche sobre una lectura que no se hizo.
 */
async function nocheDeLaFlota(tenantId: string): Promise<VentanaNoche> {
  const r = await acotada(supabaseAdmin().from('vigia_sin_atender_config').select('noche_desde_hora, noche_hasta_hora').eq('tenant_id', tenantId).maybeSingle(), 'vigia.turnos_noche');
  if (r.error) {
    if (sinMigrar(r.error) || sinColumna(r.error)) return { ...NOCHE_POR_OMISION };
    throw new Error(`vigia.turnos_noche: ${r.error.message}`);
  }
  const f = (r.data ?? {}) as Fila;
  const ok = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 23;
  return ok(f.noche_desde_hora) && ok(f.noche_hasta_hora) ? { desdeHora: f.noche_desde_hora, hastaHora: f.noche_hasta_hora } : { ...NOCHE_POR_OMISION };
}

/**
 * La lista de directores de un nivel (0673). Sin la tabla (base sin migrar) es lista vacía: queda el destino de siempre.
 * 0798: quien tiene turno `noche` o `festivos_y_fin_de_semana` solo entra en su turno (hora local de la flota). Si el filtro deja
 * el nivel vacío, caen TODOS: nunca se queda un nivel sin destinatario por la sobrescritura de turnos. `ahora` solo lo cambian las pruebas.
 */
async function directoresDeNivel(tenantId: string, nivel: NivelDirector, ahora: Date = new Date()): Promise<Director[]> {
  const consulta = (columnas: string) => acotada(supabaseAdmin().from('vigia_director')
    .select(columnas).eq('tenant_id', tenantId).eq('nivel', nivel).order('created_at').order('id').limit(20), 'vigia.directores_nivel');
  let r = await consulta('id, nivel, nombre, telefono, correo, turno');
  if (r.error && sinColumna(r.error)) r = await consulta('id, nivel, nombre, telefono, correo');   // base sin 0798: todos «siempre»
  if (r.error) {
    if (!sinMigrar(r.error)) throw new Error(`vigia.directores_nivel: ${r.error.message}`);
    return [];
  }
  const filas = (r.data ?? []) as unknown as Fila[];
  const conTurno = filas.map((f) => ({ director: aDirector(f), turno: aTurnoDirector(f.turno) }));
  if (conTurno.every((d) => d.turno === 'siempre')) return conTurno.map((d) => d.director);
  const { zona, festivos, noche } = await contextoDeTurnos(tenantId);
  const { lista, cayoATodos } = filtrarPorTurno(conTurno, ahora, zona, festivos, noche);
  if (cayoATodos) logger.warn('vigia.turnos_nivel_sin_turno', { tenant: tenantId, nivel });
  return lista.map((d) => d.director);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 0798: a quién avisar como «servicio al cliente» para un cliente: los contactos activos de la flota que son para ese cliente
 * o para todos (`cliente_id` null). Sin lista (o sin la migración 0798) es vacío: quien llama sigue con gerente/director como hoy.
 * Un `clienteId` que no es un uuid no entra al filtro: solo se consideran los contactos «para todos».
 */
async function servicioDeCliente(tenantId: string, clienteId: string | null): Promise<DestinatarioAviso[]> {
  let q = supabaseAdmin().from('vigia_servicio_cliente')
    .select('id, nombre, telefono, correo').eq('tenant_id', tenantId).eq('activo', true);
  q = clienteId && UUID_RE.test(clienteId) ? q.or(`cliente_id.is.null,cliente_id.eq.${clienteId}`) : q.is('cliente_id', null);
  const r = await acotada(q.order('created_at').order('id').limit(MAX_SERVICIO_CLIENTE), 'vigia.servicio_cliente');
  if (r.error) {
    if (!sinMigrar(r.error)) throw new Error(`vigia.servicio_cliente: ${r.error.message}`);
    return [];
  }
  return unirDestinatarios(((r.data ?? []) as Fila[])
    .map((f): DestinatarioAviso => ({ userId: null, directorId: null, nombre: str(f.nombre), telefono: str(f.telefono), correo: str(f.correo) }))
    .filter((d) => d.telefono || d.correo));
}

/** Teléfono y correo del gerente asignado a un cliente (solo si es de ESTA flota y está activo). */
async function avisableDeUsuario(tenantId: string, userId: string): Promise<{ telefono: string | null; correo: string | null } | null> {
  const f = exigir('avisable_usuario', await acotada(supabaseAdmin().from('app_user')
    .select('telefono, email, activo').eq('id', userId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.avisable_usuario')) as Fila | null;
  if (!f || f.activo === false) return null;
  return { telefono: str(f.telefono) ? normalizarTelefonoWa(String(f.telefono)) : null, correo: str(f.email) };
}

export function crearRepoVigia(): RepoVigia {
  return {
    // 0647. Sin la tabla (base sin migrar) o con un error de lectura, no hay respuestas rápidas y el borrador sale como siempre.
    async respuestasRapidas(tenantId) {
      const r = await acotada(supabaseAdmin().from('vigia_respuesta_rapida')
        .select('id, tema, pregunta, texto, usos').eq('tenant_id', tenantId).eq('estado', 'aprobada').order('id').limit(200), 'vigia.respuestas_rapidas');
      if (r.error) {
        if (!(r.error.code && SIN_0647.has(r.error.code))) logger.warn('vigia.respuestas_rapidas_fallo', { err: r.error.message });
        return [];
      }
      return ((r.data ?? []) as Fila[]).map((f) => ({
        id: String(f.id), tema: String(f.tema) as RespuestaRapida['tema'], pregunta: String(f.pregunta), texto: String(f.texto), usos: num(f.usos),
      }));
    },

    async usarRespuestaRapida(tenantId, id) {
      const r = await acotada(supabaseAdmin().rpc('vigia_respuesta_rapida_usar', { p_tenant: tenantId, p_id: id }), 'vigia.usar_respuesta_rapida');
      if (r.error && !(r.error.code && SIN_0647.has(r.error.code))) logger.warn('vigia.usar_respuesta_rapida_fallo', { err: r.error.message });
    },

    async clienteCritico(tenantId, clienteId) {
      return (await clientesCriticos([tenantId])).has(`${tenantId}:${clienteId}`);
    },

    estatus: estatusViajeReal,
    archivoAdjunto: archivoAdjuntoReal,

    async config(tenantId) {
      const f = exigir('config', await acotada(supabaseAdmin().from('vigia_config')
        .select('*').eq('tenant_id', tenantId).maybeSingle(), 'vigia.config')) as Fila | null;
      if (!f) return configApagada(tenantId);
      const c = aConfig(f);
      // CT-A345-23 (IN4-23): el autoenvio se bloquea al GUARDAR bajo el perfil, pero una fila que llegue con `autoenviar_bajo_riesgo` por otra
      // via se autoenviaria. Aqui, en la lectura que alimenta a toda la politica, se fuerza `siempre` (falla cerrado: perfil ilegible = restrictivo).
      // `directo` SÍ vale bajo el perfil: lo eligió la flota y no depende de aprobaciones previas.
      if (c.modoAprobacion === 'autoenviar_bajo_riesgo' && (await perfilDeTenant(tenantId)) === 'cinco_agentes') return { ...c, modoAprobacion: 'siempre' };
      return c;
    },

    // Cruza flotas A PROPÓSITO: el webhook solo trae el número. Un número ACTIVO
    // pertenece a UNA flota (índice único parcial de la 0400); el resto de la
    // atención usa el `tenantId` del contacto que vuelve de aquí.
    async contactoPorTelefono(telefono) {
      const filas = exigir('contacto_por_telefono', await acotada(supabaseAdmin().from('vigia_contacto')
        .select(COLS_CONTACTO).eq('telefono', normalizarTelefonoWa(telefono)).in('estado', ['activo', 'baja']).order('id').limit(5), 'vigia.contacto_por_telefono')) as Fila[] | null;
      const lista = (filas ?? []).map(aContacto);
      return lista.find((c) => c.estado === 'activo') ?? lista[0] ?? null;
    },

    // Cruza flotas cuando el mensaje entró por el número de la plataforma (el webhook solo trae el número): cada fila vuelve con SU flota y el
    // llamador solo la usa si el mensaje del botón es de esa misma flota.
    async quienPuedeTomar(telefono, tenantId) {
      const tels = variantesRemitente(telefono);
      const db = supabaseAdmin();
      const por = new Map<string, QuienToma>();
      const anotar = (f: Fila, userId: string | null) => {
        const t = str(f.tenant_id);
        if (!t || (tenantId && t !== tenantId)) return;
        const previo = por.get(t);
        por.set(t, { tenantId: t, userId: previo?.userId ?? userId, nombre: previo?.nombre ?? str(f.nombre) });
      };
      const qCuentas = db.from('app_user').select('id, tenant_id, nombre, activo').in('telefono', tels).in('rol', [...ROLES_QUE_TOMAN]).or('activo.is.null,activo.eq.true');
      const cuentas = exigir('toma_cuenta', await acotada((tenantId ? qCuentas.eq('tenant_id', tenantId) : qCuentas).order('id').limit(20), 'vigia.toma_cuenta')) as Fila[] | null;
      for (const f of cuentas ?? []) if (f.activo !== false) anotar(f, str(f.id));
      const qDirs = db.from('vigia_director').select('tenant_id, nombre').in('telefono', tels);
      const dirs = await acotada((tenantId ? qDirs.eq('tenant_id', tenantId) : qDirs).order('id').limit(20), 'vigia.toma_director');
      if (dirs.error && !sinMigrar(dirs.error)) throw new Error(`vigia.toma_director: ${dirs.error.message}`);
      for (const f of (dirs.error ? [] : dirs.data ?? []) as Fila[]) anotar(f, null);
      const qServ = db.from('vigia_servicio_cliente').select('tenant_id, nombre').in('telefono', tels).eq('activo', true);
      const serv = await acotada((tenantId ? qServ.eq('tenant_id', tenantId) : qServ).order('id').limit(20), 'vigia.toma_servicio');
      if (serv.error && !sinMigrar(serv.error)) throw new Error(`vigia.toma_servicio: ${serv.error.message}`);
      for (const f of (serv.error ? [] : serv.data ?? []) as Fila[]) anotar(f, null);
      return [...por.values()];
    },

    async nombreFlota(tenantId) {
      const f = exigir('nombre_flota', await acotada(supabaseAdmin().from('tenant')
        .select('nombre, razon_social').eq('id', tenantId).maybeSingle(), 'vigia.nombre_flota')) as Fila | null;
      return str(f?.razon_social) ?? str(f?.nombre) ?? 'tu flota';
    },

    async nombreCliente(tenantId, clienteId) {
      const f = exigir('nombre_cliente', await acotada(supabaseAdmin().from('cliente')
        .select('nombre').eq('id', clienteId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.nombre_cliente')) as Fila | null;
      return str(f?.nombre);
    },

    async recibir(a) {
      const { data, error } = await acotada(supabaseAdmin().rpc('vigia_recibir_mensaje', {
        p_tenant: a.tenantId, p_contacto: a.contactoId, p_wamid: a.wamid, p_tipo: a.tipo, p_texto: a.texto, p_ahora: a.ahora.toISOString(),
      }), 'vigia.recibir');
      if (error) throw new Error(`vigia.recibir: ${error.message}`);
      const fila = (Array.isArray(data) ? data[0] : data) as Fila | undefined;
      if (!fila || !fila.mensaje_id || !fila.conversacion_id) throw new Error('vigia.recibir: la base devolvió otra forma (¿migración 0400 sin aplicar?)');
      const r: ResultadoRecibir = { mensajeId: String(fila.mensaje_id), conversacionId: String(fila.conversacion_id), duplicado: fila.duplicado === true };
      return r;
    },

    async conversacion(tenantId, id) {
      const f = exigir('conversacion', await acotada(supabaseAdmin().from('vigia_conversacion')
        .select(colsConv()).eq('id', id).eq('tenant_id', tenantId).maybeSingle(), 'vigia.conversacion')) as Fila | null;
      return f ? aConversacion(f) : null;
    },

    async mensaje(tenantId, id) {
      const f = exigir('mensaje', await acotada(supabaseAdmin().from('vigia_mensaje')
        .select(COLS_MSG).eq('id', id).eq('tenant_id', tenantId).maybeSingle(), 'vigia.mensaje')) as Fila | null;
      return f ? aMensaje(f) : null;
    },

    async contactoDe(tenantId, conversacionId) {
      const conv = exigir('contacto_de_conv', await acotada(supabaseAdmin().from('vigia_conversacion')
        .select('contacto_id').eq('id', conversacionId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.contacto_de_conv')) as Fila | null;
      if (!conv) return null;
      const c = exigir('contacto_de', await acotada(supabaseAdmin().from('vigia_contacto')
        .select(COLS_CONTACTO).eq('id', String(conv.contacto_id)).eq('tenant_id', tenantId).maybeSingle(), 'vigia.contacto_de')) as Fila | null;
      return c ? aContacto(c) : null;
    },

    async ultimoEntranteId(tenantId, conversacionId) {
      const f = exigir('ultimo_entrante', await acotada(supabaseAdmin().from('vigia_mensaje')
        .select('id').eq('tenant_id', tenantId).eq('conversacion_id', conversacionId).eq('direccion', 'entrante')
        .order('created_at', { ascending: false }).order('id').limit(1), 'vigia.ultimo_entrante')) as Fila[] | null;
      return f?.[0] ? String(f[0].id) : null;
    },

    async entrantesRecientes(tenantId, conversacionId, desde, limite) {
      const f = exigir('entrantes_recientes', await acotada(supabaseAdmin().from('vigia_mensaje')
        .select('texto, created_at').eq('tenant_id', tenantId).eq('conversacion_id', conversacionId).eq('direccion', 'entrante')
        .gte('created_at', desde.toISOString()).order('created_at', { ascending: true }).order('id').limit(limite), 'vigia.entrantes_recientes')) as Fila[] | null;
      return (f ?? []).map((x) => ({ texto: typeof x.texto === 'string' ? x.texto : null, creadoEn: String(x.created_at) }));
    },

    async anotarClasificacion(tenantId, mensajeId, c) {
      const { error } = await acotada(supabaseAdmin().from('vigia_mensaje')
        .update({ intencion: c.intencion, confianza: Math.round(c.confianza * 100) / 100, clasificador: c.clasificador, senales: c.senales })
        .eq('id', mensajeId).eq('tenant_id', tenantId), 'vigia.anotar_clasificacion');
      if (error) throw new Error(`vigia.anotar_clasificacion: ${error.message}`);
    },

    async crearSaliente(tenantId, n: NuevoSaliente) {
      const db = supabaseAdmin();
      const { data, error } = await acotada(db.from('vigia_mensaje').insert({
        tenant_id: tenantId, conversacion_id: n.conversacionId, direccion: 'saliente', autor: n.autor, tipo: 'texto', texto: n.texto,
        estado: n.estado, respuesta_a: n.respuestaA, intencion: n.intencion, riesgo: n.riesgo, datos_respaldo: n.datosRespaldo,
        senales: n.senales, autoenviado: n.autoenviado, aprobado_por: n.aprobadoPor, aprobado_en: n.estado === 'aprobado' ? new Date().toISOString() : null,
      }).select('id').single(), 'vigia.crear_saliente');
      if (!error && data) return { id: String((data as Fila).id), creado: true };
      // 23505 = ya hay una respuesta del agente para ese entrante (índice único de la 0400): otra pasada la redactó.
      if (error?.code === '23505' && n.respuestaA) {
        const previo = exigir('crear_saliente_previo', await acotada(db.from('vigia_mensaje')
          .select('id').eq('tenant_id', tenantId).eq('respuesta_a', n.respuestaA).eq('autor', 'agente').order('id').limit(1), 'vigia.crear_saliente_previo')) as Fila[] | null;
        if (previo?.[0]) return { id: String(previo[0].id), creado: false };
      }
      throw new Error(`vigia.crear_saliente: ${error?.message ?? 'sin datos'}`);
    },

    async reclamarEstado(tenantId, mensajeId, de, a, cambio: CambioReclamo = {}) {
      const parche: Fila = { estado: a };
      if (cambio.aprobadoPor !== undefined) parche.aprobado_por = cambio.aprobadoPor;
      if (a === 'aprobado') parche.aprobado_en = new Date().toISOString();
      if (cambio.editado !== undefined) parche.editado = cambio.editado;
      if (cambio.texto !== undefined) parche.texto = cambio.texto;
      if (cambio.motivoRechazo !== undefined) parche.motivo_rechazo = cambio.motivoRechazo;
      const filas = exigir('reclamar_estado', await acotada(supabaseAdmin().from('vigia_mensaje')
        .update(parche).eq('id', mensajeId).eq('tenant_id', tenantId).eq('direccion', 'saliente').in('estado', de)
        .select(COLS_MSG), 'vigia.reclamar_estado')) as Fila[] | null;
      // Cero filas = otro lo ganó (o ya no está en ese estado): NO es un error.
      return filas && filas.length > 0 ? aMensaje(filas[0]) : null;
    },

    async marcarEnviado(tenantId, mensajeId, a) {
      const { error } = await acotada(supabaseAdmin().from('vigia_mensaje')
        .update({ estado: 'enviado', via: a.via, wamid: a.wamid, enviado_en: a.ahora.toISOString(), error: null })
        .eq('id', mensajeId).eq('tenant_id', tenantId), 'vigia.marcar_enviado');
      if (error) throw new Error(`vigia.marcar_enviado: ${error.message}`);
    },

    async marcarFallido(tenantId, mensajeId, err) {
      const { error } = await acotada(supabaseAdmin().from('vigia_mensaje')
        .update({ estado: 'fallido', error: err.slice(0, 300) }).eq('id', mensajeId).eq('tenant_id', tenantId), 'vigia.marcar_fallido');
      if (error) throw new Error(`vigia.marcar_fallido: ${error.message}`);
    },

    async corregirEnvio(tenantId, mensajeId, wamid, cambio) {
      const parche = 'error' in cambio
        ? { estado: 'fallido', error: cambio.error.slice(0, 300) }
        : { via: cambio.via, wamid: cambio.wamid };
      const { data, error } = await acotada(supabaseAdmin().from('vigia_mensaje')
        .update(parche).eq('id', mensajeId).eq('tenant_id', tenantId).eq('estado', 'enviado').eq('wamid', wamid).select('id'), 'vigia.corregir_envio');
      if (error) throw new Error(`vigia.corregir_envio: ${error.message}`);
      return ((data ?? []) as Fila[]).length > 0;
    },

    async reanudarEspera(tenantId, conversacionId, desde) {
      const { error } = await acotada(supabaseAdmin().from('vigia_conversacion')
        .update({ sin_respuesta_desde: desde.toISOString(), updated_at: new Date().toISOString() })
        .eq('id', conversacionId).eq('tenant_id', tenantId).eq('estado', 'activa').is('sin_respuesta_desde', null), 'vigia.reanudar_espera');
      if (error) throw new Error(`vigia.reanudar_espera: ${error.message}`);
    },

    async marcarAvisoGerente(tenantId, mensajeId, ahora) {
      const { error } = await acotada(supabaseAdmin().from('vigia_mensaje')
        .update({ aviso_gerente_en: ahora.toISOString() }).eq('id', mensajeId).eq('tenant_id', tenantId), 'vigia.marcar_aviso_gerente');
      if (error) throw new Error(`vigia.marcar_aviso_gerente: ${error.message}`);
    },

    async aprobacionesSinEditar(tenantId, intencion) {
      const { count, error } = await acotada(supabaseAdmin().from('vigia_mensaje')
        .select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId).eq('intencion', intencion).eq('autor', 'agente')
        .eq('editado', false).eq('autoenviado', false).not('aprobado_por', 'is', null).eq('estado', 'enviado'), 'vigia.aprobaciones_sin_editar');
      if (error) throw new Error(`vigia.aprobaciones_sin_editar: ${error.message}`);
      return count ?? 0;
    },

    async pendientesDeHilo(tenantId, conversacionId) {
      const f = exigir('pendientes_de_hilo', await acotada(supabaseAdmin().from('vigia_mensaje')
        .select('id').eq('tenant_id', tenantId).eq('conversacion_id', conversacionId).eq('direccion', 'saliente')
        .in('estado', ['pendiente_aprobacion', 'borrador']).order('id').limit(50), 'vigia.pendientes_de_hilo')) as Fila[] | null;
      return (f ?? []).map((x) => String(x.id));
    },

    async actualizarConversacion(tenantId, id, p, guarda) {
      const m: Record<string, string> = {
        viajeId: 'viaje_id', molestiaNivel: 'molestia_nivel', molestiaMotivos: 'molestia_motivos', molestiaEn: 'molestia_en',
        escalamientoNivel: 'escalamiento_nivel', escaladoEn: 'escalado_en', control: 'control', tomadaPor: 'tomada_por',
        tomadaEn: 'tomada_en', atendidaEn: 'atendida_en', atendidaPor: 'atendida_por', prioridad: 'prioridad',
      };
      const parche: Fila = { updated_at: new Date().toISOString() };
      for (const [k, v] of Object.entries(p)) if (m[k] !== undefined && v !== undefined) parche[m[k]] = v;
      let q = supabaseAdmin().from('vigia_conversacion').update(parche).eq('id', id).eq('tenant_id', tenantId);
      // Condicional (barrido): si el gerente contestó entre la lectura y esta escritura, `sin_respuesta_desde` ya no coincide y no se toca nada.
      if (guarda) {
        q = q.eq('sin_respuesta_desde', guarda.sinRespuestaDesde);
        if (guarda.nivelMenorA !== undefined) q = q.lt('escalamiento_nivel', guarda.nivelMenorA);
      }
      const { data, error } = await acotada(q.select('id'), 'vigia.actualizar_conversacion');
      if (error) throw new Error(`vigia.actualizar_conversacion: ${error.message}`);
      return ((data ?? []) as Fila[]).length > 0;
    },

    async marcarRespondida(tenantId, conversacionId, ahora, respondeHastaCrudo) {
      // PostgREST devuelve `+00:00`; en un filtro `.or()` el `+` se leería como espacio. Se normaliza a ISO con `Z`.
      const msCorte = respondeHastaCrudo ? Date.parse(respondeHastaCrudo) : NaN;
      const respondeHasta = Number.isFinite(msCorte) ? new Date(msCorte).toISOString() : undefined;
      const reinicio = {
        sin_respuesta_desde: null, entradas_sin_respuesta: 0, escalamiento_nivel: 0, escalado_en: null, atendida_en: null, atendida_por: null,
        molestia_nivel: 0, molestia_motivos: [], molestia_en: null, ultima_salida_en: ahora.toISOString(), updated_at: ahora.toISOString(),
        ...(prioridadEnBase() ? { prioridad: 0 } : {}),
      };
      let q = supabaseAdmin().from('vigia_conversacion').update(reinicio).eq('id', conversacionId).eq('tenant_id', tenantId);
      // A39-S59-01: el reinicio total solo si NO llegó nada del cliente después de lo que se contestó (condicional en la base:
      // un mensaje que entra entre la lectura y esta escritura no se pierde).
      if (respondeHasta) q = q.or(`ultima_entrada_en.is.null,ultima_entrada_en.lte.${respondeHasta}`);
      const { data, error } = await acotada(q.select('id'), 'vigia.marcar_respondida');
      if (error) throw new Error(`vigia.marcar_respondida: ${error.message}`);
      if (respondeHasta && ((data ?? []) as Fila[]).length === 0) {
        // Hay un mensaje posterior sin responder: solo se anota la salida; el reloj, la insistencia y la escalera siguen.
        const { error: err2 } = await acotada(supabaseAdmin().from('vigia_conversacion')
          .update({ ultima_salida_en: ahora.toISOString(), updated_at: ahora.toISOString() })
          .eq('id', conversacionId).eq('tenant_id', tenantId), 'vigia.marcar_respondida_parcial');
        if (err2) throw new Error(`vigia.marcar_respondida_parcial: ${err2.message}`);
      }
    },

    async cerrarConversacion(tenantId, conversacionId, ahora) {
      const { error } = await acotada(supabaseAdmin().from('vigia_conversacion').update({
        estado: 'cerrada', cerrada_en: ahora.toISOString(), sin_respuesta_desde: null, updated_at: ahora.toISOString(),
      }).eq('id', conversacionId).eq('tenant_id', tenantId), 'vigia.cerrar_conversacion');
      if (error) throw new Error(`vigia.cerrar_conversacion: ${error.message}`);
    },

    async evento(tenantId, e: NuevoEvento) {
      const { error } = await acotada(supabaseAdmin().from('vigia_evento').insert({
        tenant_id: tenantId, conversacion_id: e.conversacionId ?? null, tipo: e.tipo, clave: e.clave ?? null, nivel: e.nivel ?? null,
        actor_user_id: e.actorUserId ?? null, destinatario_hash: e.destinatarioHash ?? null, detalle: e.detalle ?? {},
      }), 'vigia.evento');
      if (error) {
        // Clave repetida = el sello anti-repetición funcionó: NO es un fallo.
        if (error.code === '23505' && e.clave) return false;
        throw new Error(`vigia.evento: ${error.message}`);
      }
      return true;
    },

    async registrarOptOut(tenantId, contactoId, ahora) {
      const { error } = await acotada(supabaseAdmin().from('vigia_contacto')
        .update({ estado: 'baja', optout_en: ahora.toISOString(), updated_at: ahora.toISOString() })
        .eq('id', contactoId).eq('tenant_id', tenantId), 'vigia.registrar_optout');
      if (error) throw new Error(`vigia.registrar_optout: ${error.message}`);
    },

    async marcarAvisoPrivacidad(tenantId, contactoId, ahora) {
      const { error } = await acotada(supabaseAdmin().from('vigia_contacto')
        .update({ aviso_privacidad_en: ahora.toISOString() }).eq('id', contactoId).eq('tenant_id', tenantId).is('aviso_privacidad_en', null), 'vigia.marcar_aviso_privacidad');
      if (error) throw new Error(`vigia.marcar_aviso_privacidad: ${error.message}`);
    },

    async destinatarioNivel(tenantId, contacto, nivel): Promise<Destinatario | null> {
      return destinoDeSiempre(tenantId, contacto, nivel);
    },

    // 0673: la lista. Nivel 1 = gerente asignado al cliente + directores del nivel 1; nivel 2 = directores del nivel 2. Sin ninguno, el destino de siempre.
    async destinatariosNivel(tenantId, contacto, nivel): Promise<DestinatarioAviso[]> {
      const lista: DestinatarioAviso[] = [];
      if (nivel === 1 && contacto.gerenteUserId) {
        const u = await avisableDeUsuario(tenantId, contacto.gerenteUserId);
        if (u && (u.telefono || u.correo)) lista.push({ userId: contacto.gerenteUserId, directorId: null, nombre: null, telefono: u.telefono, correo: u.correo });
      }
      for (const d of await directoresDeNivel(tenantId, nivel)) lista.push({ userId: null, directorId: d.id, nombre: d.nombre, telefono: d.telefono, correo: d.correo });
      if (lista.length === 0) {
        const d = await destinoDeSiempre(tenantId, contacto, nivel);
        if (d) lista.push({ userId: d.userId, directorId: null, nombre: null, telefono: d.telefono, correo: null });
      }
      return unirDestinatarios(lista);
    },

    // 0798: la lista de «servicio al cliente» (no toca los niveles). Vacía = el llamador usa gerente/director como siempre.
    async destinatariosServicioCliente(tenantId, clienteId): Promise<DestinatarioAviso[]> {
      return servicioDeCliente(tenantId, clienteId);
    },

    // 0674: el reclamo del correo de respaldo. Insertar la llave ES reclamarla; sin filas = otro lo lleva o ya salió.
    async reclamarCorreo(tenantId, a) {
      const r = await acotada(supabaseAdmin().rpc('vigia_correo_reclamar', {
        p_tenant: tenantId, p_conversacion: a.conversacionId, p_clave: a.clave, p_nivel: a.nivel, p_director: a.directorId,
        p_destino: a.destino, p_datos: a.datos,
      }), 'vigia.correo_reclamar');
      if (r.error) throw new Error(`vigia.correo_reclamar: ${r.error.message}`);
      const f = ((r.data ?? []) as Fila[])[0];
      return f ? { id: String(f.o_id), token: String(f.o_token) } : null;
    },

    async cerrarCorreo(tenantId, id, token, estado, detalle) {
      const r = await acotada(supabaseAdmin().rpc('vigia_correo_cerrar', { p_tenant: tenantId, p_id: id, p_token: token, p_estado: estado, p_detalle: detalle }), 'vigia.correo_cerrar');
      if (r.error) throw new Error(`vigia.correo_cerrar: ${r.error.message}`);
      return r.data === true;
    },

    // El cron: cruza flotas A PROPÓSITO (los correos colgados de cualquier flota). Sin la 0674 no hay nada que retomar.
    async correosVencidos(limite, ahora): Promise<CorreoVencido[]> {
      const r = await acotada(supabaseAdmin().rpc('vigia_correos_vencidos', { p_limite: limite, p_ahora: ahora.toISOString() }), 'vigia.correos_vencidos');
      if (r.error) {
        if (sinMigrar(r.error)) return [];
        throw new Error(`vigia.correos_vencidos: ${r.error.message}`);
      }
      return ((r.data ?? []) as Fila[]).map((f): CorreoVencido => ({
        tenantId: String(f.o_tenant), id: String(f.o_id), conversacionId: String(f.o_conversacion), clave: String(f.o_clave),
        nivel: num(f.o_nivel) === 2 ? 2 : 1, directorId: str(f.o_director), destino: String(f.o_destino),
        datos: aDatosCorreo(f.o_datos),
      }));
    },

    // El cron: cruza flotas A PROPÓSITO (barre todas las que tienen el agente encendido).
    // Qué entra a la cola: sin lo que ya llegó al nivel 2 (no tiene otro aviso que dar) y, por flota, solo lo que ya puede
    // avisar algo (su plazo corto venció, o hay molestia/insistencia sin avisar). Luego `seleccionarEnEspera` las ordena por
    // próximo vencimiento. Sin esto, 100 hilos viejos tapaban a la crítica nueva y su alerta de 10 min no salía.
    async conversacionesEnEspera(limite, ahora): Promise<FilaEnEspera[]> {
      const db = supabaseAdmin();
      // R09-7: TODAS las flotas encendidas, por páginas. Con un solo `limit(1000)` ordenado por tenant, a partir de la flota 1,001 el
      // agente nunca las miraba (sus clientes esperaban sin aviso). Fusible: `MAX_FLOTAS_EN_ESPERA`.
      const filasConfig: Fila[] = [];
      for (let desde = 0; desde < MAX_FLOTAS_EN_ESPERA; desde += PAGINA_CONFIG) {
        const pagina = (exigir('en_espera_config', await acotada(db.from('vigia_config')
          .select('*').eq('habilitado', true).order('tenant_id').range(desde, desde + PAGINA_CONFIG - 1), 'vigia.en_espera_config')) as Fila[] | null) ?? [];
        filasConfig.push(...pagina);
        if (pagina.length < PAGINA_CONFIG) break;
      }
      const configs = filasConfig.map(aConfig);
      if (configs.length === 0) return [];
      // Por tandas de flotas: el filtro `or` viaja en la URL y no debe crecer con el número de flotas.
      const convs: Conversacion[] = [];
      for (let i = 0; i < configs.length; i += FLOTAS_POR_CONSULTA) {
        const alcance = configs.slice(i, i + FLOTAS_POR_CONSULTA).map((c) => {
          const corte = new Date(ahora.getTime() - Math.min(c.slaRespuestaMin, c.slaCriticoMin) * 60_000).toISOString();
          return `and(tenant_id.eq.${c.tenantId},or(sin_respuesta_desde.lte.${corte},molestia_nivel.gte.2,entradas_sin_respuesta.gte.5))`;
        }).join(',');
        // R09-1: por páginas, no un corte único en `limite*3` por antigüedad. El orden de la consulta es por antigüedad y el que manda es
        // el próximo vencimiento (`seleccionarEnEspera`): con un solo corte, las primeras filas más viejas de una flota con plazo largo
        // podían llenar el cupo y dejar fuera a una crítica más nueva. Se lee hasta agotar (con fusible) y se elige después.
        const tamano = Math.max(1, limite) * 3;
        for (let pagina = 0; pagina < MAX_PAGINAS_EN_ESPERA; pagina++) {
          const f = exigir('en_espera', await acotada(db.from('vigia_conversacion')
            .select(colsConv()).eq('estado', 'activa').not('sin_respuesta_desde', 'is', null).lt('escalamiento_nivel', 2).or(alcance)
            .order('sin_respuesta_desde', { ascending: true }).order('id').range(pagina * tamano, (pagina + 1) * tamano - 1), 'vigia.en_espera')) as Fila[] | null ?? [];
          convs.push(...f.map(aConversacion));
          if (f.length < tamano) break;
        }
      }
      if (convs.length === 0) return [];
      const tenants = [...new Set(convs.map((c) => c.tenantId))];
      // A37-S59-03: los ids viajan en la URL; con ~250 hilos un solo `.in()` pasaba de 11 KB, la consulta fallaba y el barrido entero
      // quedaba sin escalar nada (el backlog nunca se drenaba). Por tandas de `IDS_POR_TANDA`, como el resto del repo.
      const idsContacto = [...new Set(convs.map((c) => c.contactoId))];
      const contactos: Contacto[] = [];
      for (let i = 0; i < idsContacto.length; i += IDS_POR_TANDA) {
        const tanda = (exigir('en_espera_contactos', await acotada(db.from('vigia_contacto')
          .select(COLS_CONTACTO).in('tenant_id', tenants).in('id', idsContacto.slice(i, i + IDS_POR_TANDA)), 'vigia.en_espera_contactos')) as Fila[] | null ?? []).map(aContacto);
        contactos.push(...tanda);
      }
      const criticos = await clientesCriticos(tenants);
      const candidatas: FilaEnEspera[] = [];
      for (const conversacion of convs) {
        const config = configs.find((c) => c.tenantId === conversacion.tenantId);
        const contacto = contactos.find((c) => c.id === conversacion.contactoId && c.tenantId === conversacion.tenantId);
        // Sin config encendida o sin contacto de ESA flota: no se toca.
        if (config && contacto) candidatas.push({ conversacion, contacto, config: configParaCliente(config, criticos.has(`${conversacion.tenantId}:${conversacion.clienteId}`)) });
      }
      return seleccionarEnEspera(candidatas, limite);
    },

    async expirarCiclosInactivos(antesDe, limite, ahora, excluirTenants = []) {
      const db = supabaseAdmin();
      // Flotas con perfil (A4 en «Próximamente»): el cron no les cierra nada. Sin flotas a excluir se excluye el uuid nulo (no existe).
      const excluidas = `(${(excluirTenants.length > 0 ? excluirTenants : ['00000000-0000-0000-0000-000000000000']).join(',')})`;
      const f = exigir('expirar_ciclos', await acotada(db.from('vigia_conversacion')
        .select('id, tenant_id').eq('estado', 'activa').not('sin_respuesta_desde', 'is', null).lt('sin_respuesta_desde', antesDe.toISOString())
        .not('tenant_id', 'in', excluidas)
        .order('sin_respuesta_desde', { ascending: true }).order('id').limit(limite), 'vigia.expirar_ciclos')) as Fila[] | null ?? [];
      const cerradas: Array<{ tenantId: string; id: string }> = [];
      for (const x of f) {
        const tenantId = String(x.tenant_id);
        const id = String(x.id);
        // Condicional: si el cliente escribió o lo atendieron entre la lectura y aquí, no se cierra.
        const r = await acotada(db.from('vigia_conversacion').update({
          estado: 'cerrada', cerrada_en: ahora.toISOString(), sin_respuesta_desde: null, updated_at: ahora.toISOString(),
        }).eq('id', id).eq('tenant_id', tenantId).eq('estado', 'activa').lt('sin_respuesta_desde', antesDe.toISOString()).select('id'), 'vigia.expirar_ciclo');
        if (r.error) throw new Error(`vigia.expirar_ciclo: ${r.error.message}`);
        if (((r.data ?? []) as Fila[]).length > 0) cerradas.push({ tenantId, id });
      }
      return cerradas;
    },

    async aprobadosAtorados(antesDe, limite) {
      const f = exigir('aprobados_atorados', await acotada(supabaseAdmin().from('vigia_mensaje')
        .select('id, tenant_id').eq('direccion', 'saliente').eq('estado', 'aprobado').lt('aprobado_en', antesDe.toISOString()).order('id').limit(limite), 'vigia.aprobados_atorados')) as Fila[] | null;
      return (f ?? []).map((x) => ({ tenantId: String(x.tenant_id), id: String(x.id) }));
    },

    async purgar(limite) {
      const { data, error } = await acotada(supabaseAdmin().rpc('vigia_purgar', { p_limite: limite }), 'vigia.purgar');
      if (error) throw new Error(`vigia.purgar: ${error.message}`);
      // 0484: el histórico importado caduca con la misma retención. Sin la función (base sin migrar) no es un fallo del barrido.
      const h = await acotada(supabaseAdmin().rpc('vigia_historial_purgar', { p_limite: limite }), 'vigia.purgar_historial');
      if (h.error && h.error.code !== '42883' && h.error.code !== 'PGRST202') logger.warn('vigia.purgar_historial_fallo', { err: h.error.message });
      return typeof data === 'number' ? data : 0;
    },
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// EL TABLERO (/dashboard/agentes/vigia) — lecturas y acciones de la flota
// ═══════════════════════════════════════════════════════════════════════════

export interface ConversacionTablero {
  id: string;
  contactoId: string;
  contactoNombre: string | null;
  clienteNombre: string | null;
  control: 'agente' | 'humano';
  sinRespuestaDesde: string | null;
  molestiaNivel: number;
  molestiaMotivos: string[];
  /** 0798: 0 ignorar/sin priorizar · 1 normal · 2 alta (el máximo de los mensajes sin responder). Ausente = 0. */
  prioridad?: number;
  escalamientoNivel: number;
  atendida: boolean;
  ultimaEntradaEn: string | null;
  ultimoMensajeCliente: string | null;
  /** Bandeja de atención: el cliente (id), quién tomó el hilo (usuario), cuándo se avisó y la última salida. Opcionales: el tablero de siempre no los pide. */
  clienteId?: string | null;
  tomadaPor?: string | null;
  escaladoEn?: string | null;
  ultimaSalidaEn?: string | null;
}

/** Cuántas conversaciones activas trae `cargarTablero` (el corte: si llega a este número puede haber más). */
export const TOPE_CONVERSACIONES_TABLERO = 100;

export interface PendienteTablero {
  id: string;
  conversacionId: string;
  clienteNombre: string | null;
  mensajeCliente: string | null;
  borrador: string;
  intencion: Intencion | null;
  riesgo: 'bajo' | 'medio' | 'alto' | null;
  senales: string[];
  /** Los archivos que saldrán con la respuesta (nombres legibles) si el gerente la aprueba. */
  adjuntos: string[];
  creadoEn: string;
}

export interface FalloTablero { id: string; conversacionId: string; clienteNombre: string | null; error: string | null; creadoEn: string }

export interface ContactoTablero {
  id: string; nombre: string | null; clienteNombre: string | null; telefonoTerminacion: string; estado: Contacto['estado'];
  consentimientoEn: string | null; gerenteUserId: string | null;
}

/** 0674: un correo de respaldo (sin el correo del destinatario: solo su estado y el motivo legible). */
export interface CorreoTablero { id: string; nivel: number; estado: string; detalle: string | null; creadoEn: string; conversacionId: string }

export interface EventoTablero { id: number; tipo: string; nivel: number | null; creadoEn: string; conversacionId: string | null }

/** 0798: un contacto de «servicio al cliente». `clienteId` null = para todos los clientes de la flota. */
export interface ContactoServicio { id: string; nombre: string; telefono: string | null; correo: string | null; clienteId: string | null; activo: boolean }

export interface DatosTablero {
  config: ConfigVigia;
  conversaciones: ConversacionTablero[];
  pendientes: PendienteTablero[];
  fallidos: FalloTablero[];
  contactos: ContactoTablero[];
  eventos: EventoTablero[];
  /** Tiempo de PRIMERA respuesta medido sobre las últimas respuestas enviadas (7 días); `null` = sin muestra. */
  respuesta: { muestra: number; promedioMin: number | null; medianaMin: number | null };
  clientes: Array<{ id: string; nombre: string }>;
  gerentes: Array<{ id: string; nombre: string | null; rol: string }>;
  /** 0673: la lista de directores por nivel (vacía si la base no tiene la migración). */
  directores?: Director[];
  /** 0674: los últimos correos de respaldo y su resultado (vacío si la base no tiene la migración). */
  correos?: CorreoTablero[];
  /** 0798: la lista de «servicio al cliente» (vacía si la base no tiene la migración). */
  servicio?: ContactoServicio[];
}

function recorta(t: unknown, n: number): string | null {
  if (typeof t !== 'string' || !t) return null;
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

export async function cargarTablero(tenantId: string, ahora: Date = new Date()): Promise<DatosTablero> {
  const db = supabaseAdmin();
  const repo = crearRepoVigia();
  const config = await repo.config(tenantId);

  const convRows = (exigir('tablero_conv', await acotada(db.from('vigia_conversacion')
    .select(colsConv()).eq('tenant_id', tenantId).eq('estado', 'activa')
    .order('updated_at', { ascending: false }).order('id').limit(TOPE_CONVERSACIONES_TABLERO), 'vigia.tablero_conv')) as Fila[] | null ?? []).map(aConversacion);

  const contactosRows = (exigir('tablero_contactos', await acotada(db.from('vigia_contacto')
    .select(COLS_CONTACTO).eq('tenant_id', tenantId).neq('estado', 'suprimido')
    .order('created_at', { ascending: false }).order('id').limit(200), 'vigia.tablero_contactos')) as Fila[] | null ?? []).map(aContacto);

  const clientesRows = (exigir('tablero_clientes', await acotada(db.from('cliente')
    .select('id, nombre').eq('tenant_id', tenantId).eq('activo', true).order('nombre').order('id').limit(500), 'vigia.tablero_clientes')) as Fila[] | null ?? [])
    .map((f) => ({ id: String(f.id), nombre: String(f.nombre) }));
  const nombreCliente = new Map(clientesRows.map((c) => [c.id, c.nombre]));
  const contactoPorId = new Map(contactosRows.map((c) => [c.id, c]));

  // El último mensaje del cliente de cada conversación activa (una consulta, no N).
  const idsConv = convRows.map((c) => c.id);
  const ultimos = new Map<string, string | null>();
  if (idsConv.length > 0) {
    const ent = (exigir('tablero_ultimos', await acotada(db.from('vigia_mensaje')
      .select('conversacion_id, texto, created_at').eq('tenant_id', tenantId).eq('direccion', 'entrante').in('conversacion_id', idsConv)
      .order('created_at', { ascending: false }).order('id').limit(300), 'vigia.tablero_ultimos')) as Fila[] | null ?? []);
    for (const m of ent) if (!ultimos.has(String(m.conversacion_id))) ultimos.set(String(m.conversacion_id), recorta(m.texto, 160));
  }

  const conversaciones: ConversacionTablero[] = convRows.map((c) => ({
    id: c.id, contactoId: c.contactoId, contactoNombre: contactoPorId.get(c.contactoId)?.nombre ?? null,
    clienteNombre: nombreCliente.get(c.clienteId) ?? null, control: c.control, sinRespuestaDesde: c.sinRespuestaDesde,
    molestiaNivel: c.molestiaNivel, molestiaMotivos: c.molestiaMotivos, prioridad: c.prioridad ?? 0, escalamientoNivel: c.escalamientoNivel,
    atendida: c.atendidaEn !== null, ultimaEntradaEn: c.ultimaEntradaEn, ultimoMensajeCliente: ultimos.get(c.id) ?? null,
    clienteId: c.clienteId, tomadaPor: c.tomadaPor, escaladoEn: c.escaladoEn, ultimaSalidaEn: c.ultimaSalidaEn,
  }));

  // Cola de aprobación.
  const pend = (exigir('tablero_pendientes', await acotada(db.from('vigia_mensaje')
    .select(COLS_MSG).eq('tenant_id', tenantId).eq('direccion', 'saliente').eq('estado', 'pendiente_aprobacion')
    .order('created_at', { ascending: true }).order('id').limit(50), 'vigia.tablero_pendientes')) as Fila[] | null ?? []).map(aMensaje);
  const respuestaIds = pend.map((m) => m.respuestaA).filter((x): x is string => !!x);
  const entrantesDe = new Map<string, string | null>();
  if (respuestaIds.length > 0) {
    const e = (exigir('tablero_pendientes_entrante', await acotada(db.from('vigia_mensaje')
      .select('id, texto').eq('tenant_id', tenantId).in('id', respuestaIds), 'vigia.tablero_pendientes_entrante')) as Fila[] | null ?? []);
    for (const f of e) entrantesDe.set(String(f.id), recorta(f.texto, 300));
  }
  const clienteDeConv = new Map(convRows.map((c) => [c.id, nombreCliente.get(c.clienteId) ?? null]));
  const pendientes: PendienteTablero[] = pend.map((m) => ({
    id: m.id, conversacionId: m.conversacionId, clienteNombre: clienteDeConv.get(m.conversacionId) ?? null,
    mensajeCliente: m.respuestaA ? entrantesDe.get(m.respuestaA) ?? null : null, borrador: m.texto ?? '',
    intencion: m.intencion, riesgo: m.riesgo, senales: m.senales, adjuntos: m.adjuntos.map((a) => nombreDeAdjunto(a.clave)), creadoEn: m.createdAt,
  }));

  // Envíos fallidos de las últimas 24 h.
  const desde24 = new Date(ahora.getTime() - 24 * 3_600_000).toISOString();
  const fallidos = (exigir('tablero_fallidos', await acotada(db.from('vigia_mensaje')
    .select(COLS_MSG).eq('tenant_id', tenantId).eq('direccion', 'saliente').eq('estado', 'fallido').gte('created_at', desde24)
    .order('created_at', { ascending: false }).order('id').limit(20), 'vigia.tablero_fallidos')) as Fila[] | null ?? []).map(aMensaje)
    .map((m): FalloTablero => ({ id: m.id, conversacionId: m.conversacionId, clienteNombre: clienteDeConv.get(m.conversacionId) ?? null, error: m.error, creadoEn: m.createdAt }));

  // Bitácora reciente (sin texto de clientes).
  const eventos = (exigir('tablero_eventos', await acotada(db.from('vigia_evento')
    .select('id, tipo, nivel, created_at, conversacion_id').eq('tenant_id', tenantId)
    .order('id', { ascending: false }).limit(40), 'vigia.tablero_eventos')) as Fila[] | null ?? [])
    .map((f): EventoTablero => ({ id: num(f.id), tipo: String(f.tipo), nivel: f.nivel === null ? null : num(f.nivel), creadoEn: String(f.created_at), conversacionId: str(f.conversacion_id) }));

  // Tiempo de primera respuesta: enviadas de los últimos 7 días contra el entrante al que contestan.
  const desde7 = new Date(ahora.getTime() - 7 * 86_400_000).toISOString();
  const enviadas = (exigir('tablero_enviadas', await acotada(db.from('vigia_mensaje')
    .select('respuesta_a, enviado_en').eq('tenant_id', tenantId).eq('direccion', 'saliente').eq('estado', 'enviado')
    .not('respuesta_a', 'is', null).gte('enviado_en', desde7).order('enviado_en', { ascending: false }).order('id').limit(100), 'vigia.tablero_enviadas')) as Fila[] | null ?? []);
  const tiempos: number[] = [];
  if (enviadas.length > 0) {
    const ents = (exigir('tablero_enviadas_ent', await acotada(db.from('vigia_mensaje')
      .select('id, created_at').eq('tenant_id', tenantId).in('id', enviadas.map((e) => String(e.respuesta_a))), 'vigia.tablero_enviadas_ent')) as Fila[] | null ?? []);
    const creado = new Map(ents.map((e) => [String(e.id), Date.parse(String(e.created_at))]));
    for (const e of enviadas) {
      const t0 = creado.get(String(e.respuesta_a)); const t1 = Date.parse(String(e.enviado_en));
      if (t0 !== undefined && Number.isFinite(t0) && Number.isFinite(t1) && t1 >= t0) tiempos.push((t1 - t0) / 60_000);
    }
  }
  tiempos.sort((a, b) => a - b);
  const respuesta = {
    muestra: tiempos.length,
    promedioMin: tiempos.length ? Math.round(tiempos.reduce((s, x) => s + x, 0) / tiempos.length) : null,
    medianaMin: tiempos.length ? Math.round(tiempos[Math.floor(tiempos.length / 2)]) : null,
  };

  const gerentes = (exigir('tablero_gerentes', await acotada(db.from('app_user')
    .select('id, nombre, rol, activo').eq('tenant_id', tenantId).in('rol', ['flota_admin', 'encargado']).or('activo.is.null,activo.eq.true').order('id').limit(50), 'vigia.tablero_gerentes')) as Fila[] | null ?? [])
    .filter((f) => f.activo !== false).map((f) => ({ id: String(f.id), nombre: str(f.nombre), rol: String(f.rol) }));

  // 0673/0674: tolerantes a una base sin migrar (el tablero se ve igual, sin esos dos bloques).
  const dirs = await acotada(db.from('vigia_director')
    .select('id, nivel, nombre, telefono, correo').eq('tenant_id', tenantId).order('nivel').order('created_at').order('id').limit(40), 'vigia.tablero_directores');
  if (dirs.error && !sinMigrar(dirs.error)) throw new Error(`vigia.tablero_directores: ${dirs.error.message}`);
  const cors = await acotada(db.from('vigia_aviso_correo')
    .select('id, nivel, estado, detalle, created_at, conversacion_id').eq('tenant_id', tenantId).order('created_at', { ascending: false }).order('id').limit(15), 'vigia.tablero_correos');
  if (cors.error && !sinMigrar(cors.error)) throw new Error(`vigia.tablero_correos: ${cors.error.message}`);

  const serv = await acotada(db.from('vigia_servicio_cliente')
    .select('id, nombre, telefono, correo, cliente_id, activo').eq('tenant_id', tenantId).order('created_at').order('id').limit(MAX_SERVICIO_CLIENTE), 'vigia.tablero_servicio');
  if (serv.error && !sinMigrar(serv.error)) throw new Error(`vigia.tablero_servicio: ${serv.error.message}`);

  return {
    config, conversaciones, pendientes, fallidos, eventos, respuesta, clientes: clientesRows, gerentes,
    servicio: ((serv.data ?? []) as Fila[]).map((f): ContactoServicio => ({
      id: String(f.id), nombre: String(f.nombre ?? ''), telefono: str(f.telefono), correo: str(f.correo), clienteId: str(f.cliente_id), activo: f.activo !== false,
    })),
    directores: ((dirs.data ?? []) as Fila[]).map(aDirector),
    correos: ((cors.data ?? []) as Fila[]).map((f): CorreoTablero => ({
      id: String(f.id), nivel: num(f.nivel), estado: String(f.estado), detalle: str(f.detalle), creadoEn: String(f.created_at), conversacionId: String(f.conversacion_id),
    })),
    contactos: contactosRows.map((c) => ({
      id: c.id, nombre: c.nombre, clienteNombre: nombreCliente.get(c.clienteId) ?? null, telefonoTerminacion: c.telefono.slice(-4),
      estado: c.estado, consentimientoEn: c.consentimientoEn, gerenteUserId: c.gerenteUserId,
    })),
  };
}

// ── Bandeja de atención: el hilo completo de UNA conversación ──────────────────

/** Un mensaje del hilo tal como lo ve quien atiende: lo que escribió el cliente, lo que propuso el agente y lo que salió. */
export interface MensajeHilo {
  id: string;
  direccion: 'entrante' | 'saliente';
  autor: 'cliente' | 'agente' | 'humano';
  texto: string | null;
  estado: MensajeVigia['estado'];
  intencion: Intencion | null;
  riesgo: MensajeVigia['riesgo'];
  autoenviado: boolean;
  editado: boolean;
  enviadoEn: string | null;
  error: string | null;
  creadoEn: string;
}

/** Cuántos mensajes se leen de un hilo (los MÁS RECIENTES; si llega al tope hay más atrás y la pantalla lo dice). */
export const TOPE_MENSAJES_HILO = 200;

/**
 * El hilo de una conversación DE ESTA FLOTA, del más antiguo al más reciente. Solo lectura. Falla cerrado: si la lectura falla lanza
 * (la pantalla dice «no se pudo leer», no «sin mensajes»).
 */
export async function cargarHiloConversacion(tenantId: string, conversacionId: string): Promise<MensajeHilo[]> {
  const db = supabaseAdmin();
  const filas = (exigir('bandeja_hilo', await acotada(db.from('vigia_mensaje')
    .select(COLS_MSG).eq('tenant_id', tenantId).eq('conversacion_id', conversacionId)
    .order('created_at', { ascending: false }).order('id').limit(TOPE_MENSAJES_HILO), 'vigia.bandeja_hilo')) as Fila[] | null ?? []).map(aMensaje);
  return filas.reverse().map((m): MensajeHilo => ({
    id: m.id, direccion: m.direccion, autor: m.autor, texto: m.texto, estado: m.estado, intencion: m.intencion, riesgo: m.riesgo,
    autoenviado: m.autoenviado, editado: m.editado, enviadoEn: m.enviadoEn, error: m.error, creadoEn: m.createdAt,
  }));
}

// ── Acciones de la flota (las validaciones viven aquí y se prueban con dobles) ─────

export interface ValoresConfig {
  habilitado: boolean;
  modoAprobacion: ModoAprobacion;
  autoenviarMinAprobaciones: number;
  slaRespuestaMin: number;
  escalarNivel2Min: number;
  slaCriticoMin: number;
  molestiaAvisoNivel: 2 | 3;
  retencionDias: number;
  avisoPrivacidadUrl: string | null;
  respaldoCorreo: boolean;
}

export type Validacion<T> = { ok: true; valor: T } | { ok: false; error: string };

const entero = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

export function validarConfig(c: Record<string, unknown>): Validacion<ValoresConfig> {
  const modo = esModoAprobacion(c.modoAprobacion) ? c.modoAprobacion : null;
  if (!modo) return { ok: false, error: 'Elige un modo de aprobación válido.' };
  const min = entero(c.autoenviarMinAprobaciones, 1, 100);
  if (min === null) return { ok: false, error: 'Las aprobaciones previas deben ser un número entre 1 y 100.' };
  const sla = entero(c.slaRespuestaMin, 5, 1440);
  if (sla === null) return { ok: false, error: 'El tiempo de respuesta debe estar entre 5 y 1,440 minutos.' };
  const n2 = entero(c.escalarNivel2Min, 5, 2880);
  if (n2 === null) return { ok: false, error: 'El tiempo para avisar al dueño debe estar entre 5 y 2,880 minutos.' };
  const vacio = (v: unknown) => v === undefined || v === null || String(v).trim() === '';
  const crit = vacio(c.slaCriticoMin) ? 10 : entero(c.slaCriticoMin, 2, 1440);
  if (crit === null) return { ok: false, error: 'El tiempo para clientes críticos debe estar entre 2 y 1,440 minutos.' };
  const molestia = vacio(c.molestiaAvisoNivel) ? 2 : entero(c.molestiaAvisoNivel, 2, 3);
  if (molestia === null) return { ok: false, error: 'El nivel de molestia para avisar debe ser 2 o 3.' };
  const ret = entero(c.retencionDias, 30, 730);
  if (ret === null) return { ok: false, error: 'La retención debe estar entre 30 y 730 días.' };
  const urlCruda = typeof c.avisoPrivacidadUrl === 'string' ? c.avisoPrivacidadUrl.trim() : '';
  if (urlCruda && !/^https:\/\/[^\s]{1,480}$/.test(urlCruda)) return { ok: false, error: 'La liga del aviso de privacidad debe empezar con https://' };
  return { ok: true, valor: {
    habilitado: c.habilitado === true, modoAprobacion: modo, autoenviarMinAprobaciones: min, slaRespuestaMin: sla,
    escalarNivel2Min: n2, slaCriticoMin: crit, molestiaAvisoNivel: molestia === 3 ? 3 : 2, retencionDias: ret, avisoPrivacidadUrl: urlCruda || null,
    respaldoCorreo: c.respaldoCorreo === true,
  } };
}

export async function guardarConfigVigia(tenantId: string, userId: string, v: ValoresConfig): Promise<void> {
  const base = {
    tenant_id: tenantId, habilitado: v.habilitado, modo_aprobacion: v.modoAprobacion, autoenviar_min_aprobaciones: v.autoenviarMinAprobaciones,
    sla_respuesta_min: v.slaRespuestaMin, escalar_nivel2_min: v.escalarNivel2Min, retencion_dias: v.retencionDias,
    aviso_privacidad_url: v.avisoPrivacidadUrl, updated_at: new Date().toISOString(), updated_by: userId,
  };
  const c0484 = { sla_critico_min: v.slaCriticoMin, molestia_aviso_nivel: v.molestiaAvisoNivel };
  const c0673 = { respaldo_correo: v.respaldoCorreo };
  const db = supabaseAdmin();
  // De la más completa a la de siempre: una base sin la 0673 y/o sin la 0484 (columna inexistente) guarda lo que sí tiene en vez de perder el cambio entero.
  const intentos: Array<Record<string, unknown>> = [{ ...base, ...c0484, ...c0673 }, { ...base, ...c0484 }, base];
  let ultimo = '';
  for (const fila of intentos) {
    const { error } = await acotada(db.from('vigia_config').upsert(fila, { onConflict: 'tenant_id' }), 'vigia.guardar_config');
    if (!error) {
      // Con el interruptor del correo pedido y la 0673 ausente no se guarda en silencio: la pantalla debe saberlo.
      if (v.respaldoCorreo && !('respaldo_correo' in fila)) throw new Error('vigia.guardar_config: el respaldo por correo necesita la migración 0673 (aún no aplicada); el resto se guardó.');
      return;
    }
    ultimo = error.message;
    if (error.code !== '42703' && error.code !== 'PGRST204') break;
  }
  throw new Error(`vigia.guardar_config: ${ultimo}`);
}

// ── 0673: la lista de directores ────────────────────────────────────────────

/** Alta (`id` null) o corrección de un director. `ok:false` con un mensaje para la pantalla si no cabe o ya existe. */
export async function guardarDirectorVigia(tenantId: string, userId: string, id: string | null, v: ValoresDirector): Promise<Validacion<{ id: string }>> {
  const r = await acotada(supabaseAdmin().rpc('vigia_director_guardar', {
    p_tenant: tenantId, p_id: id, p_nivel: v.nivel, p_nombre: v.nombre, p_telefono: v.telefono, p_correo: v.correo, p_usuario: userId,
  }), 'vigia.director_guardar');
  if (r.error) {
    if (r.error.code === '54000') return { ok: false, error: `Ya hay ${MAX_DIRECTORES_POR_NIVEL} personas en el nivel ${v.nivel}: quita a alguien antes de agregar a otra.` };
    if (r.error.code === '23505') return { ok: false, error: 'Esa persona (mismo WhatsApp o mismo correo) ya está en ese nivel.' };
    if (r.error.code === 'P0002') return { ok: false, error: 'No encontré a esa persona en tu flota.' };
    if (sinMigrar(r.error)) return { ok: false, error: 'La lista de directores necesita la migración 0673, que aún no está aplicada en la base.' };
    throw new Error(`vigia.director_guardar: ${r.error.message}`);
  }
  return { ok: true, valor: { id: String(r.data) } };
}

export async function quitarDirectorVigia(tenantId: string, id: string): Promise<boolean> {
  const r = await acotada(supabaseAdmin().rpc('vigia_director_quitar', { p_tenant: tenantId, p_id: id }), 'vigia.director_quitar');
  if (r.error) throw new Error(`vigia.director_quitar: ${r.error.message}`);
  return r.data === true;
}

// ── 0798/T-A4-31: turno de cada director y calendario de festivos ───────────

export interface FestivoFlota { id: string; fecha: string; nombre: string }

/** Fija el turno de un director (0798: UPDATE directo del servicio, sin RPC). `false` = no es de esta flota o no existe. */
export async function fijarTurnoDirector(tenantId: string, id: string, turno: unknown): Promise<Validacion<{ id: string }>> {
  if (!esTurnoDirector(turno)) return { ok: false, error: 'Elige un turno de la lista: siempre, noche o festivos y fin de semana.' };
  const r = await acotada(supabaseAdmin().from('vigia_director').update({ turno }).eq('id', id).eq('tenant_id', tenantId).select('id'), 'vigia.director_turno');
  if (r.error) {
    if (sinMigrar(r.error) || sinColumna(r.error)) return { ok: false, error: 'Los turnos necesitan la migración 0798, que aún no está aplicada en la base.' };
    throw new Error(`vigia.director_turno: ${r.error.message}`);
  }
  return ((r.data ?? []) as Fila[]).length > 0 ? { ok: true, valor: { id } } : { ok: false, error: 'No encontré a esa persona en tu flota.' };
}

/** Los festivos de la flota, por fecha. Sin la tabla (base sin 0798) es lista vacía. */
export async function listarFestivos(tenantId: string): Promise<FestivoFlota[]> {
  const r = await acotada(supabaseAdmin().from('vigia_festivo').select('id, fecha, nombre').eq('tenant_id', tenantId).order('fecha').order('id').limit(400), 'vigia.festivos');
  if (r.error) {
    if (sinMigrar(r.error)) return [];
    throw new Error(`vigia.festivos: ${r.error.message}`);
  }
  return ((r.data ?? []) as Fila[]).map((f) => ({ id: String(f.id), fecha: String(f.fecha).slice(0, 10), nombre: String(f.nombre ?? '') }));
}

/** Alta de un festivo (misma fecha = se actualiza el nombre). La base repite las reglas. */
export async function guardarFestivo(tenantId: string, fecha: unknown, nombre: unknown): Promise<Validacion<{ fecha: string }>> {
  if (!esFechaValida(fecha)) return { ok: false, error: 'Escribe una fecha válida (año-mes-día).' };
  const n = String(nombre ?? '').replace(/\s+/g, ' ').trim();
  if (n.length < 1 || n.length > 120) return { ok: false, error: 'Ponle un nombre al festivo (hasta 120 letras).' };
  const r = await acotada(supabaseAdmin().from('vigia_festivo').upsert({ tenant_id: tenantId, fecha, nombre: n }, { onConflict: 'tenant_id,fecha' }), 'vigia.festivo_guardar');
  if (r.error) {
    if (sinMigrar(r.error)) return { ok: false, error: 'El calendario de festivos necesita la migración 0798, que aún no está aplicada en la base.' };
    throw new Error(`vigia.festivo_guardar: ${r.error.message}`);
  }
  return { ok: true, valor: { fecha } };
}

export async function quitarFestivo(tenantId: string, id: string): Promise<boolean> {
  const r = await acotada(supabaseAdmin().from('vigia_festivo').delete().eq('id', id).eq('tenant_id', tenantId).select('id'), 'vigia.festivo_quitar');
  if (r.error) throw new Error(`vigia.festivo_quitar: ${r.error.message}`);
  return ((r.data ?? []) as Fila[]).length > 0;
}

// ── 0798: la lista de «servicio al cliente» ─────────────────────────────────

export interface EntradaServicio { clienteId: unknown; nombre: unknown; telefono: unknown; correo: unknown; activo: unknown }
export interface ValoresServicio { clienteId: string | null; nombre: string; telefono: string | null; correo: string | null; activo: boolean }

/** Valida lo que escribe el dueño (la base repite las mismas reglas). PURA. `clienteId` vacío = para todos los clientes. */
export function validarServicio(e: EntradaServicio): { ok: true; valor: ValoresServicio } | { ok: false; error: string } {
  const clienteCrudo = String(e.clienteId ?? '').trim();
  if (clienteCrudo && !UUID_RE.test(clienteCrudo)) return { ok: false, error: 'Elige un cliente de la lista, o «Todos los clientes».' };
  const nombre = String(e.nombre ?? '').replace(/\s+/g, ' ').trim();
  if (nombre.length < 1 || nombre.length > 120) return { ok: false, error: 'Escribe el nombre de la persona (hasta 120 letras).' };
  const telCrudo = String(e.telefono ?? '').trim();
  const correoCrudo = String(e.correo ?? '').trim();
  if (!telCrudo && !correoCrudo) return { ok: false, error: 'Escribe un WhatsApp, un correo o los dos: sin ninguno no hay a dónde avisar.' };
  let telefono: string | null = null;
  if (telCrudo) {
    telefono = telefonoDeAllowlist(telCrudo);
    if (!telefono) return { ok: false, error: 'El WhatsApp debe ser de 10 dígitos (o con 52).' };
  }
  let correo: string | null = null;
  if (correoCrudo) {
    if (correoCrudo.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correoCrudo)) return { ok: false, error: 'El correo no parece válido.' };
    correo = correoCrudo;
  }
  return { ok: true, valor: { clienteId: clienteCrudo || null, nombre, telefono, correo, activo: e.activo !== false && String(e.activo ?? '') !== 'off' } };
}

/** Alta (`id` null) o corrección de un contacto de servicio al cliente. `ok:false` con un mensaje para la pantalla. */
export async function guardarServicioVigia(tenantId: string, userId: string, id: string | null, v: ValoresServicio): Promise<Validacion<{ id: string }>> {
  const r = await acotada(supabaseAdmin().rpc('vigia_servicio_guardar', {
    p_tenant: tenantId, p_id: id, p_cliente: v.clienteId, p_nombre: v.nombre, p_telefono: v.telefono, p_correo: v.correo, p_activo: v.activo, p_usuario: userId,
  }), 'vigia.servicio_guardar');
  if (r.error) {
    if (r.error.code === '54000') return { ok: false, error: `Ya hay ${MAX_SERVICIO_CLIENTE} personas en servicio al cliente: quita a alguien antes de agregar a otra.` };
    if (r.error.code === '23505') return { ok: false, error: 'Esa persona (mismo WhatsApp o mismo correo) ya está en la lista.' };
    if (r.error.code === '23503') return { ok: false, error: 'Ese cliente no es de tu flota.' };
    if (r.error.code === 'P0002') return { ok: false, error: 'No encontré a esa persona en tu flota.' };
    if (sinMigrar(r.error)) return { ok: false, error: 'La lista de servicio al cliente necesita la migración 0798, que aún no está aplicada en la base.' };
    throw new Error(`vigia.servicio_guardar: ${r.error.message}`);
  }
  return { ok: true, valor: { id: String(r.data) } };
}

export async function quitarServicioVigia(tenantId: string, id: string): Promise<boolean> {
  const r = await acotada(supabaseAdmin().rpc('vigia_servicio_quitar', { p_tenant: tenantId, p_id: id }), 'vigia.servicio_quitar');
  if (r.error) throw new Error(`vigia.servicio_quitar: ${r.error.message}`);
  return r.data === true;
}

/** Teléfono de un cliente en la forma de la allowlist (52 + 10 dígitos), o `null` si no es mexicano válido. PURA. */
export function telefonoDeAllowlist(crudo: string): string | null {
  const n = normalizarTelefonoWa(crudo);
  if (/^52\d{10}$/.test(n)) return n;
  if (/^\d{10}$/.test(n)) return `52${n}`;
  return null;
}

export interface AltaContacto {
  clienteId: string;
  telefono: string;
  nombre: string | null;
  gerenteUserId: string | null;
  /** La flota declara que el cliente autorizó que se le escriba por WhatsApp. Sin esto no hay alta. */
  consentimiento: boolean;
}

/** Altas de contacto por flota y hora: sobra para capturar clientes a mano y no sirve para probar listas de números. */
const ALTAS_CONTACTO_POR_HORA = 60;

export async function altaContactoVigia(tenantId: string, userId: string, a: AltaContacto): Promise<Validacion<{ id: string }>> {
  if (!a.consentimiento) return { ok: false, error: 'Confirma que el cliente autorizó recibir mensajes por WhatsApp: sin esa constancia no se le escribe.' };
  const tel = telefonoDeAllowlist(a.telefono);
  if (!tel) return { ok: false, error: 'Escribe el WhatsApp del cliente a 10 dígitos (o con 52).' };
  const nombre = (a.nombre ?? '').trim().slice(0, 120) || null;
  const db = supabaseAdmin();

  // El cliente y el gerente tienen que ser DE ESTA flota.
  const cli = exigir('alta_cliente', await acotada(db.from('cliente').select('id').eq('id', a.clienteId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.alta_cliente')) as Fila | null;
  if (!cli) return { ok: false, error: 'Ese cliente no es de tu flota.' };
  if (a.gerenteUserId) {
    const g = exigir('alta_gerente', await acotada(db.from('app_user').select('id').eq('id', a.gerenteUserId).eq('tenant_id', tenantId).maybeSingle(), 'vigia.alta_gerente')) as Fila | null;
    if (!g) return { ok: false, error: 'Ese responsable no es de tu flota.' };
  }
  // F67/F90 (1049): la casilla dice que el cliente autorizó, no que el número sea suyo. Queda pendiente hasta que confirme desde ese
  // WhatsApp, esté o no en otra flota, y la respuesta es la misma: aquí solo se mira la propia flota.
  if (!(await rateLimit(`vigia-alta:${tenantId}`, ALTAS_CONTACTO_POR_HORA, 3_600_000))) {
    return { ok: false, error: 'Demasiados contactos registrados en poco tiempo. Espera una hora y vuelve a intentar.' };
  }
  const propios = (exigir('alta_propios', await acotada(db.from('vigia_contacto').select('id, estado').eq('tenant_id', tenantId).eq('telefono', tel)
    .in('estado', ['activo', 'pendiente']).order('id').limit(5), 'vigia.alta_propios')) as Fila[] | null) ?? [];
  if (propios.some((c) => c.estado === 'activo')) return { ok: false, error: 'Ese número ya está autorizado en tu flota.' };
  // La misma regla que en Operadores: quien dijo «no la conozco» no recibe otra solicitud de esta flota durante el plazo.
  if ((await telefonosRechazados(tenantId, [tel])).has(tel)) return { ok: false, error: trMensajes('es').t('adm.telefono_rechazado_por_titular') };
  if (propios.length > 0) {
    // Volver a registrarlo renueva el plazo para confirmar y corrige sus datos.
    exigir('alta_renueva', await acotada(db.from('vigia_contacto')
      .update({ cliente_id: a.clienteId, nombre, gerente_user_id: a.gerenteUserId, updated_at: new Date().toISOString() })
      .eq('id', String(propios[0].id)).eq('tenant_id', tenantId).eq('estado', 'pendiente').select('id'), 'vigia.alta_renueva'));
    return { ok: true, valor: { id: String(propios[0].id) } };
  }
  const { data, error } = await acotada(db.from('vigia_contacto').insert({
    tenant_id: tenantId, cliente_id: a.clienteId, telefono: tel, telefono_hash: hashTelefono(tel), nombre, gerente_user_id: a.gerenteUserId,
    estado: 'pendiente', consentimiento_origen: 'alta_flota',
  }).select('id').single(), 'vigia.alta_contacto');
  if (error) {
    throw new Error(`vigia.alta_contacto: ${error.message}`);
  }
  const id = String((data as Fila).id);
  await crearRepoVigia().evento(tenantId, { tipo: 'alta', actorUserId: userId, destinatarioHash: hashTelefono(tel), detalle: { contacto: id, por_confirmar: true } });
  return { ok: true, valor: { id } };
}

export async function bajaManualContacto(tenantId: string, userId: string, contactoId: string): Promise<boolean> {
  const filas = exigir('baja_manual', await acotada(supabaseAdmin().from('vigia_contacto')
    .update({ estado: 'baja', optout_en: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', contactoId).eq('tenant_id', tenantId).in('estado', ['activo', 'pendiente']).select('telefono_hash'), 'vigia.baja_manual')) as Fila[] | null;
  if (!filas || filas.length === 0) return false;
  await crearRepoVigia().evento(tenantId, { tipo: 'baja_manual', actorUserId: userId, destinatarioHash: String(filas[0].telefono_hash) });
  // Sus hilos abiertos se cierran: nadie más le escribe.
  await acotada(supabaseAdmin().from('vigia_conversacion').update({ estado: 'cerrada', cerrada_en: new Date().toISOString(), sin_respuesta_desde: null })
    .eq('contacto_id', contactoId).eq('tenant_id', tenantId).eq('estado', 'activa'), 'vigia.baja_manual_conv');
  return true;
}

/** ARCO — cancelación: borra mensajes y conversaciones del contacto y deja su teléfono solo como hash. */
export async function suprimirContactoVigia(tenantId: string, contactoId: string): Promise<{ mensajes: number; conversaciones: number } | null> {
  const { data, error } = await acotada(supabaseAdmin().rpc('vigia_suprimir_contacto', { p_tenant: tenantId, p_contacto: contactoId }), 'vigia.suprimir');
  if (error) {
    if (error.code === 'P0001') return null; // inexistente en esta flota
    throw new Error(`vigia.suprimir: ${error.message}`);
  }
  const d = (data ?? {}) as Fila;
  return { mensajes: num(d.mensajes), conversaciones: num(d.conversaciones) };
}


// ── Ronda 5: a quién le llega el resumen de «sin atender» (solo lectura, solo correo) ────────────────

export interface DestinatariosResumenCrudos {
  /** Contactos activos de servicio al cliente con correo; `clienteId` null = para todos los clientes. */
  servicio: Array<{ nombre: string; correo: string; clienteId: string | null }>;
  /** Directores de nivel 1 y 2 con correo, CON su turno (el recorte por turno lo hace quien arma el envío). */
  nivel1: Array<{ nombre: string; correo: string; turno: ReturnType<typeof aTurnoDirector> }>;
  nivel2: Array<{ nombre: string; correo: string; turno: ReturnType<typeof aTurnoDirector> }>;
  zona: string;
  festivos: string[];
  /** 1005: la noche de la flota (default 20 a 7). Ausente (base sin la 1005 o pruebas viejas) = la de omisión. */
  noche?: VentanaNoche;
}

/**
 * Lo necesario para decidir a quién va el resumen por correo: la lista de servicio al cliente, los directores con su turno, la zona
 * horaria y los festivos de la flota. NO recorta por turno (el llamador pasa el momento del envío). Sin las tablas (base sin migrar)
 * las listas salen vacías: sin destinatarios no se envía nada. Todo filtra por `tenant_id`.
 */
export async function leerDestinatariosResumen(tenantId: string): Promise<DestinatariosResumenCrudos> {
  const db = supabaseAdmin();
  const consulta = (columnas: string) => acotada(db.from('vigia_director').select(columnas).eq('tenant_id', tenantId).in('nivel', [1, 2])
    .order('created_at').order('id').limit(40), 'vigia.destinatarios_resumen_directores');
  let d = await consulta('id, nivel, nombre, correo, turno');
  if (d.error && sinColumna(d.error)) d = await consulta('id, nivel, nombre, correo');
  if (d.error && !sinMigrar(d.error)) throw new Error(`vigia.destinatarios_resumen_directores: ${d.error.message}`);
  const s = await acotada(db.from('vigia_servicio_cliente').select('id, nombre, correo, cliente_id').eq('tenant_id', tenantId).eq('activo', true)
    .not('correo', 'is', null).order('created_at').order('id').limit(MAX_SERVICIO_CLIENTE), 'vigia.destinatarios_resumen_servicio');
  if (s.error && !sinMigrar(s.error)) throw new Error(`vigia.destinatarios_resumen_servicio: ${s.error.message}`);
  const { zona, festivos, noche } = await contextoDeTurnos(tenantId);
  const filas = (d.error ? [] : (d.data ?? [])) as unknown as Fila[];
  const aPersona = (f: Fila) => ({ nombre: String(f.nombre ?? ''), correo: String(f.correo ?? ''), turno: aTurnoDirector(f.turno) });
  const conCorreo = filas.filter((f) => str(f.correo));
  return {
    servicio: ((s.error ? [] : (s.data ?? [])) as Fila[]).filter((f) => str(f.correo))
      .map((f) => ({ nombre: String(f.nombre ?? ''), correo: String(f.correo), clienteId: str(f.cliente_id) })),
    nivel1: conCorreo.filter((f) => num(f.nivel) === 1).map(aPersona),
    nivel2: conCorreo.filter((f) => num(f.nivel) === 2).map(aPersona),
    zona, festivos, noche,
  };
}


// ── Ronda 6 / 0999: la configuración de «sin atender» por flota ──────────────────────────────────────

const COLUMNAS_CONFIG_SIN_ATENDER_0999 = 'horario_atencion, palabras_clave, palabras_urgentes, equipo_nombres, insistencia_min, umbral_urgente_min, resumen_correo_habilitado';
/** 1005: plazos propios y noche. Una base sin la 1005 (42703 / PGRST204) se lee con las columnas de la 0999 y esos cuatro quedan en null. */
const COLUMNAS_CONFIG_SIN_ATENDER = `${COLUMNAS_CONFIG_SIN_ATENDER_0999}, umbral_min, umbral_critico_min, noche_desde_hora, noche_hasta_hora`;

/**
 * Lo que la flota dejó guardado para «sin atender». SIN FILA, o con la tabla ausente (base sin la 0999: 42P01 / PGRST205), devuelve los valores
 * de arranque apagados (sin horario, sin equipo, resumen por correo apagado): falla cerrado. Cualquier otro error de la base LANZA, porque
 * «no pude preguntar» no es «está apagado». Filtra por `tenant_id`.
 */
export async function leerConfigSinAtender(tenantId: string): Promise<ConfigGuardadaSinAtender> {
  const consulta = (columnas: string) => acotada(supabaseAdmin().from('vigia_sin_atender_config').select(columnas).eq('tenant_id', tenantId).maybeSingle(), 'vigia.sin_atender_config_leer');
  let r = await consulta(COLUMNAS_CONFIG_SIN_ATENDER);
  if (r.error && sinColumna(r.error)) r = await consulta(COLUMNAS_CONFIG_SIN_ATENDER_0999);   // base sin la 1005
  if (r.error) {
    if (sinMigrar(r.error)) return copiaConfigGuardadaPorOmision();
    throw new Error(`vigia.sin_atender_config_leer: ${r.error.message}`);
  }
  return r.data ? normalizarFilaConfig(r.data) : copiaConfigGuardadaPorOmision();
}

/**
 * Guarda (upsert por flota) la configuración YA VALIDADA con `validarConfigGuardada`. `ok:false` con mensaje llano si la base aún no tiene la tabla.
 * El tenant sale de la sesión de quien llama, nunca de un formulario.
 */
export async function guardarConfigSinAtender(tenantId: string, userId: string | null, v: ConfigGuardadaSinAtender): Promise<Validacion<{ tenantId: string }>> {
  const fila = {
    tenant_id: tenantId, horario_atencion: v.horarioAtencion, palabras_clave: v.palabrasClave, palabras_urgentes: v.palabrasUrgentes, equipo_nombres: v.equipoNombres,
    insistencia_min: v.insistenciaMin, umbral_urgente_min: v.umbralUrgenteMin, resumen_correo_habilitado: v.resumenCorreoHabilitado,
    updated_at: new Date().toISOString(), updated_by: userId,
  };
  const nuevas = { umbral_min: v.umbralMin, umbral_critico_min: v.umbralCriticoMin, noche_desde_hora: v.nocheDesdeHora, noche_hasta_hora: v.nocheHastaHora };
  const guardar = (f: Record<string, unknown>) => acotada(supabaseAdmin().from('vigia_sin_atender_config').upsert(f, { onConflict: 'tenant_id' }), 'vigia.sin_atender_config_guardar');
  let r = await guardar({ ...fila, ...nuevas });
  if (r.error && sinColumna(r.error)) {
    // Base sin la 1005: si la flota no fijó plazos ni noche se guarda como antes; si los fijó, NO se pierden en silencio.
    if (Object.values(nuevas).some((x) => x !== null)) return { ok: false, error: 'Los plazos propios y la noche todavía no están disponibles en tu cuenta. Avísale a Likida.' };
    r = await guardar(fila);
  }
  if (r.error) {
    if (sinMigrar(r.error)) return { ok: false, error: 'La configuración de esta pantalla todavía no está disponible en tu cuenta. Avísale a Likida.' };
    throw new Error(`vigia.sin_atender_config_guardar: ${r.error.message}`);
  }
  return { ok: true, valor: { tenantId } };
}
