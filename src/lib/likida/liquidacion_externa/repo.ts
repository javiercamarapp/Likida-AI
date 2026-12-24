// ═══════════════════════════════════════════════════════════════════════════
// LIQUIDACIÓN EXTERNA — acceso a datos (tablas de la 0370).
//
// Reglas que aplican a TODO este archivo (las de `CLAUDE.md`):
//   · service_role salta RLS, así que CADA consulta lleva `.eq('tenant_id')`;
//   · supabase-js reporta errores POR VALOR: se revisa `error` siempre y se
//     LANZA. «No pude leer» jamás se vuelve «no hay nada» (por eso `exigir`);
//   · una escritura condicional (`estado` en el WHERE) es el candado: dos
//     invocaciones concurrentes no pueden pisarse el estado.
// ═══════════════════════════════════════════════════════════════════════════

import { hoyMx } from '@/lib/formato';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { exigir, traerTodo } from '../pg';
import { OperadorAmbiguo, OperadorDeBaja, datoInvalido } from '../errores';
import { destinatarioWhatsApp } from '@/lib/meta/client';
import { grupoDe, type FilaAnalisis } from './analisis';
import { validarFormato, type FormatoFlota } from './formato_flota';
import { PATRON_FOLIO } from '../orquestador/escalamiento';
import { ESTADOS, type EstadoLiquidacionExterna, type ConceptoExterno, type LiquidacionExternaNormalizada, type MonedaExterna } from './esquema';

export { ESTADOS };
export type { EstadoLiquidacionExterna };
export type ViaEntrega = 'sesion' | 'plantilla';
export type TipoAcuse = 'recibida' | 'no_coincide';

export type TipoEvento =
  | 'recibida' | 'encolada' | 'enviada' | 'fallback_plantilla' | 'fallida'
  | 'reintento_manual' | 'acuse_recibida' | 'acuse_no_coincide' | 'acuse_confirmado' | 'aviso_oficina';

export interface LiquidacionExterna {
  id: string;
  tenantId: string;
  claveExterna: string;
  huella: string;
  sistemaOrigen: string | null;
  operadorId: string;
  operadorNombre: string | null;
  operadorTelefono: string | null;
  foliosViaje: string[];
  viajeIds: string[];
  periodoDesde: string;
  periodoHasta: string;
  conceptos: ConceptoExterno[];
  total: number;
  moneda: MonedaExterna;
  pdfRuta: string | null;
  pdfOrigen: 'adjunto' | 'generado';
  estado: EstadoLiquidacionExterna;
  via: ViaEntrega | null;
  generacion: number;
  intentos: number;
  proximoIntentoEn: string;
  ultimoError: string | null;
  wamid: string | null;
  enviadaEn: string | null;
  acuseTipo: TipoAcuse | null;
  acuseEn: string | null;
  /** Cuándo el sistema del cliente confirmó que ya leyó el acuse (0561). */
  acuseConfirmadoEn: string | null;
  creadaEn: string;
  /** 1040: una corrección tomó su lugar o una persona la canceló. Ausente o `null` = cuenta en totales. */
  fueraDeTotales?: FueraDeTotales | null;
  canceladaEn?: string | null;
}
export type FueraDeTotales = 'reemplazada' | 'cancelada';

export const COLUMNAS =
  'id, tenant_id, clave_externa, huella, sistema_origen, operador_id, folios_viaje, viaje_ids, '
  + 'periodo_desde, periodo_hasta, conceptos, total, moneda, pdf_ruta, pdf_origen, estado, via, '
  + 'generacion, intentos, proximo_intento_en, ultimo_error, wamid, enviada_en, acuse_tipo, acuse_en, acuse_confirmado_en, '
  + 'created_at, fuera_de_totales, cancelada_en, operador:operador_id(nombre, telefono)';

export type Fila = Record<string, unknown> & { operador?: { nombre?: string | null; telefono?: string | null } | null };

export function aLiquidacionExterna(r: Fila): LiquidacionExterna {
  const conceptos = Array.isArray(r.conceptos) ? (r.conceptos as ConceptoExterno[]) : [];
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    claveExterna: String(r.clave_externa),
    huella: String(r.huella),
    sistemaOrigen: (r.sistema_origen as string | null) ?? null,
    operadorId: String(r.operador_id),
    operadorNombre: r.operador?.nombre ?? null,
    operadorTelefono: r.operador?.telefono ?? null,
    foliosViaje: Array.isArray(r.folios_viaje) ? (r.folios_viaje as string[]) : [],
    viajeIds: Array.isArray(r.viaje_ids) ? (r.viaje_ids as string[]) : [],
    periodoDesde: String(r.periodo_desde),
    periodoHasta: String(r.periodo_hasta),
    conceptos,
    total: Number(r.total),
    moneda: r.moneda as MonedaExterna,
    pdfRuta: (r.pdf_ruta as string | null) ?? null,
    pdfOrigen: r.pdf_origen as 'adjunto' | 'generado',
    estado: r.estado as EstadoLiquidacionExterna,
    via: (r.via as ViaEntrega | null) ?? null,
    generacion: Number(r.generacion),
    intentos: Number(r.intentos),
    proximoIntentoEn: String(r.proximo_intento_en),
    ultimoError: (r.ultimo_error as string | null) ?? null,
    wamid: (r.wamid as string | null) ?? null,
    enviadaEn: (r.enviada_en as string | null) ?? null,
    acuseTipo: (r.acuse_tipo as TipoAcuse | null) ?? null,
    acuseEn: (r.acuse_en as string | null) ?? null,
    acuseConfirmadoEn: (r.acuse_confirmado_en as string | null) ?? null,
    creadaEn: String(r.created_at),
    fueraDeTotales: (r.fuera_de_totales as FueraDeTotales | null | undefined) ?? null,
    canceladaEn: (r.cancelada_en as string | null | undefined) ?? null,
  };
}

// ── Storage, outbox y datos de la flota ─────────────────────────────────────
// Viven aquí —y no en un módulo cada uno— porque este es el ÚNICO archivo del
// módulo con acceso directo a Supabase: el guardia de la frontera de datos
// (`frontera_datos_guardiana.test.ts`) cuenta archivos, y la regla es juntar el
// acceso, no repartirlo.

const BUCKET = 'liquidaciones';

export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function subirArchivoExterno(ruta: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const res = await acotada(supabaseAdmin().storage.from(BUCKET)
    .upload(ruta, Buffer.from(bytes), { contentType, upsert: true, cacheControl: '0' }), 'liqext.subir'); // C32 (R09-02): se reescribe en la misma ruta; sin el max-age=3600 por omisión.
  if (res.error) throw new Error(`liquidacion_externa subir ${contentType === TIPO_XLSX ? 'Excel' : 'PDF'}: ${res.error.message}`);
}

export const subirPdfExterno = (ruta: string, bytes: Uint8Array): Promise<void> => subirArchivoExterno(ruta, bytes, 'application/pdf');

/** Firma la ruta. Lanza si no puede: una URL ausente NO se reemplaza por nada,
 *  porque un mensaje sin documento diría «el detalle va en el PDF» sin PDF. */
export async function firmarPdfExterno(ruta: string, ttlSegundos: number, descarga?: string): Promise<string> {
  const res = await acotada(supabaseAdmin().storage.from(BUCKET)
    .createSignedUrl(ruta, ttlSegundos, descarga ? { download: descarga } : undefined), 'liqext.firmar');
  if (res.error || !res.data?.signedUrl) {
    throw new Error(`liquidacion_externa firmar PDF: ${res.error?.message ?? 'sin URL'}`);
  }
  return res.data.signedUrl;
}

/** El logo de la flota para sus correos vive por CONVENCIÓN en `<tenant>/marca/logo-cliente.png` (bucket privado, sin migración). */
export const rutaLogoCliente = (tenantId: string): string => `${tenantId}/marca/logo-cliente.png`;
const TOPE_LOGO_BYTES = 300 * 1024;

/**
 * Lee el logo de la flota. `null` si no existe, pesa de más o no es PNG/JPEG: el correo sale igual, solo con el logo de Likida.
 * Jamás lanza: una marca no puede impedir que llegue un desglose de pago.
 */
