// Acceso a datos de Likida (service-role, scoping por tenant a mano).
// Mapea filas de Postgres ↔ tipos del dominio.

import { PATRON_LIKE_CUENTA_DEMO } from '@/lib/saas/cuenta_demo';
import { desambiguarEtiquetas, pistaTelefono } from './catalogo_etiquetas';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { round2 } from '@/lib/formato';
import { revisarAvisoIntegral, type DatosIntegral, type SenalGps } from './privacidad';
import { urlAvisoAlojada } from './privacidad_liga';
import { senalNominaPorCorreo } from './privacidad_nomina';
import { CONECTORES_GPS } from './conectores/gps';
import { acotada, procesoSuspendido } from './presupuesto';
import { traerTodo, conteo } from './pg';
import type { Gasto, Liquidacion, Viaje, Operador, Diferencia } from '@/types/likida';
import type { CodigoPendiente, VeredictoDeCodigo } from './intake/emparejar';
import { esVerificada, PROCEDENCIA_SAT, selloDeGasto, type Procedencia } from './intake/procedencia_cfdi';
import { conLitrosDeXml } from './litros_declarados';
import { violaIndice } from './pg_errores';
import { EXTENSIONES_AVATAR } from '@/lib/perfil/avatar_huerfanos';
import {
  declararUmbralPeaje, declararFacilidad15,
  regimenElegiblePorClave, REGIMENES_ELEGIBLES_15,
} from './perfil/preguntas';
import { datoInvalido } from './errores';
import type { CuadreParaResumen } from './cuadre/resumen';

// El tope de consulta vive en `presupuesto.ts`, con `TOPE_CONSULTA_MS` y el
// resto del presupuesto de la invocación. Estuvo aquí hasta la auditoría 8, y
// por eso solo protegía a este archivo: `costos.ts`, `conv.ts` y `config.ts`
// llamaban a `supabaseAdmin()` en crudo — once de los trece pasos del cierre.

/**
 * EL UUID DEL CFDI, EN UNA SOLA ORTOGRAFÍA (auditoría 18, DAT-26).
 *
 * El SAT imprime el folio fiscal en MAYÚSCULAS —en el PDF y en el atributo
 * `UUID` del timbre— y el OCR y los portales de facturación lo devuelven en
 * minúsculas. `uq_gasto_cfdi_uuid` y `factura_cfdi_unico` son índices sobre
 * `text`: con las dos ortografías vivas, el MISMO comprobante entraba dos
 * veces y su IVA se acreditaba dos veces.
 *
 * Se normaliza en la ESCRITURA y no al comparar porque un índice no puede
 * comparar «con criterio»: o el dato tiene una forma, o el índice no dice lo
 * que cree decir. La migración 0158 lo hace cumplir con un CHECK en las cuatro
 * tablas, así que esto no es la defensa —es no chocar contra ella.
 */
function uuidCfdi(u: string | null | undefined): string | null {
  const t = (u ?? '').trim();
  return t === '' ? null : t.toLowerCase();
}

export type ResultadoXml = 'nuevo' | 'igual' | 'conservado' | 'reemplazado' | 'error';

/**
 * Guarda un XML según su procedencia (`intake/procedencia_cfdi.ts`). Es el ÚNICO escritor de `cfdi_xml.xml`:
 *
 *   · 'nuevo'       no había ninguno con ese UUID;
 *   · 'igual'       mismo contenido: solo se completa el gasto que faltaba y se sube la confianza si ésta es mayor;
 *   · 'reemplazado' otro contenido y MÁS confianza: sustituye al guardado (el disparador de la 1065 conserva el anterior);
 *   · 'conservado'  otro contenido sin más confianza: el guardado se queda y la discrepancia va al log de error;
 *   · 'error'       la base falló (reintentable).
 *
 * `antesDeReemplazar` corre antes de sustituir (el consolidado rehace ahí sus líneas): si lanza, no se sustituye nada.
 */
export async function guardarXmlConProcedencia(
  tenantId: string,
  cfdiUuid: string,
  gastoId: string | null,
  xml: string,
  p: Procedencia,
  opciones: { extras?: Record<string, unknown>; antesDeReemplazar?: (cfdiXmlId: string) => Promise<void> } = {},
): Promise<{ resultado: ResultadoXml; id: string | null }> {
  const uuid = uuidCfdi(cfdiUuid);
  const marca = { origen: p.origen, confianza: p.confianza, ...(p.estadoSat ? { estado_sat: p.estadoSat } : {}) };
  const { data: nuevo, error } = await acotada(supabaseAdmin()
    .from('cfdi_xml')
    .upsert({ tenant_id: tenantId, cfdi_uuid: uuid, gasto_id: gastoId, xml, ...marca, ...opciones.extras }, { onConflict: 'tenant_id,cfdi_uuid', ignoreDuplicates: true })
    .select('id'), 'saveCfdiXmlRaw');
  if (error) { logger.warn('cfdi_xml.save', { err: error.message }); return { resultado: 'error', id: null }; }
  const insertada = ((nuevo ?? []) as Array<{ id: string }>)[0];
  if (insertada) return { resultado: 'nuevo', id: insertada.id };

  const { data: previo, error: errLee } = await acotada(supabaseAdmin()
    .from('cfdi_xml').select('id, xml, gasto_id, confianza, estado_sat').eq('tenant_id', tenantId).eq('cfdi_uuid', uuid as string).maybeSingle(),
    'saveCfdiXmlRaw.previo');
  if (errLee) { logger.warn('cfdi_xml.save', { err: errLee.message }); return { resultado: 'error', id: null }; }
  if (!previo) return { resultado: 'igual', id: null }; // se borró entre medias: no hay nada que proteger
  const fila = previo as { id: string; xml: string; gasto_id: string | null; confianza?: number | null; estado_sat?: string | null };
  const confianzaPrevia = Number(fila.confianza ?? 0);
  const mismo = fila.xml.trim() === xml.trim();

  if (!mismo && p.confianza <= confianzaPrevia) {
    // Se registra el intento SIN el contenido (puede traer datos fiscales).
    logger.error('cfdi_xml.contenido_distinto', { tenant: tenantId, uuid, origen: p.origen, largoConservado: fila.xml.length, largoNuevo: xml.length });
    return { resultado: 'conservado', id: fila.id };
  }

  const cambios: Record<string, unknown> = {};
  if (p.confianza > confianzaPrevia) Object.assign(cambios, marca);
  // Una cancelación posterior la dice el SAT, no quien reenvió el archivo: se anota aunque la confianza no suba.
  else if (p.estadoSat === 'cancelado' && fila.estado_sat !== 'cancelado') cambios.estado_sat = 'cancelado';
  if (!mismo) {
    await opciones.antesDeReemplazar?.(fila.id);
    Object.assign(cambios, { xml }, opciones.extras);
    logger.warn('cfdi_xml.reemplazado', { tenant: tenantId, uuid, origen: p.origen, confianza: p.confianza, confianzaPrevia });
  }
  if (Object.keys(cambios).length > 0) {
    let q = supabaseAdmin().from('cfdi_xml').update(cambios).eq('tenant_id', tenantId).eq('id', fila.id);
    if (p.confianza > confianzaPrevia) q = q.lt('confianza', p.confianza);
    const { error: errSube } = await acotada(q, 'saveCfdiXmlRaw.procedencia');
    if (errSube) { logger.warn('cfdi_xml.procedencia', { err: errSube.message }); return { resultado: 'error', id: fila.id }; }
  }
  // El vínculo solo se completa si la fila no tenía gasto; nunca se sustituye uno existente ni se escribe null.
  if (gastoId && !fila.gasto_id) {
    const { error: errLiga } = await acotada(supabaseAdmin()
      .from('cfdi_xml').update({ gasto_id: gastoId }).eq('tenant_id', tenantId).eq('cfdi_uuid', uuid as string).is('gasto_id', null),
      'saveCfdiXmlRaw.ligar');
    if (errLiga) logger.warn('cfdi_xml.ligar', { err: errLiga.message });
  }
  return { resultado: mismo ? 'igual' : 'reemplazado', id: fila.id };
}

/**
 * Conserva el XML CRUDO del CFDI (CFF art. 30). Best-effort: un fallo aquí NO tumba la liquidación (el gasto ya está
 * capturado). `false` = fallo REINTENTABLE (el ciclo del SAT reintenta el paquete); un contenido distinto que no se guardó
 * por tener menos confianza devuelve `true`: el original sigue conservado y la anomalía queda en el log de error.
 */
export async function saveCfdiXmlRaw(tenantId: string, cfdiUuid: string, gastoId: string | null, xml: string, procedencia: Procedencia): Promise<boolean> {
  return (await guardarXmlConProcedencia(tenantId, cfdiUuid, gastoId, xml, procedencia)).resultado !== 'error';
}

/** El XML que ya está guardado con ese folio, y cuánto se le cree. `null` = no hay. Lanza si no se pudo leer. */
export async function leerXmlGuardado(tenantId: string, cfdiUuid: string): Promise<{ xml: string; procedencia: Procedencia } | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('cfdi_xml').select('xml, origen, confianza, estado_sat').eq('tenant_id', tenantId).eq('cfdi_uuid', uuidCfdi(cfdiUuid) as string).maybeSingle(),
    'leerXmlGuardado');
  if (error) throw new Error(`leerXmlGuardado: ${error.message}`);
  if (!data) return null;
  const f = data as { xml: string; origen: Procedencia['origen'] | null; confianza: number | null; estado_sat: Procedencia['estadoSat'] };
  return {
    xml: f.xml,
    // Lo anterior a la 1065 no dice de dónde salió: se trata como lo menos creíble.
    procedencia: f.origen === 'sat' ? PROCEDENCIA_SAT
      : { origen: f.origen ?? 'correo', confianza: (f.origen ? f.confianza ?? 0 : 0) as Procedencia['confianza'], estadoSat: f.estado_sat ?? 'pendiente' },
  };
}

/**
 * Escribe lo que contestó el SAT en los gastos con ese folio fiscal y en su XML guardado (migración 1065). Los gastos de un
 * viaje ya liquidado no se tocan: se cuentan en `liquidados`. Lanza si la base falla.
 */
export async function aplicarVeredictoSat(
  tenantId: string, cfdiUuid: string, estado: 'vigente' | 'cancelado' | 'no_encontrado',
  d: { efos?: boolean | null; efosRevisar?: boolean; rfcReceptor?: string; xmlVerificado?: boolean } = {},
): Promise<{ gastos: number; liquidados: number }> {
  const { data, error } = await acotada(supabaseAdmin().rpc('cfdi_aplicar_veredicto', {
    p_tenant: tenantId, p_cfdi_uuid: uuidCfdi(cfdiUuid), p_estado: estado, p_efos: d.efos ?? null, p_efos_revisar: d.efosRevisar ?? null,
    p_rfc_receptor: d.rfcReceptor ?? null, p_xml_verificado: d.xmlVerificado === true ? true : null,
  }), 'aplicarVeredictoSat');
  if (error) throw new Error(`aplicarVeredictoSat: ${error.message}`);
  const r = (data ?? {}) as { gastos?: number; liquidados?: number };
  return { gastos: r.gastos ?? 0, liquidados: r.liquidados ?? 0 };
}

/** Comprobantes de viajes sin liquidar con un CFDI cancelado, no reconocido o sin respuesta del SAT en el plazo. Lanza si no se pudo leer. */
export async function cfdiPorAtender(tenantId: string): Promise<{ n: number; viajes: string[] }> {
  const { data, error } = await acotada(supabaseAdmin().rpc('cfdi_por_atender', { p_tenant: tenantId }), 'cfdiPorAtender');
  if (error) throw new Error(`cfdiPorAtender: ${error.message}`);
  const r = data as { n?: unknown; viajes?: unknown } | null;
  if (!r || typeof r.n !== 'number' || !Array.isArray(r.viajes)) throw new Error('cfdiPorAtender: respuesta inválida');
  return { n: r.n, viajes: r.viajes.map(String) };
}

// `getPolitica` VIVÍA AQUÍ y no la llamaba nadie. Leía `politica_gasto`, una
// tabla con `tope_monto` y `requiere_cfdi` que el motor NUNCA consulta: la
// política viva sale de `tenant.config.politica` (config.ts → cuadrarDesdeDB).
//
// Dos orígenes para el mismo hecho, y el muerto era el que MÁS parece el vivo:
// se llama "politica_gasto", tiene una columna por cada tope, y el seed afirmaba
// por escrito que "el motor de cuadre usa tope_monto y requiere_cfdi". Un
// contralor que le baje el tope de diésel ahí —que es el sitio obvio— ve cómo
// las liquidaciones lo siguen ignorando, sin un error en ningún lado.
//
// La 0025 ya lo había documentado en SQL; lo que faltaba era borrar el lector.
// La tabla se queda (tiene su check de dominio, por si alguien la revive) con un
// `comment on table` que lo dice, que es lo único que se ve desde Supabase.

