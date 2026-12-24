import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { acotada } from '../presupuesto';
import { importarDesglose, conciliarDesglose, resumenConciliacion } from '../intake/desglose_peaje';
import { registrarCorrida } from '../agentes/corridas';
import { avisarDesgloseConciliado } from './aviso_oficina';
import { revisarAtipicosDeDesglose } from './revision_atipicos';
import { vincularDesglose } from './vinculos_conciliacion';
import { avisarDiscrepanciasDesglose } from './aviso_discrepancia';
import { declararPeriodoDesglose, liberarHuellaDeAnulado, estadoArchivoPeaje } from './repo';

// ═══════════════════════════════════════════════════════════════════════════
// LA INGESTA AUTOMÁTICA DEL DESGLOSE DE PEAJE (0376).
//
// Antes: alguien bajaba el archivo del proveedor y lo subía a mano. Ahora hay un
// buzón firmado (POST /api/peajes/ingesta) y un cron (/api/cron/peajes) que
// procesa la cola. Este módulo es el corazón de los dos:
//
//   · la FIRMA: HMAC-SHA256 sobre `${timestamp}.${flota}.${cuerpo crudo}` con una
//     llave POR FLOTA derivada del secreto maestro del servidor y de la rotación
//     de la flota. La llave no vive en la base; rotarla es subir un entero.
//   · la RECEPCIÓN: valida, calcula la huella (sha256 del contenido) y encola.
//     El mismo archivo dos veces es la MISMA fila (unique flota+huella): el
//     proveedor puede reintentar y alguien puede reenviar sin duplicar nada.
//   · el PROCESO: reclama con `peaje_archivo_reclamar` (claim con lease y token),
//     importa y cruza, y cierra SOLO si todavía tiene el token. Un archivo cuyo
//     formato no se entiende queda `fallida` CON el motivo exacto (reintentar no
//     lo arregla: hay que declarar el mapeo de columnas); un fallo de
//     infraestructura reintenta con backoff y se rinde a los 5 intentos.
// ═══════════════════════════════════════════════════════════════════════════

export const MAX_ARCHIVO_INGESTA_BYTES = 4 * 1024 * 1024;
/** El JSON trae el archivo en base64 (+33%) y un poco de envoltura. */
export const MAX_CUERPO_INGESTA_BYTES = Math.ceil(MAX_ARCHIVO_INGESTA_BYTES * 4 / 3) + 4096;
export const TOLERANCIA_FIRMA_MS = 5 * 60_000;
export const MAX_PENDIENTES_POR_FLOTA = 50;
export const MAX_INTENTOS = 5;
export const LEASE_SEGUNDOS = 300;
/** Veces que un archivo puede morir a mitad de proceso (lease vencido) antes de mandarlo a `fallida`. Igual al tope del claim en la 0856. */
export const TOPE_VENCIDOS = 3;
/** Minutos con el lease vencido tras los cuales el barrido cierra un `procesando` aunque tenga pocos intentos. */
export const GRACIA_VENCIDOS_MIN = 60;
/** Backoff entre intentos de un fallo de infraestructura: 1, 5, 15, 30 min. */
export const BACKOFF_MIN = [1, 5, 15, 30] as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const esUuid = (s: string | null | undefined): s is string => !!s && UUID.test(s);

// ── La firma ────────────────────────────────────────────────────────────────

/** El secreto maestro, o null si falta o es corto (< 32 caracteres: no es un secreto). */
export function secretoMaestro(env?: Record<string, string | undefined>): string | null {
  const s = env ? env.PEAJES_INGESTA_SECRETO : process.env.PEAJES_INGESTA_SECRETO;
  return s && s.length >= 32 ? s : null;
}

/** La llave de UNA flota en UNA rotación. Distintas flotas o rotaciones → llaves sin relación. */
export function claveDeFlota(secreto: string, tenantId: string, rotacion: number): string {
  return createHmac('sha256', secreto).update(`peajes-ingesta:${tenantId.toLowerCase()}:${rotacion}`).digest('hex');
}

/** Lo que firma el cliente: `v1=<hex>` sobre `${timestamp}.${flota}.${cuerpo}`. */
export function firmarIngesta(clave: string, tenantId: string, timestampSeg: number | string, cuerpo: string): string {
  const h = createHmac('sha256', clave).update(`${timestampSeg}.${tenantId.toLowerCase()}.${cuerpo}`, 'utf8').digest('hex');
  return `v1=${h}`;
}

export type ResultadoFirmaIngesta = { ok: true } | { ok: false; motivo: 'faltan_cabeceras' | 'fuera_de_tiempo' | 'firma_invalida' };

export function verificarFirmaIngesta(
  clave: string,
  tenantId: string,
  cab: { timestamp: string | null; firma: string | null },
  cuerpo: string,
  ahoraMs: number,
): ResultadoFirmaIngesta {
  if (!cab.timestamp || !cab.firma) return { ok: false, motivo: 'faltan_cabeceras' };
  if (!/^\d{9,12}$/.test(cab.timestamp)) return { ok: false, motivo: 'fuera_de_tiempo' };
  if (Math.abs(ahoraMs - Number(cab.timestamp) * 1000) > TOLERANCIA_FIRMA_MS) return { ok: false, motivo: 'fuera_de_tiempo' };
  const esperada = Buffer.from(firmarIngesta(clave, tenantId, cab.timestamp, cuerpo), 'utf8');
  const recibida = Buffer.from(cab.firma.trim(), 'utf8');
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return { ok: false, motivo: 'firma_invalida' };
  return { ok: true };
}