export async function leerLogoCliente(tenantId: string): Promise<{ base64: string; contentType: string; nombre: string } | null> {
  try {
    // Reusa la firma ya existente (misma frontera de datos): sin objeto, la descarga da 404 y el resultado es `null`.
    const url = await firmarPdfExterno(rutaLogoCliente(tenantId), 60);
    const r = await fetch(url, { signal: AbortSignal.timeout(5_000) });
    if (!r.ok) return null;
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length === 0 || bytes.length > TOPE_LOGO_BYTES) return null;
    const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const jpg = bytes[0] === 0xff && bytes[1] === 0xd8;
    if (!png && !jpg) return null;
    let binario = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { base64: btoa(binario), contentType: png ? 'image/png' : 'image/jpeg', nombre: png ? 'cliente.png' : 'cliente.jpg' };
  } catch {
    return null;
  }
}

/** La razón social de la flota, para el encabezado del PDF que Likida genera.
 *  Un nombre NUNCA se inventa: si no se pudo leer (o no está capturado),
 *  `null`, y el PDF lleva «Likida». */
export async function leerRazonSocial(tenantId: string): Promise<string | null> {
  const res = await acotada(supabaseAdmin().from('tenant')
    .select('razon_social').eq('id', tenantId).maybeSingle(), 'liqext.razon');
  if (res.error) return null;
  return (res.data as { razon_social?: string | null } | null)?.razon_social?.trim() || null;
}

// ── el formato de la flota (0564) ───────────────────────────────────────────

export interface ConfigFormatoFlota {
  formato: FormatoFlota;
  nombreMuestra: string | null;
  /** E.164 sin «+»: quién recibe COPIA de cada liquidación entregada. */
  copiaTelefonos: string[];
  /** E.164 sin «+»: quién es AVISADO cuando un chofer responde «No coincide». */
  discrepanciaTelefonos: string[];
}

/** La tabla de la 0564 todavía no existe en esta base (el código corre sin migrar). */
const tablaAusente = (e: { code?: string; message?: string }): boolean =>
  e.code === '42P01' || e.code === 'PGRST205' || /does not exist|schema cache/i.test(e.message ?? '');

/**
 * El formato de la flota, o `null` si no tiene (o la base aún no trae la 0564):
 * entonces todo sigue como siempre (PDF genérico, sin copia). Un error de LECTURA
 * distinto LANZA: caer en silencio al formato genérico entregaría un documento con
 * otro aspecto y sin copia al jefe, y nadie lo sabría. Una plantilla guardada que ya
 * no valida se grita y se trata como ausente (no tumba la recepción de todas las
 * liquidaciones de la flota).
 */
export async function leerFormatoFlota(tenantId: string): Promise<ConfigFormatoFlota | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_formato_flota')
    .select('formato, nombre_muestra, copia_telefonos, discrepancia_telefonos')
    .eq('tenant_id', tenantId).maybeSingle(), 'liqext.formato_leer');
  if (res.error) {
    if (tablaAusente(res.error)) return null;
    throw new Error(`liquidacion_formato_flota leer: ${res.error.message}`);
  }
  const f = res.data as { formato: unknown; nombre_muestra: string | null; copia_telefonos: string[] | null; discrepancia_telefonos: string[] | null } | null;
  // Fila SOLO de teléfonos (0645, formato nulo): no hay formato; los teléfonos salen por `leerTelefonosFlota`.
  if (!f || f.formato === null) return null;
  try {
    return {
      formato: validarFormato(f.formato),
      nombreMuestra: f.nombre_muestra,
      copiaTelefonos: f.copia_telefonos ?? [],
      discrepanciaTelefonos: f.discrepancia_telefonos ?? [],
    };
  } catch (e) {
    logger.error('liqext.formato_invalido', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

export interface TelefonosFlota {
  /** E.164 sin «+»: quién recibe COPIA de cada liquidación entregada. */
  copia: string[];
  /** E.164 sin «+»: quién es AVISADO cuando un chofer responde «No coincide». */
  discrepancia: string[];
}

/**
 * Los teléfonos de la copia y del aviso de discrepancia, CON O SIN formato de Excel (la fila puede traer solo teléfonos,
 * 0645). `null` = la flota no ha designado a nadie (o la base aún no trae la 0564). Un error de lectura distinto LANZA: caer
 * en «nadie designado» mandaría el aviso a quien ve dinero en vez de a la persona responsable.
 */
export async function leerTelefonosFlota(tenantId: string): Promise<TelefonosFlota | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_formato_flota')
    .select('copia_telefonos, discrepancia_telefonos').eq('tenant_id', tenantId).maybeSingle(), 'liqext.telefonos_leer');
  if (res.error) {
    if (tablaAusente(res.error)) return null;
    throw new Error(`liquidacion_formato_flota leer teléfonos: ${res.error.message}`);
  }
  const f = res.data as { copia_telefonos: string[] | null; discrepancia_telefonos: string[] | null } | null;
  return f ? { copia: f.copia_telefonos ?? [], discrepancia: f.discrepancia_telefonos ?? [] } : null;
}

/**
 * A37-S14-10: la versión de la fila (`actualizado_en`) que una pantalla lee ANTES de editar, para que el guardado detecte que otra
 * persona cambió el formato o los teléfonos entretanto. `null` = no hay fila (o la base aún no trae la 0564). Un error de lectura LANZA.
 */
export async function leerVersionFormato(tenantId: string): Promise<string | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_formato_flota')
    .select('actualizado_en').eq('tenant_id', tenantId).maybeSingle(), 'liqext.formato_version');
  if (res.error) {
    if (tablaAusente(res.error)) return null;
    throw new Error(`liquidacion_formato_flota leer versión: ${res.error.message}`);
  }
  const v = (res.data as { actualizado_en: string | null } | null)?.actualizado_en;
  return typeof v === 'string' ? v : null;
}

/**
 * Guarda el formato (y los teléfonos que lo acompañan). `version` es lo que devolvió `leerVersionFormato` antes de editar:
 * con ella el guardado es CONDICIONAL (la fila sigue en esa versión; `null` = seguía sin existir) y, si otra persona la cambió
 * entre la lectura y el guardado, lanza `DatoInvalido` sin escribir. Sin `version` (`undefined`) se comporta como siempre.
 */
export async function guardarFormatoFlota(tenantId: string, c: ConfigFormatoFlota, por: string, version?: string | null): Promise<void> {
  const fila = {
    formato: c.formato, nombre_muestra: c.nombreMuestra,
    copia_telefonos: c.copiaTelefonos, discrepancia_telefonos: c.discrepanciaTelefonos,
    actualizado_en: new Date().toISOString(), actualizado_por: por.slice(0, 120),
  };
  if (version === undefined) {
    const res = await acotada(supabaseAdmin().from('liquidacion_formato_flota').upsert({ tenant_id: tenantId, ...fila }, { onConflict: 'tenant_id' }), 'liqext.formato_guardar');
    if (res.error) throw new Error(`liquidacion_formato_flota guardar: ${res.error.message}`);
    return;
  }
  if (version === null) {
    const ins = await acotada(supabaseAdmin().from('liquidacion_formato_flota').insert({ tenant_id: tenantId, ...fila }), 'liqext.formato_crear');
    if (ins.error) {
      if (ins.error.code === '23505') throw datoInvalido('liq_externa.conflicto_formato');
      throw new Error(`liquidacion_formato_flota guardar: ${ins.error.message}`);
    }
    return;
  }
  const upd = await acotada(supabaseAdmin().from('liquidacion_formato_flota').update(fila)
    .eq('tenant_id', tenantId).eq('actualizado_en', version).select('tenant_id'), 'liqext.formato_guardar');
  if (upd.error) throw new Error(`liquidacion_formato_flota guardar: ${upd.error.message}`);
  if ((upd.data ?? []).length === 0) throw datoInvalido('liq_externa.conflicto_formato');
}

/**
 * Guarda SOLO los teléfonos de la copia y del aviso de discrepancia, sin tocar el formato (flotas con el PDF genérico). Si la fila
 * ya existe actualiza únicamente los teléfonos; si no, la crea con formato nulo, que pide la 0645 — sin ella lo dice en palabras.
 */