export async function getViaje(viajeId: string, tenantId: string): Promise<Viaje | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje')
    // `demora_no_imputable` NO es opcional aquí: el PDF tiene una sección que
    // depende de él (LFT 263-I) y sin traerlo esa sección no se activa NUNCA.
    // Es el mismo patrón que ya costó dos rondas: el dato existe, el consumidor
    // existe, y nadie los conectó.
    .select('id, folio, origen, destino, anticipo, fecha_inicio, fecha_fin, demora_no_imputable, operador_id')
    .eq('id', viajeId)
    .eq('tenant_id', tenantId)
    .maybeSingle(), 'getViaje');
  if (error) throw new Error(`viaje: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id as string,
    folio: (data.folio as string) || undefined,
    // `?? undefined` y no `|| false`: NULL significa "sin determinar", que no es
    // lo mismo que "la demora sí era imputable al operador".
    demoraNoImputable: (data.demora_no_imputable as boolean | null) ?? undefined,
    operadorId: (data.operador_id as string | null) ?? undefined,
    origen: (data.origen as string) || undefined,
    destino: (data.destino as string) || undefined,
    anticipo: Number(data.anticipo ?? 0),
    fechaInicio: (data.fecha_inicio as string) || undefined,
    fechaFin: (data.fecha_fin as string) || undefined,
  };
}

/**
 * `tenant.perfil` crudo (FASE 3, migración 0169) — a propósito, sin
 * interpretar. Sólo `perfil/preguntas.ts` sabe qué forma tiene por dentro
 * (`calificaEstimuloPeaje`, etc.); este repo se limita a traerlo. Separado
 * de `getConfig()` (config.ts) a propósito, no por descuido: `getConfig`
 * fusiona `config` con los defaults de la demo, y el perfil existe
 * justamente para poder decir "esto lo declaró el cliente" sin que una
 * fusión lo confunda con relleno (la documentación interna).
 */
export async function getPerfilCrudo(tenantId: string): Promise<unknown> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('tenant')
    .select('perfil')
    .eq('id', tenantId)
    .maybeSingle(), 'getPerfilCrudo');
  if (error) throw new Error(`perfil: ${error.message}`);
  return data?.perfil ?? {};
}

/** El nombre de la flota tal cual está en `tenant.nombre`; `null` si no tiene. LANZA si la base no contesta. */
export async function getNombreTenant(tenantId: string): Promise<string | null> {
  const { data, error } = await acotada(supabaseAdmin().from('tenant').select('nombre').eq('id', tenantId).maybeSingle(), 'getNombreTenant');
  if (error) throw new Error(`nombre: ${error.message}`);
  const n = (data as { nombre?: unknown } | null)?.nombre;
  return typeof n === 'string' && n.trim() ? n.trim() : null;
}

/**
 * La zona horaria (IANA) de la flota: `tenant.zona_horaria` (0325, default 'America/Mexico_City').
 * La usa el Conductor para que su ventana de insistencia sea del chofer y no del servidor. Devuelve
 * `null` si el tenant no existe; LANZA si la base no contesta («no pude leer» no es «México»).
 */
export async function getZonaHorariaTenant(tenantId: string): Promise<string | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('tenant')
    .select('zona_horaria')
    .eq('id', tenantId)
    .maybeSingle(), 'getZonaHorariaTenant');
  if (error) throw new Error(`zona_horaria: ${error.message}`);
  const z = (data as { zona_horaria?: unknown } | null)?.zona_horaria;
  return typeof z === 'string' ? z : null;
}

/**
 * Los tenants marcados como internos de Likida (`tenant.interno`, 0970; a lo más uno por índice único). De ahí sale el
 * presupuesto de IA del superadmin global (MX-004). Devuelve el error tal cual (`42703` = la migración aún no se aplica) para
 * que el llamador distinga «no hay tenant interno» de «no se pudo leer»; no lanza.
 */
export async function leerTenantsInternos(): Promise<{ data: Array<{ id: unknown }> | null; error: { code?: string; message?: string } | null }> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('tenant')
    .select('id')
    .eq('interno', true)
    .order('id', { ascending: true })
    .limit(2), 'leerTenantsInternos');
  return { data: (data ?? null) as Array<{ id: unknown }> | null, error: error ? { code: (error as { code?: string }).code, message: error.message } : null };
}

/**
 * Escribe la declaración del umbral de peaje (LIF 2026 art. 20-A) en
 * `tenant.perfil` + `perfil_actualizado_por` en el MISMO UPDATE — el trigger
 * de 0169 lee `NEW.perfil_actualizado_por`. Sin el actor en el mismo
 * statement, el historial sella al updater anterior.
 *
 * Lee-mezcla-escribe: `perfil` es jsonb y un `||` ciego pisaría otras
 * llaves futuras. Las escrituras son humanas (un formulario, no el camino
 * caliente). Un fallo de lectura LANZA: no se da por guardado lo que no se
 * pudo mezclar.
 */
export async function guardarPerfilPatch(
  tenantId: string,
  patch: Record<string, unknown>,
  actualizadoPor: string | null,
): Promise<void> {
  // AUDITORÍA 24, H20/H21/H22: leer+mezclar+escribir en dos statements
  // dejaba una carrera de "lost update" (dos respuestas de la entrevista de
  // onboarding casi juntas se pisaban). `tenant_perfil_merge` (mig. 0296)
  // hace la lectura y la escritura en el MISMO statement.
  const { error } = await acotada(supabaseAdmin().rpc('tenant_perfil_merge', {
    p_tenant_id: tenantId,
    p_patch: patch,
    p_actualizado_por: actualizadoPor,
  }), 'guardarPerfilPatch');
  if (error) throw new Error(`perfil: ${error.message}`);
}

export async function guardarDeclaracionEstimuloPeaje(
  tenantId: string,
  ingresosMenoresA300M: boolean,
  parteRelacionada: boolean,
  actualizadoPor: string | null,
  ingresosMenoresA250M?: boolean,
): Promise<void> {
  await guardarPerfilPatch(tenantId, declararUmbralPeaje(ingresosMenoresA300M, parteRelacionada, ingresosMenoresA250M), actualizadoPor);
}

export async function getOperador(operadorId: string, tenantId: string): Promise<Operador | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('operador')
    .select('id, nombre, telefono, rfc, activo, oposicion_automatizada, terminal:terminal_id(nombre)')
    .eq('id', operadorId)
    .eq('tenant_id', tenantId)
    .maybeSingle(), 'getOperador');
  if (error) throw new Error(`operador: ${error.message}`);
  if (!data) return null;
  const terminal = data.terminal as { nombre?: string } | null;
  const activo = (data as { activo?: unknown }).activo;
  return {
    id: data.id as string,
    nombre: data.nombre as string,
    telefono: data.telefono as string,
    rfc: (data.rfc as string | null) ?? undefined,
    // `undefined` cuando la columna no vino (lectores viejos, dobles de
    // prueba): "no se preguntó" ≠ "dado de baja", y quien decide sobre la baja
    // tiene que poder distinguirlas.
    activo: typeof activo === 'boolean' ? activo : undefined,
    oposicionAutomatizada: (data.oposicion_automatizada as string | null) ?? null,
    terminal: terminal?.nombre,
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// LOS CATÁLOGOS DEL PANEL, BUSCADOS EN EL SERVIDOR (FE-2, 22-ago-2026)
//
// `listOperadores` no tenía `.limit()`: a 7,500 choferes PostgREST recortaba a
// 1,000 EN SILENCIO y el chofer 1,001 simplemente no existía para el despacho
// — sin error, sin rótulo, sin manera de notarlo desde la pantalla. Los
// catálogos de cliente y unidad de `/dashboard/despacho` tenían el mismo
// hueco.
//
// Y el recorte era la MITAD del problema. La otra mitad es que ese catálogo
// entero se pintaba UNA VEZ POR FILA: un `<select>` de operadores por cada
// viaje por asignar y uno de unidades por cada viaje en curso. Doce filas ×
// 7,500 `<option>` = ~1.5-2 MB de HTML por carga, todo para que se elija UNO.
//
// El arreglo es el mismo para los tres: NUNCA se manda el catálogo al
// navegador. Se manda un buscador (`buscarCatalogo`, tope de 20) que la UI
// llama al escribir — `ComboCatalogo` en `app/dashboard/combo-catalogo.tsx` —,
// y el conteo real (`contarCatalogo`) para poder decir en pantalla cuántos
// hay sin traerlos. El índice de trigramas de la 0160 es lo que hace que ese
// `%q%` no sea un barrido del tenant.
// ═══════════════════════════════════════════════════════════════════════════

/** Qué catálogo se busca. Los tres que el despacho necesita para crear y
 *  amarrar un viaje; ninguno lleva dinero, así que el área `operacion` los
 *  puede ver completa. */
export type TipoCatalogo = 'operador' | 'cliente' | 'unidad';

/** Cuántas opciones ve el usuario de una vez. 20 es lo que cabe en un
 *  `<datalist>` sin volverse una lista para leer: si lo que busca no está
 *  entre las 20, la respuesta es teclear una letra más, no bajar. Muy por
 *  debajo del recorte de 1,000 de PostgREST — el tope aquí es una decisión de
 *  pantalla, no un accidente del transporte. */
export const TOPE_CATALOGO = 20;

export interface OpcionCatalogo { id: string; etiqueta: string }

/** La tabla, la columna que se enseña y por cuál se ordena/busca. Una sola
 *  tabla de verdad para las tres consultas: tres copias del mismo `.eq(
 *  'activo', true)` es la forma en que un catálogo se olvida de filtrar. */
const CATALOGOS: Record<TipoCatalogo, { tabla: string; columna: string; pista?: string }> = {
  // `telefono` (único por tenant, mig. 0024) desambigua homónimos: dos
  // operadores activos pueden llamarse igual y el combo no debe confundirlos.
  operador: { tabla: 'operador', columna: 'nombre', pista: 'telefono' },
  cliente: { tabla: 'cliente', columna: 'nombre' },
  unidad: { tabla: 'unidad', columna: 'numero_economico' },
};

/** Fuera los comodines de LIKE y las comas: `%` solo convertiría la búsqueda
 *  en "todo", y `,`/`(`/`)` rompen el filtro de PostgREST. Mismo saneo que
 *  `sanearBusqueda` del registro de viajes (viajes_registro.ts). */
export function sanearCatalogo(q: string | undefined | null): string {
  return (q ?? '').trim().replace(/[%_,()]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/**
 * De estos ids de unidad, cuáles tienen un viaje ABIERTO o en cuadre (hallazgo
 * ALTO: ver `uq_viaje_abierto_por_unidad`, 0849). `asignarUnidad`/`crearViaje`
 * (operacion.ts) ya tienen su propio candado de servidor contra esto, pero eso
 * solo evita que un POST directo lo logre — sin esto, el COMBO de
 * `/dashboard/despacho` seguía OFRECIENDO esas unidades.
 *
 * A37-S56-08: antes releía TODOS los viajes abiertos de la flota en cada tecla
 * y armaba `.not('id','in',(todos los ocupados))`: con 250 camiones casi todos
 * ocupados la URL pasaba de 9 KB. Ahora recibe SOLO los ids de la página que
 * se está mirando (≤ `UNIDADES_POR_PAGINA`), así la lista de la URL no crece
 * con la flota. Las filas de respuesta son a lo más una por unidad más sus
 * viajes en cuadre, muy por debajo del recorte de 1,000 de PostgREST.
 */
const UNIDADES_POR_PAGINA = 100;
/** 50 × 100 = 5,000 unidades revisadas como máximo por tecla del combo. */
const MAX_PAGINAS_UNIDADES = 50;

async function unidadesOcupadasEntre(tenantId: string, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { data, error } = await acotada(supabaseAdmin().from('viaje').select('id, unidad_id')
    .eq('tenant_id', tenantId).in('estatus', ['abierto', 'en_cuadre']).in('unidad_id', ids)
    .order('id').limit(1_000), 'unidadesOcupadasEntre');
  if (error) throw new Error(`unidadesOcupadasEntre: ${error.message}`);
  return new Set(((data ?? []) as Array<{ unidad_id: unknown }>)
    .map((f) => f.unidad_id).filter((id): id is string => typeof id === 'string'));
}

/**
 * Hasta `limite` (≤ `TOPE_CATALOGO`) opciones ACTIVAS del catálogo, filtradas
 * por `q` en la base. Sin `q` son las primeras por orden alfabético — el
 * arranque del combo, no "todas".
 *
 * LANZA ante error, igual que `listOperadores` siempre hizo: una lista vacía
 * se pinta "no hay choferes dados de alta", que con la base caída es falso y
 * manda al usuario a dar de alta un operador que ya existe.
 */
export async function buscarCatalogo(
  tenantId: string,
  tipo: TipoCatalogo,
  q?: string,
  limite: number = TOPE_CATALOGO,
): Promise<OpcionCatalogo[]> {
  const cat = CATALOGOS[tipo];
  if (!cat) throw new Error(`buscarCatalogo: tipo desconocido ${tipo}`);
  const texto = sanearCatalogo(q);
  const tope = Math.max(1, Math.min(TOPE_CATALOGO, limite));

  const base = () => {
    let c = supabaseAdmin()
      .from(cat.tabla)
      .select(cat.pista ? `id, ${cat.columna}, ${cat.pista}` : `id, ${cat.columna}`)
      .eq('tenant_id', tenantId)
      .eq('activo', true);
    if (texto) c = c.ilike(cat.columna, `%${texto}%`);
    return c;
  };

  let data: unknown[] | null;
  if (tipo === 'unidad') {
    // HALLAZGO ALTO: el combo de unidades no debe ni OFRECER una unidad que ya
    // está en otro viaje abierto. A37-S56-08: se pagina el catálogo y, por
    // página, se pregunta cuáles de ESOS ids están ocupadas — sin listas de
    // ids que crezcan con la flota en la URL.
    const libres: unknown[] = [];
    for (let pagina = 0; pagina < MAX_PAGINAS_UNIDADES && libres.length < tope; pagina++) {
      const desde = pagina * UNIDADES_POR_PAGINA;
      const { data: filas, error: errPag } = await acotada(
        base().order(cat.columna).order('id').range(desde, desde + UNIDADES_POR_PAGINA - 1), `buscarCatalogo:${tipo}`);
      if (errPag) throw new Error(`buscarCatalogo:${tipo}: ${errPag.message}`);
      const pag = (filas ?? []) as unknown as Array<Record<string, unknown>>;
      const ocupadas = await unidadesOcupadasEntre(tenantId, pag.map((f) => f.id as string));
      for (const f of pag) {
        if (libres.length < tope && !ocupadas.has(f.id as string)) libres.push(f);
      }
      if (pag.length < UNIDADES_POR_PAGINA) break;
    }
    data = libres;
  } else {
    const r = await acotada(base().order(cat.columna).limit(tope), `buscarCatalogo:${tipo}`);
    if (r.error) throw new Error(`buscarCatalogo:${tipo}: ${r.error.message}`);
    data = r.data as unknown[] | null;
  }
  // `as unknown as` y no un cast directo: el `.select()` se arma con la
  // columna en runtime, así que el tipo derivado de postgrest-js es un
  // `ParserError`, no una fila. La FORMA se comprueba abajo, que es lo que
  // importa.
  // Etiquetas ÚNICAS dentro de lo ofrecido (R15-ux-01): el combo resuelve lo
  // tecleado contra la etiqueta, y dos homónimos idénticos se confundían.
  return desambiguarEtiquetas(((data ?? []) as unknown as Array<Record<string, unknown>>).map((f) => ({
    id: f.id as string,
    etiqueta: (f[cat.columna] as string) ?? '',
    pista: cat.pista ? pistaTelefono(f[cat.pista]) : null,
  })));
}

/**
 * Cuántos hay DE VERDAD en el catálogo (`count exact, head`), sin traer una
 * sola fila. Es lo que permite que la pantalla diga "20 de 7,500" en vez de
 * insinuar que 20 son todos — y distinguir "todavía no das de alta a nadie"
 * (0, que sí es medición) de "no se pudo contar" (`null`).
 */
export async function contarCatalogo(tenantId: string, tipo: TipoCatalogo): Promise<number | null> {
  const cat = CATALOGOS[tipo];
  if (!cat) throw new Error(`contarCatalogo: tipo desconocido ${tipo}`);
  const { count, error } = await acotada(supabaseAdmin()
    .from(cat.tabla)
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .eq('activo', true), `contarCatalogo:${tipo}`);
  if (error) {
    logger.warn('contarCatalogo', { tenantId, tipo, err: error.message });
    return null;
  }
  return count ?? null;
}

/**
 * Choferes activos del tenant, para el selector de "Reasignar chofer" del
 * panel (docs/superpowers/plans/2026-08-02-roles-flota.md, Task 3). Solo
 * `nombre` — la vista de asignación no necesita el teléfono.
 *
 * ACOTADO desde FE-2: devuelve a lo más `TOPE_CATALOGO`. Es el ARRANQUE del
 * combo de búsqueda, no el catálogo — quien tenga más choferes que eso los
 * encuentra escribiendo, y la pantalla dice cuántos hay en total
 * (`contarCatalogo`). Antes no llevaba tope y PostgREST recortaba a 1,000 sin
 * decirlo.
 */
export async function listOperadores(
  tenantId: string,
  opciones: { q?: string; limite?: number } = {},
): Promise<Array<{ id: string; nombre: string }>> {
  const opts = await buscarCatalogo(tenantId, 'operador', opciones.q, opciones.limite ?? TOPE_CATALOGO);
  return opts.map((o) => ({ id: o.id, nombre: o.etiqueta }));
}

/**
 * Mueve un viaje de un chofer a otro. Acotado por tenant en el propio UPDATE
 * (no solo en la página que lo llama): con RLS activa esto es cinturón y
 * tirantes, no el único candado.
 *
 * ── EL OPERADOR TIENE QUE SER DE ESTA FLOTA (auditoría 10, ALTO) ───────────
 *
 * El `.eq('tenant_id', tenantId)` de abajo acota QUÉ VIAJE se puede tocar —
 * nunca acotó a QUÉ OPERADOR se le puede asignar. El `<select>` de
 * `/dashboard/despacho` solo ofrece los de `listOperadores(tenantId)`, pero
 * eso es una restricción de la UI, no del servidor: un POST directo al server
 * action (devtools, no hace falta curl) con el `operadorId` de OTRA flota
 * dejaba `viaje.tenant_id = A` apuntando a un `operador_id` de B.
 *
 * La RLS del chofer (`0045_rls_operador.sql`, policy `operador_ve_su_viaje`)
 * no vuelve a comprobar tenant — solo mira
 * `operador_id = get_user_operador_id()` —, así que el chofer de B, al entrar
 * a /chofer, vería ese viaje (y sus gastos y su liquidación) de la flota A.
 * Mismo patrón que los dos hallazgos que se cerraron esta misma ronda: se
 * acota el tenant y se olvida el rol/dueño del segundo id.
 */
export async function reasignarOperador(tenantId: string, viajeId: string, operadorId: string): Promise<{ cambio: boolean; operadorAnteriorId: string | null }> {
  const propio = await getOperador(operadorId, tenantId);
  if (!propio) throw new Error('reasignarOperador: el operador no pertenece a esta flota');
  // AUDITORÍA 20 (H2): y tiene que SEGUIR trabajando aquí. El combo de
  // /dashboard/despacho ya no lo ofrece (`buscarCatalogo` filtra `activo`),
  // pero eso es la UI: un POST directo —o la pestaña que alguien dejó abierta
  // antes de la baja— le pasaba el viaje a un chofer al que el bot de WhatsApp
  // ya no le contesta, y ese viaje se quedaba sin quien lo reporte.
  if (propio.activo === false) {
    throw new Error('reasignarOperador: el operador está dado de baja en esta flota');
  }

  // Quién lo tenía: de eso depende si hay que mandarle las instrucciones del convenio al nuevo (ver `instruccionesAlCambiarOperador`).
  const previo = await acotada(supabaseAdmin().from('viaje').select('operador_id').eq('id', viajeId).eq('tenant_id', tenantId).maybeSingle(), 'reasignarOperador.previo');
  const operadorAnteriorId = typeof (previo.data as { operador_id?: unknown } | null)?.operador_id === 'string'
    ? String((previo.data as { operador_id: string }).operador_id) : null;
  const cambio = operadorAnteriorId !== operadorId;

  // AUDITORÍA A8 ESCALACIÓN (ALTO, hallazgo 1): `avisado_en`/`escalado_en`/`avisos_enviados`
  // son el reloj del CHOFER, no del viaje. `avisarAlChofer()` solo marca `avisado_en` la
  // PRIMERA vez (`.is('avisado_en', null)`, operacion.ts) — sin resetear aquí, un viaje
  // reasignado a otro chofer hereda el sello del ANTERIOR: `viajesSinAceptar()` ya no lo ve
  // (si el chofer viejo ya fue escalado, `escalado_en` sigue puesto y el nuevo chofer nunca
  // recibe el recordatorio de las 5 h) o escala con el instante en que se avisó al chofer
  // viejo, no al nuevo. Solo se resetea en un cambio REAL de operador — reasignar al MISMO
  // chofer (clic repetido, re-submit) no debe reiniciar un reloj que sigue corriendo para él.
  const payload: Record<string, unknown> = { operador_id: operadorId };
  if (cambio) {
    payload.avisado_en = null;
    payload.escalado_en = null;
    payload.avisos_enviados = 0;
    // A33-05: `avisado_en = null` sobre un viaje YA ACEPTADO viola el CHECK de la 0058
    // (`viaje_aceptado_requiere_aviso`: no hay `aceptado_en` sin `avisado_en`) y el UPDATE
    // ENTERO se cae, asi que reasignar a otro chofer era imposible y al jefe de trafico se
    // le pedia reintentar. La aceptacion es del chofer ANTERIOR: se limpia con el reloj,
    // igual que `retirar_voluntario` al devolver un viaje a «sin aceptar» (0800:91-93).
    payload.aceptado_en = null;
    payload.aceptado_origen = null;
    // A34-01: la 0855 añadió `viaje_rechazado_requiere_aviso` (`rechazado_en is null or
    // avisado_en is not null`), tan incondicional como el CHECK de la 0058 que cerró A33-05.
    // Un viaje que el chofer RECHAZÓ explícitamente trae `rechazado_en` puesto, así que
    // `avisado_en = null` volvía a tumbar el UPDATE ENTERO: reasignar ese viaje era imposible
    // y al jefe de tráfico se le pedía reintentar para siempre. El rechazo es del chofer
    // ANTERIOR — igual que la aceptación — y se limpia con el mismo reloj.
    payload.rechazado_en = null;
  }

  // A37-S18-04: el `.select('id')` no es adorno. Con el id de un viaje inexistente o de OTRA flota este UPDATE toca CERO
  // filas y Postgres no lo considera error: la pantalla decía «asignado» y mandaba el aviso de un viaje que no cambió.
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje')
    .update(payload)
    .eq('id', viajeId)
    .eq('tenant_id', tenantId)
    .select('id'), 'reasignarOperador');
  if (error) {
    // A37-S18-05: el operador ya trae OTRO viaje abierto (`uq_viaje_abierto_por_operador`, 0029). Es el rechazo más común del
    // despacho y tiene un mensaje escrito para pantalla — igual que en `crearViaje`; antes salía como un Error crudo.
    if (violaIndice(error, 'uq_viaje_abierto_por_operador')) {
      throw datoInvalido('repo.ese_operador_ya_trae_un');
    }
    throw new Error(`reasignarOperador: ${error.message}`);
  }
  if (!Array.isArray(data) || data.length === 0) throw datoInvalido('repo.ese_viaje_no_existe_en');
  return { cambio, operadorAnteriorId };
}

export async function addGasto(tenantId: string, viajeId: string, g: Gasto): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('gasto').insert({
    id: g.id,
    tenant_id: tenantId,
    viaje_id: viajeId,
    concepto: g.concepto,
    monto: g.monto,
    fecha: g.fecha ?? null,
    folio: g.folio ?? null,
    rfc_emisor: g.rfcEmisor ?? null,
    rfc_receptor: g.rfcReceptor ?? null,
    cfdi_uuid: uuidCfdi(g.cfdiUuid),
    imagen_url: g.imagenUrl ?? null,
    ocr_confianza: g.ocrConfianza ?? null,
    cfdi_valido: g.cfdiValido ?? null,
    estado_sat: g.estadoSat ?? null,
    efos: g.efos ?? null,
    efos_revisar: g.efosRevisar ?? null,
    clave_prod_serv: g.claveProdServ ?? null,
    clave_unidad: g.claveUnidad ?? null,
    tipo_comprobante: g.tipoComprobante ?? null,
    complemento_hidrocarburos: g.complementoHidrocarburos ?? null,
    cfdi_esquema_alterno: g.cfdiEsquemaAlterno ?? null,
    xml_verificado: g.xmlVerificado ?? null,
    forma_pago: g.formaPago ?? null,
    metodo_pago: g.metodoPago ?? null,
    sub_total: g.subTotal ?? null,
    descuento: g.descuento ?? null,
    ieps_traslado: g.iepsTraslado ?? null,
    iva_traslado: g.ivaTraslado ?? null,
    iva_retenido: g.ivaRetenido ?? null,
    isr_retenido: g.isrRetenido ?? null,
    folio_norm: g.folioNorm ?? null,
    ocr_extra: g.ocrExtra ?? null,
    img_hash: g.imgHash ?? null,
    // DAT-01: la llave del reproceso. Va aquí, en el MISMO insert, para que la
    // unicidad y el alta sean el mismo acto: un `update` posterior dejaría
    // abierta justo la ventana que este campo existe para cerrar.
    wa_message_id: g.waMessageId ?? null,
  }), 'addGasto');
  if (error) {
    // Se preserva el código de Postgres para que el caller distinga un duplicado
    // (23505, dedup de foto por índice único) de un error real. Ver processor.
    const e = new Error(`addGasto: ${error.message}`) as Error & { code?: string };
    e.code = error.code;
    throw e;
  }
}