// ── El cuerpo ───────────────────────────────────────────────────────────────

export interface CuerpoIngesta { nombre: string; proveedor: string | null; contenido: Buffer }

export type ResultadoCuerpo = { ok: true; cuerpo: CuerpoIngesta } | { ok: false; motivo: string };

const EXT_ACEPTADAS = /\.(xlsx|xls|csv|tsv|ods|pdf)$/i;

/** `{ nombre, proveedor?, contenido_base64 }` → el archivo, o el motivo exacto. */
export function leerCuerpoIngesta(texto: string): ResultadoCuerpo {
  let j: unknown;
  try {
    j = JSON.parse(texto);
  } catch {
    return { ok: false, motivo: 'El cuerpo no es JSON válido.' };
  }
  if (j === null || typeof j !== 'object' || Array.isArray(j)) return { ok: false, motivo: 'El cuerpo debe ser un objeto JSON.' };
  const o = j as Record<string, unknown>;

  const nombre = typeof o.nombre === 'string' ? o.nombre.trim() : '';
  if (!nombre || nombre.length > 255) return { ok: false, motivo: '«nombre» es obligatorio (hasta 255 caracteres).' };
  // Solo el nombre del archivo: sin rutas ni caracteres de control.
  if (/[\\/\u0000-\u001f]/.test(nombre)) return { ok: false, motivo: '«nombre» no puede traer rutas ni caracteres de control.' };
  if (!EXT_ACEPTADAS.test(nombre)) return { ok: false, motivo: 'El archivo debe ser Excel (.xlsx/.xls/.ods), CSV/TSV o PDF.' };

  let proveedor: string | null = null;
  if (o.proveedor !== undefined && o.proveedor !== null) {
    if (typeof o.proveedor !== 'string' || o.proveedor.trim().length > 60) return { ok: false, motivo: '«proveedor» debe ser texto de hasta 60 caracteres.' };
    proveedor = o.proveedor.trim() || null;
  }

  const b64 = typeof o.contenido_base64 === 'string' ? o.contenido_base64.replace(/\s+/g, '') : '';
  if (!b64) return { ok: false, motivo: '«contenido_base64» es obligatorio.' };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || b64.length % 4 !== 0) return { ok: false, motivo: '«contenido_base64» no es base64 válido.' };
  const contenido = Buffer.from(b64, 'base64');
  if (contenido.length === 0) return { ok: false, motivo: 'El archivo está vacío.' };
  if (contenido.length > MAX_ARCHIVO_INGESTA_BYTES) return { ok: false, motivo: `El archivo pasa de ${MAX_ARCHIVO_INGESTA_BYTES / 1024 / 1024} MB.` };
  return { ok: true, cuerpo: { nombre, proveedor, contenido } };
}

export const huellaDe = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

/** bytea de PostgREST (`\x0102…`) ↔ Buffer. */
export const bufferDeBytea = (v: unknown): Buffer | null => {
  if (typeof v !== 'string' || !v.startsWith('\\x')) return null;
  return Buffer.from(v.slice(2), 'hex');
};
export const byteaDeBuffer = (b: Buffer): string => `\\x${b.toString('hex')}`;

// ── La recepción ────────────────────────────────────────────────────────────

export type ResultadoRecepcion =
  | { ok: true; id: string; duplicado: boolean; estado: string }
  | { ok: false; codigo: 'cola_llena' | 'error'; motivo: string };

/** Encola el archivo. Idempotente por (flota, huella). */
export type OrigenArchivoPeaje = 'api' | 'panel' | 'correo' | 'pull' | 'sftp';

interface FilaEncolar { id: string; estado: string; duplicado: boolean }