export async function guardarTelefonosFlota(tenantId: string, t: TelefonosFlota, por: string): Promise<void> {
  const cambios = { copia_telefonos: t.copia, discrepancia_telefonos: t.discrepancia, actualizado_en: new Date().toISOString(), actualizado_por: por.slice(0, 120) };
  const upd = await acotada(supabaseAdmin().from('liquidacion_formato_flota').update(cambios).eq('tenant_id', tenantId).select('tenant_id'), 'liqext.telefonos_guardar');
  if (upd.error) throw new Error(`liquidacion_formato_flota guardar teléfonos: ${upd.error.message}`);
  if ((upd.data ?? []).length > 0 || (t.copia.length === 0 && t.discrepancia.length === 0)) return;
  const ins = await acotada(supabaseAdmin().from('liquidacion_formato_flota').insert({ tenant_id: tenantId, formato: null, nombre_muestra: null, ...cambios }), 'liqext.telefonos_crear');
  if (ins.error) {
    if (ins.error.code === '23502') {
      throw datoInvalido('repo.para_guardar_los_telefonos_sin');
    }
    throw new Error(`liquidacion_formato_flota crear teléfonos: ${ins.error.message}`);
  }
}

/**
 * Quita el FORMATO de la flota. Si la fila trae teléfonos (copia al jefe, aviso de discrepancia) se CONSERVAN: solo se vacía el formato
 * (0645). Contra una base sin la 0645, o sin teléfonos, se borra la fila entera como siempre.
 */
export async function borrarFormatoFlota(tenantId: string): Promise<void> {
  const tel = await leerTelefonosFlota(tenantId);
  if (tel && (tel.copia.length > 0 || tel.discrepancia.length > 0)) {
    const upd = await acotada(supabaseAdmin().from('liquidacion_formato_flota')
      .update({ formato: null, nombre_muestra: null, actualizado_en: new Date().toISOString() }).eq('tenant_id', tenantId), 'liqext.formato_vaciar');
    if (!upd.error) return;
    if (upd.error.code !== '23502') throw new Error(`liquidacion_formato_flota vaciar: ${upd.error.message}`);
    // Sin la 0645 la columna es NOT NULL: no hay dónde dejar solo los teléfonos, y se borra la fila como antes.
  }
  const res = await acotada(supabaseAdmin().from('liquidacion_formato_flota').delete().eq('tenant_id', tenantId), 'liqext.formato_borrar');
  if (res.error) throw new Error(`liquidacion_formato_flota borrar: ${res.error.message}`);
}

export interface FilaOutbox {
  dedupe_key: string;
  estado: 'pending' | 'sending' | 'sent' | 'dead';
  provider_message_id: string | null;
  ultimo_error: string | null;
}

/** El estado de los mensajes que ESTA liquidación tiene en la cola de WhatsApp.
 *  `wa_outbox` no tiene tenant_id: se lee por llaves de deduplicación que
 *  contienen el id de la liquidación, y quien llama ya validó el tenant de esa
 *  liquidación antes de armarlas. LANZA ante error: no se decide a ciegas entre
 *  encolar y no encolar. */
export async function leerFilasOutbox(llaves: string[]): Promise<Map<string, FilaOutbox>> {
  const res = await acotada(supabaseAdmin().from('wa_outbox')
    .select('dedupe_key, estado, provider_message_id, ultimo_error').in('dedupe_key', llaves), 'liqext.outbox');
  const filas = (exigir(res, 'liqext.outbox') ?? []) as FilaOutbox[];
  return new Map(filas.map((f) => [f.dedupe_key, f]));
}

// ── operador ────────────────────────────────────────────────────────────────

export interface OperadorDestino { id: string; nombre: string; telefono: string; activo: boolean }

/**
 * Resuelve al chofer DENTRO de la flota. Si el cuerpo trae más de una forma de
 * identificarlo (`id` y `telefono`, por ejemplo) TODAS tienen que apuntar al
 * mismo chofer: dos formas que discrepan son un dato que el cliente tiene mal,
 * y entregar la liquidación a uno de los dos adivinando sería mandarle el pago
 * a la persona equivocada.
 */
export async function resolverOperadorDestino(
  tenantId: string,
  ref: LiquidacionExternaNormalizada['operador'],
): Promise<OperadorDestino> {
  const noEncontrado = () => datoInvalido('repo.no_encontre_a_ese_operador');
  const lecturas: Array<Promise<OperadorDestino[]>> = [];
  const leer = async (columna: 'id' | 'telefono' | 'numero_empleado', valor: string): Promise<OperadorDestino[]> => {
    const res = await acotada(supabaseAdmin().from('operador')
      .select('id, nombre, telefono, activo')
      .eq('tenant_id', tenantId).eq(columna, valor).order('id').limit(5), 'liqext.operador');
    const filas = (exigir(res, 'liqext.operador') ?? []) as Array<{ id: string; nombre: string; telefono: string; activo: boolean }>;
    return filas.map((f) => ({ id: String(f.id), nombre: String(f.nombre), telefono: String(f.telefono), activo: f.activo === true }));
  };
  if (ref.id) lecturas.push(leer('id', ref.id));
  if (ref.numeroEmpleado) lecturas.push(leer('numero_empleado', ref.numeroEmpleado));
  if (ref.telefono) {
    // El teléfono se guarda con las variantes de México (52…/521…): se busca
    // por las dos formas, igual que `resolveOperador`.
    const base = destinatarioWhatsApp(ref.telefono);
    const mx = /^52(\d{10})$/.exec(base);
    const variantes = mx ? [base, `521${mx[1]}`, `+${base}`, mx[1]] : [base];
    lecturas.push((async () => {
      const res = await acotada(supabaseAdmin().from('operador')
        .select('id, nombre, telefono, activo')
        .eq('tenant_id', tenantId).in('telefono', variantes).order('id').limit(5), 'liqext.operador_tel');
      let filas = (exigir(res, 'liqext.operador_tel') ?? []) as Array<{ id: string; nombre: string; telefono: string; activo: boolean }>;
      if (filas.length === 0) {
        // Un alta cuyo número sigue por confirmar (1049) es de esta flota: la liquidación se recibe, y no sale por WhatsApp hasta que confirme.
        const espera = await acotada(supabaseAdmin().from('operador').select('id, nombre, telefono, activo')
          .eq('tenant_id', tenantId).eq('telefono_pendiente', base).is('telefono_rechazado_en', null).order('id').limit(5), 'liqext.operador_tel_pendiente');
        filas = (exigir(espera, 'liqext.operador_tel_pendiente') ?? []) as typeof filas;
      }
      return filas.map((f) => ({ id: String(f.id), nombre: String(f.nombre), telefono: String(f.telefono), activo: f.activo === true }));
    })());
  }

  const resultados = await Promise.all(lecturas);
  const conjuntos = resultados.map((r) => new Set(r.map((o) => o.id)));
  if (conjuntos.some((c) => c.size === 0)) throw noEncontrado();
  // Intersección: el chofer que cumple TODAS las formas mandadas.
  const comunes = [...conjuntos[0]].filter((id) => conjuntos.every((c) => c.has(id)));
  if (comunes.length === 0) {
    throw new OperadorAmbiguo('Los datos del operador no coinciden entre sí: `id`, `telefono` y `numeroEmpleado` apuntan a choferes distintos. No se entrega la liquidación a quien no se sabe.');
  }
  if (comunes.length > 1) {
    throw new OperadorAmbiguo('Esos datos identifican a más de un operador de tu flota. Usa `operador.id`, que es único.');
  }
  const operador = resultados.flat().find((o) => o.id === comunes[0]);
  if (!operador) throw noEncontrado();
  if (!operador.activo) {
    throw new OperadorDeBaja('Ese operador está dado de baja: no se le entrega una liquidación por WhatsApp. Reactívalo en Likida o corrige el operador.');
  }
  return operador;
}

/**
 * Alta de un operador que llegó en una bitácora y no estaba en el padrón (18-nov-2026): activo, sin WhatsApp (marcador `sin-tel:`, 0932) y sin
 * correo. Devuelve la fila, o `null` si el insert falló (típico: el número de empleado ya lo tiene otro por una carrera).
 */