/** FASE 2: ¿ya existe un gasto para este viaje con el mismo hash de imagen?
 *  Best-effort para dedup de fotos reenviadas; ante error de lectura devuelve
 *  false (no bloquea el intake — preferimos un raro duplicado a perder un gasto). */
export async function gastoExistePorHash(viajeId: string, imgHash: string, tenantId: string): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('gasto')
    .select('id')
    .eq('tenant_id', tenantId)
    .eq('viaje_id', viajeId)
    .eq('img_hash', imgHash)
    .limit(1), 'gastoExistePorHash');
  if (error) return false;
  return (data?.length ?? 0) > 0;
}

/**
 * ¿DÓNDE está ya esta foto? Busca en TODA la flota, no solo en un viaje.
 *
 * Existe por el desfase entre el pre-chequeo y el índice: `gastoExistePorHash`
 * mira un VIAJE, pero `uq_gasto_img_hash` es `unique(tenant_id, img_hash)` —
 * toda la flota—. Una foto ya registrada en OTRO viaje pasa el pre-chequeo, la
 * rechaza el índice con 23505, y el processor la tomaba por una carrera de
 * ráfaga y la descartaba en silencio.
 *
 * Medido el 1-ago con un operador que reenvió su fajo: diez fotos rechazadas,
 * cero mensajes. Desde su lado, las mandó y no pasó nada.
 */
export async function ubicarGastoPorHash(
  tenantId: string, imgHash: string,
): Promise<{ viajeId: string; folio?: string; monto: number; operadorId?: string } | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('gasto')
    .select('viaje_id, monto, viaje:viaje_id(folio, operador_id)')
    .eq('tenant_id', tenantId)
    .eq('img_hash', imgHash)
    .limit(1), 'ubicarGastoPorHash');
  const fila = !error ? data?.[0] : null;
  if (!fila) return null;
  return {
    viajeId: fila.viaje_id as string,
    folio: ((fila.viaje as { folio?: string } | null)?.folio) || undefined,
    monto: Number(fila.monto),
    // A37-S55-10: de QUIÉN es ese viaje, para no revelarle a un operador el
    // folio y el monto del viaje de otro.
    operadorId: ((fila.viaje as { operador_id?: string } | null)?.operador_id) || undefined,
  };
}

/**
 * El gasto que ya tiene ese hash de imagen, con lo justo para hablar de él.
 *
 * Hermano de `gastoExistePorHash` y NO su sustituto: aquél es la compuerta y
 * corre en toda foto; éste solo corre cuando la compuerta ya dio positivo, que
 * es el caso raro del reenvío idéntico. Separarlos es lo que evita pagar esta
 * lectura en el camino normal.
 *
 * Existe por un fallo del ensayo del 1-ago: se le pidió al operador otra foto de
 * un ticket con la fecha mal leída, reenvió EL MISMO archivo, y el dedup por
 * contenido lo descartó antes del OCR — en silencio. Hizo lo que se le pidió y
 * no pasó nada, sin que nadie se lo dijera.
 */
export async function gastoPorHash(
  viajeId: string, imgHash: string, tenantId: string,
): Promise<{ id: string; fecha?: string; monto: number; concepto: string; folio?: string; ocrExtra?: Record<string, unknown> } | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('gasto')
    .select('id, concepto, monto, fecha, folio, ocr_extra')
    .eq('tenant_id', tenantId)
    .eq('viaje_id', viajeId)
    .eq('img_hash', imgHash)
    .limit(1), 'gastoPorHash');
  const fila = !error ? data?.[0] : null;
  if (!fila) return null;
  return {
    id: fila.id, concepto: fila.concepto, monto: Number(fila.monto),
    fecha: fila.fecha ?? undefined, folio: fila.folio ?? undefined,
    ocrExtra: (fila.ocr_extra ?? {}) as Record<string, unknown>,
  };
}

/** NIVEL 2: actualiza un gasto con los datos del XML del CFDI (por id). */
// ═══════════════════════════════════════════════════════════════════════════
// LA SALA DE ESPERA DE LOS COMPROBANTES SIN VIAJE (mig. 0040).
//
// Una foto NUNCA se rechaza. Si no hay viaje abierto —o si la liquidación ya se
// emitió— el comprobante queda aquí con su extracción hecha, y se le pregunta
// al operador si va cuando haya viaje al que ponerlo.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * POR QUÉ ese comprobante no aterrizó en una liquidación.
 *
 * `fallo_ocr` se agregó el 4-ago-2026 y NO trae migración: la columna es `text`
 * a secas (0040, línea 40) sin CHECK ni enum, y hoy NADIE la lee para decidir
 * nada — el ofrecimiento filtra por `gasto.monto`, no por esto. Se escribe para
 * que la fila diga la verdad de lo que pasó: las dos ramas de `fallo_tecnico`
 * del processor guardaban `sin_viaje`, que describe el efecto (no aterrizó en
 * ninguna liquidación) y esconde la causa (se cayó NUESTRO OCR). Con `sin_viaje`
 * en las dos, contar cuántos comprobantes perdió el proveedor de visión no se
 * podía hacer con esta tabla.
 */
export type MotivoHuerfano = 'sin_viaje' | 'tras_liquidar' | 'fallo_ocr';

export interface Huerfano {
  id: string;
  gasto: Gasto;
  motivo: MotivoHuerfano;
  creadoEn: string;
  rutaImagen?: string;
  /** Cuándo se le preguntó al operador si van. `undefined` = nunca. */
  ofrecidoEn?: string;
}

/**
 * Best-effort: si esto falla, se le dice al operador que no se pudo guardar.
 *
 * DAT-01 — EL DUPLICADO CUENTA COMO GUARDADO. `uq_huerfano_img_hash` (0164)
 * impide que el MISMO papel ocupe dos filas. Para comprobantes con hash, la
 * RPC 0322 registra o vincula bajo lock y devuelve la fila existente: así el
 * cliente no interpreta un 23505 sin saber si también quedó ligado al viaje.
 */
export async function guardarHuerfano(
  tenantId: string, operadorId: string,
  h: { gasto: Gasto; motivo: MotivoHuerfano; rutaImagen?: string; viajeId?: string },
): Promise<boolean> {
  // Con hash, registrar y vincular son UNA operación en Postgres. Un 23505
  // manejado sólo en el cliente podía afirmar «ya estaba» dejando la fila
  // previa con viaje_id NULL; la 0322 bloquea la fila y permite vincularla una
  // sola vez, sin que otro viaje u operador pueda apropiársela después.
  if (h.gasto.imgHash) {
    const { error } = await acotada(supabaseAdmin().rpc('guardar_comprobante_huerfano_tx', {
      p_tenant: tenantId,
      p_operador: operadorId,
      p_gasto: h.gasto,
      p_motivo: h.motivo,
      p_ruta_imagen: h.rutaImagen ?? null,
      p_viaje: h.viajeId ?? null,
    }), 'guardarHuerfano');
    if (error) logger.error('huerfano.guardar_error', { err: error.message });
    return !error;
  }
  const { error } = await acotada(supabaseAdmin().from('comprobante_huerfano').insert({
    tenant_id: tenantId, operador_id: operadorId,
    gasto: h.gasto, motivo: h.motivo, ruta_imagen: h.rutaImagen ?? null,
    ...(h.viajeId ? { viaje_id: h.viajeId } : {}),
  }), 'guardarHuerfano');
  if (violaIndice(error, 'uq_huerfano_img_hash')) {
    logger.info('huerfano.ya_estaba', { tenant: tenantId, operador: operadorId });
    return true;
  }
  if (error) logger.error('huerfano.guardar_error', { err: error.message });
  return !error;
}

/**
 * Los que siguen esperando. El modo normal conserva el comportamiento
 * best-effort de los ofrecimientos. El cierre usa `fallarCerrado`: no poder
 * comprobar si hay una foto con OCR roto NO se puede interpretar como una sala
 * vacía y convertir en liquidación irreversible.
 */
export async function getHuerfanos(
  tenantId: string, operadorId: string,
  opciones: {
    /** AUDITORÍA 24 · WA-7 (MEDIO): los huérfanos SIN monto (fallo de OCR,
     *  voucher) nunca se ofrecen, pero ocupaban el tope de 50 por antigüedad
     *  y a partir del 50º el chofer dejaba de ver los que SÍ tienen monto.
     *  Con esto el filtro va en la base, ANTES del `limit`. */
    soloConMonto?: boolean;
    /** Restringe el incidente al viaje al que pertenecía la foto. */
    viajeId?: string;
    /** Solo las imágenes cuyo OCR falló y todavía no fueron resueltas. */
    soloFalloOcr?: boolean;
    /** En caminos irreversibles, propaga una lectura fallida en vez de `[]`. */
    fallarCerrado?: boolean;
  } = {},
): Promise<Huerfano[]> {
  let q = supabaseAdmin()
    .from('comprobante_huerfano')
    .select('id, gasto, motivo, creado_en, ruta_imagen, ofrecido_en')
    .eq('tenant_id', tenantId).eq('operador_id', operadorId)
    .is('resuelto_en', null);
  // `->` (jsonb) y no `->>` (texto): PostgREST compara el número como número.
  if (opciones.soloConMonto) q = q.gt('gasto->monto', 0);
  if (opciones.viajeId) q = q.eq('viaje_id', opciones.viajeId);
  if (opciones.soloFalloOcr) q = q.eq('motivo', 'fallo_ocr');
  const { data, error } = await acotada(q
    .order('creado_en', { ascending: true })
    .limit(50), 'getHuerfanos');
  if (error) {
    if (opciones.fallarCerrado) throw new Error(`getHuerfanos: ${error.message}`);
    return [];
  }
  if (!data) return [];
  return data.map((r) => ({
    id: r.id as string,
    gasto: r.gasto as Gasto,
    motivo: r.motivo as MotivoHuerfano,
    creadoEn: r.creado_en as string,
    rutaImagen: (r.ruta_imagen as string) || undefined,
    ofrecidoEn: (r.ofrecido_en as string) || undefined,
  }));
}

/**
 * Deja constancia de que ya se le preguntó, para no repetir la oferta en cada
 * mensaje. Best-effort: si falla, el peor caso es preguntar de más.
 */
export async function marcarHuerfanosOfrecidos(tenantId: string, ids: string[]): Promise<void> {
  if (!ids.length) return;
  const { error } = await acotada(supabaseAdmin().from('comprobante_huerfano')
    .update({ ofrecido_en: new Date().toISOString() })
    .in('id', ids).eq('tenant_id', tenantId), 'marcarHuerfanosOfrecidos');
  if (error) logger.warn('huerfano.marcar_ofrecido_error', { err: error.message });
}

/**
 * Cierra las filas. `viajeId` solo cuando se adjuntaron.
 *
 * Se marca DESPUÉS de insertar los gastos, no antes: si el `addGasto` falla a
 * medias, lo que queda es una fila todavía pendiente —que se vuelve a ofrecer—
 * y no un comprobante marcado como puesto que no está en ningún lado.
 */
/**
 * Devuelve si quedó sellado (AUDITORÍA 24 · BE-12): antes tragaba el error
 * con un log sin ids, y el llamador seguía como si los huérfanos ya no
 * existieran — en el siguiente viaje se le volvían a ofrecer al chofer.
 */
export async function resolverHuerfanos(
  tenantId: string, ids: string[],
  resolucion: 'adjuntado' | 'descartado', viajeId: string | null,
): Promise<boolean> {
  if (!ids.length) return true;
  const { error } = await acotada(supabaseAdmin().from('comprobante_huerfano').update({
    resuelto_en: new Date().toISOString(), resolucion, viaje_id: viajeId,
  }).in('id', ids).eq('tenant_id', tenantId), 'resolverHuerfanos');
  if (error) {
    logger.error('huerfano.resolver_error', { tenant: tenantId, ids, resolucion, viaje: viajeId, err: error.message });
    return false;
  }
  return true;
}

/** Una fila de la bandeja de la OFICINA (F2 del plan): lo que el humano
 *  necesita para decidir a qué viaje va — sin la foto (exhibirla a un humano
 *  tiene candado legal propio; el dato extraído no). */
export interface HuerfanoDeFlota {
  id: string;
  operadorNombre: string | null;
  concepto: string;
  monto: number;
  /** Fecha del comprobante (la del papel), no la de llegada. */
  fecha: string | null;
  motivo: MotivoHuerfano;
  creadoEn: string;
}

/**
 * TODOS los pendientes de la flota, para la bandeja de la oficina.
 *
 * Falla CERRADO (throw), al revés que `getHuerfanos`: allá, no poder leer la
 * sala de espera no debe impedirle al chofer cerrar su viaje; acá la bandeja
 * ES la pantalla, y un `[]` ciego afirmaría "no hay comprobantes sueltos".
 */
export async function getHuerfanosDeFlota(tenantId: string): Promise<HuerfanoDeFlota[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('comprobante_huerfano')
    .select('id, gasto, motivo, creado_en, operador:operador_id(nombre)')
    .eq('tenant_id', tenantId)
    .is('resuelto_en', null)
    .order('creado_en', { ascending: true })
    .limit(200), 'getHuerfanosDeFlota');
  if (error) throw new Error(`getHuerfanosDeFlota: ${error.message}`);
  type RelOp = { nombre?: string };
  return (data ?? []).map((r) => {
    const rel = r.operador as RelOp | RelOp[] | null;
    const op = Array.isArray(rel) ? rel[0] : rel;
    const g = r.gasto as Gasto;
    return {
      id: r.id as string,
      operadorNombre: op?.nombre ?? null,
      concepto: g?.concepto ?? 'otros',
      monto: Number(g?.monto ?? 0),
      fecha: g?.fecha ?? null,
      motivo: r.motivo as MotivoHuerfano,
      creadoEn: r.creado_en as string,
    };
  });
}

/** Para la alerta del Inicio. `null` ≠ 0: un error de lectura no puede
 *  leerse como "no hay comprobantes sueltos". */
export async function contarHuerfanosPendientes(tenantId: string): Promise<number | null> {
  const { count, error } = await acotada(supabaseAdmin()
    .from('comprobante_huerfano')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .is('resuelto_en', null), 'contarHuerfanosPendientes');
  if (error) {
    logger.warn('contarHuerfanosPendientes', { tenantId, err: error.message });
    return null;
  }
  return count ?? null;
}

/** UN huérfano pendiente, anclado al tenant — la mitad de "adjuntar desde la
 *  oficina": el gasto completo que `addGasto` va a insertar. */