export async function recibirArchivoPeaje(tenantId: string, c: CuerpoIngesta, origen: OrigenArchivoPeaje = 'api'): Promise<ResultadoRecepcion> {
  const huella = huellaDe(c.contenido);
  const admin = supabaseAdmin();

  // El dedup por huella y el tope de pendientes por flota (MAX_PENDIENTES_POR_FLOTA) viven en UNA
  // sola función de base (`peaje_archivo_encolar`, 0850), con un candado de transacción por flota —
  // mismo molde que 0693 (`vigia_respuesta_rapida_aprobar`). Antes esto era un SELECT count y un
  // INSERT por separado SIN candado: dos envíos concurrentes podían leer el mismo count por debajo
  // del tope y los dos insertar, rebasándolo (TOCTOU real, auditoría adversarial 21-oct-2026,
  // reproducido por `_race_toctou.test.ts`). Con el candado, el segundo espera al primero y ya ve el
  // tope — así que el camino de «choca con el unique, se trata como duplicado» que antes cubría la
  // carrera a nivel aplicación deja de hacer falta: el candado la cierra antes de que el INSERT
  // pueda chocar.
  const r = await acotada(admin.rpc('peaje_archivo_encolar', {
    p_tenant: tenantId, p_huella: huella, p_nombre: c.nombre, p_proveedor: c.proveedor,
    p_origen: origen, p_bytes: c.contenido.length, p_contenido: byteaDeBuffer(c.contenido),
  }), 'peajes.ingesta.encolar');
  if (r.error) {
    if (r.error.code === '54000') {
      return { ok: false, codigo: 'cola_llena', motivo: `Hay ${MAX_PENDIENTES_POR_FLOTA} archivos pendientes de procesar; espera a que se vacíe la cola.` };
    }
    return { ok: false, codigo: 'error', motivo: r.error.message };
  }
  const filas = (r.data ?? []) as FilaEncolar[];
  const fila = filas[0];
  if (!fila) return { ok: false, codigo: 'error', motivo: 'peaje_archivo_encolar no devolvió fila' };
  // A36-R03-01: el mismo archivo ya existe y quedó `fallida` (formato sin mapeo, barrido 0856…). Antes se
  // devolvía como «duplicado» y los canales (pull/SFTP/correo) lo contaban como éxito: nunca se reprocesaba,
  // y a los 30 días su contenido se purga. Regla: el reenvío del MISMO contenido lo devuelve a `pendiente`
  // (con el contenido nuevo) solo si aún no agotó MAX_INTENTOS; los intentos NO se reinician, así un
  // proveedor que reenvía en bucle un archivo irreparable se detiene solo (entonces hace falta «reintentar»).
  if (fila.duplicado && fila.estado === 'fallida') {
    const rearmado = await rearmarArchivoFallido(tenantId, String(fila.id), c.contenido);
    if (rearmado === 'rearmado') return { ok: true, id: String(fila.id), duplicado: false, estado: 'pendiente' };
    // Con la 0861 el rearme respeta el MISMO tope de 50 que un archivo nuevo: cola llena = el canal reintenta después.
    if (rearmado === 'cola_llena') return { ok: false, codigo: 'cola_llena', motivo: `Hay ${MAX_PENDIENTES_POR_FLOTA} archivos pendientes de procesar; espera a que se vacíe la cola.` };
  }
  // El mismo contenido esperaba revisión (llegó por un correo sin comprobar) y ahora llega por un canal comprobado: ya se puede procesar,
  // con el nombre y el proveedor que declara ESTE canal.
  if (fila.duplicado && fila.estado === 'en_revision') {
    const res = await acotada(admin.from('peaje_ingesta_archivo')
      .update({ estado: 'pendiente', nombre: c.nombre, proveedor: c.proveedor, origen, intentos: 0, proximo_intento_en: new Date().toISOString(), ultimo_error: null })
      .eq('tenant_id', tenantId).eq('id', String(fila.id)).eq('estado', 'en_revision').select('id'), 'peajes.ingesta.liberar_revision');
    if (res.error) return { ok: false, codigo: 'error', motivo: res.error.message };
    if ((res.data ?? []).length > 0) return { ok: true, id: String(fila.id), duplicado: false, estado: 'pendiente' };
  }
  return { ok: true, id: String(fila.id), duplicado: Boolean(fila.duplicado), estado: String(fila.estado) };
}

/** Tope de archivos por revisar de una flota (mismo número en `peaje_archivo_retener`, 1058): cambian juntos. */
export const MAX_EN_REVISION_POR_FLOTA = 50;

/**
 * F84: guarda un archivo de un remitente SIN comprobar en `en_revision`: completo y a la vista de la flota, sin procesarse hasta que una
 * persona lo acepte (`reintentarArchivoPeaje`) o el mismo contenido llegue por un canal comprobado. `duplicado` = ya estaba (no se toca).
 */
export async function retenerArchivoPeaje(tenantId: string, c: CuerpoIngesta, origen: OrigenArchivoPeaje, motivo: string): Promise<ResultadoRecepcion> {
  const r = await acotada(supabaseAdmin().rpc('peaje_archivo_retener', {
    p_tenant: tenantId, p_huella: huellaDe(c.contenido), p_nombre: c.nombre, p_proveedor: c.proveedor,
    p_origen: origen, p_bytes: c.contenido.length, p_contenido: byteaDeBuffer(c.contenido), p_motivo: motivo,
  }), 'peajes.ingesta.retener');
  if (r.error) {
    if (r.error.code === '54000') return { ok: false, codigo: 'cola_llena', motivo: `Hay ${MAX_EN_REVISION_POR_FLOTA} archivos por revisar; revísalos en el panel.` };
    return { ok: false, codigo: 'error', motivo: r.error.message };
  }
  const fila = ((r.data ?? []) as FilaEncolar[])[0];
  if (!fila) return { ok: false, codigo: 'error', motivo: 'peaje_archivo_retener no devolvió fila' };
  return { ok: true, id: String(fila.id), duplicado: Boolean(fila.duplicado), estado: String(fila.estado) };
}

/**
 * Rearma un archivo `fallida` a `pendiente` sin reiniciar intentos. Migración 0861: lo hace `peaje_archivo_rearmar` en la base, bajo el
 * candado por flota y el tope de 50 de la 0850 (el UPDATE de abajo no los tenía). Si la 0861 aún no está aplicada (42883/PGRST202) o la
 * respuesta no se puede leer, cae al UPDATE condicionado anterior y lo avisa.
 */
async function rearmarArchivoFallido(tenantId: string, archivoId: string, contenido: Buffer): Promise<'rearmado' | 'no' | 'cola_llena'> {
  const via = await acotada(supabaseAdmin().rpc('peaje_archivo_rearmar', {
    p_tenant: tenantId, p_archivo: archivoId, p_contenido: byteaDeBuffer(contenido), p_max_intentos: MAX_INTENTOS,
  }), 'peajes.ingesta.rearmar_rpc');
  if (!via.error) {
    const d = (Array.isArray(via.data) ? via.data[0] : via.data) as { ok?: boolean; codigo?: string } | null | undefined;
    if (d && typeof d.ok === 'boolean') {
      if (d.ok) return 'rearmado';
      return d.codigo === 'cola_llena' ? 'cola_llena' : 'no';
    }
    // Respuesta ilegible: se trata como si la función no existiera (camino anterior).
  } else {
    const codigo = (via.error as { code?: string }).code;
    if (codigo !== '42883' && codigo !== 'PGRST202') {
      // Best-effort: queda como estaba (duplicado/fallida) y el panel puede reintentarla a mano.
      logger.error('peajes.ingesta.rearmar_rpc', { tenant: tenantId, err: via.error.message });
      return 'no';
    }
  }
  logger.warn('peajes.ingesta.rearmar_sin_0861', { tenant: tenantId, aviso: 'peaje_archivo_rearmar no existe: rearme sin candado ni tope; aplicar la migración 0861' });
  return (await rearmarArchivoFallidoSinFuncion(tenantId, archivoId, contenido)) ? 'rearmado' : 'no';
}