export async function insertarOperadorDesdeBitacora(tenantId: string, nombre: string, numeroEmpleado: string): Promise<OperadorDestino | null> {
  const { nuevoMarcadorSinTelefono } = await import('@/lib/likida/operador_sin_telefono');
  const res = await acotada(supabaseAdmin().from('operador')
    .insert({ tenant_id: tenantId, nombre, telefono: nuevoMarcadorSinTelefono(), numero_empleado: numeroEmpleado })
    .select('id, nombre, telefono, activo').maybeSingle(), 'liqext.operador_alta');
  if (res.error || !res.data) return null;
  const f = res.data as { id: string; nombre: string; telefono: string; activo: boolean };
  return { id: String(f.id), nombre: String(f.nombre), telefono: String(f.telefono), activo: f.activo === true };
}

/**
 * Padrón de la flota para resolver al operador por NOMBRE (contrato «muestra-tms», SUPUESTO hasta la especificación oficial).
 * Trae a TODOS los operadores del tenant (activos y de baja) para que una homonimia con alguien de baja también se vea:
 * resolver «único» sobre un padrón recortado sería adivinar. Lectura completa y demostrada (`traerTodo`) o lanza. Solo nombre y
 * número de empleado; nada de teléfonos ni correos. Quien aún no tiene número viaja con `''` (cuenta para la homonimia).
 */
export async function leerPadronOperadores(tenantId: string): Promise<Array<{ numeroEmpleado: string; nombre: string }>> {
  const filas = await traerTodo<{ numero_empleado: string | null; nombre: string | null }>(
    (a, b) => acotada(supabaseAdmin().from('operador').select('numero_empleado, nombre', { count: 'exact' })
      .eq('tenant_id', tenantId).order('id').range(a, b), 'liqext.padron_operadores') as never,
    'liqext.padron_operadores');
  return filas.flatMap((f) => (typeof f.nombre === 'string' && f.nombre.trim() !== ''
    ? [{ numeroEmpleado: typeof f.numero_empleado === 'string' ? f.numero_empleado.trim() : '', nombre: f.nombre }] : []));
}

const aOperadorConCorreo = (r: Fila) => ({ id: String(r.id), numeroEmpleado: String(r.numero_empleado ?? ''), correo: (r.correo as string | null) ?? null, rebotado: r.correo_rebotado_en != null });

/** Operadores de la flota por número de empleado o por correo (para guardar el correo que manda la fuente). Lanza si no se pudo leer. */
export async function leerOperadoresConCorreo(tenantId: string, por: 'numero_empleado' | 'correo', valores: string[]) {
  if (valores.length === 0) return [];
  const res = await acotada(supabaseAdmin().from('operador').select('id, numero_empleado, correo, correo_rebotado_en')
    .eq('tenant_id', tenantId).in(por, valores).order('id').limit(500), 'liqcorreo.operadores_correo');
  return ((exigir(res, 'liqcorreo.operadores_correo') ?? []) as unknown as Fila[]).map(aOperadorConCorreo);
}

/** De esos correos, los que ya rebotaron en alguna entrega de la flota. */
export async function correosRebotados(tenantId: string, correos: string[]): Promise<string[]> {
  if (correos.length === 0) return [];
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').select('correo')
    .eq('tenant_id', tenantId).in('correo', correos).not('rebotada_en', 'is', null).order('id').limit(500), 'liqcorreo.correos_rebotados');
  return ((exigir(res, 'liqcorreo.correos_rebotados') ?? []) as unknown as Fila[]).map((r) => String(r.correo));
}

/** Los viajes de Likida que coinciden con los folios del cliente. Vacío no es
 *  error: el viaje puede vivir solo en su TMS. */
export async function resolverViajeIds(tenantId: string, folios: string[]): Promise<string[]> {
  if (folios.length === 0) return [];
  const res = await acotada(supabaseAdmin().from('viaje')
    .select('id').eq('tenant_id', tenantId).in('folio', folios).order('id').limit(200), 'liqext.viajes');
  return ((exigir(res, 'liqext.viajes') ?? []) as Array<{ id: string }>).map((v) => String(v.id));
}

// ── lectura ─────────────────────────────────────────────────────────────────

export async function buscarPorClave(tenantId: string, claveExterna: string): Promise<LiquidacionExterna | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select(COLUMNAS).eq('tenant_id', tenantId).eq('clave_externa', claveExterna).maybeSingle(), 'liqext.buscar');
  const fila = exigir(res, 'liqext.buscar') as unknown as Fila | null;
  return fila ? aLiquidacionExterna(fila) : null;
}

export async function leerPorId(tenantId: string, id: string): Promise<LiquidacionExterna | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select(COLUMNAS).eq('tenant_id', tenantId).eq('id', id).maybeSingle(), 'liqext.leer');
  const fila = exigir(res, 'liqext.leer') as unknown as Fila | null;
  return fila ? aLiquidacionExterna(fila) : null;
}

/** `<base>-R<n>` → `<base>`: la clave con la que nació la bitácora. */
export const claveBase = (clave: string): string => clave.replace(/-R\d+$/, '');
const numeroDeVersion = (clave: string): number => Number(/-R(\d+)$/.exec(clave)?.[1] ?? 0);

/** La bitácora y sus correcciones, de la original a la más nueva. */
export async function versionesDe(tenantId: string, clave: string): Promise<LiquidacionExterna[]> {
  const base = claveBase(clave);
  const claves = [base, ...Array.from({ length: 20 }, (_, i) => `${base}-R${i + 1}`)];
  const res = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select(COLUMNAS).eq('tenant_id', tenantId).in('clave_externa', claves), 'liqext.versiones');
  const filas = (exigir(res, 'liqext.versiones') ?? []) as unknown as Fila[];
  return filas.map(aLiquidacionExterna).sort((a, b) => numeroDeVersion(a.claveExterna) - numeroDeVersion(b.claveExterna));
}

export type ResultadoCancelacion = { resultado: 'cancelada' | 'ya_cancelada' | 'reemplazada' | 'no_encontrada'; omitidas: number; salieron: number; enCurso: number };

/** Cancela en UNA transacción (RPC 1040): la saca de totales, omite lo pendiente, cierra excepciones y deja quién, cuándo y por qué. */
export async function cancelarLiquidacionExterna(tenantId: string, id: string, actor: string, motivo: string, ahora: Date): Promise<ResultadoCancelacion> {
  const res = await acotada(supabaseAdmin().rpc('cancelar_liquidacion_externa', {
    p_tenant: tenantId, p_liquidacion: id, p_actor: actor, p_motivo: motivo, p_ahora: ahora.toISOString(),
  }), 'liqext.cancelar');
  const d = exigir(res, 'liqext.cancelar') as unknown as Record<string, unknown> | null;
  const r = String(d?.resultado ?? '');
  if (!['cancelada', 'ya_cancelada', 'reemplazada', 'no_encontrada'].includes(r)) throw new Error('liqext.cancelar: respuesta inesperada de la base');
  return { resultado: r as ResultadoCancelacion['resultado'], omitidas: Number(d?.omitidas ?? 0), salieron: Number(d?.salieron ?? 0), enCurso: Number(d?.enCurso ?? 0) };
}

/** Las canceladas desde `desde`, de la más antigua a la más nueva (el aviso a quien ya la recibió). */
export async function leerCanceladasDesde(tenantId: string, desde: string): Promise<LiquidacionExterna[]> {
  const res = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select(COLUMNAS).eq('tenant_id', tenantId).eq('fuera_de_totales', 'cancelada').gte('cancelada_en', desde).order('cancelada_en').order('id').limit(200), 'liqext.canceladas');
  return ((exigir(res, 'liqext.canceladas') ?? []) as unknown as Fila[]).map(aLiquidacionExterna);
}

export interface FiltroListado {
  estado?: EstadoLiquidacionExterna;
  /** Lo que apretó el chofer. Filtra por `acuse_tipo` (y por sí solo ya implica
   *  `estado = acusada`: un acuse solo existe en una acusada). */
  acuseTipo?: TipoAcuse;
  operadorId?: string;
  claveExterna?: string;
  /** Día de México, inclusivo. Filtra por `created_at`. */
  desde?: string;
  hasta?: string;
  /** 1040: solo lo que cuenta en totales (sin reemplazadas ni canceladas). El listado de pantalla y API las sigue mostrando. */
  soloVigentes?: boolean;
}