export async function traerHuerfanoPendiente(tenantId: string, id: string): Promise<Huerfano | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('comprobante_huerfano')
    .select('id, gasto, motivo, creado_en, ruta_imagen, ofrecido_en')
    .eq('tenant_id', tenantId).eq('id', id)
    .is('resuelto_en', null)
    .maybeSingle(), 'traerHuerfanoPendiente');
  // `null` es «ya no está pendiente»: una lectura caída no puede decir eso.
  if (error) throw new Error(`traerHuerfanoPendiente: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id as string,
    gasto: data.gasto as Gasto,
    motivo: data.motivo as MotivoHuerfano,
    creadoEn: data.creado_en as string,
    rutaImagen: (data.ruta_imagen as string) || undefined,
    ofrecidoEn: (data.ofrecido_en as string) || undefined,
  };
}

/**
 * La resolución DESDE LA OFICINA devuelve el resultado en vez de tragárselo
 * (`resolverHuerfanos` es best-effort para el flujo de WhatsApp; un botón que
 * dice "ya quedó" sin haber quedado es un rótulo que miente). El
 * `.is('resuelto_en', null)` es el candado anti-carrera: si el chofer lo
 * adjuntó por WhatsApp al mismo tiempo, el perdedor se entera aquí.
 */
export async function resolverHuerfanoDesdeOficina(
  tenantId: string, id: string,
  resolucion: 'adjuntado' | 'descartado', viajeId: string | null,
): Promise<{ error?: string }> {
  const { data, error } = await acotada(supabaseAdmin().from('comprobante_huerfano').update({
    resuelto_en: new Date().toISOString(), resolucion, viaje_id: viajeId,
  }).eq('id', id).eq('tenant_id', tenantId).is('resuelto_en', null).select('id'), 'resolverHuerfanoDesdeOficina');
  if (error) {
    logger.error('huerfano.oficina_resolver_error', { err: error.message });
    return { error: 'No se pudo guardar. Inténtalo de nuevo.' };
  }
  if (!data || data.length === 0) {
    return { error: 'Ese comprobante ya no está pendiente — alguien más lo resolvió. Recarga la página.' };
  }
  return {};
}

/**
 * Re-fecha un gasto con lo que trajo la SEGUNDA foto del mismo ticket.
 *
 * Toca UNA columna. No `monto`, no `concepto`, no `folio`: si algo de eso
 * cambiara no sería el mismo papel, y `emparejarCorreccionDeFecha` ya lo habría
 * descartado. Dejar la escritura tan estrecha es lo que hace que un
 * emparejamiento equivocado —el riesgo real de este camino— cueste una fecha
 * movida y no un total alterado.
 *
 * El trigger de la 0037 sigue mandando: si la liquidación ya se emitió, esto
 * levanta `CU001` y el processor lo traduce, igual que en el alta.
 */
export async function corregirFechaGasto(
  tenantId: string,
  gastoId: string,
  fecha: string,
): Promise<void> {
  const { error } = await acotada(
    supabaseAdmin().from('gasto').update({ fecha })
      .eq('id', gastoId).eq('tenant_id', tenantId),
    'corregirFechaGasto',
  );
  if (error) {
    // `code` preservado por la misma razón que en `updateGastoCfdiXml`: sin él,
    // el `CU001` de la 0037 llega aquí indistinguible de un fallo cualquiera y
    // el operador recibiría "hubo un problema" en vez de "llegó tarde".
    const e = new Error(`corregirFechaGasto: ${error.message}`) as Error & { code?: string };
    if (error.code) e.code = error.code;
    throw e;
  }
}

export async function updateGastoCfdiXml(
  tenantId: string,
  gastoId: string,
  x: { claveProdServ?: string; claveUnidad?: string; tipoComprobante?: string; complementoHidrocarburos?: boolean; esquemaAlterno?: boolean; formaPago?: string; metodoPago?: string; subTotal?: number; descuento?: number; iepsTraslado?: number; ivaTraslado?: number; ivaRetenido?: number; isrRetenido?: number;
       // Cuando el XML se pega a un TICKET (que no traía UUID), estos tres campos
       // pasan a ser autoritativos: vienen del comprobante timbrado, no del OCR.
       uuid?: string; rfcEmisor?: string; rfcReceptor?: string; total?: number; fecha?: string;
       // Auditoría 12 (fiscal, ALTO): @Cantidad del concepto representativo,
       // litros cuando ClaveUnidad = LTR. El XML es la verdad de referencia del
       // ticket; si el OCR no leyó litros (o los leyó mal), este los llena.
       cantidad?: number;
       // DAT-19: la moneda del CFDI y su tipo de cambio. Se MERGEAN en
       // `ocr_extra` igual que los litros — el motor levanta
       // `moneda_extranjera` desde ahí, y sin este paso un XML en USD pegado a
       // un ticket dejaba el gasto con el importe extranjero en la columna de
       // pesos y sin una sola señal de que no eran pesos.
       moneda?: string; tipoCambio?: number },
  procedencia: Procedencia,
): Promise<void> {
  const verificada = esVerificada(procedencia);
  const extra: Record<string, unknown> = {};
  if (x.uuid) extra.cfdi_uuid = uuidCfdi(x.uuid);
  if (x.rfcEmisor) extra.rfc_emisor = x.rfcEmisor;
  if (x.rfcReceptor) extra.rfc_receptor = x.rfcReceptor;
  // El monto del CFDI gana sobre el que leyó la visión SOLO si el SAT confirmó ese total: sin eso es una cifra que
  // alguien escribió en un archivo, y no mueve dinero.
  if (verificada && x.total != null && x.total > 0) extra.monto = x.total;
  if (verificada && x.fecha) extra.fecha = x.fecha;
  // Litros del XML: se MERGEAN sobre ocr_extra (no se reemplaza el jsonb —
  // ahí viven producto, estacion, fechaImpresa… que una escritura a ciegas
  // borraría). Lectura + fusión + escritura, el patrón del resto del repo.
  const litrosDelXml = verificada && x.claveUnidad === 'LTR' && x.cantidad != null && x.cantidad > 0;
  const monedaDelXml = !!x.moneda || x.tipoCambio != null;
  if (litrosDelXml || monedaDelXml) {
    const { data: actual, error: errorLectura } = await acotada(supabaseAdmin().from('gasto')
      .select('ocr_extra, xml_verificado').eq('id', gastoId).eq('tenant_id', tenantId).maybeSingle(), 'updateGastoCfdiXml.leerOcrExtra');
    // FAIL-CLOSED (auditoría 21, backend, ALTO REINCIDENTE desde la 18-c4).
    // `acotada` entrega el tope agotado POR VALOR —`{ data: null, error }`,
    // nunca lanza—, igual que cualquier error de Postgres. Sin esta
    // comprobación, un timeout en esta lectura se leía como "el gasto no
    // tenía ocr_extra": el merge arrancaba de `{}` y el update de abajo
    // REEMPLAZABA el jsonb entero, borrando `moneda`, `tipoCambio`,
    // `montoDiscrepante`, `estacion`… — y el motor de cuadre acreditaba IVA
    // de un gasto en USD como si fuera en pesos, sin una línea en el log.
    // Mejor no actualizar que perder datos: se lanza y el ocr_extra viejo
    // queda intacto, con `code` preservado igual que en el update de abajo.
    if (errorLectura) {
      const e = new Error(`updateGastoCfdiXml.leerOcrExtra: ${errorLectura.message}`) as Error & { code?: string };
      if (errorLectura.code) e.code = errorLectura.code;
      throw e;
    }
    let ocrExtra = { ...((actual?.ocr_extra as Record<string, unknown> | null) ?? {}) };
    // El SAT confirma el CFDI, no sus litros: si no bajó de ahí, lo que decía el ticket se conserva para cotejarlo.
    if (litrosDelXml) ocrExtra = conLitrosDeXml(ocrExtra, x.cantidad as number, procedencia.origen, actual?.xml_verificado === true);
    // El XML manda sobre lo que leyó la visión: el emisor declaró la moneda en
    // un comprobante timbrado, el OCR la dedujo de un papel.
    if (x.moneda) ocrExtra.moneda = x.moneda;
    if (x.tipoCambio != null) ocrExtra.tipoCambio = x.tipoCambio;
    extra.ocr_extra = ocrExtra;
  }
  let escritura = supabaseAdmin().from('gasto').update({
    ...extra,
    clave_prod_serv: x.claveProdServ ?? null,
    clave_unidad: x.claveUnidad ?? null,
    tipo_comprobante: x.tipoComprobante ?? null,
    complemento_hidrocarburos: x.complementoHidrocarburos ?? null,
    cfdi_esquema_alterno: x.esquemaAlterno ?? null,
    forma_pago: x.formaPago ?? null,
    metodo_pago: x.metodoPago ?? null,
    // El desglose solo se copia con el CFDI confirmado: el panel fiscal suma estas columnas.
    sub_total: verificada ? x.subTotal ?? null : null,
    descuento: verificada ? x.descuento ?? null : null,
    ieps_traslado: verificada ? x.iepsTraslado ?? null : null,
    iva_traslado: verificada ? x.ivaTraslado ?? null : null,
    // FIS-A1: las columnas existen desde la 0063 y nadie las escribía. Una
    // retención no es un gasto: es una cuenta POR PAGAR al SAT, y sin ella la
    // póliza derivaba un residuo negativo y tiraba el periodo entero.
    iva_retenido: verificada ? x.ivaRetenido ?? null : null,
    isr_retenido: verificada ? x.isrRetenido ?? null : null,
    ...selloDeGasto(procedencia),
  }).eq('id', gastoId).eq('tenant_id', tenantId);
  // Lo que no se pudo comprobar nunca pisa un gasto que ya está verificado.
  if (!verificada) escritura = escritura.not('xml_verificado', 'is', true);
  const { error } = await acotada(escritura, 'updateGastoCfdiXml');
  if (error) {
    // SE PRESERVA `code`, igual que `addGasto` (auditoría 6, modelo de datos).
    // Antes era un `throw new Error(...)` liso, así que este camino no podía
    // distinguir una violación de CHECK (23514) ni un duplicado (23505) de un
    // fallo cualquiera, ni aunque alguien quisiera manejarlos: el código venía
    // borrado desde aquí. Una restricción nueva en la base es un error de
    // tiempo de ejecución nuevo, y sin el código no hay forma de traducirlo.
    const e = new Error(`updateGastoCfdiXml: ${error.message}`) as Error & { code?: string };
    if (error.code) e.code = error.code;
    throw e;
  }
}

/**
 * Le pega a un gasto ya registrado los identificadores que trajo el
 * ACERCAMIENTO (segunda foto, solo del código): folio del portal, código de
 * barras, liga de facturación y UUID.
 *
 * NO toca el monto: el emparejamiento se hizo justamente por total, así que ya
 * coinciden. Tocar dinero aquí solo abriría la puerta a moverlo por error.
 */
/**
 * Le pega a un gasto lo que salió del código: folio de portal, código de barras,
 * liga de facturación y —si no tenía— el UUID.
 *
 * Devuelve `true` si de verdad lo enriqueció, `false` si alguien llegó antes.
 * Que devuelva false NO es un error: es la respuesta a "ese gasto ya tiene su
 * acercamiento".
 *
 * El merge y el claim viven en SQL (mig. 0017), no aquí. Haciéndolo desde la
 * app era read-modify-write: las fotos de una ráfaga de WhatsApp corren en
 * paralelo, así que se mezclaba contra el `ocr_extra` que se había leído, no
 * contra el que está en la tabla, y la última escritura borraba lo que otra foto
 * hubiera añadido en medio (montoDiscrepante, textoSospechoso, rfcEmisorDudoso).
 * Y sin claim, el segundo acercamiento del mismo total pisaba el folio del
 * primero — el folio que la oficina teclea en el portal para timbrar.
 *
 * NO se toca `folio`: el impreso en el ticket y el que viaja dentro del QR son
 * cadenas DISTINTAS (comprobado contra el papel — 31 chars contra 30), no dos
 * lecturas del mismo dato. El impreso es el que una persona teclea; el del QR es
 * la llave del deep-link del portal y vive en `ocrExtra.folioPortal`.
 */
export async function enriquecerGastoConCodigo(
  tenantId: string,
  gasto: Gasto,
  datos: { folioPortal?: string; codigoBarras?: string; urlFacturacion?: string } & VeredictoDeCodigo,
): Promise<boolean> {
  // Solo lo que trae el código. El resto de ocr_extra lo conserva el `||` de SQL.
  const extra: Record<string, unknown> = {};
  if (datos.folioPortal) extra.folioPortal = datos.folioPortal;
  if (datos.codigoBarras) extra.codigoBarras = datos.codigoBarras;
  if (datos.urlFacturacion) extra.urlFacturacion = datos.urlFacturacion;

  // El UUID entra CON lo que contestó el SAT sobre él (1065): escrito a secas, un CFDI cancelado se leía como «con factura».
  const { data, error } = await acotada(supabaseAdmin().rpc('enriquecer_gasto_codigo_sat', {
    p_gasto: gasto.id,
    p_tenant: tenantId,
    p_extra: extra,
    p_cfdi_uuid: uuidCfdi(datos.cfdiUuid),
    p_estado_sat: datos.estadoSat ?? null,
    p_efos: datos.efos ?? null,
    p_efos_revisar: datos.efosRevisar ?? null,
    p_rfc_emisor: datos.rfcEmisor ?? null,
    p_rfc_receptor: datos.rfcReceptor ?? null,
  }), 'enriquecerGastoConCodigo');
  if (error) throw new Error(`enriquecerGastoConCodigo: ${error.message}`);
  return data === true;
}

// ── Bandeja de códigos pendientes (mig. 0016) ────────────────────────────────
// El acercamiento que llegó antes que su ticket. Espera aquí hasta que entre un
// comprobante de su mismo total.

/** Guarda un código que todavía no tiene comprobante al cual pegarse. */
export async function guardarCodigoPendiente(
  tenantId: string,
  viajeId: string,
  c: Omit<CodigoPendiente, 'id'>,
): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('codigo_pendiente').insert({
    tenant_id: tenantId,
    viaje_id: viajeId,
    monto: c.monto,
    folio_portal: c.folioPortal ?? null,
    codigo_barras: c.codigoBarras ?? null,
    url_facturacion: c.urlFacturacion ?? null,
    cfdi_uuid: uuidCfdi(c.cfdiUuid),
    estado_sat: c.estadoSat ?? null,
    efos: c.efos ?? null,
    efos_revisar: c.efosRevisar ?? null,
    rfc_emisor: c.rfcEmisor ?? null,
    rfc_receptor: c.rfcReceptor ?? null,
  }), 'guardarCodigoPendiente');
  // DAT-37: el MISMO acercamiento apuntado dos veces (el operador que lo manda
  // de nuevo, o nuestro reproceso de la bandeja durable) chocaba contra nada —
  // la 0016 no tenía ninguna unicidad— y dejaba una segunda fila que jamás se
  // empareja: `pegarCodigoEnEspera` consume una sola. Con los índices de la
  // 0164 el choque es benigno y significa "ese código ya está esperando", que
  // es exactamente lo que el llamador quería conseguir. Lanzar aquí lo mandaría
  // al catch de ERROR del processor por un camino que salió bien.
  if (violaIndice(error, 'uq_codigo_pendiente_folio') || violaIndice(error, 'uq_codigo_pendiente_barras')) {
    logger.info('codigo_pendiente.ya_estaba', { tenant: tenantId, viaje: viajeId });
    return;
  }
  if (error) throw new Error(`guardarCodigoPendiente: ${error.message}`);
}

export async function getCodigosPendientes(viajeId: string, tenantId: string): Promise<CodigoPendiente[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('codigo_pendiente')
    .select('id, monto, folio_portal, codigo_barras, url_facturacion, cfdi_uuid, estado_sat, efos, efos_revisar, rfc_emisor, rfc_receptor')
    .eq('tenant_id', tenantId)
    .eq('viaje_id', viajeId), 'getCodigosPendientes');
  if (error) throw new Error(`getCodigosPendientes: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    monto: Number(r.monto),
    folioPortal: (r.folio_portal as string) || undefined,
    codigoBarras: (r.codigo_barras as string) || undefined,
    urlFacturacion: (r.url_facturacion as string) || undefined,
    cfdiUuid: (r.cfdi_uuid as string) || undefined,
    estadoSat: (r.estado_sat as Gasto['estadoSat']) || undefined,
    efos: r.efos != null ? Boolean(r.efos) : undefined,
    efosRevisar: r.efos_revisar != null ? Boolean(r.efos_revisar) : undefined,
    rfcEmisor: (r.rfc_emisor as string) || undefined,
    rfcReceptor: (r.rfc_receptor as string) || undefined,
  }));
}

/**
 * Toma un código de la bandeja para usarlo, y devuelve si lo consiguió.
 *
 * Es un CLAIM, no un borrado: las fotos de una ráfaga corren en paralelo y no
 * toman el mutex del viaje, así que dos comprobantes del mismo total pueden ir
 * por el mismo código a la vez. El borrado con `.select()` es atómico — solo uno
 * recibe la fila — y el otro se entera de que llegó tarde en vez de pegar el
 * mismo folio dos veces.
 */
export async function reclamarCodigoPendiente(tenantId: string, id: string): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('codigo_pendiente')
    .delete()
    .eq('id', id)
    .eq('tenant_id', tenantId)
    .select('id'), 'reclamarCodigoPendiente');
  if (error) throw new Error(`reclamarCodigoPendiente: ${error.message}`);
  return (data?.length ?? 0) > 0;
}

export async function getGastos(viajeId: string, tenantId: string): Promise<Gasto[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('gasto')
    .select('id, concepto, monto, fecha, folio, folio_norm, ocr_extra, rfc_emisor, rfc_receptor, cfdi_uuid, cfdi_orden, imagen_url, ocr_confianza, cfdi_valido, estado_sat, efos, efos_revisar, clave_prod_serv, clave_unidad, tipo_comprobante, complemento_hidrocarburos, cfdi_esquema_alterno, xml_verificado, cfdi_emision_propia, forma_pago, metodo_pago, pagado_en, pagado_forma, sub_total, descuento, ieps_traslado, iva_traslado, iva_retenido, isr_retenido')
    .eq('tenant_id', tenantId)
    .eq('viaje_id', viajeId)
    // AUDITORÍA 25 · TC-1 (ALTO, tool-calling.md:30): `copiasDeComprobante`
    // conserva la PRIMERA aparición como original — es de un arreglo, así que
    // el resultado depende del orden en que le llegan las filas. Sin `.order`
    // aquí, PostgREST devuelve el orden físico de la tabla (no el de llegada,
    // y cambia con cualquier UPDATE que reescriba una fila). `created_at` es
    // el único valor que no cambia después del insert: es lo que hace que este
    // camino y `estado_viaje` (tools.ts) elijan la MISMA copia como original.
    .order('created_at', { ascending: true }), 'getGastos');
  if (error) throw new Error(`getGastos: ${error.message}`);
  return (data ?? []).map((r) => ({
    id: r.id as string,
    concepto: r.concepto as Gasto['concepto'],
    monto: Number(r.monto),
    fecha: (r.fecha as string) || undefined,
    folio: (r.folio as string) || undefined,
    folioNorm: (r.folio_norm as string) || undefined,
    ocrExtra: (r.ocr_extra as Record<string, unknown>) || undefined,
    rfcEmisor: (r.rfc_emisor as string) || undefined,
    rfcReceptor: (r.rfc_receptor as string) || undefined,
    cfdiUuid: (r.cfdi_uuid as string) || undefined,
    cfdiOrden: r.cfdi_orden != null ? Number(r.cfdi_orden) : undefined,
    imagenUrl: (r.imagen_url as string) || undefined,
    ocrConfianza: r.ocr_confianza != null ? Number(r.ocr_confianza) : undefined,
    cfdiValido: r.cfdi_valido != null ? Boolean(r.cfdi_valido) : undefined,
    estadoSat: (r.estado_sat as Gasto['estadoSat']) || undefined,
    efos: r.efos != null ? Boolean(r.efos) : undefined,
    efosRevisar: r.efos_revisar != null ? Boolean(r.efos_revisar) : undefined,
    claveProdServ: (r.clave_prod_serv as string) || undefined,
    claveUnidad: (r.clave_unidad as string) || undefined,
    tipoComprobante: (r.tipo_comprobante as string) || undefined,
    complementoHidrocarburos: r.complemento_hidrocarburos != null ? Boolean(r.complemento_hidrocarburos) : undefined,
    cfdiEsquemaAlterno: r.cfdi_esquema_alterno != null ? Boolean(r.cfdi_esquema_alterno) : undefined,
    xmlVerificado: r.xml_verificado != null ? Boolean(r.xml_verificado) : undefined,
    cfdiEmisionPropia: r.cfdi_emision_propia === true || undefined,
    formaPago: (r.forma_pago as string) || undefined,
    metodoPago: (r.metodo_pago as string) || undefined,
    pagadoEn: (r.pagado_en as string) || undefined,
    pagadoForma: (r.pagado_forma as string) || undefined,
    subTotal: r.sub_total != null ? Number(r.sub_total) : undefined,
    descuento: r.descuento != null ? Number(r.descuento) : undefined,
    ivaRetenido: r.iva_retenido != null ? Number(r.iva_retenido) : undefined,
    isrRetenido: r.isr_retenido != null ? Number(r.isr_retenido) : undefined,
    iepsTraslado: r.ieps_traslado != null ? Number(r.ieps_traslado) : undefined,
    ivaTraslado: r.iva_traslado != null ? Number(r.iva_traslado) : undefined,
  }));
}

/**
 * SQLSTATE de la 0158: al cerrar, la base contó MÁS (o menos) comprobantes de
 * los que el cuadre había fotografiado.
 *
 * No es un error de escritura: es la carrera de DAT-02 atrapada. Entre
 * `computeCuadre` y este cierre pasan segundos —los dos PDF— y las fotos
 * entrantes no toman el mutex del viaje: un ticket que entra en esa ventana
 * queda fuera del papel que se archiva y huérfano para siempre (el viaje ya
 * está liquidado y la 0036 no lo deja entrar después). La base se niega a
 * emitir esa liquidación, y quien la llamó tiene que volver a fotografiar.
 */
export const CIERRE_CONTEO_CAMBIO = 'CU003';
/** La cantidad sigue igual, pero cambió algún insumo económico/fiscal. */
export const CIERRE_SNAPSHOT_CAMBIO = 'CU006';

/**
 * La base recalculó los totales con los mismos insumos y NO le dan lo que mandó el motor (o el sello no es de su versión). A diferencia
 * de CU003/CU006, volver a fotografiar da lo mismo: el viaje no se puede cerrar hasta corregir el código, y hay que mirarlo ya.
 */
export const CIERRE_TOTALES_NO_CUADRAN = 'CU007';

export interface SnapshotInsumosCierre {
  version: 2;
  hash: string;
}

/** ¿El cierre rebotó porque entró un gasto entre el cuadre y el guardado? */
export function conteoDeGastosCambio(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as { code?: string }).code === CIERRE_CONTEO_CAMBIO;
}

/** ¿Hay que volver a calcular porque la fotografía económica cambió? */
export function insumosDeCierreCambiaron(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const code = (e as { code?: string }).code;
  return code === CIERRE_CONTEO_CAMBIO || code === CIERRE_SNAPSHOT_CAMBIO;
}