/** Camino anterior a la 0861: UPDATE condicionado (solo si SIGUE `fallida` y con intentos por debajo del tope). `true` si cambió una fila. */
async function rearmarArchivoFallidoSinFuncion(tenantId: string, archivoId: string, contenido: Buffer): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('peaje_ingesta_archivo')
    .update({
      estado: 'pendiente', contenido: byteaDeBuffer(contenido), bytes: contenido.length,
      proximo_intento_en: new Date().toISOString(), ultimo_error: null, reclamo: null, reclamado_hasta: null,
    })
    .eq('tenant_id', tenantId).eq('id', archivoId).eq('estado', 'fallida').lt('intentos', MAX_INTENTOS).select('id'),
    'peajes.ingesta.rearmar_fallida');
  if (res.error) {
    // Best-effort: si no se pudo, queda como estaba (duplicado/fallida) y el panel puede reintentarla a mano.
    logger.error('peajes.ingesta.rearmar_fallida', { tenant: tenantId, err: res.error.message });
    return false;
  }
  return (res.data ?? []).length > 0;
}

// ── El proceso (lo llama el cron) ───────────────────────────────────────────

export interface ResumenCola {
  tomados: number;
  procesados: number;
  /** Formato ilegible o error del archivo: quedan `fallida` con su motivo. */
  fallidos: number;
  /** Fallo de infraestructura: vuelven a la cola con backoff. */
  reintentar: number;
  /** El token del claim ya no era el nuestro al cerrar: lo cerró otro. */
  claimPerdido: number;
  /**
   * El barrido de `procesando` vencidos (0856, A35-R12-rendimiento-01): archivos que murieron a mitad de
   * proceso demasiadas veces y se mandaron a `fallida` con motivo. Solo existe si el barrido corrió (migración
   * aplicada): `archivos` > 0 vuelve «parcial» al latido; `estado` dice si no pudo correr (nunca en silencio).
   */
  barrido?: { archivos: number; estado: 'ok' | 'no_disponible' | 'error' };
  /** Los cruces atípicos (T-A2-13) de los archivos procesados: solo conteos, nunca tags ni importes. `fallidos` vuelve «parcial» al latido. */
  atipicos?: { revisados: number; hallazgos: number; fallidos: number };
  /** El vínculo cruce→viaje (T-A2-21): solo existe si la flota lo activó. Conteos, nunca unidades ni importes. */
  vinculos?: { calculados: number; fallidos: number };
  /** El protocolo de discrepancia geográfica (T-A2-37): candidatos críticos de `unidad_inmovilizada` avisados. */
  discrepancia?: { evaluados: number; enviados: number; sinDestinatario: number; pendientes: number };
}

/** La RPC del barrido aún no existe en la base (migración 0856 sin aplicar). */
function rpcInexistente(e: { code?: string; message?: string }): boolean {
  return e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist/i.test(e.message ?? '');
}

/**
 * Manda a `fallida`, con motivo legible, los archivos `procesando` con el lease vencido que ya agotaron el
 * tope de intentos (o llevan demasiado vencidos) — el claim ya no los entrega (0856). Avisa en la bitácora del
 * agente de cada flota: no es silencioso. Tolera una base sin la migración (dice `no_disponible`, no lanza), y
 * ningún fallo del barrido tumba el procesamiento de la cola.
 */
export async function barrerColaPeajes(): Promise<NonNullable<ResumenCola['barrido']>> {
  const admin = supabaseAdmin();
  let res;
  try {
    res = await acotada(admin.rpc('peaje_archivo_barrer_vencidos', { p_max_intentos: TOPE_VENCIDOS, p_gracia_minutos: GRACIA_VENCIDOS_MIN }), 'peajes.cola.barrer');
  } catch (e) {
    logger.error('peajes.cola.barrido_fallo', { codigo: codigoDeError(e) });
    return { archivos: 0, estado: 'error' };
  }
  if (res.error) {
    if (rpcInexistente(res.error)) {
      logger.warn('peajes.cola.barrido_no_disponible', { motivo: 'falta la migración 0856: la cola corre sin barrido de procesando vencidos' });
      return { archivos: 0, estado: 'no_disponible' };
    }
    logger.error('peajes.cola.barrido_fallo', { err: res.error.message });
    return { archivos: 0, estado: 'error' };
  }
  const filas = (res.data ?? []) as Array<{ id: string; tenant_id: string; nombre: string; intentos: number }>;
  for (const f of filas) {
    logger.error('peajes.cola.barrido_vencido', { archivo: f.id, tenant: f.tenant_id, intentos: f.intentos });
    try {
      const ahora = new Date();
      await registrarCorrida(f.tenant_id, 'peajes', {
        inicio: ahora, fin: ahora, estado: 'fallo', disparo: 'cron',
        error: `«${f.nombre}» se detuvo: el sistema lo intentó ${f.intentos} ${f.intentos === 1 ? 'vez' : 'veces'} y no alcanzó a terminarlo (suele pasar con archivos muy grandes). Se conserva para reprocesarlo desde el panel; si se repite, divídelo en archivos más chicos o avisa a soporte.`.slice(0, 500),
      });
    } catch (e) {
      logger.error('peajes.cola.barrido_aviso_fallo', { archivo: f.id, codigo: codigoDeError(e) });
    }
  }
  return { archivos: filas.length, estado: 'ok' };
}