export interface Cursor { creadoEn: string; id: string }

/**
 * Una página de liquidaciones, del tenant, de la más nueva a la más vieja, con
 * cursor keyset `(created_at, id)` — el mismo que `/v1/viajes`: una fila nueva
 * a media paginación no desplaza a nadie. Pide UNA de más para saber `hayMas`.
 */
export async function listarLiquidacionesExternas(
  tenantId: string, filtro: FiltroListado, limite: number, despues: Cursor | null, conConteo: boolean,
): Promise<{ filas: LiquidacionExterna[]; hayMas: boolean; total: number | null }> {
  let q = supabaseAdmin().from('liquidacion_externa')
    .select(COLUMNAS, conConteo ? { count: 'exact' } : {})
    .eq('tenant_id', tenantId);
  if (filtro.soloVigentes) q = q.is('fuera_de_totales', null);
  if (filtro.estado) q = q.eq('estado', filtro.estado);
  if (filtro.acuseTipo) q = q.eq('acuse_tipo', filtro.acuseTipo);
  if (filtro.operadorId) q = q.eq('operador_id', filtro.operadorId);
  if (filtro.claveExterna) q = q.eq('clave_externa', filtro.claveExterna);
  if (filtro.desde) q = q.gte('created_at', `${filtro.desde}T00:00:00-06:00`);
  if (filtro.hasta) {
    const sig = new Date(`${filtro.hasta}T00:00:00Z`);
    sig.setUTCDate(sig.getUTCDate() + 1);
    q = q.lt('created_at', `${sig.toISOString().slice(0, 10)}T00:00:00-06:00`);
  }
  if (despues) {
    q = q.or(`created_at.lt.${despues.creadoEn},and(created_at.eq.${despues.creadoEn},id.lt.${despues.id})`);
  }
  q = q.order('created_at', { ascending: false }).order('id', { ascending: false }).range(0, limite);
  const res = await acotada(q, 'liqext.listar');
  const filas = ((exigir(res, 'liqext.listar') ?? []) as unknown as Fila[]);
  return {
    filas: filas.slice(0, limite).map(aLiquidacionExterna),
    hayMas: filas.length > limite,
    total: typeof res.count === 'number' ? res.count : null,
  };
}

/** Cuántas hay por estado — para las fichas del tablero. Un conteo EXACTO por
 *  estado (no el largo de una página): `null` en un estado = no se pudo contar. */
export async function contarPorEstado(tenantId: string): Promise<Record<EstadoLiquidacionExterna, number | null>> {
  const salida = {} as Record<EstadoLiquidacionExterna, number | null>;
  await Promise.all(ESTADOS.map(async (estado) => {
    const res = await acotada(supabaseAdmin().from('liquidacion_externa')
      .select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).eq('estado', estado).is('fuera_de_totales', null), 'liqext.contar');
    salida[estado] = res.error || typeof res.count !== 'number' ? null : res.count;
  }));
  return salida;
}

/** Cuántas respondió el chofer «No coincide». Es el número que la oficina tiene
 *  que mirar primero, y por eso se cuenta aparte: dentro de `acusada` se perdería.
 *  `null` = no se pudo contar (jamás un 0 que nadie midió). */
export async function contarNoCoincide(tenantId: string): Promise<number | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).eq('estado', 'acusada').eq('acuse_tipo', 'no_coincide').is('fuera_de_totales', null), 'liqext.contar_no_coincide');
  return res.error || typeof res.count !== 'number' ? null : res.count;
}

// ── escritura ───────────────────────────────────────────────────────────────

export interface NuevaLiquidacionExterna {
  tenantId: string;
  datos: LiquidacionExternaNormalizada;
  huella: string;
  operadorId: string;
  viajeIds: string[];
  pdfRuta: string | null;
  pdfOrigen: 'adjunto' | 'generado';
  pdfSha256: string | null;
}

export async function insertarLiquidacionExterna(n: NuevaLiquidacionExterna): Promise<LiquidacionExterna> {
  const d = n.datos;
  const res = await acotada(supabaseAdmin().from('liquidacion_externa').insert({
    tenant_id: n.tenantId,
    clave_externa: d.claveExterna,
    huella: n.huella,
    sistema_origen: d.sistemaOrigen,
    operador_id: n.operadorId,
    folios_viaje: d.viajes,
    viaje_ids: n.viajeIds,
    periodo_desde: d.periodo.desde,
    periodo_hasta: d.periodo.hasta,
    conceptos: d.conceptos,
    total: d.total,
    moneda: d.moneda,
    pdf_ruta: n.pdfRuta,
    pdf_origen: n.pdfOrigen,
    pdf_sha256: n.pdfSha256,
  }).select(COLUMNAS).single(), 'liqext.insertar');
  if (res.error) throw new Error(`liquidacion_externa insertar: ${res.error.message}`);
  return aLiquidacionExterna(res.data as unknown as Fila);
}

export async function registrarEvento(
  tenantId: string, liquidacionId: string, tipo: TipoEvento, detalle: Record<string, unknown> = {},
): Promise<void> {
  const res = await acotada(supabaseAdmin().from('liquidacion_externa_evento')
    .insert({ tenant_id: tenantId, liquidacion_externa_id: liquidacionId, tipo, detalle }), 'liqext.evento');
  // La bitácora NO tumba la operación que describe (el mensaje ya salió o el
  // estado ya cambió), pero tampoco se calla: queda en el log.
  if (res.error) {
    logger.warn('liqext.evento_sin_escribir', { tipo, err: res.error.message });
  }
}

export async function eventosDe(tenantId: string, liquidacionId: string): Promise<Array<{ tipo: string; detalle: Record<string, unknown>; creadoEn: string }>> {
  const res = await acotada(supabaseAdmin().from('liquidacion_externa_evento')
    .select('tipo, detalle, created_at').eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId)
    .order('id', { ascending: true }).limit(200), 'liqext.eventos');
  return ((exigir(res, 'liqext.eventos') ?? []) as Array<{ tipo: string; detalle: Record<string, unknown> | null; created_at: string }>)
    .map((e) => ({ tipo: e.tipo, detalle: e.detalle ?? {}, creadoEn: e.created_at }));
}

// ── copia al jefe: reclamo atómico por teléfono (mig. 0620) ─────────────────

export interface ReclamoCopia { token: string }

/** La función RPC o la tabla de la 0620 todavía no existen en esta base. */
const rpcAusente = (e: { code?: string; message?: string }): boolean =>
  e.code === '42883' || e.code === 'PGRST202' || tablaAusente(e) || /could not find the function/i.test(e.message ?? '');

/**
 * Reclama el envío de la copia a UN teléfono. `ReclamoCopia` = te toca mandar;
 * `null` = ya salió o lo está mandando otro; `'sin_candado'` = la base no trae la
 * 0620 (el código sigue con la bitácora, sin candado atómico). Un error distinto
 * LANZA: no se manda un mensaje con cifras sin saber si otro ya lo mandó.
 */
export async function reclamarCopiaJefe(
  tenantId: string, liquidacionId: string, generacion: number, telefono: string,
): Promise<ReclamoCopia | null | 'sin_candado'> {
  const res = await acotada(supabaseAdmin().rpc('reclamar_copia_jefe', {
    p_tenant: tenantId, p_liquidacion: liquidacionId, p_generacion: generacion, p_telefono: telefono,
  }), 'liqext.copia_reclamar');
  if (res.error) {
    if (rpcAusente(res.error)) return 'sin_candado';
    throw new Error(`reclamar_copia_jefe: ${res.error.message}`);
  }
  return typeof res.data === 'string' && res.data ? { token: res.data } : null;
}