/**
 * Sello emitido por Postgres ANTES del cálculo. No es una autorización: la RPC
 * de guardado recalcula el hash bajo sus locks y solo entonces lo compara.
 */
export async function leerSnapshotInsumosCierre(
  tenantId: string,
  viajeId: string,
): Promise<SnapshotInsumosCierre> {
  const { data, error } = await acotada(supabaseAdmin().rpc('cierre_insumos_snapshot', {
    p_tenant: tenantId,
    p_viaje: viajeId,
  }), 'leerSnapshotInsumosCierre');
  if (error) throw new Error(`leerSnapshotInsumosCierre: ${error.message}`);
  const snapshot = data as Partial<SnapshotInsumosCierre> | null;
  if (snapshot?.version !== 2 || typeof snapshot.hash !== 'string' || !/^[0-9a-f]{64}$/.test(snapshot.hash)) {
    throw new Error('leerSnapshotInsumosCierre: respuesta inválida de cierre_insumos_snapshot');
  }
  return { version: 2, hash: snapshot.hash };
}

/**
 * ¿ESTE viaje ya tiene liquidación en la base? (AUDITORÍA 22, AGEN-C1, CRÍTICO)
 *
 * La base es la autoridad sobre si un cierre ocurrió; el resultado de la tool,
 * no. `guardar_liquidacion` no mira `ctx.signal`, así que cuando el reloj del
 * agente vence a mitad de las subidas a Storage, `raceAbort` devuelve
 * `{success:false, error:'Timeout'}` y el handler SIGUE VIVO: segundos después
 * `guardar_liquidacion_tx` commitea, el viaje queda `liquidado` y los triggers
 * 0036/0037 lo vuelven irreversible.
 *
 * El processor decidía si hubo cierre leyendo `!t.error` sobre esa cadena, así
 * que el cierre existía y el chofer recibía lo contrario. Esto es lo que le
 * permite preguntarle a quien sí sabe.
 *
 * Devuelve `undefined` si NO hay, y lanza si no se pudo leer: un error de red
 * no puede leerse como «no se cerró», que es exactamente el bug que cierra.
 */
export async function getLiquidacionDeViaje(
  tenantId: string,
  viajeId: string,
): Promise<{ id: string; pdfUrl: string | null } | undefined> {
  const { data, error } = await acotada(
    supabaseAdmin().from('liquidacion')
      .select('id, pdf_url')
      .eq('tenant_id', tenantId).eq('viaje_id', viajeId)
      // Desempate determinista: dos liquidaciones del mismo viaje con el mismo
      // `created_at` al milisegundo elegirían una al azar, y de esa elección
      // depende qué PDF se le manda al chofer.
      .order('created_at', { ascending: false }).order('id', { ascending: false })
      .limit(1).maybeSingle(),
    'getLiquidacionDeViaje',
  );
  if (error) throw new Error(`getLiquidacionDeViaje: ${error.message}`);
  if (!data) return undefined;
  const f = data as { id: unknown; pdf_url: unknown };
  return { id: String(f.id), pdfUrl: f.pdf_url == null ? null : String(f.pdf_url) };
}

/**
 * La fotografía YA ARCHIVADA de un cierre — para narrar por WhatsApp el MISMO
 * cuadre que ya se imprimió en los dos PDF, nunca un recálculo.
 *
 * AUDITORÍA 28, TC-A1: cuando `confirmarCierreEnBase` (processor.ts) recupera
 * un cierre que la tool no pudo devolver en vivo (RPC commiteada con la tool
 * reportando error, o un `PartialExecutionError` a media ronda), el registro
 * sintético que arma solo traía `pdf_url`/`pdf_generado` — sin el cuadre. La
 * guardia (`cuadre/guardia.ts`) se quedaba sin `snapshotCierre` y volvía a
 * calcular en `best_effort`, degradando en silencio tres lecturas del
 * ejercicio: el PDF archivado y el WhatsApp del MISMO cierre podían narrar dos
 * cuadres distintos.
 *
 * Se lee por `id` (la fila EXACTA que `confirmarCierreEnBase` ya identificó
 * como el cierre vigente), no por `viaje_id`: un segundo cierre concurrente no
 * puede sustituir la fila entre las dos lecturas.
 *
 * Solo trae las columnas que `resumenCuadre` (cuadre/resumen.ts) de verdad lee
 * — ver `CuadreParaResumen`. Las tres cubetas de deducibilidad y `gastos` NO
 * se persisten en `liquidacion` (solo existen en el objeto que arma el motor
 * al momento del cierre) y `resumenCuadre` no las usa: no se inventan aquí.
 *
 * `null` = la fila no existe (no debería pasar si `confirmarCierreEnBase` ya
 * la vio, pero una lectura y otra no son atómicas). LANZA si no se puede leer:
 * un error de red no es "no hay snapshot", es "no se sabe" — el llamador lo
 * trata como fail-closed (sin snapshot, texto neutro, `logger.error`).
 */
export async function getSnapshotCierreLiquidacion(
  tenantId: string,
  id: string,
): Promise<CuadreParaResumen | null> {
  const { data, error } = await acotada(supabaseAdmin().from('liquidacion')
    .select('total_comprobado, total_anticipo, diferencia, diferencias, litros_diesel_acreditables, iva_acreditable, peaje_acreditable')
    .eq('tenant_id', tenantId).eq('id', id).maybeSingle(), 'getSnapshotCierreLiquidacion');
  if (error) throw new Error(`getSnapshotCierreLiquidacion: ${error.message}`);
  if (!data) return null;
  const f = data as {
    total_comprobado: unknown; total_anticipo: unknown; diferencia: unknown;
    diferencias: unknown; litros_diesel_acreditables: unknown; iva_acreditable: unknown; peaje_acreditable: unknown;
  };
  return {
    totalComprobado: Number(f.total_comprobado ?? 0),
    totalAnticipo: Number(f.total_anticipo ?? 0),
    diferencia: Number(f.diferencia ?? 0),
    diferencias: (f.diferencias as Diferencia[] | null) ?? [],
    litrosDieselAcreditables: Number(f.litros_diesel_acreditables ?? 0),
    ivaAcreditable: Number(f.iva_acreditable ?? 0),
    peajeAcreditable: Number(f.peaje_acreditable ?? 0),
  };
}

export async function saveLiquidacion(
  tenantId: string,
  liq: Omit<Liquidacion, 'id' | 'creadaEn'>,
  pdfUrl?: string,
  /**
   * Cuántos comprobantes traía el cuadre que se está persistiendo. La base
   * compara contra los que ve DENTRO del candado del viaje y se cae con
   * CU003 si no coinciden (0158, DAT-02). `undefined` = no comprobar, que es
   * lo que necesitan los llamadores que no fotografiaron gastos.
   */
  nGastos?: number,
  /** Sello v1 que la RPC vuelve a calcular bajo lock. Opcional por compatibilidad. */
  snapshot?: SnapshotInsumosCierre,
): Promise<string> {
  const admin = supabaseAdmin();
  // CR-1 / AUDIT_V3 money-path CRÍTICO: cierre ATÓMICO e idempotente. Antes eran
  // dos statements (upsert liquidacion + update viaje) y el error del segundo se
  // IGNORABA → liquidacion sin cerrar el viaje. Ahora una sola función plpgsql
  // (guardar_liquidacion_tx, migración 0013) hace ambos en UNA transacción: si el
  // update de viaje falla, la liquidacion hace rollback. Con unique(viaje_id) dos
  // cierres concurrentes producen UN registro (el motor es determinístico).
  const { data, error } = await acotada(admin.rpc('guardar_liquidacion_tx', {
    p_tenant: tenantId,
    p_viaje: liq.viajeId,
    p_total_comprobado: liq.totalComprobado,
    p_total_anticipo: liq.totalAnticipo,
    p_diferencia: liq.diferencia,
    p_estatus: liq.estatus,
    p_diferencias: liq.diferencias,
    p_ieps: liq.iepsAcreditable,
    p_litros_diesel: liq.litrosDieselAcreditables ?? 0,
    p_iva: liq.ivaAcreditable,
    p_peaje: liq.peajeAcreditable,
    p_pdf_url: pdfUrl ?? null,
    p_n_gastos: nGastos ?? null,
    p_insumos_hash: snapshot?.hash ?? null,
    p_insumos_hash_version: snapshot?.version ?? null,
  }), 'saveLiquidacion');
  if (error) {
    // SE PRESERVA `code`, como en `addGasto` y `updateGastoCfdiXml`: sin él,
    // `cerrarLiquidacion` no puede distinguir el CU003 —que se resuelve
    // volviendo a fotografiar— de un fallo cualquiera, y se rendiría en el
    // único caso en el que reintentar es lo correcto.
    const e = new Error(`saveLiquidacion: ${error.message}`) as Error & { code?: string };
    e.code = (error as { code?: string }).code;
    if (e.code === CIERRE_TOTALES_NO_CUADRAN) {
      logger.error('cierre.totales_no_cuadran_con_la_base', { tenantId, viajeId: liq.viajeId, codigo: e.code, err: error.message });
    }
    throw e;
  }
  return data as string;
}

// ── Aviso de privacidad (mig. 0018) ──────────────────────────────────────────
// El obligado es el RESPONSABLE, o sea la FLOTA (LFPDPPP art. 14). Likida es
// persona encargada y solo pone el mecanismo: sin él, la flota no puede cumplir
// aunque quiera. Detalle verificado en normas/lfpdppp-15-16.yaml.

/** Los ids del catálogo que son de rastreo — derivado, nunca escrito a mano
 *  (mismo criterio que `IDS_GPS` en conexiones.ts, que sirve a otra pantalla
 *  con otra semántica de fallo y por eso no se importa de ahí). */
const IDS_GPS_AVISO: readonly string[] = CONECTORES_GPS.map((c) => c.id);

/**
 * Lo MEDIDO para el renglón del proveedor de GPS en el aviso (ver `SenalGps`
 * en privacidad.ts). Se mide donde se escribe la credencial y donde lee el
 * poller: `conector_credencial` con `activo = true` — CAPACIDAD, no hecho,
 * porque el consentimiento tiene que ser previo a la primera posición y con
 * credencial activa el cron va a intentar traerlas en los próximos 5 minutos.
 *
 * FALLA CERRADO: cualquier camino de error —el `error` de PostgREST, la
 * excepción de red, un `count` que no venga— devuelve `no_medible`, que el
 * aviso trata como el caso AMPLIO (declara el proveedor en condicional).
 * `null` jamás se convierte en 0: afirmar «sin conector» con la base caída
 * sería callarle un tratamiento a una flota que sí lo tiene.
 */
export async function senalGpsFlota(tenantId: string): Promise<SenalGps> {
  const inicio = Date.now();
  // Congelada a media consulta (la pidió el sondeo de arranque): no es una falla de la base. El valor devuelto es el mismo.
  const registrar = (err: string) => (procesoSuspendido(inicio) ? logger.info : logger.error)('aviso.senal_gps_no_medible', { tenantId, err });
  try {
    const { count, error } = await acotada(supabaseAdmin()
      .from('conector_credencial')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('activo', true)
      .in('conector_id', IDS_GPS_AVISO), 'aviso.senal_gps');
    if (error) {
      registrar(error.message);
      return 'no_medible';
    }
    if (count == null) return 'no_medible';
    return count > 0 ? 'conectado' : 'sin_conector';
  } catch (e) {
    registrar(e instanceof Error ? e.message : String(e));
    return 'no_medible';
  }
}

/**
 * Datos de responsable de la flota, para armar el aviso. `null` en cualquiera
 * significa que el tenant no está configurado — y ahí NO se envía nada, porque
 * un aviso sin responsable no dice a quién reclamarle, que es para lo que sirve.
 *
 * Trae también la señal de GPS (28-ago-2026): el aviso es POR FLOTA y declara
 * el rastreo del proveedor solo a la flota que lo tiene conectado. Se mide
 * aquí —y no en cada llamador— para que el texto y su `versionAviso` salgan
 * IGUALES en todos los caminos (processor, QA, página del integral): dos
 * llamadores midiendo distinto producirían dos versiones y un reenvío falso.
 */
export async function getDatosResponsable(
  tenantId: string,
): Promise<DatosIntegral | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('tenant')
    // `contacto_privacidad` (0034) es el art. 29 y solo lo usa el aviso
    // INTEGRAL. Se trae aquí, y no en una segunda consulta, porque es el mismo
    // renglón: pedirlo aparte sería otro viaje a la base para tres columnas que
    // ya vienen juntas — y la regla del repo es que el acceso a datos no se
    // duplique, que es el hallazgo que lleva cinco rondas subiendo.
    .select('nombre, razon_social, domicilio_fiscal, url_aviso_privacidad, contacto_privacidad')
    .eq('id', tenantId)
    .maybeSingle(), 'getDatosResponsable');
  if (error) throw new Error(`getDatosResponsable: ${error.message}`);
  if (!data) return null;
  // A37-S12-09: la señal de GPS (consultas con service role) se mide SOLO si la flota existe; un id inventado en /aviso/<uuid>
  // ya no cuesta dos consultas por petición.
  const gpsPromise = senalGpsFlota(tenantId);
  const nominaPromise = senalNominaPorCorreo(tenantId); // C31 (30-nov-2026): la sección de nómina del aviso
  // AUDITORÍA 28, LEG-A2 [ALTO]: `url_aviso_privacidad` no tiene un solo
  // escritor (ninguna pantalla de /admin ni /dashboard la captura), así que
  // con la columna vacía el simplificado cerraba en "la empresa aún no lo
  // publica" y ARCO caía a "no tengo a dónde mandarte" — mientras
  // `/aviso/<tenantId>` (src/app/aviso/[tenant]/page.tsx) YA renderiza el
  // integral para cualquier flota con razón social. El puntero se seguía
  // leyendo de una columna pensada para la URL PROPIA de la flota y nadie
  // cerró el círculo con la URL calculable que ya existe.
  //
  // Si la flota capturó una liga y pasa la revisión de forma, gana la suya
  // (el responsable puede alojar su propio aviso). Si no —vacía o
  // `inservible`— se usa la página que Likida ya aloja por encargo. En
  // desarrollo `appUrl()` puede resolver a `localhost`, que
  // `revisarAvisoIntegral` marca `inservible` (no tiene TLD): el simplificado
  // cae entonces a su texto degradado, que sigue siendo honesto — no hay
  // integral público en un entorno local, y decirlo es mejor que fingir una
  // liga que nadie puede abrir desde WhatsApp.
  const columna = (data.url_aviso_privacidad as string) ?? '';
  const urlAvisoIntegral = revisarAvisoIntegral(columna) === 'ok'
    ? columna
    : urlAvisoAlojada(tenantId); // C30 (30-nov-2026): liga firmada, ver privacidad_liga.ts
  const r = {
    razonSocial: ((data.razon_social as string) ?? '').trim(),
    nombreFlota: (data.nombre as string | null) ?? null,
    domicilio: ((data.domicilio_fiscal as string) ?? '').trim(),
    urlAvisoIntegral,
    contactoPrivacidad: (data.contacto_privacidad as string | null) ?? null,
    // Nunca lanza: sus fallos ya son `no_medible` (caso amplio) adentro.
    gps: await gpsPromise,
    nominaPorCorreo: await nominaPromise,
  };
  // La URL del integral NO se exige aquí. Devolver `null` por su ausencia hacía
  // que el operador no recibiera NADA: el aviso simplificado sí se puede armar
  // sin ella —las fracciones I a IV del art. 15 caben enteras en el mensaje— y
  // callarse cumple menos que mandarlo diciendo que la empresa aún no lo publica.
  //
  // El DOMICILIO tampoco se exige ya (auditoría 19, legal C3 / C.16): exigirlo
  // hacía que /aviso/<flota> respondiera 404 para toda flota sin la columna
  // capturada — y ninguna pantalla de producción la llenaba. Un aviso que
  // nombra al responsable y DICE que el domicilio está pendiente cumple más
  // que un 404 mudo; `avisoIntegral` pinta esa sección como pendiente, igual
  // que hace con el contacto del art. 29. La razón social SÍ se exige: sin
  // ella el aviso no puede decir NI SIQUIERA a quién reclamarle, y eso ya no
  // es un aviso a medias — es un documento sin responsable.
  //
  // AUDITORÍA OLA 1, #10: LA RAZÓN SOCIAL TAMPOCO SE EXIGE YA. Exigirla dejaba al
  // chofer sin servicio desde su primer mensaje y a `/aviso/<flota>` en 404 por un
  // dato que le toca capturar a su EMPRESA (hoy, en /dashboard/legal). Se devuelve
  // lo que hay —la identidad vacía se DICE como pendiente en el texto del aviso,
  // `lineaResponsable`— y `null` queda solo para «esta flota no existe».
  return r;
}

/**
 * RESERVA el envío del aviso. Devuelve `true` si ESTE llamado ganó la reserva —
 * o sea, si le toca enviarlo.
 *
 * NO deja constancia: eso es `confirmarEnvioAviso`, y solo tras un envío que
 * Meta acusó. Hasta la 0033 esta función escribía las dos cosas en la misma
 * fila, y de ahí salían los dos fallos: una constancia falsa cuando el envío no
 * salía, y la DESTRUCCIÓN de una constancia buena cuando el aviso cambiaba de
 * versión y el reenvío fallaba.
 *
 * La reserva vive en SQL (igual que en la 0017): el primer mensaje puede llegar
 * por dos caminos a la vez y sin ella el operador recibiría el aviso dos o tres
 * veces seguidas. Expira a los 5 minutos, para que un proceso que muera entre
 * reservar y confirmar no deje a un operador sin aviso para siempre.
 *
 * Se reenvía cuando la versión cambia: el art. 15 fr. VI obliga a comunicar los
 * cambios al aviso.
 */
export async function reclamarEnvioAviso(
  tenantId: string,
  operadorId: string,
  version: string,
): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin().rpc('marcar_aviso_privacidad', {
    p_operador: operadorId,
    p_tenant: tenantId,
    p_version: version,
  }), 'reclamarEnvioAviso');
  if (error) throw new Error(`reclamarEnvioAviso: ${error.message}`);
  return data === true;
}

/**
 * Deja CONSTANCIA del art. 16 de la LFPDPPP: se le puso el aviso a disposición.
 *
 * Va DESPUÉS del envío y solo si Meta devolvió un id de mensaje. Es lo único en
 * todo el sistema que escribe `aviso_privacidad_en`.
 *
 * Que devuelva `false` es grave y por eso se registra como error: el mensaje SÍ
 * salió y la prueba no quedó escrita. El operador recibirá el aviso otra vez
 * cuando expire la reserva —molesto pero inocuo—; lo que no puede quedarse sin
 * mirar es que la constancia no se escribiera.
 */
export async function confirmarEnvioAviso(
  tenantId: string,
  operadorId: string,
  version: string,
): Promise<void> {
  const { data, error } = await acotada(supabaseAdmin().rpc('confirmar_aviso_privacidad', {
    p_operador: operadorId,
    p_tenant: tenantId,
    p_version: version,
  }), 'confirmarEnvioAviso');
  if (error) {
    logger.error('privacidad.constancia_no_escrita', { tenantId, operadorId, err: error.message });
    return;
  }
  // `false` es "no tocó ninguna fila": el operador no existe o es de otra flota.
  // Sin este ramo, un fallo de aislamiento entre tenants se vería igual que un
  // éxito. PostgREST devuelve el resultado POR VALOR, no lanzando.
  if (data !== true) logger.error('privacidad.constancia_sin_fila', { tenantId, operadorId });
}