const minutos = (n: number) => new Date(Date.now() + n * 60_000).toISOString();

/**
 * Lo que sigue a un desglose ya importado y cruzado: atípicos, vínculo cruce→viaje, aviso a la oficina y protocolo de
 * discrepancia geográfica (el aviso crítico de unidad inmovilizada). Lo comparten el cron de la cola y la subida
 * manual del panel (A37-A2-09: antes lo subido a mano nunca disparaba esto). Nunca lanza: cada paso va blindado y
 * su fallo solo se cuenta/registra, jamás reabre ni tumba un archivo ya procesado.
 */
export async function posProcesarDesglose(
  tenantId: string, desgloseId: string, archivoId: string | null, r: ResumenCola, disparo: 'cron' | 'manual' = 'cron',
  avisar: (tenantId: string, desgloseId: string) => Promise<unknown> = avisarDesgloseConciliado,
  avisarDiscrepancias: typeof avisarDiscrepanciasDesglose = avisarDiscrepanciasDesglose,
): Promise<void> {
  // Los cruces atípicos (T-A2-13): solo si la flota los activó, sobre este desglose + las decenas previas del
  // mes. Va DESPUÉS de cerrar: su fallo nunca reabre ni tumba un archivo ya procesado (queda `parcial` en el latido).
  // `revisarAtipicosDeDesglose` no lanza: devuelve `fallo` y ya dejó el log `cron.peajes.atipicos_fallo`; aquí solo se cuenta.
  try {
    const rev = await revisarAtipicosDeDesglose(tenantId, desgloseId, disparo);
    // Solo existe cuando el detector corrió (activado por la flota): apagado no ensucia el resumen.
    if (rev.estado === 'ok') { r.atipicos ??= { revisados: 0, hallazgos: 0, fallidos: 0 }; r.atipicos.revisados++; r.atipicos.hallazgos += rev.hallazgos; }
    else if (rev.estado === 'fallo') { r.atipicos ??= { revisados: 0, hallazgos: 0, fallidos: 0 }; r.atipicos.fallidos++; }
  } catch (e) {
    r.atipicos ??= { revisados: 0, hallazgos: 0, fallidos: 0 };
    r.atipicos.fallidos++;
    logger.error('cron.peajes.atipicos_fallo', { archivo: archivoId, codigo: codigoDeError(e) });
  }
  // El vínculo cruce→viaje (T-A2-21): solo si la flota lo activó; recalculable y aparte de `desglose_peaje_linea.viaje_id`.
  // Va DESPUÉS de cerrar y no lanza (devuelve `fallo` y deja el log); aquí solo se cuenta.
  try {
    const vin = await vincularDesglose(tenantId, desgloseId);
    if (vin.estado === 'ok') { r.vinculos ??= { calculados: 0, fallidos: 0 }; r.vinculos.calculados++; }
    else if (vin.estado === 'fallo') { r.vinculos ??= { calculados: 0, fallidos: 0 }; r.vinculos.fallidos++; }
  } catch (e) {
    r.vinculos ??= { calculados: 0, fallidos: 0 };
    r.vinculos.fallidos++;
    logger.error('cron.peajes.vinculos_fallo', { archivo: archivoId, codigo: codigoDeError(e) });
  }
  // El aviso a la oficina (0563) va DESPUÉS de cerrar: su fallo nunca reabre ni tumba un archivo ya
  // procesado (el barrido del cron lo reintenta). Nunca lanza, pero se blinda de todos modos.
  try { await avisar(tenantId, desgloseId); } catch (e) {
    logger.error('peajes.cola.aviso', { archivo: archivoId, err: e instanceof Error ? e.message : String(e) });
  }
  // El protocolo de discrepancia geográfica (T-A2-37): candidatos críticos de `unidad_inmovilizada`
  // de ESTE desglose. Va DESPUÉS de cerrar, igual que `atipicos`/`vinculos`: un fallo aquí no reabre
  // ni tumba el archivo, y el candidato sigue visible en la pantalla de revisión aunque el aviso falle.
  try {
    const disc = await avisarDiscrepancias(tenantId, desgloseId);
    if (disc.evaluados > 0) {
      r.discrepancia ??= { evaluados: 0, enviados: 0, sinDestinatario: 0, pendientes: 0 };
      r.discrepancia.evaluados += disc.evaluados;
      r.discrepancia.enviados += disc.enviados;
      r.discrepancia.sinDestinatario += disc.sinDestinatario;
      r.discrepancia.pendientes += disc.pendientes;
    }
  } catch (e) {
    r.discrepancia ??= { evaluados: 0, enviados: 0, sinDestinatario: 0, pendientes: 0 };
    r.discrepancia.pendientes += 1;
    logger.error('cron.peajes.discrepancia_fallo', { archivo: archivoId, codigo: codigoDeError(e) });
  }
}

/** Lo que un solo archivo puede ocupar de una corrida: pasado, vuelve a la cola (con su intento contado) y siguen los demás. */
const PLAZO_ARCHIVO_MS = 90_000;

interface ArchivoReclamado { id: string; tenant_id: string; nombre: string; proveedor: string | null; intentos: number; reclamo: string }