/** Cierra el reclamo: aceptada = true no se repite; false lo suelta para reintentar. No lanza. */
export async function cerrarCopiaJefe(
  tenantId: string, liquidacionId: string, generacion: number, telefono: string, reclamo: ReclamoCopia, aceptada: boolean,
): Promise<boolean> {
  try {
    const res = await acotada(supabaseAdmin().rpc('cerrar_copia_jefe', {
      p_tenant: tenantId, p_liquidacion: liquidacionId, p_generacion: generacion, p_telefono: telefono,
      p_claim: reclamo.token, p_aceptada: aceptada,
    }), 'liqext.copia_cerrar');
    if (res.error) {
      logger.warn('liqext.copia_cerrar_fallo', { err: res.error.message });
      return false;
    }
    return res.data === true;
  } catch (e) {
    logger.warn('liqext.copia_cerrar_fallo', { err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

// ── el aviso de discrepancia: estado, reclamo y reintento (mig. 0643 + 0644) ─
// La tabla y las RPC son de las migraciones 0643/0644. Contra una base SIN ellas el código sigue como antes (avisa una sola
// vez y deja el resultado en la bitácora), así que desplegar no exige aplicarlas: cada función lo declara con 'sin_rpc'.

export type EstadoAvisoDiscrepancia = 'pendiente' | 'enviando' | 'enviado' | 'fallido';

export interface AvisoDiscrepancia {
  liquidacionId: string;
  tenantId: string;
  ciclo: number;
  estado: EstadoAvisoDiscrepancia;
  intentos: number;
  proximoIntentoEn: string;
  ultimoError: string | null;
  /** A quién YA le llegó (o quedó en el outbox): un reintento va solo a los faltantes. */
  telefonosAceptados: string[];
  /** La tarea que se abrió para una persona en la cola del orquestador (0650), si ya se abrió. */
  tareaId: string | null;
  enviadoEn: string | null;
}

const COLUMNAS_AVISO =
  'liquidacion_externa_id, tenant_id, ciclo, estado, intentos, proximo_intento_en, ultimo_error, telefonos_aceptados, tarea_id, enviado_en';

export function aAvisoDiscrepancia(r: Record<string, unknown>): AvisoDiscrepancia {
  return {
    liquidacionId: String(r.liquidacion_externa_id),
    tenantId: String(r.tenant_id),
    ciclo: Number(r.ciclo),
    estado: r.estado as EstadoAvisoDiscrepancia,
    intentos: Number(r.intentos),
    proximoIntentoEn: String(r.proximo_intento_en),
    ultimoError: (r.ultimo_error as string | null) ?? null,
    telefonosAceptados: Array.isArray(r.telefonos_aceptados) ? (r.telefonos_aceptados as string[]) : [],
    tareaId: (r.tarea_id as string | null) ?? null,
    enviadoEn: (r.enviado_en as string | null) ?? null,
  };
}

/** Cuántos intentos tiene el aviso antes de quedar `fallido` a la vista del panel (donde «Reavisar» lo rearma). */
export const MAX_INTENTOS_AVISO = 5;

export interface ReclamoAviso { token: string }

/**
 * «No coincide» ATÓMICO: una sola sentencia condicional que, en la misma transacción, deja el aviso pendiente.
 * `{ ciclo }` = esta llamada hizo la transición (y es la ÚNICA que debe avisar); `{ ciclo: null }` = ya era «No coincide»,
 * o la liquidación no es de ese operador/flota; `'sin_rpc'` = la base no trae la 0644 (el llamador usa la ruta de siempre).
 */
export async function registrarNoCoincideAtomico(
  tenantId: string, liquidacionId: string, operadorId: string, ahoraIso: string,
): Promise<{ ciclo: number | null } | 'sin_rpc'> {
  const res = await acotada(supabaseAdmin().rpc('registrar_acuse_no_coincide', {
    p_tenant: tenantId, p_liquidacion: liquidacionId, p_operador: operadorId, p_ahora: ahoraIso,
  }), 'liqext.no_coincide_atomico');
  if (res.error) {
    if (rpcAusente(res.error)) return 'sin_rpc';
    throw new Error(`registrar_acuse_no_coincide: ${res.error.message}`);
  }
  return { ciclo: typeof res.data === 'number' ? res.data : null };
}

/** Reclama el envío del aviso. `null` = ya salió, no toca todavía o lo manda otra invocación. LANZA ante un error real. */
export async function reclamarAvisoDiscrepancia(
  tenantId: string, liquidacionId: string, ciclo: number, ahoraIso: string,
): Promise<ReclamoAviso | null> {
  const res = await acotada(supabaseAdmin().rpc('reclamar_aviso_discrepancia', {
    p_tenant: tenantId, p_liquidacion: liquidacionId, p_ciclo: ciclo, p_ahora: ahoraIso,
  }), 'liqext.aviso_reclamar');
  if (res.error) throw new Error(`reclamar_aviso_discrepancia: ${res.error.message}`);
  return typeof res.data === 'string' && res.data ? { token: res.data } : null;
}

export interface CierreAviso {
  resultado: 'enviado' | 'reintentar' | 'fallido';
  /** Los teléfonos que aceptaron AHORA (se suman a los de antes). */
  aceptados: string[];
  error?: string | null;
  /** Cuándo toca el próximo intento (solo con `reintentar`). */
  proximoIso?: string;
}

/** Cierra el reclamo con el token vigente. Devuelve el estado resultante, o `null` si ya no era vigente. No lanza. */
export async function cerrarAvisoDiscrepancia(
  tenantId: string, liquidacionId: string, ciclo: number, reclamo: ReclamoAviso, c: CierreAviso, ahoraIso: string,
): Promise<EstadoAvisoDiscrepancia | null> {
  try {
    const res = await acotada(supabaseAdmin().rpc('cerrar_aviso_discrepancia', {
      p_tenant: tenantId, p_liquidacion: liquidacionId, p_ciclo: ciclo, p_claim: reclamo.token, p_resultado: c.resultado,
      p_aceptados: c.aceptados, p_error: c.error ?? null, p_proximo: c.proximoIso ?? null,
      p_max_intentos: MAX_INTENTOS_AVISO, p_ahora: ahoraIso,
    }), 'liqext.aviso_cerrar');
    if (res.error) {
      logger.error('liqext.aviso_cerrar_fallo', { id: liquidacionId, err: res.error.message });
      return null;
    }
    return typeof res.data === 'string' ? (res.data as EstadoAvisoDiscrepancia) : null;
  } catch (e) {
    logger.error('liqext.aviso_cerrar_fallo', { id: liquidacionId, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** «Reavisar»: devuelve el aviso fallido o pendiente a pendiente-ya. `{ ciclo: null }` = ya salió, lo manda alguien o no hay «No coincide». */
export async function rearmarAvisoDiscrepancia(
  tenantId: string, liquidacionId: string, ahoraIso: string,
): Promise<{ ciclo: number | null } | 'sin_rpc'> {
  const res = await acotada(supabaseAdmin().rpc('rearmar_aviso_discrepancia', {
    p_tenant: tenantId, p_liquidacion: liquidacionId, p_ahora: ahoraIso,
  }), 'liqext.aviso_rearmar');
  if (res.error) {
    if (rpcAusente(res.error)) return 'sin_rpc';
    throw new Error(`rearmar_aviso_discrepancia: ${res.error.message}`);
  }
  return { ciclo: typeof res.data === 'number' ? res.data : null };
}

/** Un aviso por (liquidación, ciclo). `null` = no existe (o la tabla aún no está en la base). LANZA ante otro error. */
export async function leerAvisoDiscrepancia(tenantId: string, liquidacionId: string, ciclo: number): Promise<AvisoDiscrepancia | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_aviso_discrepancia').select(COLUMNAS_AVISO)
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).eq('ciclo', ciclo).maybeSingle(), 'liqext.aviso_leer');
  if (res.error) {
    if (tablaAusente(res.error)) return null;
    throw new Error(`liquidacion_aviso_discrepancia leer: ${res.error.message}`);
  }
  return res.data ? aAvisoDiscrepancia(res.data as unknown as Record<string, unknown>) : null;
}

/**
 * El aviso más reciente de cada liquidación dada (para pintar el panel). `null` = la tabla aún no está en la base o no se
 * pudo leer: la pantalla no muestra rótulo de aviso, jamás inventa uno.
 */
export async function avisosDiscrepanciaDe(tenantId: string, ids: string[]): Promise<Map<string, AvisoDiscrepancia> | null> {
  if (ids.length === 0) return new Map();
  const res = await acotada(supabaseAdmin().from('liquidacion_aviso_discrepancia').select(COLUMNAS_AVISO)
    .eq('tenant_id', tenantId).in('liquidacion_externa_id', ids)
    .order('liquidacion_externa_id').order('ciclo', { ascending: false }).limit(ids.length * 5), 'liqext.avisos_panel');
  if (res.error) {
    if (!tablaAusente(res.error)) logger.warn('liqext.avisos_panel_fallo', { err: res.error.message });
    return null;
  }
  const mapa = new Map<string, AvisoDiscrepancia>();
  for (const f of (res.data ?? []) as unknown as Array<Record<string, unknown>>) {
    const a = aAvisoDiscrepancia(f);
    if (!mapa.has(a.liquidacionId)) mapa.set(a.liquidacionId, a); // el primero es el ciclo más reciente
  }
  return mapa;
}

/** Guarda la tarea que se abrió para este aviso (para no abrir otra si la primera ya se atendió). Mejor esfuerzo. */
export async function marcarTareaAviso(tenantId: string, liquidacionId: string, ciclo: number, tareaId: string): Promise<void> {
  const res = await acotada(supabaseAdmin().from('liquidacion_aviso_discrepancia').update({ tarea_id: tareaId })
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).eq('ciclo', ciclo), 'liqext.aviso_tarea');
  if (res.error) logger.warn('liqext.aviso_tarea_fallo', { id: liquidacionId, err: res.error.message });
}

export interface TareaDiferencia {
  /** Texto ya limpio (sin números largos, correos ni ligas): viaja a una persona. */
  resumen: string;
  viajeFolio: string | null;
  viajeId: string | null;
}

/**
 * La tarea durable en la cola del orquestador (0650): destino liquidación, motivo `diferencia_liquidacion`, UNA abierta por
 * liquidación (el índice único parcial de la 0650 hace que un reintento no abra otra). No manda mensajes ni toca dinero.
 * `no_disponible` = la base aún no trae la 0650. LANZA ante cualquier otro error: no se da por abierta una tarea que no se abrió.
 */
export async function crearTareaDiferenciaLiquidacion(
  tenantId: string, liquidacionId: string, t: TareaDiferencia,
): Promise<{ estado: 'creada' | 'ya_abierta'; id: string } | { estado: 'no_disponible' }> {
  const db = supabaseAdmin();
  const folio = t.viajeFolio && PATRON_FOLIO.test(t.viajeFolio) ? t.viajeFolio : null;
  const dedupe = `liquidacion|diferencia_liquidacion|liq:${liquidacionId}`;
  const ins = await acotada(db.from('orquestador_escalacion').insert({
    tenant_id: tenantId, destino: 'liquidacion', motivo: 'diferencia_liquidacion', viaje_id: t.viajeId, viaje_folio: folio,
    resumen: t.resumen, pedida_por_rol: 'sistema', pedida_por_usuario: null, dedupe_key: dedupe,
  }).select('id').single(), 'liqext.tarea_crear');
  if (ins.error) {
    if (tablaAusente(ins.error)) return { estado: 'no_disponible' };
    if (ins.error.code === '23505') {
      const previa = await acotada(db.from('orquestador_escalacion').select('id')
        .eq('tenant_id', tenantId).eq('dedupe_key', dedupe).eq('estado', 'abierta').order('creada_en', { ascending: false }).order('id').limit(1), 'liqext.tarea_previa');
      const f = ((previa.data ?? []) as Array<{ id: string }>)[0];
      if (f) return { estado: 'ya_abierta', id: String(f.id) };
    }
    throw new Error(`orquestador_escalacion crear: ${ins.error.message}`);
  }
  return { estado: 'creada', id: String((ins.data as { id: string }).id) };
}

/**
 * Transición CONDICIONAL de estado: solo se aplica si la fila sigue en alguno
 * de los estados `desde`. Devuelve si la aplicó. Es el candado contra dos
 * invocaciones (el POST y el cron, o dos crons) tocando la misma fila.
 */
export async function transicionar(
  tenantId: string, id: string, desde: EstadoLiquidacionExterna[],
  cambios: Record<string, unknown>,
  /** Además del estado, la fila NO debe traer ya ese acuse: dos entregas del mismo botón no aplican las dos
   *  (la primera lo cambia; la segunda ve el acuse igual y no transiciona, con lo que tampoco repite su aviso). */
  opciones: { acuseDistintoDe?: TipoAcuse; soloSinPdf?: boolean } = {},
): Promise<boolean> {
  let q = supabaseAdmin().from('liquidacion_externa')
    .update({ ...cambios, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('id', id).in('estado', desde);
  if (opciones.acuseDistintoDe) q = q.or(`acuse_tipo.is.null,acuse_tipo.neq.${opciones.acuseDistintoDe}`);
  // C07 (re-auditoría 1-dic-2026): solo la que NO tiene PDF, la que el camino de WhatsApp aparta en canal `ambos`.
  if (opciones.soloSinPdf) q = q.is('pdf_ruta', null);
  const res = await acotada(q.select('id'), 'liqext.transicion');
  if (res.error) throw new Error(`liquidacion_externa transición: ${res.error.message}`);
  return (res.data ?? []).length > 0;
}

// ── salida hacia el sistema del cliente (SAP/TMS), por pull ─────────────────

/** Los acuses de los choferes que el sistema del cliente aún NO confirmó
 *  haber leído, en el orden en que se leen (`acuse_en`, `id`). */
export async function listarAcusesPendientes(
  tenantId: string, limite: number, despues: { acuseEn: string; id: string } | null,
): Promise<{ filas: LiquidacionExterna[]; hayMas: boolean }> {
  let q = supabaseAdmin().from('liquidacion_externa').select(COLUMNAS)
    .eq('tenant_id', tenantId).not('acuse_en', 'is', null).is('acuse_confirmado_en', null);
  if (despues) {
    q = q.or(`acuse_en.gt.${despues.acuseEn},and(acuse_en.eq.${despues.acuseEn},id.gt.${despues.id})`);
  }
  q = q.order('acuse_en', { ascending: true }).order('id', { ascending: true }).range(0, limite);
  const res = await acotada(q, 'liqext.acuses_pendientes');
  const filas = ((exigir(res, 'liqext.acuses_pendientes') ?? []) as unknown as Fila[]);
  return { filas: filas.slice(0, limite).map(aLiquidacionExterna), hayMas: filas.length > limite };
}

export interface ResultadoConfirmacion {
  /** Ids que pasaron de «por leer» a «confirmado» en esta llamada. */
  confirmadas: string[];
  /** Ya estaban confirmadas (reintento del integrador). */
  yaConfirmadas: string[];
  /** No existen en esta flota o todavía no tienen acuse del chofer. */
  noAplican: string[];
  /** A37-S11-02: el integrador leyó un acuse (`respuestaEn`) y el chofer ya lo cambió (o se le adelantó otra confirmación):
   *  NO se confirmó; el acuse vigente vuelve a salir en la siguiente lectura. Vacío si no se mandó `respuestaEn`. */
  cambiaron: string[];
}

/**
 * El sistema del cliente confirma que ya leyó estos acuses. IDEMPOTENTE: un
 * reintento deja las ya confirmadas en `yaConfirmadas` sin tocarlas. Un id de
 * OTRA flota o sin acuse cae en `noAplican` sin decir cuál de las dos cosas es.
 */
export async function confirmarAcuses(
  tenantId: string, ids: string[], ahoraIso: string, leidos?: ReadonlyMap<string, string>,
): Promise<ResultadoConfirmacion> {
  const leidas = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select('id, acuse_en, acuse_confirmado_en').eq('tenant_id', tenantId).in('id', ids).order('id'), 'liqext.confirmar_leer');
  const filas = (exigir(leidas, 'liqext.confirmar_leer') ?? []) as Array<{ id: string; acuse_en: string | null; acuse_confirmado_en: string | null }>;
  const porId = new Map(filas.map((f) => [f.id, f]));
  const noAplican = ids.filter((id) => !porId.get(id)?.acuse_en);
  const yaConfirmadas = ids.filter((id) => porId.get(id)?.acuse_en && porId.get(id)?.acuse_confirmado_en);
  const porConfirmar = ids.filter((id) => porId.get(id)?.acuse_en && !porId.get(id)?.acuse_confirmado_en);
  const confirmadas: string[] = [];
  const cambiaron: string[] = [];
  // A37-S11-02: los ids con `respuestaEn` se confirman UNO A UNO y condicionados al acuse leído (`acuse_en = leído`): si el
  // chofer cambió su respuesta (acuse_en nuevo, confirmado = null) entre la lectura del integrador y esta llamada, el UPDATE no
  // coincide y el acuse nuevo NO se confirma sin haberse entregado. Los ids sueltos (forma anterior) siguen en lote.
  const conLectura = porConfirmar.filter((id) => leidos?.has(id));
  const sinLectura = porConfirmar.filter((id) => !leidos?.has(id));
  for (const id of conLectura) {
    const upd = await acotada(supabaseAdmin().from('liquidacion_externa')
      .update({ acuse_confirmado_en: ahoraIso, updated_at: ahoraIso })
      .eq('tenant_id', tenantId).eq('id', id).eq('acuse_en', leidos!.get(id)!).is('acuse_confirmado_en', null)
      .select('id'), 'liqext.confirmar_leido');
    if (upd.error) throw new Error(`liquidacion_externa confirmar acuses: ${upd.error.message}`);
    if (((upd.data ?? []) as Array<{ id: string }>).length > 0) confirmadas.push(id); else cambiaron.push(id);
  }
  if (sinLectura.length > 0) {
    // Condicional a «sin confirmar»: dos confirmaciones simultáneas no cuentan dos veces.
    const upd = await acotada(supabaseAdmin().from('liquidacion_externa')
      .update({ acuse_confirmado_en: ahoraIso, updated_at: ahoraIso })
      .eq('tenant_id', tenantId).in('id', sinLectura).not('acuse_en', 'is', null).is('acuse_confirmado_en', null)
      .select('id'), 'liqext.confirmar');
    if (upd.error) throw new Error(`liquidacion_externa confirmar acuses: ${upd.error.message}`);
    const ganadas = new Set(((upd.data ?? []) as Array<{ id: string }>).map((f) => f.id));
    for (const id of sinLectura) (ganadas.has(id) ? confirmadas : yaConfirmadas).push(id);
  }
  return { confirmadas, yaConfirmadas, noAplican, cambiaron };
}

/** Las liquidaciones para exportar a SAP/CSV (mismos filtros que el listado),
 *  más viejas primero y con tope duro. Sin reemplazadas ni canceladas (1040): el archivo se suma en el sistema del cliente. */
export async function listarParaExportacion(
  tenantId: string, filtro: FiltroListado & { sinConfirmar?: boolean }, tope: number,
): Promise<{ filas: LiquidacionExterna[]; truncado: boolean }> {
  let q = supabaseAdmin().from('liquidacion_externa').select(COLUMNAS).eq('tenant_id', tenantId).is('fuera_de_totales', null);
  if (filtro.estado) q = q.eq('estado', filtro.estado);
  if (filtro.acuseTipo) q = q.eq('acuse_tipo', filtro.acuseTipo);
  if (filtro.operadorId) q = q.eq('operador_id', filtro.operadorId);
  if (filtro.claveExterna) q = q.eq('clave_externa', filtro.claveExterna);
  if (filtro.sinConfirmar) q = q.not('acuse_en', 'is', null).is('acuse_confirmado_en', null);
  if (filtro.desde) q = q.gte('created_at', `${filtro.desde}T00:00:00-06:00`);
  if (filtro.hasta) {
    const sig = new Date(`${filtro.hasta}T00:00:00Z`);
    sig.setUTCDate(sig.getUTCDate() + 1);
    q = q.lt('created_at', `${sig.toISOString().slice(0, 10)}T00:00:00-06:00`);
  }
  q = q.order('created_at', { ascending: true }).order('id', { ascending: true }).range(0, tope);
  const res = await acotada(q, 'liqext.exportar');
  const filas = ((exigir(res, 'liqext.exportar') ?? []) as unknown as Fila[]);
  return { filas: filas.slice(0, tope).map(aLiquidacionExterna), truncado: filas.length > tope };
}

export interface OpcionesFilasAnalisis {
  /** Fin de periodo, inclusivo (AAAA-MM-DD). La base solo devuelve ese rango. */
  desde?: string | null; hasta?: string | null;
  /** `false` = sin conceptos ni nombre del operador, que pesan más que todo lo demás: basta para el cuadre y la serie. */
  detalle?: boolean;
  /** Las canceladas solo las pide quien las enseña aparte (`cancelada: true`); nadie más las recibe. */
  conCanceladas?: boolean;
}

/** Las liquidaciones de la flota con lo que pide el análisis, sin las reemplazadas por una corrección. Completo o lanza. */
export async function filasParaAnalisis(
  tenantId: string, extraordinarias: ReadonlySet<string> = new Set(), op: OpcionesFilasAnalisis = {},
): Promise<FilaAnalisis[]> {
  const uno = (x: unknown) => (Array.isArray(x) ? x[0] : x) as Record<string, unknown> | null | undefined;
  const columnas = 'id, clave_externa, operador_id, periodo_hasta, created_at, total, moneda, estado, enviada_en, fuera_de_totales, '
    + `${op.detalle === false ? '' : 'conceptos, operador:operador_id(nombre), '}`
    + 'liquidacion_desglose(tipo_operador, retenida_motivo, decision_final, correccion_n), liquidacion_entrega_correo(estado)';
  const filas = await traerTodo<Record<string, unknown>>(
    (a, b) => {
      let q = supabaseAdmin().from('liquidacion_externa').select(columnas, a === 0 ? { count: 'exact' } : {}).eq('tenant_id', tenantId);
      q = op.conCanceladas ? q.or('fuera_de_totales.is.null,fuera_de_totales.eq.cancelada') : q.is('fuera_de_totales', null);
      if (op.desde) q = q.gte('periodo_hasta', op.desde);
      if (op.hasta) q = q.lte('periodo_hasta', op.hasta);
      return acotada(q.order('id').range(a, b), 'liquidacion_externa.analisis') as never;
    },
    'liquidacion_externa.analisis');
  return filas.map((r) => ({
    grupo: grupoDe({
      estado: String(r.estado), enviadaEn: (r.enviada_en as string | null) ?? null, neto: Number(r.total ?? 0),
      retenidaMotivo: (uno(r.liquidacion_desglose)?.retenida_motivo as string | null | undefined) ?? null,
      decisionFinal: (uno(r.liquidacion_desglose)?.decision_final as string | null | undefined) ?? null,
      entregas: (Array.isArray(r.liquidacion_entrega_correo) ? r.liquidacion_entrega_correo : []).map((e) => String((e as { estado?: unknown }).estado)),
    }),
    id: String(r.id), extraordinaria: extraordinarias.has(String(r.id)),
    ...(r.fuera_de_totales === 'cancelada' ? { cancelada: true } : {}),
    ...(uno(r.liquidacion_desglose)?.correccion_n != null ? { correccionN: Number(uno(r.liquidacion_desglose)?.correccion_n) } : {}),
    claveExterna: String(r.clave_externa), operadorId: String(r.operador_id), operador: (uno(r.operador)?.nombre as string | null | undefined) ?? null,
    tipo: (uno(r.liquidacion_desglose)?.tipo_operador as string | null | undefined) ?? null, fecha: String(r.periodo_hasta).slice(0, 10),
    neto: r.total == null ? Number.NaN : Number(r.total), moneda: String(r.moneda ?? 'MXN'),
    recibida: typeof r.created_at === 'string' ? hoyMx(new Date(r.created_at)) : null,
    retenidaMotivo: (uno(r.liquidacion_desglose)?.retenida_motivo as string | null | undefined) ?? null,
    conceptos: (Array.isArray(r.conceptos) ? r.conceptos : []).map((c) => {
      const x = c as { tipo?: unknown; descripcion?: unknown; monto?: unknown };
      return { tipo: String(x.tipo ?? ''), descripcion: String(x.descripcion ?? ''), monto: x.monto == null ? Number.NaN : Number(x.monto) };
    }),
  }));
}