/**
 * Suelta la RESERVA cuando el envío no salió, para que el siguiente mensaje
 * reintente. NO toca la constancia, y ahí está todo el asunto.
 *
 * Antes ponía `aviso_privacidad_en` y `aviso_privacidad_version` en NULL, porque
 * hasta la 0033 la reserva y la constancia eran la misma fila. Eso arreglaba la
 * constancia falsa del 28-jul —la base afirmó que un operador recibió su aviso
 * diez minutos antes del commit que arregló el destinatario que Meta rechazaba—
 * pero abría el fallo inverso, y peor:
 *
 *   El operador recibió el aviso v1 hace tres meses. La flota corrige la liga de
 *   su aviso integral → el texto cambia → v2. Llega un mensaje, la reserva gana
 *   porque la versión es distinta, el envío falla, y esta función borraba las dos
 *   columnas. La base pasa a decir que ese operador NUNCA recibió ningún aviso.
 *
 * Ante la autoridad la carga de probar el art. 16 es del responsable, así que
 * "no consta" es el peor estado posible — y se llegaba a él destruyendo una
 * prueba verdadera. Resolver la liga del aviso es una tarea abierta: el paso 1
 * de ese escenario está agendado.
 */
export async function liberarEnvioAviso(tenantId: string, operadorId: string): Promise<void> {
  const { data, error } = await acotada(supabaseAdmin().rpc('liberar_aviso_privacidad', {
    p_operador: operadorId,
    p_tenant: tenantId,
  }), 'liberarEnvioAviso');
  if (error) {
    logger.error('privacidad.liberar_falló', { tenantId, operadorId, err: error.message });
    return;
  }
  // No es error: la reserva pudo expirar sola por TTL entre el envío fallido y
  // esta llamada. Se registra porque significa que el siguiente mensaje reintenta
  // por otro motivo del esperado, y eso cambia cómo se lee el log.
  if (data !== true) logger.warn('privacidad.liberar_sin_reserva', { tenantId, operadorId });
}

// ── Acumulados del ejercicio (Fase 1: la capa de periodo) ────────────────────

/**
 * Pagos de combustible del ejercicio, separando efectivo del total.
 *
 * Es el denominador del 15% de la RFA 2026 regla 2.9, y por eso cuenta SOLO
 * combustible: la base es combustible contra combustible, no contra el gasto
 * total de la flota. Ese denominador equivocado haría parecer holgada a una
 * flota que ya se pasó.
 *
 * Se calcula desde `gasto` sin tabla nueva: `forma_pago` y `concepto` ya
 * existen. Los duplicados y los montos no positivos quedan fuera por el mismo
 * criterio que usa el motor — si no cuentan para el cuadre, tampoco para el
 * contador.
 *
 * `formaPago` '01' es efectivo en el catálogo del SAT. Un gasto SIN forma de
 * pago no se cuenta como efectivo: no se sabe, y suponerlo inflaría el
 * numerador contra la flota.
 *
 * ── HALLAZGO 15-AGO-2026: LA RPC YA EXISTÍA, MUERTA, DESDE LA 0084 ──────────
 *
 * Esta consulta vivió años como un `traerTodo` paginado a mano (ronda 6): sin
 * `.limit()` ni `.range()` no significaba "trae todo", significaba "trae lo
 * que PostgREST quiera darme" — `max_rows` (Settings → API) recorta la
 * respuesta EN SILENCIO, default 1 000 filas — así que se paginaba con
 * `count: 'exact'` en la primera página y se lanzaba si la lectura quedaba
 * incompleta. Correcto, pero con fecha de caducidad CALCULABLE: **esto corre
 * EN CADA CUADRE** (el camino más caliente del producto), y su techo de 100
 * páginas = 100 000 cargas de diésel se toca ~mes 6.7 con un cliente de
 * 15 000 viajes/mes (la documentación interna §4/§6) — al tocarlo, el CIERRE deja
 * de cerrar, no solo una pantalla.
 *
 * La migración 0084 (05-ago-2026, "sumar_combustible_ejercicio: la
 * agregación del 15% en SQL") YA HABÍA ESCRITO el `sum()` en SQL para
 * exactamente este problema — está aplicada en producción (verificaciones.sql
 * bloque 81 lo confirma contra el catálogo real: `f_0084=1`) — pero
 * `getAcumuladoCombustible` nunca se cambió para llamarla: quedó como código
 * muerto, sin una sola referencia en `src/` (grepeado). Este archivo seguía
 * paginando a mano un año después de que la RPC que lo resolvía ya estuviera
 * viva en la base.
 *
 * Y la RPC muerta tenía un bug real: no filtraba `monto > 0`, así que una
 * fila de monto 0 o NEGATIVO (un duplicado excluido, un ajuste) habría
 * entrado al `sum()` — el mismo denominador que este comentario lleva años
 * advirtiendo que no se puede inflar. La 0112 la corrige (`create or
 * replace`, misma firma) agregando el filtro que el JS sí tenía, y AHORA
 * `getAcumuladoCombustible` la llama. La prueba de equivalencia
 * (`repo_acumulado.test.ts`) compara la suma JS vieja contra la RPC corregida
 * sobre el MISMO dataset sintético, incluido el caso de montos no positivos
 * que la RPC original habría contado de más.
 */
export async function getAcumuladoCombustible(
  tenantId: string,
  ejercicio: number,
  claves?: string[],
): Promise<{ efectivo: number; totalCombustible: number }> {
  const { data, error } = await acotada(supabaseAdmin()
    .rpc('sumar_combustible_ejercicio', {
      p_tenant: tenantId,
      p_anio: ejercicio,
      // Vacío o `undefined` caen al MISMO criterio angosto que el `.or()`
      // original: sin claves, solo `concepto = 'diesel'` cuenta. La firma de
      // la 0084 no tiene default en `p_claves` — hay que mandar `null`, no
      // omitir el argumento.
      p_claves: claves?.length ? claves : null,
    }), 'getAcumuladoCombustible');
  if (error) throw new Error(`getAcumuladoCombustible: ${error.message}`);

  // `returns table (...)`: PostgREST siempre entrega un ARRAY, con exactamente
  // una fila aquí (es un agregado sin GROUP BY: coalesce garantiza fila aunque
  // no haya cargas). Un array vacío o de más de una fila es la misma señal de
  // "otra forma" que un objeto roto.
  const fila = Array.isArray(data) ? (data[0] as Partial<{ efectivo: unknown; total: unknown }> | undefined) : undefined;
  const efectivo = Number(fila?.efectivo);
  const totalCombustible = Number(fila?.total);
  // Fail-closed, igual que el resto del camino del dinero: una forma
  // inesperada (¿migración 0112 sin aplicar?) no se lee como "cero cargas de
  // diésel" — ese cero se vería medido y es el denominador del 15% de
  // combustible en efectivo de la RFA 2026 regla 2.9.
  if (!Array.isArray(data) || data.length !== 1 || !fila || !Number.isFinite(efectivo) || !Number.isFinite(totalCombustible)) {
    logger.error('gasto.acumulado_forma_inesperada', { tenantId, ejercicio, data });
    throw new Error('getAcumuladoCombustible: sumar_combustible_ejercicio devolvió otra forma (¿migración 0112 sin aplicar?)');
  }

  return { efectivo: round2(efectivo), totalCombustible: round2(totalCombustible) };
}

/**
 * Registra una solicitud ARCO (auditoría 12, ALTO legal). El aviso promete
 * "queda registrada tu solicitud" y la tabla `solicitud_arco` (0053) existía
 * sin un solo insert — la flota, que es la responsable con 20 días hábiles
 * para comunicar su determinación (LFPDPPP vigente art. 31), no tenía NADA
 * que ver.
 *
 * Best-effort con rastro ruidoso: un fallo aquí no puede tumbar la respuesta
 * al titular, pero el log de error es lo que permite saber a la mañana
 * siguiente que la flota se quedó sin su constancia.
 */
export async function registrarSolicitudArco(opts: {
  tenantId: string;
  operadorId: string | null;
  /** 0442: el titular cuando NO es operador (cuenta de oficina). Sin esto la
   *  cancelación de un dueño/contador/encargado no tiene sobre quién ejecutarse. */
  titularUserId?: string | null;
  titularRef: string;
  tipo: string;
  canal: string;
}): Promise<boolean> {
  const { venceArco } = await import('./privacidad');
  // A37-L-11: tres mensajes «PRIVACIDAD» del mismo titular no son tres
  // solicitudes. Si ya hay una ABIERTA del mismo titular (teléfono) y tipo, esa
  // es la constancia —con su plazo original, que no se reinicia— y no se abre
  // otra. Si la consulta falla se registra de todos modos: un duplicado es
  // mejor que dejar al titular sin constancia.
  const { data: previas, error: errPrevias } = await acotada(supabaseAdmin().from('solicitud_arco')
    .select('id')
    .eq('tenant_id', opts.tenantId)
    .eq('titular_ref', opts.titularRef)
    .eq('tipo', opts.tipo)
    .in('estado', ['recibida', 'en_proceso'])
    .order('recibida_en')
    .order('id')
    .limit(1), 'registrarSolicitudArco.previa');
  if (!errPrevias && Array.isArray(previas) && previas.length > 0) {
    logger.info('arco.ya_registrada', { tenant: opts.tenantId, tipo: opts.tipo, id: (previas[0] as { id?: string }).id });
    return true;
  }
  const { data, error } = await acotada(supabaseAdmin().from('solicitud_arco').insert({
    tenant_id: opts.tenantId,
    operador_id: opts.operadorId,
    // Solo si no es operador: un titular es UNO u otro.
    titular_user_id: opts.operadorId ? null : (opts.titularUserId ?? null),
    titular_ref: opts.titularRef,
    tipo: opts.tipo,
    canal: opts.canal,
    estado: 'recibida',
    vence_en: venceArco(new Date()),
  }).select('id').maybeSingle(), 'registrarSolicitudArco');
  if (error) {
    logger.error('arco.no_registrada', { tenant: opts.tenantId, err: error.message });
    return false;
  }
  logger.info('arco.registrada', { tenant: opts.tenantId, tipo: opts.tipo, id: (data as { id?: string } | null)?.id });
  return true;
}

/**
 * Captura el RFC del trabajador (mig. 0080) — el dato que hace alcanzable la
 * rama buena de RLISR 57 (viático timbrado al RFC del operador subordinado).
 * AUDITORÍA 13, MEDIO: la columna existía y nadie la escribía.
 */
export async function actualizarRfcOperador(tenantId: string, operadorId: string, rfc: string | null): Promise<void> {
  const { error } = await acotada(supabaseAdmin()
    .from('operador')
    .update({ rfc: rfc?.trim() || null })
    .eq('id', operadorId)
    .eq('tenant_id', tenantId), 'actualizarRfcOperador');
  if (error) throw new Error(`actualizarRfcOperador: ${error.message}`);
}

/**
 * A39-S53-01: el cotejo de FIS-C1 como pieza reutilizable. Quien vaya a DECLARAR `regimenElegible = true` (chat de onboarding,
 * formulario) lo corre ANTES de escribir el perfil: si no, el perfil persistía «régimen elegible 15 %» aunque la clave
 * del tenant lo niegue, y el motor (que lee el perfil, no la clave) imprimía la deducción de más. Lanza `DatoInvalido`.
 */
export async function exigirRegimenCompatibleConFacilidad15(tenantId: string, regimenPendiente?: string | null): Promise<void> {
  // A39-S53-01 (residuo): se coteja contra el régimen que QUEDARÁ. Si el mismo envío declara un régimen SAT, ese es el que se
  // guarda después en el tenant; leer el viejo rechazaba en falso a quien corrige 601 → 612 y declara la facilidad en el mismo paso.
  // Sin régimen pendiente se lee el actual, y un error de lectura falla CERRADO.
  const pendiente = regimenPendiente?.trim() || null;
  let clave: string | null;
  if (pendiente) {
    clave = pendiente;
  } else {
    const { data: fila, error: errClave } = await acotada(supabaseAdmin()
      .from('tenant')
      .select('regimen_fiscal')
      .eq('id', tenantId)
      .maybeSingle(), 'actualizarFacilidad15.clave');
    // Sin comprobar el error, una base caída se leería como "esta flota no
    // tiene clave" y la concesión pasaría justo cuando menos se puede verificar.
    if (errClave) throw new Error(`actualizarFacilidad15: no se pudo leer el régimen fiscal: ${errClave.message}`);
    clave = (fila as { regimen_fiscal?: string | null } | null)?.regimen_fiscal ?? null;
  }
  if (regimenElegiblePorClave(clave) === false) {
    throw datoInvalido('repo.la_flota_esta_registrada_con', { clave: String(clave), v: REGIMENES_ELEGIBLES_15.join(' y ') });
  }
}

/**
 * Actualiza la declaración de la facilidad del 15% (RFA 2026 regla 2.9) de una
 * flota. `undefined` en ambos = sin declarar (borra la llave). AUDITORÍA 14:
 * la declaración del alta no se podía ver ni corregir.
 *
 * AUDITORÍA 28, FIS-A3 (fuente única): antes solo escribía `tenant.config`
 * (el alta vieja) — si el superadmin corregía esto en `/admin/flotas`, la
 * corrección podía quedar TAPADA por una declaración vieja en `tenant.perfil`
 * (la fuente que `facilidad15Vigente` prefiere). Ahora escribe las DOS, y en
 * ESE orden: `tenant.perfil` PRIMERO —la fuente que manda— y `tenant.config`
 * DESPUÉS como legado; si algo falla a medio camino, la fuente única queda
 * correcta aunque el legado se atrase (mejor eso que al revés). `actualizadoPor`
 * es el mismo actor que sella `perfil_actualizado_por` (trigger de la 0169) —
 * `null` para escrituras del sistema sin un usuario detrás.
 */
export async function actualizarFacilidad15(
  tenantId: string,
  ded: boolean | undefined,
  reg: boolean | undefined,
  actualizadoPor: string | null,
  /** A39-S53-01: régimen SAT que el mismo envío guardará en el tenant; el cotejo FIS-C1 lo usa en vez del vigente. */
  regimenPendiente?: string | null,
): Promise<void> {
  // AUDITORÍA 29, FIS-C1 (CRÍTICO): el `<select>` sí/no de `/admin/flotas`
  // escribe por aquí, y desde FIS-A3 escribe la fuente que MANDA
  // (`tenant.perfil`, `procedencia: 'declarado'`). Sin cotejo, un «Régimen: Sí»
  // sobre una S.A. de C.V. clave 601 le ganaba a la derivación correcta desde
  // la clave del SAT y el motor imprimía —citando la RFA 2026 regla 2.9— una
  // deducción que la norma le niega: sobre un CFDI de diésel en efectivo de
  // $11,600 pasaba de $0.00 a $11,600.00 deducibles y de $0.00 a $1,600.00 de
  // IVA acreditable. Es la misma regla que `administracion.ts` ya aplicaba al
  // dar de alta (comentario FISC-C2-1) y que este camino se saltaba.
  //
  // Se coteja SOLO la dirección peligrosa: conceder de más contra una clave
  // que lo niega se rechaza; negar de más (o declarar sin clave registrada)
  // pasa, porque fallar cerrado nunca imprime una deducción de más.
  if (reg === true) await exigirRegimenCompatibleConFacilidad15(tenantId, regimenPendiente);

  await guardarPerfilPatch(tenantId, declararFacilidad15(ded, reg), actualizadoPor);

  // AUDITORÍA 15, MEDIO: sin comprobar el error, un bache de red se leía como
  // "la flota no tiene config" y se REEMPLAZABA la config entera por una sola
  // llave — perdiendo política, topes y estímulos en silencio.
  //
  // AUDITORÍA 18, DAT-20: aun comprobándolo, entre la lectura y la escritura
  // cabía otra edición de `tenant.config` y se perdía sin ruido. La mezcla la
  // hace ahora la base en UN solo UPDATE (`tenant_config_merge`, 0159), y
  // "sin declarar" viaja como un BORRADO EXPLÍCITO de la llave: mandar `null`
  // no serviría — `fusionarConfig` lo ignora y la declaración vieja seguiría
  // en pie, que es justo lo contrario de lo que la flota pidió.
  const declara = ded !== undefined && reg !== undefined;
  const { error } = await acotada(supabaseAdmin().rpc('tenant_config_merge', {
    p_tenant: tenantId,
    p_parcial: declara
      ? { facilidadCombustibleEfectivo: { dedicacionExclusivaCarga: ded, regimenElegible: reg } }
      : {},
    p_borrar: declara ? [] : ['facilidadCombustibleEfectivo'],
  }), 'actualizarFacilidad15');
  if (error) throw new Error(`actualizarFacilidad15: ${error.message}`);
}

/**
 * Las solicitudes ARCO del tenant (para la pantalla de cumplimiento de la
 * flota). AUDITORÍA 14: las solicitudes se registran pero la flota —la
 * responsable obligada a contestar en 20 días hábiles— no tenía dónde verlas.
 */
export async function listarSolicitudesArco(tenantId: string): Promise<Array<{
  id: string; tipo: string; canal: string; estado: string;
  titularRef: string; recibidaEn: string; venceEn: string; resueltaEn: string | null;
  resolucion: string | null; operadorNombre: string | null;
}>> {
  const filas = await traerTodo<Record<string, unknown>>(
    (desde, hasta) => supabaseAdmin()
      .from('solicitud_arco')
      .select('id, tipo, canal, estado, titular_ref, recibida_en, vence_en, resuelta_en, resolucion, operador:operador_id(nombre)', conteo(desde))
      .eq('tenant_id', tenantId)
      .order('recibida_en', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, hasta),
    'listarSolicitudesArco',
  );
  return filas.map((f) => ({
    id: f.id as string,
    tipo: f.tipo as string,
    canal: (f.canal as string | null) ?? 'whatsapp',
    estado: f.estado as string,
    titularRef: (f.titular_ref as string | null) ?? '',
    recibidaEn: f.recibida_en as string,
    venceEn: f.vence_en as string,
    resueltaEn: (f.resuelta_en as string | null) ?? null,
    resolucion: (f.resolucion as string | null) ?? null,
    operadorNombre: ((f.operador as { nombre?: string } | null)?.nombre) ?? null,
  }));
}

/** Marca una solicitud ARCO como resuelta (la flota contesta al titular).
 *  AUDITORÍA 16: la respuesta se INTENTA enviar al titular por WhatsApp
 *  (texto libre, ventana de 24h desde su PRIVACIDAD). Si no se puede, la
 *  solicitud queda resuelta pero la UI lo dice — no se miente. */