/**
 * Toma UN archivo. El intento se cuenta al tomarlo, así que se toma justo antes de trabajarlo: tomar varios de golpe le gastaba el
 * intento a los que esperaban detrás de uno que tumbaba el proceso. `propio` = el de la subida manual, sin tocar los de otras flotas.
 */
async function reclamarArchivo(lease: number, propio?: { tenantId: string; archivoId: string }): Promise<ArchivoReclamado | null> {
  const admin = supabaseAdmin();
  if (propio) {
    const r = await acotada(admin.rpc('peaje_archivo_reclamar_propio', { p_tenant: propio.tenantId, p_archivo: propio.archivoId, p_lease_segundos: lease }), 'peajes.cola.reclamar_propio');
    if (!r.error) return ((r.data ?? []) as ArchivoReclamado[])[0] ?? null;
    if (!rpcInexistente(r.error)) throw new Error(`peajes.cola.reclamar_propio: ${r.error.message}`);
    // Falta la migración 1057: el archivo se queda en la cola y lo toma el cron.
    logger.warn('peajes.cola.reclamar_propio_no_disponible', { tenant: propio.tenantId });
    return null;
  }
  const claim = await acotada(admin.rpc('peaje_archivo_reclamar', { p_limite: 1, p_lease_segundos: lease }), 'peajes.cola.reclamar');
  if (claim.error) throw new Error(`peajes.cola.reclamar: ${claim.error.message}`);
  return ((claim.data ?? []) as ArchivoReclamado[])[0] ?? null;
}

export async function procesarColaPeajes(
  opciones: {
    limite?: number; leaseSegundos?: number;
    /** Después de este instante no se EMPIEZA otro archivo. */
    venceEn?: number;
    /** El proceso muere en este instante: el plazo de cada archivo nunca lo rebasa. */
    terminaEn?: number;
    /** Solo este archivo de esta flota (la subida manual). */
    propio?: { tenantId: string; archivoId: string };
    avisar?: (tenantId: string, desgloseId: string) => Promise<unknown>;
    avisarDiscrepancias?: typeof avisarDiscrepanciasDesglose;
  } = {},
): Promise<ResumenCola> {
  const avisar = opciones.avisar ?? avisarDesgloseConciliado;
  const avisarDiscrepancias = opciones.avisarDiscrepancias ?? avisarDiscrepanciasDesglose;
  const limite = opciones.limite ?? 5;
  const lease = opciones.leaseSegundos ?? LEASE_SEGUNDOS;
  const r: ResumenCola = { tomados: 0, procesados: 0, fallidos: 0, reintentar: 0, claimPerdido: 0 };

  // Antes de reclamar: lo agotado se cierra (y se avisa) para que no ocupe el lote ni la ventana de la corrida.
  r.barrido = await barrerColaPeajes();

  for (let n = 0; n < (opciones.propio ? 1 : limite); n++) {
    if (opciones.venceEn !== undefined && Date.now() > opciones.venceEn) break;
    let a: ArchivoReclamado | null;
    try { a = await reclamarArchivo(lease, opciones.propio); } catch (e) {
      if (n === 0) throw e;
      logger.error('peajes.cola.reclamar', { codigo: codigoDeError(e) }); // lo ya procesado en esta corrida sí cuenta
      break;
    }
    if (!a) break;
    await procesarArchivoReclamado(a, r, Math.min(Date.now() + PLAZO_ARCHIVO_MS, opciones.terminaEn ?? Infinity), avisar, avisarDiscrepancias);
  }
  return r;
}

/** Importa, cruza y cierra UN archivo ya tomado. No lanza: su fallo es solo suyo. */
async function procesarArchivoReclamado(
  a: ArchivoReclamado, r: ResumenCola, venceEn: number,
  avisar: (tenantId: string, desgloseId: string) => Promise<unknown>, avisarDiscrepancias: typeof avisarDiscrepanciasDesglose,
): Promise<void> {
  const admin = supabaseAdmin();
  r.tomados++;
  const cerrar = async (cambios: Record<string, unknown>): Promise<boolean> => {
    const res = await acotada(admin.from('peaje_ingesta_archivo').update(cambios)
      .eq('id', a.id).eq('tenant_id', a.tenant_id).eq('reclamo', a.reclamo).eq('estado', 'procesando').select('id'), 'peajes.cola.cerrar');
    if (res.error) throw new Error(`peajes.cola.cerrar: ${res.error.message}`);
    const cerrado = (res.data ?? []).length > 0;
    if (!cerrado) {
      r.claimPerdido++;
      logger.warn('peajes.cola.claim_perdido', { archivo: a.id, tenant: a.tenant_id });
    }
    return cerrado;
  };

  const inicio = new Date();
  try {
    const cont = await acotada(admin.from('peaje_ingesta_archivo').select('contenido')
      .eq('id', a.id).eq('tenant_id', a.tenant_id).maybeSingle(), 'peajes.cola.contenido');
    if (cont.error) throw new Error(cont.error.message);
    const buffer = bufferDeBytea(cont.data?.contenido);
    if (!buffer) throw new Error('el archivo en cola no tiene contenido legible');

    const imp = await importarDesglose(a.tenant_id, { nombre: a.nombre, buffer, proveedor: a.proveedor ?? undefined, ingestaArchivoId: a.id, venceEn });
    // La base no dejó guardar: es de infraestructura, NO del archivo. Va por el
    // camino del reintento con backoff, no a «fallida» por formato.
    if (!imp.ok && imp.causa === 'infraestructura') throw new Error(imp.motivo);
    if (!imp.ok) {
      // El formato no se entendió: reintentar no lo arregla. Queda fallida CON el
      // motivo (nombra los encabezados leídos) y conserva el contenido para
      // reprocesarlo desde el panel cuando se declare el mapeo.
      if (await cerrar({ estado: 'fallida', ultimo_error: imp.motivo.slice(0, 1000), reclamado_hasta: null })) {
        r.fallidos++;
        await registrarCorrida(a.tenant_id, 'peajes', {
          inicio, fin: new Date(), estado: 'fallo', disparo: 'cron',
          error: `${`No se pudo leer «${a.nombre}»: ${imp.motivo}`.slice(0, 420)} Corrige el archivo y vuelve a subirlo.`,
        });
      }
      return;
    }
    const cruce = await conciliarDesglose(a.tenant_id, imp.desgloseId, 'cron', venceEn);
    // A2P-06: un cruce que dejó líneas sin escribir NO cierra el archivo ni avisa sobre datos a medias: va por el reintento con backoff
    // (reimportar no duplica: el desglose se reconoce por `ingesta_archivo_id`).
    if (cruce.noEscritas > 0) throw new Error(`el cruce dejó ${cruce.noEscritas} líneas sin escribir; se reintenta`);
    if (await cerrar({
      estado: 'procesada', contenido: null, desglose_id: imp.desgloseId, procesada_en: new Date().toISOString(),
      ultimo_error: null, reclamo: null, reclamado_hasta: null,
    })) {
      r.procesados++;
      await posProcesarDesglose(a.tenant_id, imp.desgloseId, a.id, r, 'cron', avisar, avisarDiscrepancias);
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    logger.error('peajes.cola.fallo', { archivo: a.id, tenant: a.tenant_id, intentos: a.intentos, codigo: codigoDeError(e) });
    const agotado = a.intentos >= MAX_INTENTOS;
    const cambios = agotado
      ? { estado: 'fallida', ultimo_error: `Se agotaron ${MAX_INTENTOS} intentos: ${msg}`.slice(0, 1000), reclamado_hasta: null }
      : {
        estado: 'pendiente', ultimo_error: msg.slice(0, 1000), reclamo: null, reclamado_hasta: null,
        proximo_intento_en: minutos(BACKOFF_MIN[Math.min(a.intentos - 1, BACKOFF_MIN.length - 1)] ?? 30),
      };
    try {
      if (await cerrar(cambios)) {
        if (agotado) {
          r.fallidos++;
          // Quien ve la bitácora no lee el error de la base: causa + qué hacer, sin el mensaje técnico.
          await registrarCorrida(a.tenant_id, 'peajes', {
            inicio, fin: new Date(), estado: 'fallo', disparo: 'cron',
            error: `No se pudo procesar «${a.nombre}» después de ${MAX_INTENTOS} intentos por un problema temporal del sistema. Vuelve a subirlo; si se repite, avisa a soporte.`.slice(0, 500),
          });
        } else r.reintentar++;
      }
    } catch (e2) {
      // Ni siquiera se pudo anotar: el lease vence solo y el siguiente cron lo recupera.
      logger.error('peajes.cola.fallo_al_cerrar', { archivo: a.id, err: e2 instanceof Error ? e2.message : String(e2) });
      r.reintentar++;
    }
  }
}

// ── La subida manual del panel (A37-A2-09) ──────────────────────────────────

export type ResultadoSubidaPanel =
  | { ok: true; estado: 'procesado'; desgloseId: string; totalLineas: number; cuadra: number; noCuadra: number; sinContraparte: number; avisos: string[] }
  | { ok: true; estado: 'en_cola'; mensaje: string }
  | { ok: false; motivo: string };

/**
 * Sube un desglose a mano POR LA MISMA COLA que el correo, el SFTP y la API (A37-A2-09). Antes el panel llamaba a
 * `importarDesglose` + `conciliarDesglose` directo: no pasaba por la huella (el mismo xlsx dos veces, o a mano y luego por
 * correo, dejaba dos desgloses vigentes) y lo subido a mano nunca disparaba atípicos, vínculos, aviso a la oficina ni el aviso
 * crítico de unidad inmovilizada, que solo corrían en `procesarColaPeajes`. Ahora: se encola (dedup por huella, tope de la
 * flota), se procesa en línea con el MISMO procesador del cron (con sus pasos posteriores) y, si todavía no le toca, queda en
 * cola para el siguiente ciclo. El periodo declarado se aplica al desglose ya creado; si no alcanza a procesarse en línea se
 * pide declararlo después desde el detalle (la cola no lo guarda).
 */
export async function subirDesglosePorCola(
  tenantId: string,
  archivo: { nombre: string; buffer: Buffer; proveedor?: string; periodo?: { desde: string; hasta: string } | null },
  deps: { procesar?: typeof procesarColaPeajes } = {},
): Promise<ResultadoSubidaPanel> {
  const nombre = archivo.nombre.replace(/[\\/\u0000-\u001f]+/g, '_').trim().slice(0, 255);
  if (!nombre || !EXT_ACEPTADAS.test(nombre)) return { ok: false, motivo: 'El archivo debe ser Excel (.xlsx/.xls/.ods), CSV/TSV o PDF.' };
  if (archivo.buffer.length === 0) return { ok: false, motivo: 'El archivo está vacío.' };
  if (archivo.buffer.length > MAX_ARCHIVO_INGESTA_BYTES) return { ok: false, motivo: `El archivo pasa de ${MAX_ARCHIVO_INGESTA_BYTES / 1024 / 1024} MB.` };

  let rec = await recibirArchivoPeaje(tenantId, { nombre, proveedor: archivo.proveedor?.trim() || null, contenido: archivo.buffer }, 'panel');
  // A37-A2-08: la huella de un archivo de pull/SFTP cuyo desglose se anuló se conserva (para que el endpoint no lo reimporte
  // solo); la persona que lo sube a propósito desde el panel sí puede: se libera y se vuelve a recibir una vez.
  if (rec.ok && rec.duplicado && rec.estado === 'procesada' && await liberarHuellaDeAnulado(tenantId, rec.id)) {
    rec = await recibirArchivoPeaje(tenantId, { nombre, proveedor: archivo.proveedor?.trim() || null, contenido: archivo.buffer }, 'panel');
  }
  if (!rec.ok) {
    return { ok: false, motivo: rec.codigo === 'cola_llena' ? rec.motivo : 'No se pudo recibir el archivo. Inténtalo de nuevo.' };
  }
  if (rec.duplicado) {
    if (rec.estado === 'procesada') return { ok: false, motivo: 'Este mismo archivo ya se recibió y se procesó (por el panel, el correo u otro canal). Si ese desglose estaba mal, anúlalo y vuelve a subir el archivo.' };
    // Con la sesión de la flota, el mismo archivo que estaba por revisar ya pasó a la cola en `recibirArchivoPeaje` (no llega aquí como duplicado).
    if (rec.estado === 'fallida') return { ok: false, motivo: 'Este mismo archivo ya se recibió y no se pudo leer. Revisa el motivo en Catálogo → Conexión, en «Archivos recibidos», y usa «Reintentar».' };
    return { ok: false, motivo: 'Este mismo archivo ya está en la cola de procesamiento; no hace falta subirlo otra vez.' };
  }

  const procesar = deps.procesar ?? procesarColaPeajes;
  try {
    // F109: solo el archivo que subió esta persona. Antes tomaba «los siguientes de la cola», que podían ser de otra flota.
    await procesar({ propio: { tenantId, archivoId: rec.id }, terminaEn: Date.now() + 45_000 });
  } catch (e) {
    // Si el proceso en línea falla, el archivo sigue en cola y el cron lo toma: no se pierde.
    logger.error('peajes.panel.proceso_en_linea', { tenant: tenantId, codigo: codigoDeError(e) });
  }

  const { data: fila, error } = await estadoArchivoPeaje(tenantId, rec.id);
  if (error || !fila) return { ok: true, estado: 'en_cola', mensaje: 'Archivo recibido. Se procesa en el siguiente ciclo (hasta 15 min); lo verás en la lista de desgloses.' };
  if (fila.estado === 'fallida') {
    const motivo = typeof fila.ultimo_error === 'string' && fila.ultimo_error ? fila.ultimo_error : 'No se pudo leer el archivo.';
    return { ok: false, motivo: `${motivo} El archivo quedó en Catálogo → Conexión, en «Archivos recibidos», para reintentarlo cuando se corrija el mapeo.` };
  }
  if (fila.estado !== 'procesada' || typeof fila.desglose_id !== 'string') {
    return {
      ok: true, estado: 'en_cola',
      mensaje: `Archivo recibido. Todavía no le toca procesarse: queda en cola para el siguiente ciclo (hasta 15 min).${archivo.periodo ? ' Cuando aparezca, declara su periodo desde el detalle del desglose.' : ''}`,
    };
  }
  const avisos: string[] = [];
  if (archivo.periodo) {
    const p = await declararPeriodoDesglose(tenantId, fila.desglose_id, archivo.periodo.desde, archivo.periodo.hasta);
    if (!p.ok) avisos.push(`El archivo se procesó, pero el periodo no se guardó: ${p.motivo}`);
  }
  const res = await resumenConciliacion(tenantId, fila.desglose_id);
  if (!res) return { ok: true, estado: 'en_cola', mensaje: 'Archivo procesado; abre la lista de desgloses para ver su resultado.' };
  return {
    ok: true, estado: 'procesado', desgloseId: fila.desglose_id, totalLineas: res.total,
    cuadra: res.cuadra, noCuadra: res.noCuadra, sinContraparte: res.sinContraparte, avisos,
  };
}

/**
 * Devuelve a la cola un archivo fallido (p. ej. tras declarar el mapeo de columnas) o acepta uno que estaba por revisar (F84). A37-A2-01: los archivos de correo
 * y SFTP entran con proveedor null y su mapeo se busca POR proveedor, así que sin poder declararlo aquí fallaban igual
 * en cada reintento; `proveedor` (opcional) lo fija antes de reencolar. Vacío o ausente = se conserva el que tenía.
 */
export async function reintentarArchivoPeaje(tenantId: string, archivoId: string, proveedor?: string | null): Promise<boolean> {
  const prov = typeof proveedor === 'string' ? proveedor.trim().replace(/\s+/g, ' ') : '';
  if (prov.length > 60) return false;
  const res = await acotada(supabaseAdmin().from('peaje_ingesta_archivo')
    .update({
      estado: 'pendiente', intentos: 0, proximo_intento_en: new Date().toISOString(), ultimo_error: null, reclamo: null, reclamado_hasta: null,
      ...(prov ? { proveedor: prov } : {}),
    })
    .eq('tenant_id', tenantId).eq('id', archivoId).in('estado', ['fallida', 'en_revision']).not('contenido', 'is', null).select('id'), 'peajes.cola.reintentar');
  if (res.error) {
    logger.error('peajes.cola.reintentar', { tenant: tenantId, err: res.error.message });
    return false;
  }
  return (res.data ?? []).length > 0;
}