export async function resolverSolicitudArco(
  tenantId: string, solicitudId: string, resolucion: string,
): Promise<{ enviada: boolean; error?: string }> {
  const { data: sol, error: errLee } = await acotada(supabaseAdmin()
    .from('solicitud_arco').select('titular_ref, operador_id, tipo, estado, resuelta_en').eq('id', solicitudId).eq('tenant_id', tenantId).maybeSingle(),
    'resolverSolicitudArco.leer');
  if (errLee) throw new Error(`resolverSolicitudArco.leer: ${errLee.message}`);
  if (!sol) throw new Error('resolverSolicitudArco: la solicitud no existe en esta flota');
  // A36-R01-01: una cancelación se EJECUTA (ejecutarCancelacionArco), no se
  // cierra con prosa; y una solicitud ya cerrada no se vuelve a responder (se
  // perdería la fecha real de respuesta del art. 31 y el titular recibiría
  // el WhatsApp dos veces).
  if (sol.tipo === 'cancelacion') {
    throw new Error('resolverSolicitudArco: una cancelación no se resuelve con texto; usa «Ejecutar cancelación»');
  }
  if (sol.estado !== 'recibida' && sol.estado !== 'en_proceso') {
    throw new Error('resolverSolicitudArco: la solicitud ya fue resuelta o cerrada; no se vuelve a responder');
  }

  // Guarda atómica: solo toca la fila si sigue abierta. Cero filas = otro
  // administrador ganó la carrera; no se sobrescribe ni se reenvía el aviso.
  const { data: tocadas, error } = await acotada(supabaseAdmin()
    .from('solicitud_arco')
    .update({ estado: 'resuelta', resuelta_en: new Date().toISOString(), resolucion })
    .eq('id', solicitudId)
    .eq('tenant_id', tenantId)
    .in('estado', ['recibida', 'en_proceso'])
    .is('resuelta_en', null)
    .select('id'), 'resolverSolicitudArco');
  if (error) throw new Error(`resolverSolicitudArco: ${error.message}`);
  if (!tocadas || tocadas.length === 0) {
    throw new Error('resolverSolicitudArco: la solicitud ya fue resuelta o cerrada por otra persona; no se vuelve a responder');
  }

  // Envío best-effort: si el titular está fuera de la ventana de 24h o el
  // número no está whitelisted, el texto no sale — la flota lo entrega aparte.
  // A37-L-02: antes caía a `operador_id` (un UUID) como «teléfono»: sus dígitos se volvían
  // un destinatario falso. Sin titular_ref no hay a quién escribirle.
  const telefono = (sol.titular_ref as string | null) ?? null;
  if (!telefono) return { enviada: false, error: 'sin teléfono del titular' };
  try {
    // AUDITORÍA 16, MEDIO: la plantilla lleva {{1}} = razón social REAL de la
    // flota (no el literal "la flota"), {{2}} = la resolución.
    const { data: tenant } = await acotada(supabaseAdmin().from('tenant').select('razon_social').eq('id', tenantId).maybeSingle(), 'resolverSolicitudArco.tenant');
    const razonSocial = (tenant?.razon_social as string | null) ?? 'la flota';
    const { enviarRespuestaArco } = await import('@/lib/meta/client');
    const r = await enviarRespuestaArco(telefono, `Tu solicitud de derechos ARCO fue atendida por ${razonSocial}: ${resolucion}`, { razonSocial });
    return r.ok ? { enviada: true } : { enviada: false, error: r.error };
  } catch (e) {
    return { enviada: false, error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * EJECUTA una solicitud de CANCELACIÓN: anonimiza al titular en la base y
 * marca la solicitud resuelta con la evidencia de qué se tocó.
 *
 * AUDITORÍA 19 (legal, reincidente #5): `ejecutar_arco_cancelacion` existía
 * desde la 0173/0178 y NADA la llamaba — el derecho de cancelación se
 * "resolvía" escribiendo un texto (`resolverSolicitudArco`) sin que un solo
 * byte del titular cambiara en la base. Un ARCO que solo escribe prosa es un
 * ARCO que no se ejerció.
 *
 * EL ORDEN IMPORTA Y ES DELIBERADO: el teléfono del titular se lee ANTES de
 * ejecutar, porque la RPC anonimiza `operador.telefono` y borra sus
 * conversaciones — después ya no hay a quién avisarle. La confirmación se
 * manda DESPUÉS de que la RPC confirmó (nunca antes: avisar "ya quedó" y que
 * la RPC falle sería una constancia falsa), best-effort al número leído.
 *
 * Lo que la RPC conserva y por qué lo dice ella misma: la evidencia fiscal
 * (imágenes de gasto/CFDI) se retiene por CFF art. 30 y queda desligada del
 * titular — la resolución escrita lo enuncia.
 */
/**
 * REGISTRA una solicitud de OPOSICIÓN: deja constancia estructurada de que la
 * oposición del titular está vigente y de que el caso pasa a revisión humana.
 *
 * AUDITORÍA 20, hallazgo 8 (BAJO — patrón reincidente #5): `ejecutar_arco_
 * oposicion` existe desde la 0178, con grant a `service_role`, y NADA la
 * llamaba. Una oposición se "resolvía" escribiendo prosa en `resolucion`; en
 * una revisión de privacidad no quedaba rastro verificable de qué se hizo.
 * Es exactamente el hueco que la auditoría 19 cerró para la CANCELACIÓN, en
 * la otra función de la misma migración.
 *
 * LO QUE ESTA RPC HACE Y LO QUE NO, porque el rótulo del botón depende de
 * ello: NO cancela datos, NO anonimiza y NO cierra la solicitud. Deja la
 * solicitud en `en_proceso` con `evidencia.oposicion_automatizada_vigente` y
 * dice, en la misma evidencia, que requiere revisión humana. La
 * materialización de la oposición sobre el operador
 * (`operador.oposicion_automatizada`, 0100) ya ocurrió por el canal de
 * WhatsApp (`processor.ts`) cuando el titular la pidió; esto es la constancia
 * del lado de la responsable.
 *
 * Por eso NO se avisa al titular desde aquí: no hay nada consumado que
 * confirmarle todavía. El aviso sale cuando la flota resuelve de verdad, por
 * `resolverSolicitudArco`, que sí lo manda.
 */
export async function ejecutarOposicionArco(
  tenantId: string, solicitudId: string,
): Promise<{ ok: boolean; motivo?: string }> {
  const { data, error } = await acotada(supabaseAdmin().rpc('ejecutar_arco_oposicion', {
    p_tenant: tenantId,
    p_solicitud: solicitudId,
  }), 'ejecutarOposicionArco');
  if (error) throw new Error(`ejecutarOposicionArco: ${error.message}`);

  const r = (data ?? {}) as { ok?: boolean; motivo?: string };
  if (r.ok !== true) {
    // La RPC se niega con motivo (no es una oposición, es de otra flota, no
    // existe): se propaga tal cual — es la explicación que ve la pantalla.
    return { ok: false, motivo: r.motivo ?? 'la base no explicó el rechazo' };
  }
  return { ok: true };
}

export async function ejecutarCancelacionArco(
  tenantId: string, solicitudId: string,
): Promise<{ ok: boolean; motivo?: string; avisada: boolean; errorAviso?: string; errorAuth?: string; errorEntregas?: string; errorEvidencia?: string; errorAvatar?: string; errorMensajes?: string }> {
  const { data: sol, error: errLee } = await acotada(supabaseAdmin()
    .from('solicitud_arco').select('titular_ref, tipo, titular_user_id, operador_id').eq('id', solicitudId).eq('tenant_id', tenantId).maybeSingle(),
    'ejecutarCancelacionArco.leer');
  if (errLee) throw new Error(`ejecutarCancelacionArco.leer: ${errLee.message}`);
  if (!sol) throw new Error('ejecutarCancelacionArco: la solicitud no existe en esta flota');
  const telefono = (sol.titular_ref as string | null) ?? null;
  const titularUserId = (sol.titular_user_id as string | null) ?? null;
  const operadorId = (sol.operador_id as string | null) ?? null;

  // A37-S56-06: el nombre HAY que leerlo antes de la RPC (que lo seudonimiza)
  // para poder encontrar en `regla_disparo.evidencia` el texto que lo cita.
  let nombreOperador: string | null = null;
  let telefonoOperador: string | null = null;
  // A84-BAK-01: `acotada` reporta su tope POR VALOR (`{data:null, error:{…}}`),
  // así que descartar `error` convertía una lectura caída en «no tiene nombre»,
  // y la pasada por nombre se saltaba en silencio. Se guarda el fallo para
  // DECIRLO: sin el nombre no se puede afirmar que la evidencia quedó limpia.
  let errorNombre: string | undefined;
  if (operadorId) {
    try {
      const { data: op, error: eNombre } = await acotada(supabaseAdmin()
        .from('operador').select('nombre, telefono').eq('id', operadorId).eq('tenant_id', tenantId).maybeSingle(),
        'ejecutarCancelacionArco.nombre');
      if (eNombre) errorNombre = eNombre.message;
      const n = ((op as { nombre?: unknown } | null)?.nombre);
      nombreOperador = typeof n === 'string' && n.trim().length >= 3 ? n.trim() : null;
      const t = ((op as { telefono?: unknown } | null)?.telefono);
      telefonoOperador = typeof t === 'string' ? t : null;
    } catch (e) {
      errorNombre = e instanceof Error ? e.message : String(e);
    }
    if (errorNombre) logger.warn('arco.nombre_operador_no_leido', { tenant: tenantId, err: errorNombre });
  }

  const { data, error } = await acotada(supabaseAdmin().rpc('ejecutar_arco_cancelacion', {
    p_tenant: tenantId,
    p_solicitud: solicitudId,
  }), 'ejecutarCancelacionArco');
  if (error) throw new Error(`ejecutarCancelacionArco: ${error.message}`);

  const r = (data ?? {}) as { ok?: boolean; motivo?: string };
  if (r.ok !== true) {
    // La RPC se negó con motivo (tipo equivocado, ya cerrada, otra flota):
    // se propaga tal cual — es la explicación que la pantalla enseña.
    return { ok: false, motivo: r.motivo ?? 'la base no explicó el rechazo', avisada: false };
  }

  // A36-R03-03: la RPC no toca `liquidacion_entrega_correo` (0787): las
  // entregas pendientes de la liquidación externa seguirían saliendo al correo
  // personal del operador ya cancelado. Se omiten (sin migración). Su fallo no
  // deshace la cancelación (ya ejecutada): se DICE en `errorEntregas`.
  let errorEntregas: string | undefined;
  if (operadorId) {
    errorEntregas = await omitirEntregasCorreoDeOperador(tenantId, operadorId);
    if (errorEntregas) logger.error('arco.entregas_correo_no_omitidas', { tenant: tenantId, err: errorEntregas });
  }
  // A37-S56-06: la evidencia de «Mis reglas» cita al operador por nombre.
  let errorEvidencia: string | undefined;
  if (operadorId) {
    errorEvidencia = await anonimizarEvidenciaReglasDeOperador(tenantId, operadorId, nombreOperador);
    // A84-BAK-01: la pasada por objeto_id corre igual, pero la del NOMBRE no pudo
    // correr. Falla cerrado y se dice: no se afirma un borrado que no ocurrió.
    if (!errorEvidencia && errorNombre) {
      errorEvidencia = `no se pudo leer el nombre del operador, la evidencia que lo cite por nombre NO se anonimizó: ${errorNombre}`;
    }
    if (errorEvidencia) logger.error('arco.evidencia_reglas_no_anonimizada', { tenant: tenantId, err: errorEvidencia });
  }
  // A58-LEG-01 [CRÍTICO]: la RPC pone `app_user.avatar_url = null` (0902:327) y
  // nada más — Storage no tiene columnas. Pero el bucket `avatares` se creó
  // PÚBLICO (0046:18) y la ruta se deriva del uuid, no de la columna
  // (`<userId>/avatar.<ext>`), así que sin borrar el OBJETO el aviso de aquí
  // abajo —y la `resolucion` que queda como constancia en `solicitud_arco`
  // (0902:335)— afirman «se quitó tu teléfono y tu foto» sobre una cara que
  // sigue descargable SIN SESIÓN. Se borran las tres extensiones porque la ruta
  // las lleva y `avatar_url` ya no dice cuál era. Va ANTES del aviso y su fallo
  // se DICE en `errorAvatar`, igual que `errorAuth` (0442) y `errorEntregas`
  // (A36-R03-03): no se afirma un borrado que no ocurrió.
  let errorAvatar: string | undefined;
  if (titularUserId) {
    // No es una consulta de datos (es Storage): no lleva `acotada`, igual que el
    // cliente de Auth Admin de aquí abajo.
    try {
      // El bucket se toma UNA vez en un alias, como el cliente de Auth Admin de
      // aquí abajo: `tope_consulta.test.ts` cuenta `await supabaseAdmin()` crudo
      // porque eso sería una CONSULTA sin `acotada()`, y esto es Storage.
      const bucketAvatares = supabaseAdmin().storage.from('avatares');
      const { error: errFoto } = await bucketAvatares
        .remove(EXTENSIONES_AVATAR.map((e) => `${titularUserId}/avatar.${e}`));
      if (errFoto) errorAvatar = errFoto.message;
    } catch (e) {
      errorAvatar = e instanceof Error ? e.message : String(e);
    }
    if (errorAvatar) logger.error('arco.avatar_no_borrado', { tenant: tenantId, usuario: titularUserId, err: errorAvatar });
  }
  // La cola de salida de WhatsApp conserva el número y el texto de sus mensajes, y la RPC no la toca. Va ANTES del aviso, que dice
  // «se eliminaron tus conversaciones»; si falla, se DICE en `errorMensajes`.
  const { vaciarSalidasDeTelefonos } = await import('./wa_outbox');
  const errorMensajes = await vaciarSalidasDeTelefonos([telefono, telefonoOperador]);
  if (errorMensajes) logger.error('arco.mensajes_no_vaciados', { tenant: tenantId, err: errorMensajes });
  const mensajesPendientes = errorMensajes ? ' Los mensajes que te mandamos por WhatsApp todavía no se pudieron borrar de la cola de salida: queda pendiente.' : '';
  const conEntregas = {
    ...(errorMensajes ? { errorMensajes } : {}),
    ...(errorEntregas ? { errorEntregas } : {}),
    ...(errorEvidencia ? { errorEvidencia } : {}),
    ...(errorAvatar ? { errorAvatar } : {}),
  };

  // 0442 (cuenta de oficina): la RPC ya seudonimizó la fila y la dio de baja; el
  // LOGIN vive en Supabase Auth y solo se borra desde aquí. Se hace ANTES del
  // aviso y su fallo se DICE (no se afirma un borrado que no ocurrió).
  let errorAuth: string | undefined;
  if (titularUserId) {
    // El cliente de Auth Admin se toma UNA vez (no es una consulta de datos: no
    // lleva `acotada`, y `tope_consulta.test.ts` mira `await supabaseAdmin()` crudo).
    let authAdmin: ReturnType<typeof supabaseAdmin>['auth']['admin'] | null = null;
    try {
      authAdmin = supabaseAdmin().auth.admin;
      const { error: errDel } = await authAdmin.deleteUser(titularUserId);
      if (errDel) errorAuth = errDel.message;
    } catch (e) {
      errorAuth = e instanceof Error ? e.message : String(e);
    }
    if (errorAuth) {
      logger.error('arco.auth_no_borrado', { tenant: tenantId, usuario: titularUserId, err: errorAuth });
      // Segunda línea: que al menos no pueda entrar (ban permanente), como la baja normal.
      try { await authAdmin?.updateUserById(titularUserId, { ban_duration: '876000h' }); } catch { /* ya está logueado arriba */ }
    }
  }

  if (!telefono) return { ok: true, avisada: false, errorAviso: errorAuth ? `sin teléfono del titular; además el login de Auth no se pudo borrar (${errorAuth})` : 'sin teléfono del titular', ...(errorAuth ? { errorAuth } : {}), ...conEntregas };
  try {
    const { enviarRespuestaArco } = await import('@/lib/meta/client');
    // La plantilla (fuera de la ventana de 24 h) nombra al RESPONSABLE del tratamiento. Si no se pudo leer, sale «la flota»: el aviso
    // al titular no se detiene por eso.
    let razonSocial: string | null = null;
    try {
      const { data: tenant } = await acotada(supabaseAdmin().from('tenant').select('razon_social').eq('id', tenantId).maybeSingle(), 'ejecutarCancelacionArco.tenant');
      razonSocial = (tenant?.razon_social as string | null) ?? null;
    } catch (e) {
      logger.warn('arco.razon_social_no_leida', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    }
    if (titularUserId) {
      const aviso = await enviarRespuestaArco(
        telefono,
        // A85-LEG-02: declara lo mismo que la `resolucion` que guarda la base (1035), incluidos los correos congelados como firma; y si el
        // archivo de la foto no se pudo borrar, no afirma que se quitó.
        `Se sustituyeron tu nombre y tu correo de cuenta, se quitó tu teléfono${errorAvatar ? '' : ' y tu foto'}, se dio de baja tu acceso y se eliminaron tus conversaciones de WhatsApp, del analista y del copiloto.${errorAvatar ? ' El archivo de tu foto de perfil todavía no se pudo borrar: queda pendiente.' : ''}${mensajesPendientes} ${REGISTRO_TECNICO_WHATSAPP} Se conservan la bitácora de auditoría (el registro de quién hizo qué en la plataforma), la documentación fiscal de la flota (CFF art. 30) y el correo con el que firmaste o revisaste asientos de jornada y liquidaciones, como prueba de quién los firmó.`,
        { razonSocial },
      );
      return aviso.ok
        ? { ok: true, avisada: true, ...(errorAuth ? { errorAuth } : {}), ...conEntregas }
        : { ok: true, avisada: false, errorAviso: aviso.error, ...(errorAuth ? { errorAuth } : {}), ...conEntregas };
    }
    // AUDITORÍA 28, LEG-A6 [ALTO]: esta lista era CERRADA y le faltaban tres
    // categorías que `ejecutar_arco_cancelacion` (0286/0290, texto 0340) SÍ
    // deja intactas: los eventos de cámara/telemetría ligados al operador
    // (`evento_seguridad_flota`, 0324 le añadió `operador_id`; se purga sola
    // a 180/365 días — `purgar_evento_seguridad_flota`, mig. 0335) y su
    // registro de jornada (`jornada_dia`/`jornada_asiento`, 0241 —
    // `operador_id not null`, texto libre en `detalle`). LEG-M5 (0356) cerró
    // la tercera: `contacto_emergencia` (0198) es dato de un TERCERO sin
    // fundamento fiscal que lo retenga — la cancelación ahora lo BORRA, ya
    // no sobrevive a la anonimización del operador.
    const aviso = await enviarRespuestaArco(
      telefono,
      `Se sustituyeron tu nombre y tu teléfono en el registro operativo, se eliminaron tus conversaciones y el contacto de emergencia registrado sobre tu persona.${mensajesPendientes} ${REGISTRO_TECNICO_WHATSAPP} Se conservan: tu identificador de operador, el correo de tu cuenta, la referencia del titular en la solicitud, la documentación fiscal, y los eventos de cámara, telemetría (se borran solos a los 180 días, o 365 si fueron graves) y jornada laboral ligados a tu persona. La flota debe revisar esos datos y los pasos pendientes con su responsable de privacidad.`,
      { razonSocial },
    );
    return aviso.ok ? { ok: true, avisada: true, ...conEntregas } : { ok: true, avisada: false, errorAviso: aviso.error, ...conEntregas };
  } catch (e) {
    return { ok: true, avisada: false, errorAviso: e instanceof Error ? e.message : String(e), ...conEntregas };
  }
}

/** `wa_evento_pendiente` trae el texto de lo que escribió el titular y la cancelación no lo alcanza: lo borra `purgar_wa_evento_pendiente(30, 90)`. */
const REGISTRO_TECNICO_WHATSAPP = 'El registro técnico de los mensajes que mandaste se borra solo a los 30 días (90 si alguno no se pudo procesar).';

/** Texto que sustituye la evidencia de una regla que citaba a un operador cancelado. */
const EVIDENCIA_ANONIMIZADA = 'Evidencia anonimizada: el operador ejerció su derecho de cancelación (ARCO).';

/**
 * A37-S56-06: `regla_disparo.evidencia` conserva «<nombre> lleva N viajes sin
 * liquidar» sin plazo, y la RPC de cancelación no la toca. Se reemplaza el
 * TEXTO (nunca se borra la fila: el sello evita que la regla re-avise) de (a)
 * las filas cuyo objeto ES el operador y (b) las que citan su nombre. Devuelve
 * el mensaje de error si algo falló, o `undefined` si quedó hecho.
 */
async function anonimizarEvidenciaReglasDeOperador(
  tenantId: string, operadorId: string, nombre: string | null,
): Promise<string | undefined> {
  try {
    const { error: e1 } = await acotada(supabaseAdmin()
      .from('regla_disparo').update({ evidencia: EVIDENCIA_ANONIMIZADA })
      .eq('tenant_id', tenantId).eq('objeto', 'operador').eq('objeto_id', operadorId)
      .select('regla_id'), 'ejecutarCancelacionArco.evidencia_objeto');
    if (e1) return e1.message;
    if (nombre) {
      const patron = `%${nombre.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
      const { error: e2 } = await acotada(supabaseAdmin()
        .from('regla_disparo').update({ evidencia: EVIDENCIA_ANONIMIZADA })
        .eq('tenant_id', tenantId).neq('evidencia', EVIDENCIA_ANONIMIZADA).ilike('evidencia', patron)
        .select('regla_id'), 'ejecutarCancelacionArco.evidencia_nombre');
      if (e2) return e2.message;
    }
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

/**
 * A36-R03-03: pasa a `omitida` las entregas de liquidación por correo aún no
 * enviadas (`pendiente`/`enviando`) dirigidas al operador cancelado. Acotado a
 * la flota, a rol `operador` y a SUS liquidaciones externas; los estados
 * terminales no se tocan (su borrado de correo/Excel exige migración, ver PR).
 * Devuelve el mensaje de error si algo falló, o `undefined` si quedó hecho.
 */
async function omitirEntregasCorreoDeOperador(tenantId: string, operadorId: string): Promise<string | undefined> {
  try {
    const { data: liqs, error: errLiq } = await acotada(supabaseAdmin()
      .from('liquidacion_externa').select('id').eq('tenant_id', tenantId).eq('operador_id', operadorId).order('id').limit(2000),
      'ejecutarCancelacionArco.liquidaciones');
    if (errLiq) return errLiq.message;
    const ids = ((liqs ?? []) as Array<{ id: string }>).map((l) => l.id);
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await acotada(supabaseAdmin()
        .from('liquidacion_entrega_correo')
        .update({
          estado: 'omitida', ultimo_error: 'omitida: el operador ejerció su derecho de cancelación (ARCO)',
          claim_token: null, claim_expira_en: null, updated_at: new Date().toISOString(),
        })
        .eq('tenant_id', tenantId)
        .eq('rol', 'operador')
        .in('estado', ['pendiente', 'enviando'])
        .in('liquidacion_externa_id', ids.slice(i, i + 100))
        .select('id'), 'ejecutarCancelacionArco.entregas');
      if (error) return error.message;
    }
    return undefined;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

// Persistencia de polls: claims, traducción de filas y fencing se resuelven
// en la frontera de datos. El llamador sólo decide worker y lote.
export type RecursoPoll = 'posiciones' | 'eventos';

export interface PollReclamado {
  tenantId: string;
  proveedor: string;
  valoresCifrados: string;
  claimToken: string | null;
  watermarkEn: string | null;
  /** Cursor independiente del carril reciente. Nunca espera al backfill. */
  tailWatermarkEn: string | null;
}


/** 0866 no está aplicada en la base: el reclamo en rondas no existe todavía. */
export class RondasDePollNoDisponibles extends Error {
  constructor(detalle: string) {
    super(`reclamar_polls_conector sin p_no_iniciados_desde (¿falta la 0866?): ${detalle}`);
    this.name = 'RondasDePollNoDisponibles';
  }
}

export async function reclamarPollsConector(
  recurso: RecursoPoll,
  proveedores: string[],
  limite: number,
  worker: string,
  /** 0866 (A37-S38-02): reclamo en rondas. `noIniciadosDesde` excluye a las flotas
   *  ya iniciadas en esta corrida; `ahoraIso` fija el reloj del reclamo al de la app. */
  rondas?: { noIniciadosDesde: string; ahoraIso: string },
): Promise<PollReclamado[]> {
  const admin = supabaseAdmin();
  const etiqueta = recurso === 'posiciones' ? 'gps' : 'eventos';
  const rpc = (admin as unknown as { rpc?: (nombre: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }> }).rpc;
  if (!rpc) {
    if (process.env.NODE_ENV !== 'test') throw new Error(`${recurso}.claims: el cliente Supabase no expone rpc`);
    const { data, error } = await acotada(
      admin.from('conector_credencial')
        .select('tenant_id, conector_id, valores_cifrados')
        .eq('activo', true)
        .in('conector_id', proveedores),
      `${etiqueta}.credenciales`,
    );
    if (error) throw new Error(`${etiqueta}.credenciales: ${error.message}`);
    return (data ?? []).map((c) => ({
      tenantId: String(c.tenant_id), proveedor: String(c.conector_id),
      valoresCifrados: String(c.valores_cifrados), claimToken: null,
      watermarkEn: null, tailWatermarkEn: null,
    }));
  }

  const { data, error } = await acotada(rpc.call(admin, 'reclamar_polls_conector', {
    p_recurso: recurso,
    p_proveedores: proveedores,
    p_limite: limite,
    p_worker: worker,
    // La ruta tiene maxDuration=300 s. 360 s deja un minuto de margen para
    // finalizar y recupera un worker muerto antes de la siguiente decena de
    // minutos, sin permitir que B robe trabajo legalmente en vuelo.
    p_lease_segundos: 360,
    ...(rondas ? { p_ahora: rondas.ahoraIso, p_no_iniciados_desde: rondas.noIniciadosDesde } : {}),
  }), `${recurso}.claims`);
  if (error && rondas && /p_no_iniciados_desde|PGRST202|Could not find the function/i.test(error.message)) {
    throw new RondasDePollNoDisponibles(error.message);
  }
  if (error) throw new Error(`${recurso}.claims: ${error.message}`);
  if (!Array.isArray(data)) throw new Error(`${recurso}.claims: respuesta inválida`);
  return data.map((fila) => {
    const f = fila as Record<string, unknown>;
    if (!f.tenant_id || !f.proveedor || !f.valores_cifrados || !f.claim_token) {
      throw new Error(`${recurso}.claims: fila incompleta`);
    }
    return {
      tenantId: String(f.tenant_id), proveedor: String(f.proveedor),
      valoresCifrados: String(f.valores_cifrados), claimToken: String(f.claim_token),
      watermarkEn: typeof f.watermark_en === 'string' ? f.watermark_en : null,
      tailWatermarkEn: typeof f.tail_watermark_en === 'string' ? f.tail_watermark_en : null,
    };
  });
}

export async function finalizarPollConector(
  recurso: RecursoPoll,
  claim: PollReclamado,
  resultado: {
    completo: boolean;
    watermarkEn?: string | null;
    tailCompleto?: boolean;
    tailWatermarkEn?: string | null;
    ultimaMedidaEn?: string | null;
    paginas?: number;
    elementos?: number;
    invalidos?: number;
    error?: string;
    /** 0500: clase de la falla del PROVEEDOR (activa el backoff). Sin ella el poll no se espacia. */
    falla?: 'credencial' | 'proveedor' | 'formato';
  },
): Promise<void> {
  // Los tests legacy que pasaron por el fallback no tienen un lease real.
  if (!claim.claimToken) return;
  const admin = supabaseAdmin();
  const { data, error } = await acotada(admin.rpc('finalizar_poll_conector', {
    p_tenant: claim.tenantId,
    p_proveedor: claim.proveedor,
    p_recurso: recurso,
    p_claim_token: claim.claimToken,
    p_completo: resultado.completo,
    p_watermark_en: resultado.watermarkEn ?? null,
    p_tail_completo: resultado.tailCompleto ?? false,
    p_tail_watermark_en: resultado.tailWatermarkEn ?? null,
    p_ultima_medida_en: resultado.ultimaMedidaEn ?? null,
    p_paginas: resultado.paginas ?? 0,
    p_elementos: resultado.elementos ?? 0,
    p_invalidos: resultado.invalidos ?? 0,
    p_error: resultado.error?.slice(0, 1000) ?? null,
    p_falla: resultado.falla ?? null,
  }), `${recurso}.finalizar`);
  if (error) throw new Error(`${recurso}.finalizar: ${error.message}`);
  if (data !== true) throw new Error(`${recurso}.finalizar: lease vencido o ajeno`);
}

// ── Cobranza SaaS (E1-B, P0-7): lo que la página /admin/cobranza lee ────────
// Vive aquí y no en la página: la frontera de datos (`frontera_datos_guardiana`)
// cuenta cada archivo con `.from(` fuera de repo.ts, y esto es lectura pura.

export interface PiezaDunning { titulo: string; estado: string; enviadoEn: string | null; creadoEn: string }
export interface CorridaDunning { estado: string; fin: string; error: string | null; resumen: Record<string, unknown> | null }

/** Las propuestas de recordatorio del dunning (agente `cobranza_saas`, tipo
 *  `recordatorio_cobranza`) de los TÍTULOS pedidos (los toques de las facturas
 *  que la pantalla va a mostrar: una pieza por (factura, hito)). Se consulta por
 *  título y no «las N más nuevas»: con cinco toques por factura, las facturas más
 *  viejas perdían su pieza y salían en rojo «sin propuesta» sin que fuera cierto.
 *  LANZA si la lectura falla: sin poder leer, la página dice que no pudo, no que
 *  no hay propuestas. */
export async function getPiezasDunningPlataforma(titulos: string[]): Promise<PiezaDunning[]> {
  const unicos = [...new Set(titulos)];
  const lotes: string[][] = [];
  for (let i = 0; i < unicos.length; i += 40) lotes.push(unicos.slice(i, i + 40));
  const filas: PiezaDunning[] = [];
  for (const lote of lotes) {
    const { data, error } = await acotada(supabaseAdmin()
      .from('cola_aprobacion')
      .select('titulo, estado, enviado_en, creado_en')
      .eq('agente', 'cobranza_saas')
      .eq('tipo', 'recordatorio_cobranza')
      .in('titulo', lote)
      .order('creado_en', { ascending: false })
      .order('id')
      .limit(1000), 'dunning.piezas');
    if (error) throw new Error(`getPiezasDunningPlataforma: ${error.message}`);
    for (const r of data ?? []) {
      filas.push({
        titulo: r.titulo as string,
        estado: r.estado as string,
        enviadoEn: (r.enviado_en as string | null) ?? null,
        creadoEn: r.creado_en as string,
      });
    }
  }
  // Más nueva primero: `armarEstadoDunning` se queda con la primera por título.
  return filas.sort((x, y) => (x.creadoEn < y.creadoEn ? 1 : x.creadoEn > y.creadoEn ? -1 : 0));
}

/** La última corrida registrada del agente de cobranza SaaS, o `null` si nunca
 *  corrió (que es un hecho distinto de «no se pudo leer», que lanza). */
export async function getUltimaCorridaDunningPlataforma(): Promise<CorridaDunning | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('agente_corrida')
    .select('estado, fin, error, resumen')
    .eq('agente', 'cobranza_saas')
    .order('fin', { ascending: false })
    .order('id')
    .limit(1), 'dunning.corrida');
  if (error) throw new Error(`getUltimaCorridaDunningPlataforma: ${error.message}`);
  const r = data?.[0];
  if (!r) return null;
  return {
    estado: r.estado as string,
    fin: r.fin as string,
    error: (r.error as string | null) ?? null,
    resumen: (r.resumen as Record<string, unknown> | null) ?? null,
  };
}

// ── señales del webhook de liquidaciones de entrada (alertas de la guardia; ver liquidacion_externa/alertas_webhook.ts) ──────────────────

/** Lo que `desglose-bitacora-api` y `muestra-tms` dejan en `sistema_origen` al recibir por el webhook de entrada. */
export const ORIGENES_WEBHOOK_ENTRADA = ['desglose-bitacora-api', 'tms-muestra-tms'] as const;
/** Marca que ponen los rechazos del webhook en `evento_seguridad.detalle.recurso`. */
export const RECURSO_WEBHOOK_LIQ = 'webhook_liquidaciones';
const RUTA_WEBHOOK_LIQ = '/api/v1/liquidaciones-externas/desgloses';
/** Hasta dónde mira atrás la última recepción por flota: una flota callada más de 30 días ya no es un incidente, es historia. */
const DIAS_RECEPCION_VIGENTE = 30;

export interface SenalesWebhookLiq {
  /** Última recepción por flota en los últimos 30 días. `[]` = nunca (o hace más de 30 días): no hay silencio que medir. */
  ultimaPorTenant: Array<{ tenantId: string; ultima: string }> | null;
  /** Rechazos del webhook en la ventana, por clase de status (suma `repeticiones`). */
  rechazos: { cincoxx: number; otros: number } | null;
  /** Llaves inválidas contra la ruta del webhook en la ventana. */
  llavesInvalidas: number | null;
}

/** Cada lectura falla POR VALOR (`null`), nunca lanza: la guardia dice «sin medir», jamás «todo bien». */
export async function leerSenalesWebhookLiq(ahoraMs: number, ventanaMs: number): Promise<SenalesWebhookLiq> {
  const db = supabaseAdmin();
  const desdeVentana = new Date(ahoraMs - ventanaMs).toISOString();
  // Declaración (no flecha genérica): el cargador mínimo de scripts/tms/verificar-local.mjs lee `async <T>(` como JSX.
  async function seguro<T>(f: () => PromiseLike<{ data: T | null; error: { message: string } | null }>, etiqueta: string): Promise<T | null> {
    try {
      const r = (await acotada(f() as never, etiqueta)) as unknown as { data: T | null; error: { message: string } | null };
      if (r.error) { logger.warn('liqext.senales_webhook_fallo', { etiqueta, err: r.error.message }); return null; }
      return r.data ?? [] as unknown as T;
    } catch (e) {
      logger.warn('liqext.senales_webhook_fallo', { etiqueta, err: e instanceof Error ? e.message : String(e) });
      return null;
    }
  }
  const [filas, rechazos, llaves] = await Promise.all([
    seguro<Array<{ tenant_id: string; created_at: string }>>(() => db.from('liquidacion_externa')
      .select('tenant_id, created_at').in('sistema_origen', [...ORIGENES_WEBHOOK_ENTRADA])
      .gte('created_at', new Date(ahoraMs - DIAS_RECEPCION_VIGENTE * 86_400_000).toISOString())
      .order('created_at', { ascending: false }).order('id').limit(1000), 'liqext.senal_recepciones'),
    seguro<Array<{ repeticiones: number | null; detalle: { status?: unknown } | null }>>(() => db.from('evento_seguridad')
      .select('repeticiones, detalle').eq('origen', 'api_v1').eq('tipo', 'otro')
      .eq('detalle->>recurso', RECURSO_WEBHOOK_LIQ).gte('creado_en', desdeVentana).order('creado_en', { ascending: false }).order('id').limit(1000), 'liqext.senal_rechazos'),
    seguro<Array<{ repeticiones: number | null }>>(() => db.from('evento_seguridad')
      .select('repeticiones').eq('origen', 'api_v1').eq('tipo', 'llave_invalida')
      .eq('detalle->>ruta', RUTA_WEBHOOK_LIQ).gte('creado_en', desdeVentana).order('creado_en', { ascending: false }).order('id').limit(1000), 'liqext.senal_llaves'),
  ]);
  let ultimaPorTenant: SenalesWebhookLiq['ultimaPorTenant'] = null;
  if (filas) {
    const porTenant = new Map<string, string>();
    for (const f of filas) if (!porTenant.has(f.tenant_id)) porTenant.set(f.tenant_id, f.created_at); // vienen de la más nueva a la más vieja
    ultimaPorTenant = [...porTenant].map(([tenantId, ultima]) => ({ tenantId, ultima }));
  }
  const suma = (n: number | null | undefined) => (typeof n === 'number' && n > 0 ? n : 1);
  return {
    ultimaPorTenant,
    rechazos: rechazos
      ? rechazos.reduce((a, r) => {
        const st = Number(r.detalle?.status);
        if (st >= 500) a.cincoxx += suma(r.repeticiones); else a.otros += suma(r.repeticiones);
        return a;
      }, { cincoxx: 0, otros: 0 })
      : null,
    llavesInvalidas: llaves ? llaves.reduce((a, r) => a + suma(r.repeticiones), 0) : null,
  };
}

/** Los ids de las cuentas de demostración (por nombre, ver `saas/cuenta_demo`). Lanza si no se pueden leer. */
export async function idsDeCuentasDemo(): Promise<Set<string>> {
  // orden-no-importa: se usa como conjunto; las cuentas demo son un puñado.
  const { data, error } = await acotada(supabaseAdmin().from('tenant').select('id').ilike('nombre', PATRON_LIKE_CUENTA_DEMO).limit(1000), 'repo.cuentas_demo');
  if (error) throw new Error(`idsDeCuentasDemo: ${error.message}`);
  return new Set((data ?? []).map((f) => String((f as { id: unknown }).id)));
}

/**
 * C14 (re-auditoría 1-dic-2026): la fecha más reciente de `columna` en `tabla` para la flota (el último insumo de un agente).
 * `null` = la flota no tiene ninguna fila; `undefined` = no se pudo leer. Acotada y con `tenant_id`.
 */
export async function ultimaFechaDeFlota(
  tenantId: string, tabla: string, columna: string, filtro?: { columna: string; valor: string },
): Promise<string | null | undefined> {
  let q = supabaseAdmin().from(tabla).select(columna).eq('tenant_id', tenantId).not(columna, 'is', null);
  if (filtro) q = q.eq(filtro.columna, filtro.valor);
  // orden-no-importa: se lee solo la fecha MÁS reciente; un empate en esa fecha da la misma fecha, sin importar la fila.
  const { data, error } = await acotada(q.order(columna, { ascending: false }).limit(1), `repo.ultima_fecha.${tabla}`);
  if (error) return undefined;
  const fila = ((data ?? []) as unknown as Array<Record<string, unknown>>)[0];
  return fila ? String(fila[columna]) : null;
}
