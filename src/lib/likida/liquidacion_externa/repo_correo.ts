// ═══════════════════════════════════════════════════════════════════════════
// LIQUIDACIÓN POR CORREO — el ÚNICO acceso a datos nuevo del frente (T-A1-13).
//
// Tablas de las migraciones 0785 (correo del operador, coordinadores, config), 0786 (encabezado del desglose,
// excepciones, estado del pull) y 0787 (cola de entrega por correo + RPC de reclamo).
//
// Reglas de todo este archivo (las de `CLAUDE.md`):
//   · service_role salta RLS: CADA consulta lleva `.eq('tenant_id')`, y toda va por `acotada`;
//   · los errores de Supabase llegan por valor: se revisan y se LANZAN (`exigir`). «No pude leer» jamás es «no hay nada»;
//   · sin la migración (42P01 / PGRST205) las LECTURAS devuelven `{ ok: false, motivo: 'no_disponible' }` en vez de
//     lanzar (patrón de `avisosPendientes`): el módulo convive con una base sin 0785-0787. Las ESCRITURAS lanzan con un
//     mensaje que nombra la migración: nunca fingen haber guardado;
//   · sin selección comodín de columnas; los cambios de estado son UPDATE condicionados (el candado), nunca leer-y-luego-escribir;
//   · lo único que cruza flotas es la RPC `reclamar_entregas_correo` (el cron de envío barre todas en una pasada, como
//     `trabajo.ts`): es una RPC, no un `.from`, y cada fila que devuelve trae su `tenant_id`, al que se ancla TODO lo
//     que se haga después con ella (`marcar*` exigen `tenantId` y el `claim_token`).
//
// Ningún otro archivo nuevo del frente importa `supabaseAdmin`: todo pasa por aquí. El Storage reutiliza los helpers de
// `repo.ts` (bucket `liquidaciones`) y las rutas direccionadas por contenido de `almacen.ts`.
// ═══════════════════════════════════════════════════════════════════════════

import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { acotada } from '../presupuesto';
import { exigir, traerTodo, traerPorIds, type RespuestaPg } from '../pg';
import { DatoInvalido } from '../errores';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { rutaPdfExterno, rutaExcelExterno } from './almacen';
import { subirArchivoExterno, firmarPdfExterno, leerPorId, eventosDe, TIPO_XLSX, type NuevaLiquidacionExterna } from './repo';
import type { CursorDesglose } from './desglose_puerto';
import type { TipoOperadorDesglose } from './desglose_contrato';
import type { PuertoContactos, OperadorContacto } from './contactos_csv';
import type { RolDestinatario } from './correo_destinatarios';
import { correoEmisorEnFormaValida, esDireccionDeLikida, nombreRemitenteSeguro, REMITENTE_DE_SISTEMA } from './remitente_flota_correo';

// ── Tipos públicos ──────────────────────────────────────────────────────────

export type Lectura<T> = { ok: true; valor: T } | { ok: false; motivo: 'no_disponible' };
export type CanalEntrega = 'whatsapp' | 'correo' | 'ambos';
export type EstadoEntregaCorreo = 'pendiente' | 'enviando' | 'enviada' | 'entregada' | 'rebotada' | 'queja' | 'fallida' | 'omitida';
export type TipoExcepcion =
  | 'sin_poliza' | 'operador_no_encontrado' | 'operador_sin_correo' | 'coordinador_sin_correo' | 'total_no_cuadra'
  | 'concepto_prohibido' | 'neto_negativo' | 'tipo_sin_regla' | 'correccion_pendiente' | 'mapeo_invalido'
  | 'unidades_mezcladas';

/** Un revisor del «modo primer mes» (0933): una persona por departamento (nómina, RH…) que recibe copia de cada movimiento. */
export interface Revisor { departamento: string; correo: string }

export interface ConfigCorreo {
  canal: CanalEntrega;
  activa: boolean;
  remitenteNombre: string | null;
  responderA: string | null;
  /**
   * 0933: el correo emisor de la flota (el que da el cliente). Es la dirección de respuesta por omisión cuando `responderA` está
   * vacío (`responderAEfectivo`) y el punto de extensión del transporte propio del cliente (M365/SMTP: `EnvioCorreoPuerto`).
   */
  remitenteCorreo: string | null;
  /** 0933: revisores del modo primer mes (hasta 5, uno por departamento). */
  revisores: Revisor[];
  /** 0933: último día (AAAA-MM-DD, hora de México, inclusive) del modo primer mes; `null` = modo apagado. */
  primerMesHasta: string | null;
  /**
   * 0940 (A1-01): fecha de corte (AAAA-MM-DD, inclusive la mañana de ese día: 00:00 hora de México). Un desglose cuyo periodo TERMINA
   * antes de esta fecha se guarda pero NO se envía (sus entregas quedan `omitida`): evita mandar nóminas viejas al operador, al
   * coordinador y a RH en la primera subida del histórico. `null` = sin corte (se envía todo lo que llegue).
   */
  noEnviarAntes: string | null;
  rhCorreos: string[];
  archivoCorreo: string | null;
  enviaCoordinador: boolean;
  enviaRh: boolean;
  /**
   * C09 (auditoría 30-nov-2026), migración 1017: modo «solo RH». `false` = la flota NO manda el desglose al operador (acuerdo del
   * 17-nov: no se piden correos de operador): no hay entrega al operador ni se abre `operador_sin_correo`, y el panel no pinta «Sin correo».
   * Ausente (base sin la 1017, o quien arma la config a mano) = `true`, el comportamiento de siempre.
   */
  enviaOperador?: boolean;
  /** 1040: recordatorio semanal a quienes revisan con las retenidas sin decidir. Apagado mientras la flota no lo encienda; ausente = apagado. */
  recordatorioRetenidas?: boolean;
  etiquetaViaje: string;
  agruparViaje: boolean;
  conceptosViaje: string[];
  renombres: unknown[];
  conceptosProhibidos: string[];
  tiposQueReciben: string[];
  netoNegativo: 'retener' | 'enviar';
  enviarDesdeHora: number | null;
}

/** Lo que vale cuando la flota no tiene fila: el comportamiento de siempre (WhatsApp), sin enviar nada por correo. */
export const CONFIG_CORREO_POR_DEFECTO: ConfigCorreo = {
  canal: 'whatsapp', activa: false, remitenteNombre: null, responderA: null, remitenteCorreo: null, revisores: [], primerMesHasta: null, noEnviarAntes: null,
  rhCorreos: [], archivoCorreo: null,
  enviaCoordinador: true, enviaRh: true, etiquetaViaje: 'Pago de viaje', agruparViaje: false,
  conceptosViaje: ['Sueldo', 'Viáticos'], renombres: [], conceptosProhibidos: [], tiposQueReciben: ['foraneo', 'local'],
  netoNegativo: 'retener', enviarDesdeHora: null,
};

/**
 * A quién le llegan las respuestas del operador (`Reply-To`): el «Responder a» configurado y, si falta, el correo emisor de la flota
 * (0933). FAIL-CERRADO: sin ninguno de los dos no hay a dónde mandar «responde a este correo» y el envío espera (`null`).
 */
export function responderAEfectivo(c: Pick<ConfigCorreo, 'responderA' | 'remitenteCorreo'>): string | null {
  const r = (c.responderA ?? '').trim();
  if (r !== '') return r;
  const e = (c.remitenteCorreo ?? '').trim();
  return e !== '' ? e : null;
}

/**
 * ¿Está vigente el «modo primer mes» para esta flota hoy? Hay revisores configurados y `hoy` (día de México, AAAA-MM-DD) no pasa de
 * `primerMesHasta`. Apagado por omisión: sin fecha o sin revisores, `false`.
 */
export function modoPrimerMesVigente(c: Pick<ConfigCorreo, 'revisores' | 'primerMesHasta'>, hoy: string): boolean {
  return c.primerMesHasta !== null && c.revisores.length > 0 && hoy <= c.primerMesHasta;
}

export interface ContactoOperador {
  operadorId: string; correo: string | null; correoRebotadoEn: string | null; coordinadorId: string | null;
  /** Nombre del padrón: nombra el adjunto del desglose (26-nov-2026). Ausente si no viene. */
  nombre?: string;
}
export interface Coordinador { id: string; nombre: string | null; correo: string; activo: boolean }

export interface MetaDesglose {
  liquidacionExternaId: string;
  bitacora: string;
  terminal?: string | null;
  poliza?: string | null;
  unidad?: string | null;
  tipoOperador?: TipoOperadorDesglose | null;
  dias?: number | null;
  totalOrigen: 'tms' | 'calculado';
  retenidaMotivo?: string | null;
  /** 0789: número de liquidación y de pago del origen, y todas las bitácoras que la liquidación junta. */
  numeroLiquidacion?: string | null;
  numeroPago?: string | null;
  bitacoras?: string[] | null;
  /** 1003: el número de bitácora que conoce el operador (`Folio` del webhook). NULL = no vino: se muestra `bitacora`. */
  folioOrigen?: string | null;
  /**
   * 0929 (A39-A1-01): 0 = la bitácora original; n ≥ 1 = su corrección `-R<n>` (A37-A1-02). Los índices únicos de la bitácora
   * y del número de liquidación incluyen este número: sin él la corrección (misma bitácora, mismo terminal, mismo número) chocaba
   * con 23505 contra la original y era imposible contra la base real.
   */
  correccionN?: number;
}
export interface Desglose extends Required<Omit<MetaDesglose, 'retenidaMotivo' | 'numeroLiquidacion' | 'numeroPago' | 'bitacoras' | 'correccionN' | 'folioOrigen'>> {
  folioOrigen?: string | null;
  numeroLiquidacion?: string | null;
  numeroPago?: string | null;
  bitacoras?: string[] | null;
  /** 0929: 0 = original; n ≥ 1 = su corrección. Ausente = no se leyó. */
  correccionN?: number;
  enviadoOrigenEn: string | null;
  retenidaMotivo: string | null;
  creadoEn: string;
}

export interface NuevaEntrega {
  liquidacionExternaId: string; generacion?: number; rol: RolDestinatario; correo: string; xlsxRuta?: string | null; xlsxSha256?: string | null;
  disparo?: 'auto' | 'manual' | 'reclamo'; pedidoPor?: string | null;
  /** 0940 (A1-01): `omitida` nace sin cola (no se enviará); `ultimoError` dice por qué. Por omisión, `pendiente`. */
  estado?: 'pendiente' | 'omitida'; ultimoError?: string | null;
}
export interface EntregaCorreo {
  id: string;
  tenantId: string;
  liquidacionExternaId: string;
  generacion: number;
  rol: RolDestinatario;
  correo: string;
  estado: EstadoEntregaCorreo;
  intentos: number;
  proximoIntentoEn: string;
  claimToken: string | null;
  claimExpiraEn: string | null;
  resendId: string | null;
  ultimoError: string | null;
  disparo: string;
  xlsxRuta: string | null;
  xlsxSha256: string | null;
  enviadaEn: string | null;
  entregadaEn: string | null;
  rebotadaEn: string | null;
  creadaEn: string;
}

export interface Excepcion { id: number; claveExterna: string; tipo: TipoExcepcion; detalle: Record<string, unknown>; primeraVez: string; ultimaVez: string; resueltaEn: string | null }
export interface EstadoPull { cursor: CursorDesglose | null; ultimaCorrida: string | null; ultimoExito: string | null; ultimoError: string | null; leidas: number; importadas: number; excepciones: number }
export interface ConteoInsights {
  desgloses: number;
  entregasPorEstado: Partial<Record<EstadoEntregaCorreo, number>>;
  /** Desgloses DISTINTOS que salieron al destinatario (no filas de entrega, que son una por destinatario). A68-FRO-01. */
  desglosesEnviados: number;
  excepcionesAbiertas: number;
}

// ── Utilidades internas ─────────────────────────────────────────────────────

const FORMA_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const TOPE_ERROR = 1000;

type ErrorPg = { message?: string; code?: string } | null;
const tablaAusente = (e: ErrorPg): boolean =>
  !!e && (e.code === '42P01' || e.code === 'PGRST205' || e.code === 'PGRST202' || e.code === '42883'
    || /does not exist|schema cache/i.test(e.message ?? ''));
const esDuplicado = (e: ErrorPg): boolean => !!e && (e.code === '23505' || /duplicate key/i.test(e.message ?? ''));
/**
 * R4-T3: «la FUNCIÓN no existe» y nada más: PGRST202 (PostgREST no la halló en su caché de esquema) o 42883 (Postgres: `undefined_function`).
 * Es lo único que dice «la migración aún no se aplicó». Va por CÓDIGO, no por texto: `tablaAusente` también acepta «does not exist» y «schema
 * cache» sueltos, y una columna que otra migración renombró dentro de la función diría lo mismo sin que la migración falte.
 */
const funcionAusente = (e: ErrorPg): boolean => !!e && (e.code === 'PGRST202' || e.code === '42883');

/** Lanza si la respuesta trae error; si el error es «tabla ausente», lanza uno que nombra la migración. */
function exigirEscritura<T>(res: { data: T | null; error: ErrorPg }, consulta: string): T | null {
  if (tablaAusente(res.error)) throw new Error(`${consulta}: la base no tiene las migraciones 0785-0787 (liquidación por correo)`);
  return exigir(res as { data: T | null; error: { message: string } | null }, consulta);
}

/** Lectura que tolera la ausencia de la migración: `no_disponible` en vez de lanzar. Cualquier otro error lanza. */
function leer<T>(res: { data: T | null; error: ErrorPg }, consulta: string): Lectura<T | null> {
  if (res.error) {
    if (tablaAusente(res.error)) return { ok: false, motivo: 'no_disponible' };
    throw new Error(`${consulta}: ${res.error.message ?? 'error de base'}`);
  }
  return { ok: true, valor: res.data };
}

const recortar = (t: string | null | undefined): string | null => (t == null ? null : String(t).slice(0, TOPE_ERROR));

function normalizarCorreo(c: string | null | undefined, campo: string): string | null {
  const t = (c ?? '').trim().toLowerCase();
  if (t === '') return null;
  if (t.length > 254 || !FORMA_CORREO.test(t)) throw new DatoInvalido(`${campo}: el correo no tiene forma de correo`);
  return t;
}

type Fila = Record<string, unknown>;

// ── Configuración de la flota ───────────────────────────────────────────────

const COLS_CONFIG_BASE =
  'canal, activa, remitente_nombre, responder_a, rh_correos, archivo_correo, envia_coordinador, envia_rh, etiqueta_viaje, '
  + 'agrupar_viaje, conceptos_viaje, renombres, conceptos_prohibidos, tipos_que_reciben, neto_negativo, enviar_desde_hora';
/** Las columnas de la migración 0933. Con una base que aún no la tiene se lee sin ellas (y se dice: `nuevasColumnas` en el log). */
const COLS_CONFIG_0933 = 'remitente_correo, revisores, primer_mes_hasta';
/** La columna de la migración 0940 (fecha de corte). Con una base que aún no la tiene se lee sin ella (sin corte). */
const COLS_CONFIG_0940 = 'no_enviar_antes_de';
const COLS_CONFIG_SIN_0940 = `${COLS_CONFIG_BASE}, ${COLS_CONFIG_0933}`;
const COLS_CONFIG = `${COLS_CONFIG_SIN_0940}, ${COLS_CONFIG_0940}`;
/** C09: la columna de la migración 1017 (modo «solo RH»). Con una base que aún no la tiene se lee sin ella (el operador sigue recibiendo). */
const COLS_CONFIG_CON_1017 = `${COLS_CONFIG}, envia_operador`;
/** 1040: el recordatorio semanal. Con una base que aún no la tiene se lee sin ella (apagado). */
const COLS_CONFIG_CON_1040 = `${COLS_CONFIG_CON_1017}, recordatorio_retenidas`;
const faltaColumna1040 = (e: ErrorPg): boolean => !!e && /recordatorio_retenidas/.test(e.message ?? '');
const faltaColumna1017 = (e: ErrorPg): boolean => !!e && /envia_operador/.test(e.message ?? '');
const faltaColumna0933 = (e: ErrorPg): boolean => !!e && /remitente_correo|revisores|primer_mes_hasta/.test(e.message ?? '');
const faltaColumna0940 = (e: ErrorPg): boolean => !!e && /no_enviar_antes_de/.test(e.message ?? '');

function aRevisores(v: unknown): Revisor[] {
  if (!Array.isArray(v)) return [];
  const salida: Revisor[] = [];
  for (const x of v) {
    if (x && typeof x === 'object' && typeof (x as Revisor).departamento === 'string' && typeof (x as Revisor).correo === 'string') {
      salida.push({ departamento: (x as Revisor).departamento, correo: (x as Revisor).correo });
    }
  }
  return salida;
}

function aConfig(r: Fila): ConfigCorreo {
  const lista = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : []);
  return {
    canal: r.canal as CanalEntrega,
    activa: r.activa === true,
    remitenteNombre: (r.remitente_nombre as string | null) ?? null,
    responderA: (r.responder_a as string | null) ?? null,
    remitenteCorreo: (r.remitente_correo as string | null | undefined) ?? null,
    revisores: aRevisores(r.revisores),
    primerMesHasta: typeof r.primer_mes_hasta === 'string' ? r.primer_mes_hasta.slice(0, 10) : null,
    noEnviarAntes: typeof r.no_enviar_antes_de === 'string' ? r.no_enviar_antes_de.slice(0, 10) : null,
    rhCorreos: lista(r.rh_correos),
    archivoCorreo: (r.archivo_correo as string | null) ?? null,
    enviaCoordinador: r.envia_coordinador !== false,
    enviaRh: r.envia_rh !== false,
    enviaOperador: r.envia_operador !== false,
    recordatorioRetenidas: r.recordatorio_retenidas === true,
    etiquetaViaje: String(r.etiqueta_viaje ?? CONFIG_CORREO_POR_DEFECTO.etiquetaViaje),
    agruparViaje: r.agrupar_viaje === true,
    conceptosViaje: lista(r.conceptos_viaje),
    renombres: Array.isArray(r.renombres) ? (r.renombres as unknown[]) : [],
    conceptosProhibidos: lista(r.conceptos_prohibidos),
    tiposQueReciben: lista(r.tipos_que_reciben),
    netoNegativo: r.neto_negativo === 'enviar' ? 'enviar' : 'retener',
    enviarDesdeHora: r.enviar_desde_hora == null ? null : Number(r.enviar_desde_hora),
  };
}

/** Sin fila ⇒ el defecto (WhatsApp, inactiva). Tabla ausente ⇒ `no_disponible`. Cualquier otro error LANZA. */
export async function leerConfigCorreo(tenantId: string): Promise<Lectura<ConfigCorreo>> {
  // Una sola consulta con las columnas que se pidan: cada respaldo de abajo solo cambia la lista.
  const leerCon = (cols: string) => acotada(supabaseAdmin().from('liquidacion_correo_config')
    .select(cols).eq('tenant_id', tenantId).maybeSingle(), 'liqcorreo.config_leer');
  let res = await leerCon(COLS_CONFIG_CON_1040);
  if (faltaColumna1040((res as unknown as { error: ErrorPg }).error)) {
    logger.warn('liqcorreo.config_sin_1040', {});
    res = await leerCon(COLS_CONFIG_CON_1017);
  }
  // C09: una base sin la 1017 (modo «solo RH») se lee con todo lo demás; el operador sigue recibiendo como siempre.
  if (faltaColumna1017((res as unknown as { error: ErrorPg }).error)) {
    logger.warn('liqcorreo.config_sin_1017', {});
    res = await leerCon(COLS_CONFIG);
  }
  // Una base sin la 0940 (fecha de corte) pero con la 0933: se lee con todo lo demás (los revisores NO se pierden); sin corte.
  if (faltaColumna0940((res as unknown as { error: ErrorPg }).error)) {
    logger.warn('liqcorreo.config_sin_0940', {});
    // H759-2: bajo `cinco_agentes` la fecha de corte es obligatoria. Una base sin la columna NO puede responder «sin corte» (los desgloses
    // históricos nacerían `pendiente` y saldrían como correos reales): falla cerrado, con un error claro y reintentable.
    if ((await perfilDeTenant(tenantId)) === 'cinco_agentes') {
      throw new Error('liqcorreo.config_leer: falta la columna de la fecha de corte (migración 0940) y esta flota la exige; no se asume «sin corte».');
    }
    res = await leerCon(COLS_CONFIG_SIN_0940);
  }
  // Una base sin la 0933 no tiene las columnas nuevas: se lee con las de siempre (el modo primer mes y el correo emisor quedan apagados).
  if (faltaColumna0933((res as unknown as { error: ErrorPg }).error)) {
    logger.warn('liqcorreo.config_sin_0933', {});
    res = await leerCon(COLS_CONFIG_BASE);
  }
  const l = leer(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.config_leer');
  if (!l.ok) return l;
  return { ok: true, valor: l.valor ? aConfig(l.valor) : { ...CONFIG_CORREO_POR_DEFECTO } };
}

export async function guardarConfigCorreo(tenantId: string, c: ConfigCorreo, por: string | null): Promise<void> {
  if (!['whatsapp', 'correo', 'ambos'].includes(c.canal)) throw new DatoInvalido('canal: debe ser whatsapp, correo o ambos');
  if (c.rhCorreos.length > 3) throw new DatoInvalido('rh_correos: máximo 3 correos');
  const rh = c.rhCorreos.map((x) => normalizarCorreo(x, 'rh_correos')).filter((x): x is string => x !== null);
  if (c.enviarDesdeHora != null && !(Number.isInteger(c.enviarDesdeHora) && c.enviarDesdeHora >= 0 && c.enviarDesdeHora <= 23)) {
    throw new DatoInvalido('enviar_desde_hora: debe ser un entero de 0 a 23');
  }
  // 0933: correo emisor y modo primer mes (con sus formas, antes de tocar la base).
  const remitenteCorreo = normalizarCorreo(c.remitenteCorreo, 'remitente_correo');
  // F27 (escaneo de seguridad del 2-dic-2026): los desgloses salen desde el dominio de envío de Likida, y `enviarCorreo` acepta cualquier parte
  // local de ese dominio. La flota no elige ahí: el remitente del sistema (el mismo que se usa sin configurar nada) sí cabe, porque no suplanta nada.
  if (remitenteCorreo !== null && remitenteCorreo !== REMITENTE_DE_SISTEMA && esDireccionDeLikida(remitenteCorreo)) {
    throw new DatoInvalido('remitente_correo: pon un correo de la empresa; las direcciones del dominio de Likida no se pueden elegir (los desgloses salen desde el remitente de Likida y las respuestas llegan al «Responder a»)');
  }
  // R4-T7: lista blanca. El correo emisor tiene que tener la forma ASCII estricta que el envío honra; lo demás (punto final, ancho completo,
  // caracteres de ancho cero, acentos…) se rechaza aquí y, si ya estaba guardado, `correoEmisorDeFlota` lo sustituye al enviar.
  if (remitenteCorreo !== null && correoEmisorEnFormaValida(remitenteCorreo) === null) {
    throw new DatoInvalido('remitente_correo: escribe la dirección solo con letras sin acentos, números y los signos . _ + - (sin espacios ni caracteres especiales)');
  }
  const remitenteNombre = c.remitenteNombre?.trim() || null;
  if (remitenteNombre !== null && nombreRemitenteSeguro(remitenteNombre) === undefined) {
    throw new DatoInvalido('remitente_nombre: escribe el nombre de la empresa (hasta 60 caracteres, en letras latinas), sin direcciones de correo, ligas ni la marca Likida');
  }
  if (c.revisores.length > 5) throw new DatoInvalido('revisores: máximo 5 (uno por departamento)');
  const revisores = c.revisores.map((r) => {
    const departamento = (r.departamento ?? '').trim().toLowerCase();
    if (!/^[a-z_]{2,30}$/.test(departamento)) throw new DatoInvalido('revisores: el departamento va en letras (por ejemplo nomina o rh), de 2 a 30 caracteres');
    const correo = normalizarCorreo(r.correo, 'revisores');
    if (correo === null) throw new DatoInvalido('revisores: cada revisor necesita su correo');
    return { departamento, correo };
  });
  if (new Set(revisores.map((r) => r.departamento)).size !== revisores.length) throw new DatoInvalido('revisores: un solo revisor por departamento');
  if (c.primerMesHasta !== null && !/^\d{4}-\d{2}-\d{2}$/.test(c.primerMesHasta)) throw new DatoInvalido('primer_mes_hasta: debe ser una fecha AAAA-MM-DD');
  if (c.primerMesHasta !== null && revisores.length === 0) throw new DatoInvalido('primer_mes_hasta: el modo primer mes necesita al menos un revisor');
  if (c.noEnviarAntes !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(c.noEnviarAntes) || Number.isNaN(Date.parse(`${c.noEnviarAntes}T00:00:00Z`)))) {
    throw new DatoInvalido('no_enviar_antes_de: debe ser una fecha AAAA-MM-DD');
  }
  // OLA 10 (decisión de Javier): bajo el perfil `cinco_agentes` activar el envío SIN fecha de corte se bloquea. Sin ella, el primer barrido mandaría
  // al correo de los operadores todos los desgloses históricos que el TMS ya trae. Las flotas sin perfil (ya activas) no cambian.
  if (c.activa && c.noEnviarAntes === null && (await perfilDeTenant(tenantId)) === 'cinco_agentes') {
    throw new DatoInvalido('no_enviar_antes_de: para activar el envío de esta flota hay que poner la fecha de corte (desde cuándo se envían desgloses); sin ella saldrían también los históricos.');
  }
  // A37-A1-04: el correo promete «responde a este correo»; sin dirección de respuesta la respuesta cae en el buzón de campañas y se pierde.
  // 0933: la dirección de respuesta es el «Responder a» o, si falta, el correo emisor de la flota.
  if (c.activa && c.canal !== 'whatsapp' && !normalizarCorreo(c.responderA, 'responder_a') && !remitenteCorreo) {
    throw new DatoInvalido('responder_a: es obligatorio para activar el envío por correo (ahí llegan las respuestas del operador); si no lo pones, se usa el correo emisor de la flota, y tampoco hay');
  }
  const fila = {
    tenant_id: tenantId,
    canal: c.canal,
    activa: c.activa,
    remitente_nombre: remitenteNombre,
    responder_a: normalizarCorreo(c.responderA, 'responder_a'),
    rh_correos: rh,
    archivo_correo: normalizarCorreo(c.archivoCorreo, 'archivo_correo'),
    envia_coordinador: c.enviaCoordinador,
    envia_rh: c.enviaRh,
    ...(c.recordatorioRetenidas === undefined ? {} : { recordatorio_retenidas: c.recordatorioRetenidas }),
    etiqueta_viaje: c.etiquetaViaje,
    agrupar_viaje: c.agruparViaje,
    conceptos_viaje: c.conceptosViaje,
    renombres: c.renombres,
    conceptos_prohibidos: c.conceptosProhibidos,
    tipos_que_reciben: c.tiposQueReciben,
    neto_negativo: c.netoNegativo,
    enviar_desde_hora: c.enviarDesdeHora,
    actualizado_en: new Date().toISOString(),
    actualizado_por: por,
  };
  const fila0933 = { remitente_correo: remitenteCorreo, revisores, primer_mes_hasta: c.primerMesHasta };
  const fila0940 = { no_enviar_antes_de: c.noEnviarAntes };
  // H759-3: lo que ya esperaba salir (histórico subido con el envío apagado y SIN corte) y es anterior a la fecha de corte pasa a `omitida`
  // ANTES de guardar/activar. Si esto falla al ACTIVAR, no se activa ni se adelanta nada (fallaría abierto: saldría el histórico).
  if (c.noEnviarAntes !== null) {
    try { await omitirPendientesAnterioresAlCorte(tenantId, c.noEnviarAntes); } catch (e) {
      if (c.activa) throw e;
      logger.warn('liqcorreo.omitir_corte_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
  let res = await acotada(supabaseAdmin().from('liquidacion_correo_config')
    .upsert({ ...fila, ...fila0933, ...fila0940 }, { onConflict: 'tenant_id' }).select('tenant_id'), 'liqcorreo.config_guardar');
  if (faltaColumna0940((res as unknown as { error: ErrorPg }).error)) {
    // Base sin la 0940: sin fecha de corte que guardar se guarda como siempre; con ella, se dice (nunca se finge haber guardado).
    if (c.noEnviarAntes !== null) {
      throw new DatoInvalido('La fecha de corte todavía no está disponible en esta base (falta aplicar la migración 0940). No se guardó nada.');
    }
    res = await acotada(supabaseAdmin().from('liquidacion_correo_config')
      .upsert({ ...fila, ...fila0933 }, { onConflict: 'tenant_id' }).select('tenant_id'), 'liqcorreo.config_guardar');
  }
  if (faltaColumna0933((res as unknown as { error: ErrorPg }).error)) {
    // Base sin la 0933: sin valores nuevos que guardar se guarda como siempre; con ellos, se dice (nunca se finge haber guardado).
    if (remitenteCorreo !== null || revisores.length > 0 || c.primerMesHasta !== null) {
      throw new DatoInvalido('El correo emisor y el modo primer mes todavía no están disponibles en esta base (falta aplicar la migración 0933). No se guardó nada.');
    }
    res = await acotada(supabaseAdmin().from('liquidacion_correo_config')
      .upsert(fila, { onConflict: 'tenant_id' }).select('tenant_id'), 'liqcorreo.config_guardar');
  }
  exigirEscritura(res as unknown as { data: unknown; error: ErrorPg }, 'liqcorreo.config_guardar');
  // A37-S49-01: mientras el envío estaba apagado (o sin «Responder a») sus entregas esperaban horas para no acaparar la cola
  // global; al quedar la flota lista se adelantan a «ya». Es solo puntualidad: si falla, salen en su siguiente turno.
  if (c.activa && c.canal !== 'whatsapp' && (fila.responder_a || remitenteCorreo)) {
    try {
      const ya = new Date().toISOString();
      await acotada(supabaseAdmin().from('liquidacion_entrega_correo')
        .update({ proximo_intento_en: ya }).eq('tenant_id', tenantId).eq('estado', 'pendiente').gt('proximo_intento_en', ya), 'liqcorreo.config_adelantar');
    } catch (e) {
      logger.warn('liqcorreo.config_adelantar_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
}

// ── Contacto del operador y coordinadores ───────────────────────────────────

export async function leerContactoOperador(tenantId: string, operadorId: string): Promise<Lectura<ContactoOperador | null>> {
  const res = await acotada(supabaseAdmin().from('operador')
    .select('id, nombre, correo, correo_rebotado_en, coordinador_id')
    .eq('tenant_id', tenantId).eq('id', operadorId).maybeSingle(), 'liqcorreo.operador_leer');
  const l = leer(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.operador_leer');
  if (!l.ok) return l;
  const r = l.valor;
  return {
    ok: true,
    valor: r ? {
      operadorId: String(r.id),
      correo: (r.correo as string | null) ?? null,
      correoRebotadoEn: (r.correo_rebotado_en as string | null) ?? null,
      coordinadorId: (r.coordinador_id as string | null) ?? null,
      ...(typeof r.nombre === 'string' && r.nombre.trim() !== '' ? { nombre: r.nombre.trim() } : {}),
    } : null,
  };
}

/** Deja en la auditoría un acto sobre el correo de un operador. NUNCA recibe el correo: solo ids. Mejor esfuerzo, no lanza. */
export async function auditarCorreoOperador(tenantId: string, operadorId: string, accion: string, detalle: Record<string, unknown>): Promise<boolean> {
  return anotarBitacora({ tenantId, actor: 'sistema', accion, entidad: 'operador', entidadId: operadorId, detalle });
}

/** Pone el correo SOLO si el operador no tiene uno que funcione (vacío o con rebote). `false` = ya lo tiene (alguien lo puso entre tanto): no se toca. */
export async function registrarCorreoSinVigente(tenantId: string, operadorId: string, correo: string): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('operador').update({ correo: normalizarCorreo(correo, 'correo'), correo_rebotado_en: null })
    .eq('tenant_id', tenantId).eq('id', operadorId).or('correo.is.null,correo.eq.,correo_rebotado_en.not.is.null').select('id'), 'liqcorreo.operador_primer_correo');
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.operador_primer_correo') ?? []).length > 0;
}

/** Cambia el correo y/o el coordinador. Un correo nuevo borra el rebote anterior (era del correo viejo). */
export async function guardarContactoOperador(
  tenantId: string, operadorId: string, cambios: { correo?: string | null; coordinadorId?: string | null },
): Promise<void> {
  const set: Fila = {};
  if (cambios.correo !== undefined) { set.correo = normalizarCorreo(cambios.correo, 'correo'); set.correo_rebotado_en = null; }
  if (cambios.coordinadorId !== undefined) set.coordinador_id = cambios.coordinadorId;
  if (Object.keys(set).length === 0) return;
  const res = await acotada(supabaseAdmin().from('operador').update(set)
    .eq('tenant_id', tenantId).eq('id', operadorId).select('id'), 'liqcorreo.operador_guardar');
  const filas = exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.operador_guardar') ?? [];
  if (filas.length === 0) throw new DatoInvalido('No encontré a ese operador en la flota');
}

const aCoordinador = (r: Fila): Coordinador => ({
  id: String(r.id), nombre: (r.nombre as string | null) ?? null, correo: String(r.correo), activo: r.activo !== false,
});

export async function listarCoordinadores(tenantId: string): Promise<Lectura<Coordinador[]>> {
  const res = await acotada(supabaseAdmin().from('liquidacion_coordinador')
    .select('id, nombre, correo, activo').eq('tenant_id', tenantId).order('correo').order('id').limit(500), 'liqcorreo.coordinadores_listar');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.coordinadores_listar');
  if (!l.ok) return l;
  return { ok: true, valor: (l.valor ?? []).map(aCoordinador) };
}

/** Alta (sin `id`) o edición (con `id`). Un correo ya registrado en la flota ⇒ DatoInvalido, no un 500. */
export async function guardarCoordinador(
  tenantId: string, c: { id?: string; nombre?: string | null; correo: string; activo?: boolean },
): Promise<Coordinador> {
  const correo = normalizarCorreo(c.correo, 'correo');
  if (!correo) throw new DatoInvalido('correo: el coordinador necesita un correo');
  const nombre = c.nombre?.trim() || null;
  const res = c.id
    ? await acotada(supabaseAdmin().from('liquidacion_coordinador').update({ nombre, correo, activo: c.activo ?? true }).eq('tenant_id', tenantId).eq('id', c.id)
      .select('id, nombre, correo, activo').maybeSingle(), 'liqcorreo.coordinador_editar')
    : await acotada(supabaseAdmin().from('liquidacion_coordinador').insert({ tenant_id: tenantId, nombre, correo, activo: c.activo ?? true })
      .select('id, nombre, correo, activo').maybeSingle(), 'liqcorreo.coordinador_crear');
  const r = res as unknown as { data: Fila | null; error: ErrorPg };
  if (esDuplicado(r.error)) throw new DatoInvalido('Ese correo ya está registrado como coordinador en la flota');
  const fila = exigirEscritura(r, 'liqcorreo.coordinador_guardar');
  if (!fila) throw new DatoInvalido('No encontré a ese coordinador en la flota');
  return aCoordinador(fila);
}

// ── Carga de contactos (A37-A1-01) ──────────────────────────────────────────

/** Cuántos operadores de la flota tienen correo cargado: sin ninguno, activar el envío abriría una excepción por cada desglose. */
export async function contarOperadoresConCorreo(tenantId: string): Promise<number> {
  return contarOperadoresPorCorreo(tenantId, true);
}

/** Cuántas personas ACTIVAS de la flota no tienen correo: a ellas no se les puede mandar su desglose. Lanza si no se pudo contar. */
export async function contarOperadoresSinCorreo(tenantId: string): Promise<number> {
  return contarOperadoresPorCorreo(tenantId, false);
}

export interface ContactoEnRegistro { correo: string | null; coordinador: string | null }

/** Correo y coordinador de los operadores de UNA página del registro (siempre de esta flota). Lanza si no se pudo leer: «sin correo» no se afirma a ciegas. */
export async function contactosDeOperadores(tenantId: string, ids: ReadonlyArray<string>): Promise<Map<string, ContactoEnRegistro>> {
  const salida = new Map<string, ContactoEnRegistro>();
  const unicos = [...new Set(ids)];
  // En lotes: un `.in()` de cientos de uuids rebasa el límite de URL del gateway.
  for (let i = 0; i < unicos.length; i += 150) {
    const { data, error } = await acotada(
      supabaseAdmin().from('operador').select('id, correo, coordinador:liquidacion_coordinador!operador_coordinador_tenant_fkey(nombre)')
        .eq('tenant_id', tenantId).in('id', unicos.slice(i, i + 150)),
      'liqcorreo.contactos_operadores',
    );
    if (error) throw new Error(`liqcorreo.contactos_operadores: ${error.message}`);
    for (const f of (data ?? []) as unknown as Array<{ id: string; correo: string | null; coordinador: { nombre: string | null } | null }>) {
      salida.set(f.id, { correo: f.correo ?? null, coordinador: f.coordinador?.nombre ?? null });
    }
  }
  return salida;
}

async function contarOperadoresPorCorreo(tenantId: string, con: boolean): Promise<number> {
  const etiqueta = con ? 'liqcorreo.operadores_con_correo' : 'liqcorreo.operadores_sin_correo';
  const base = supabaseAdmin().from('operador').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId);
  const res = await acotada(con ? base.not('correo', 'is', null) : base.eq('activo', true).is('correo', null), etiqueta);
  const r = res as unknown as { count: number | null; error: ErrorPg };
  if (r.error) throw new Error(`${etiqueta}: ${r.error.message ?? 'error'}`);
  // Con correo: sin conteo es 0, como siempre (cierra: no deja activar el envío). Sin correo: un conteo ausente no es un cero.
  if (!con && typeof r.count !== 'number') throw new Error(`${etiqueta}: la base no devolvió el conteo`);
  return r.count ?? 0;
}

/**
 * Guardia de ACTIVAR el envío por correo (A37-A1-01): con ningún correo de operador cargado, cada desglose abriría
 * `operador_sin_correo` y solo recibirían RH y archivo. Lanza `DatoInvalido` con el camino para cargarlos.
 */
export async function exigirContactosParaActivar(tenantId: string, c: Pick<ConfigCorreo, 'activa' | 'canal'>): Promise<void> {
  if (!c.activa || c.canal === 'whatsapp') return;
  if ((await contarOperadoresConCorreo(tenantId)) === 0) {
    // Es guardia de ACTIVAR: con el envío por correo ya encendido, guardar otro ajuste (p. ej. qué tipos reciben) no activa nada y antes se
    // rechazaba entero. Si no se puede leer lo guardado, la guardia se queda puesta.
    const previa = await leerConfigCorreo(tenantId);
    if (previa.ok && previa.valor.activa && previa.valor.canal !== 'whatsapp') return;
    throw new DatoInvalido('Antes de activar el envío por correo carga los correos de los operadores (POST /v1/liquidaciones-externas/contactos): hoy ninguno tiene correo y cada desglose quedaría como excepción «operador sin correo».');
  }
}

/** El adaptador real de `aplicarContactos` sobre este repo: todo acotado a la flota, sin tocar `telefono`. */
export function puertoContactosReal(tenantId: string): PuertoContactos {
  return {
    async buscarOperadores(numeros) {
      const salida = new Map<string, OperadorContacto[]>();
      const unicos = [...new Set(numeros)];
      for (let i = 0; i < unicos.length; i += 200) {
        const res = await acotada(supabaseAdmin().from('operador')
          .select('id, numero_empleado, correo, coordinador_id').eq('tenant_id', tenantId).in('numero_empleado', unicos.slice(i, i + 200))
          .order('id').limit(1000), 'liqcorreo.contactos_buscar');
        const r = res as unknown as { data: Fila[] | null; error: ErrorPg };
        for (const f of exigirEscritura(r, 'liqcorreo.contactos_buscar') ?? []) {
          const k = String(f.numero_empleado);
          salida.set(k, [...(salida.get(k) ?? []), {
            id: String(f.id), correo: (f.correo as string | null) ?? null, coordinadorId: (f.coordinador_id as string | null) ?? null,
          }]);
        }
      }
      return salida;
    },
    async asegurarCoordinador({ correo, nombre }) {
      const c = normalizarCorreo(correo, 'correo');
      if (!c) throw new DatoInvalido('correo: el coordinador necesita un correo');
      const buscar = async (): Promise<Fila | null> => {
        const res = await acotada(supabaseAdmin().from('liquidacion_coordinador')
          .select('id, nombre').eq('tenant_id', tenantId).eq('correo', c).maybeSingle(), 'liqcorreo.coordinador_buscar');
        return exigirEscritura(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.coordinador_buscar');
      };
      const previo = await buscar();
      if (previo) {
        if (nombre && !previo.nombre) {
          await acotada(supabaseAdmin().from('liquidacion_coordinador').update({ nombre }).eq('tenant_id', tenantId).eq('id', String(previo.id)), 'liqcorreo.coordinador_nombre');
        }
        return { id: String(previo.id), creado: false };
      }
      try {
        const nuevo = await guardarCoordinador(tenantId, { nombre, correo: c });
        return { id: nuevo.id, creado: true };
      } catch (e) {
        // La carrera de dos cargas: el otro proceso lo creó entre la lectura y la inserción.
        const ya = await buscar();
        if (ya) return { id: String(ya.id), creado: false };
        throw e;
      }
    },
    async guardarContacto(operadorId, cambios) {
      await guardarContactoOperador(tenantId, operadorId, cambios);
    },
    // A37-S48-06: el puerto NO traía esta consulta, así que el choque con otro operador de la flota nunca se detectaba.
    // Los correos se guardan en minúsculas (el import los normaliza); se consulta por igualdad y se descartan en memoria
    // los operadores que el propio archivo va a tocar. Un error de lectura LANZA: sin saberlo, no se escribe.
    async correosEnUsoPorOtros(correos, excluirOperadorIds) {
      const excluidos = new Set(excluirOperadorIds);
      const ocupados = new Set<string>();
      const lista = [...new Set(correos.map((c) => c.toLowerCase()))];
      for (let i = 0; i < lista.length; i += 200) {
        const res = await acotada(supabaseAdmin().from('operador')
          .select('id, correo').eq('tenant_id', tenantId).in('correo', lista.slice(i, i + 200))
          .order('id').limit(1000), 'liqcorreo.contactos_choques');
        const r = res as unknown as { data: Fila[] | null; error: ErrorPg };
        for (const f of exigirEscritura(r, 'liqcorreo.contactos_choques') ?? []) {
          if (!excluidos.has(String(f.id)) && typeof f.correo === 'string') ocupados.add(f.correo.toLowerCase());
        }
      }
      return ocupados;
    },
  };
}

// ── Encabezado del desglose ─────────────────────────────────────────────────

/** Una fila por liquidación (clave primaria). Reintentar la misma no duplica ni pisa: devuelve `false`. */
export async function insertarDesglose(tenantId: string, m: MetaDesglose): Promise<boolean> {
  const fila = {
    liquidacion_externa_id: m.liquidacionExternaId, tenant_id: tenantId, bitacora: m.bitacora,
    terminal: m.terminal ?? null, poliza: m.poliza ?? null, unidad: m.unidad ?? null,
    tipo_operador: m.tipoOperador ?? null, dias: m.dias ?? null, total_origen: m.totalOrigen,
    retenida_motivo: recortar(m.retenidaMotivo),
    // 0789: solo si vienen, para no exigir las columnas nuevas a quien no las usa.
    ...(m.numeroLiquidacion != null ? { numero_liquidacion: m.numeroLiquidacion } : {}),
    ...(m.numeroPago != null ? { numero_pago: m.numeroPago } : {}),
    // 1003: solo si viene (sin la columna, quien no manda folio sigue insertando como siempre).
    ...(m.folioOrigen != null ? { folio_origen: m.folioOrigen } : {}),
    ...(m.bitacoras != null ? { bitacoras: m.bitacoras } : {}),
    // 0929: solo una corrección lo manda (sin la columna, la original sigue insertándose como siempre).
    ...(m.correccionN ? { correccion_n: m.correccionN } : {}),
  };
  const res = await acotada(supabaseAdmin().from('liquidacion_desglose').insert(fila).select('liquidacion_externa_id'), 'liqcorreo.desglose_insertar');
  const r = res as unknown as { data: unknown; error: ErrorPg };
  if (esDuplicado(r.error)) return false;
  exigirEscritura(r, 'liqcorreo.desglose_insertar');
  return true;
}

const COLS_DESGLOSE =
  'liquidacion_externa_id, bitacora, folio_origen, terminal, poliza, unidad, tipo_operador, dias, total_origen, enviado_origen_en, retenida_motivo, correccion_n, created_at';

function aDesglose(r: Fila): Desglose {
  return {
    liquidacionExternaId: String(r.liquidacion_externa_id), bitacora: String(r.bitacora), folioOrigen: (r.folio_origen as string | null) ?? null,
    terminal: (r.terminal as string | null) ?? null, poliza: (r.poliza as string | null) ?? null,
    unidad: (r.unidad as string | null) ?? null, tipoOperador: (r.tipo_operador as Desglose['tipoOperador']) ?? null,
    dias: r.dias == null ? null : Number(r.dias), totalOrigen: r.total_origen as 'tms' | 'calculado',
    enviadoOrigenEn: (r.enviado_origen_en as string | null) ?? null, retenidaMotivo: (r.retenida_motivo as string | null) ?? null,
    ...(r.correccion_n != null ? { correccionN: Number(r.correccion_n) } : {}),
    creadoEn: String(r.created_at),
  };
}

/** El encabezado de UN desglose (para el detalle). `null` = no hay fila; `no_disponible` = no se pudo leer. */
export async function leerDesglose(tenantId: string, liquidacionId: string): Promise<Lectura<Desglose | null>> {
  const res = await acotada(supabaseAdmin().from('liquidacion_desglose').select(COLS_DESGLOSE)
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).maybeSingle(), 'liqcorreo.desglose_leer');
  const l = leer(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.desglose_leer');
  if (!l.ok) return l;
  return { ok: true, valor: l.valor ? aDesglose(l.valor) : null };
}

/**
 * Quita la retención de un desglose (una persona decidió enviarlo). UPDATE condicionado a que siga retenido: dos clics seguidos
 * no se pisan y la segunda llamada devuelve `false`.
 */
export async function liberarRetencionDesglose(tenantId: string, liquidacionId: string): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('liquidacion_desglose').update({ retenida_motivo: null })
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).not('retenida_motivo', 'is', null).select('liquidacion_externa_id'),
  'liqcorreo.desglose_liberar');
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.desglose_liberar') ?? []).length > 0;
}

/**
 * N7 (re-auditoría 1-dic-2026): TOMA la decisión final de «Necesitan atención» (liberar/descartar) con un UPDATE condicionado a que
 * nadie la haya tomado (mig. 1026). `true` = es nuestra; `false` = otra persona ya decidió; `null` = la base no tiene la 1026 (sin
 * candado, como antes).
 */
/** R4: una decisión «liberar» tomada que sigue retenida pasados estos minutos se considera colgada y se puede retomar. */
export const VENCE_DECISION_LIBERAR_MS = 10 * 60 * 1000;
export async function tomarDecisionFinal(tenantId: string, liquidacionId: string, accion: 'liberar' | 'descartar', ahora: Date): Promise<boolean | null> {
  const etiqueta = 'liqcorreo.decision_final_tomar';
  // R4 (re-auditoría 2): un «liberar» que murió tras tomar la decisión y ANTES de quitar la retención dejaba `ya_decidida` para siempre
  // sin entregas. Se puede RETOMAR (misma acción, sigue retenida, tomada hace más de VENCE_DECISION_LIBERAR_MS): `liberarEnvio` es
  // idempotente (entregas con clave única; la retención se quita con UPDATE condicionado), así que retomarla no duplica nada.
  const base = supabaseAdmin().from('liquidacion_desglose').update({ decision_final: accion, decision_final_en: ahora.toISOString() })
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId);
  const filtrada = accion === 'liberar'
    ? base.or(`decision_final.is.null,and(decision_final.eq.liberar,retenida_motivo.not.is.null,decision_final_en.lt.${new Date(ahora.getTime() - VENCE_DECISION_LIBERAR_MS).toISOString()})`)
    : base.is('decision_final', null);
  const res = await acotada(filtrada.select('liquidacion_externa_id'), etiqueta);
  const r = res as unknown as { data: Fila[] | null; error: ErrorPg };
  if (r.error && /decision_final/.test(r.error.message ?? '')) return null;
  return (exigirEscritura(r, etiqueta) ?? []).length > 0;
}

/** N7: suelta la decisión final tomada si la acción no se completó (solo si sigue siendo la misma). */
export async function soltarDecisionFinal(tenantId: string, liquidacionId: string, accion: 'liberar' | 'descartar'): Promise<void> {
  const etiqueta = 'liqcorreo.decision_final_soltar';
  const res = await acotada(supabaseAdmin().from('liquidacion_desglose').update({ decision_final: null, decision_final_en: null })
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).eq('decision_final', accion).select('liquidacion_externa_id'), etiqueta);
  exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta);
}

export interface FiltroDesgloses { bitacora?: string; terminal?: string; soloRetenidos?: boolean; limite?: number }
export interface CursorLista { creadoEn: string; id: string }

/** Keyset descendente por `(created_at, liquidacion_externa_id)`. `siguiente` es null cuando ya no hay más. */
export async function listarDesgloses(
  tenantId: string, filtro: FiltroDesgloses = {}, cursor: CursorLista | null = null,
): Promise<Lectura<{ items: Desglose[]; siguiente: CursorLista | null }>> {
  const limite = Math.min(Math.max(Math.trunc(filtro.limite ?? 50), 1), 200);
  let q = supabaseAdmin().from('liquidacion_desglose')
    .select(filtro.soloRetenidos ? `${COLS_DESGLOSE}, liquidacion_externa!inner(fuera_de_totales)` : COLS_DESGLOSE).eq('tenant_id', tenantId);
  if (filtro.bitacora) q = q.eq('bitacora', filtro.bitacora);
  if (filtro.terminal) q = q.eq('terminal', filtro.terminal);
  // Retenido de verdad: el histórico omitido lleva motivo pero ni se envía ni espera a nadie (decisión del dueño, 23-dic-2026).
  if (filtro.soloRetenidos) q = q.not('retenida_motivo', 'is', null).not('retenida_motivo', 'like', `${MARCA_RETENIDA_OMITIDA}%`)
    .is('liquidacion_externa.fuera_de_totales', null);
  if (cursor) {
    q = q.or(`created_at.lt.${cursor.creadoEn},and(created_at.eq.${cursor.creadoEn},liquidacion_externa_id.lt.${cursor.id})`);
  }
  const res = await acotada(q.order('created_at', { ascending: false }).order('liquidacion_externa_id', { ascending: false }).limit(limite + 1),
  'liqcorreo.desgloses_listar');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.desgloses_listar');
  if (!l.ok) return l;
  const filas = l.valor ?? [];
  const hayMas = filas.length > limite;
  const items = filas.slice(0, limite).map(aDesglose);
  const ultimo = items[items.length - 1];
  return { ok: true, valor: { items, siguiente: hayMas && ultimo ? { creadoEn: ultimo.creadoEn, id: ultimo.liquidacionExternaId } : null } };
}

// ── Entregas por correo ─────────────────────────────────────────────────────

const COLS_ENTREGA =
  'id, tenant_id, liquidacion_externa_id, generacion, rol, correo, estado, intentos, proximo_intento_en, claim_token, claim_expira_en, '
  + 'resend_id, ultimo_error, disparo, xlsx_ruta, xlsx_sha256, enviada_en, entregada_en, rebotada_en, created_at';

function aEntrega(r: Fila): EntregaCorreo {
  return {
    id: String(r.id), tenantId: String(r.tenant_id), liquidacionExternaId: String(r.liquidacion_externa_id),
    generacion: Number(r.generacion), rol: r.rol as RolDestinatario, correo: String(r.correo), estado: r.estado as EstadoEntregaCorreo,
    intentos: Number(r.intentos), proximoIntentoEn: String(r.proximo_intento_en),
    claimToken: (r.claim_token as string | null) ?? null, claimExpiraEn: (r.claim_expira_en as string | null) ?? null,
    resendId: (r.resend_id as string | null) ?? null, ultimoError: (r.ultimo_error as string | null) ?? null,
    disparo: String(r.disparo), xlsxRuta: (r.xlsx_ruta as string | null) ?? null, xlsxSha256: (r.xlsx_sha256 as string | null) ?? null,
    enviadaEn: (r.enviada_en as string | null) ?? null, entregadaEn: (r.entregada_en as string | null) ?? null,
    rebotadaEn: (r.rebotada_en as string | null) ?? null, creadaEn: String(r.created_at),
  };
}

/**
 * Crea una fila por destinatario. NO duplica: el índice único `(liquidación, generación, rol, lower(correo))` es la
 * idempotencia. Un lote que choca se reinserta fila por fila para que lo ya existente no tire lo nuevo. Devuelve cuántas
 * filas se crearon de verdad (0 en la segunda llamada idéntica).
 */
export async function insertarEntregas(tenantId: string, rows: NuevaEntrega[]): Promise<number> {
  if (rows.length === 0) return 0;
  const filas = rows.map((e) => ({
    tenant_id: tenantId, liquidacion_externa_id: e.liquidacionExternaId, generacion: e.generacion ?? 1, rol: e.rol,
    correo: normalizarCorreo(e.correo, 'correo') ?? '', xlsx_ruta: e.xlsxRuta ?? null, xlsx_sha256: e.xlsxSha256 ?? null,
    disparo: e.disparo ?? 'auto', pedido_por: e.pedidoPor ?? null,
    // 0940: una entrega `omitida` nace fuera de la cola (el cron solo reclama `pendiente`).
    ...(e.estado === 'omitida' ? { estado: 'omitida', ultimo_error: recortar(e.ultimoError) } : {}),
  }));
  if (filas.some((f) => f.correo === '')) throw new DatoInvalido('correo: toda entrega necesita un correo');

  const lote = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').insert(filas).select('id'), 'liqcorreo.entregas_insertar');
  const rl = lote as unknown as { data: Fila[] | null; error: ErrorPg };
  if (!esDuplicado(rl.error)) return (exigirEscritura(rl, 'liqcorreo.entregas_insertar') ?? []).length;

  let creadas = 0;
  for (const f of filas) {
    const uno = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').insert(f).select('id'), 'liqcorreo.entregas_insertar_una');
    const ru = uno as unknown as { data: Fila[] | null; error: ErrorPg };
    if (esDuplicado(ru.error)) continue;
    creadas += (exigirEscritura(ru, 'liqcorreo.entregas_insertar_una') ?? []).length;
  }
  return creadas;
}

/** Lo que recibe la RPC 0857: todo lo que `recibirDesglose` escribe, para guardarlo en UNA transacción. */
export interface PedidoRecepcionAtomica {
  liquidacion: NuevaLiquidacionExterna;
  meta: Omit<MetaDesglose, 'liquidacionExternaId'>;
  evento: Record<string, unknown>;
  entregas: Array<Omit<NuevaEntrega, 'liquidacionExternaId'>>;
}
export interface RecepcionAtomica { liquidacionId: string; creada: boolean; reparada: boolean; entregas: number }

/**
 * Liquidación + encabezado + evento + entregas en una sola transacción (RPC 0857, hallazgo A35-A1-01). Si la liquidación ya
 * existe con la misma huella pero a medias, la RPC completa lo que falta. `no_disponible` = la base aún no tiene la 0857: el
 * llamador cae al camino anterior (no atómico) y lo avisa. Cualquier otro error LANZA: nada queda a medias y se reintenta.
 */
/** La bitácora ya existe en la flota/terminal bajo OTRA clave (índice único `liquidacion_desglose_bitacora_unica`). Error de datos del ítem. */
export class DesgloseEnConflicto extends Error {
  constructor(mensaje: string) {
    super(mensaje);
    this.name = 'DesgloseEnConflicto';
  }
}

export async function recibirDesgloseAtomico(tenantId: string, p: PedidoRecepcionAtomica): Promise<Lectura<RecepcionAtomica>> {
  const d = p.liquidacion.datos;
  const m = p.meta;
  const res = await acotada(supabaseAdmin().rpc('recibir_desglose_atomico', {
    p_tenant: tenantId,
    p_liquidacion: {
      clave_externa: d.claveExterna, huella: p.liquidacion.huella, sistema_origen: d.sistemaOrigen,
      operador_id: p.liquidacion.operadorId, folios_viaje: d.viajes, viaje_ids: p.liquidacion.viajeIds,
      periodo_desde: d.periodo.desde, periodo_hasta: d.periodo.hasta, conceptos: d.conceptos, total: d.total, moneda: d.moneda,
      pdf_ruta: p.liquidacion.pdfRuta, pdf_origen: p.liquidacion.pdfOrigen, pdf_sha256: p.liquidacion.pdfSha256,
    },
    p_desglose: {
      bitacora: m.bitacora, terminal: m.terminal ?? null, poliza: m.poliza ?? null, unidad: m.unidad ?? null,
      tipo_operador: m.tipoOperador ?? null, dias: m.dias ?? null, total_origen: m.totalOrigen,
      retenida_motivo: recortar(m.retenidaMotivo), numero_liquidacion: m.numeroLiquidacion ?? null,
      numero_pago: m.numeroPago ?? null, bitacoras: m.bitacoras ?? null,
      // 1003: la RPC anterior ignora esta llave (el folio no se guarda, pero la recepción no falla).
      folio_origen: m.folioOrigen ?? null,
      // 0929 (A39-A1-01): la RPC anterior ignora esta llave; la corrección entonces choca con el índice (23505) como antes.
      correccion_n: m.correccionN ?? 0,
    },
    p_evento: p.evento,
    p_entregas: p.entregas.map((e) => ({
      rol: e.rol, correo: normalizarCorreo(e.correo, 'correo') ?? '', xlsx_ruta: e.xlsxRuta ?? null,
      xlsx_sha256: e.xlsxSha256 ?? null, disparo: e.disparo ?? 'auto',
      // 0940 (A1-01): la RPC anterior ignora estos campos; `recibirDesglose` lo cubre con `omitirEntregasPendientes` tras insertar.
      ...(e.estado === 'omitida' ? { estado: 'omitida', ultimo_error: recortar(e.ultimoError) } : {}),
    })),
  }), 'liqcorreo.recibir_atomico');
  const r = res as unknown as { data: { liquidacion_id?: string; creada?: boolean; reparada?: boolean; entregas?: number } | null; error: ErrorPg };
  if (r.error) {
    if (r.error.code === '42883' || r.error.code === 'PGRST202' || /could not find the function/i.test(r.error.message ?? '')) {
      return { ok: false, motivo: 'no_disponible' };
    }
    // A37-A1-liquidaciones-07: la violación del índice único (flota, terminal, bitácora) es un error de DATOS del ítem (la misma
    // bitácora llegó con otra clave, p. ej. antes sin número de liquidación y ahora con él), no una falla de infraestructura:
    // se tipa para que el pull lo vuelva excepción visible y siga con los demás en vez de reintentarlo para siempre.
    if (r.error.code === '23505') throw new DesgloseEnConflicto('liqcorreo.recibir_atomico: la bitácora ya existe con otra clave de idempotencia');
    throw new Error(`liqcorreo.recibir_atomico: ${r.error.message ?? 'error de base'}`);
  }
  if (!r.data || typeof r.data.liquidacion_id !== 'string') throw new Error('liqcorreo.recibir_atomico: respuesta sin liquidacion_id');
  return {
    ok: true,
    valor: { liquidacionId: r.data.liquidacion_id, creada: r.data.creada === true, reparada: r.data.reparada === true, entregas: Number(r.data.entregas ?? 0) },
  };
}

/**
 * ¿Quedó a medias una recepción anterior? (sin encabezado, o sin retención y sin una sola entrega). Es lo que dejaba el camino
 * no atómico tras un corte; hoy lo rescata `recibirDesglose`. Si no se puede leer, `false` (no inventa trabajo).
 *
 * C05 (auditoría 30-nov-2026): un desglose OMITIDO al recibirlo (anterior al corte / ya enviado por el origen) sin destinatarios
 * configurados tampoco deja entregas, pero NO está a medias: su omisión vive en el evento `recibida`. Rescatarlo recalculaba la
 * omisión con la config ACTUAL (un corte movido hacia atrás) y mandaba a RH un histórico sin decisión humana.
 */
export async function desgloseIncompleto(tenantId: string, liquidacionId: string): Promise<boolean> {
  const d = await leerDesglose(tenantId, liquidacionId);
  if (!d.ok) return false;
  if (d.valor === null) return true;
  if (d.valor.retenidaMotivo !== null) return false;
  const e = await entregasDe(tenantId, liquidacionId);
  if (!(e.ok && e.valor.length === 0)) return false;
  try {
    const evs = await eventosDe(tenantId, liquidacionId);
    return !evs.some((ev) => ev.tipo === 'recibida' && typeof ev.detalle.omitida === 'string' && ev.detalle.omitida !== '');
  } catch {
    return false;
  }
}

/**
 * Lo que devuelve el reclamo global: la lectura de siempre y, solo cuando pasó, `repartoFallo` (el reparto por turnos de la 1036 falló por algo
 * que NO es «aún no se aplicó» y se reclamó con la 0787, por antigüedad). El cron lo cuenta en su resumen y late `parcial`.
 */
export type ReclamoGlobalEntregas = Lectura<EntregaCorreo[]> & { repartoFallo?: boolean };

/**
 * Reclama hasta `limite` entregas listas (`for update skip locked`). Cruza flotas a propósito: cada fila trae su tenant.
 *
 * F15 (escaneo Claude Security, 2-dic-2026): la RPC 1036 reparte el tope POR TURNOS entre flotas (primero la fila más antigua de cada una, luego
 * la segunda…). La 0787 reclamaba por antigüedad de todas las flotas juntas: quien encolaba miles de entregas antes que las demás llenaba el
 * reclamo de cada pasada y dejaba horas sin turno a las otras. Un error del reparto NUNCA detiene el correo: se reclama como antes (RPC 0787).
 *
 * R4-T3: pero no todo error es lo mismo. Solo «la función no existe» (PGRST202 / 42883: la 1036 aún no se aplicó) cae en silencio. Cualquier otro
 * —un timeout, una columna que otra migración renombró, la llamada que lanza— deja `logger.error` y marca `repartoFallo`: sin eso el correo seguía
 * saliendo por antigüedad (F15 reabierto) y nadie se enteraba.
 */
export async function reclamarEntregas(limite: number, ahora: Date, leaseSeg = 120): Promise<ReclamoGlobalEntregas> {
  const args = { p_limite: limite, p_ahora: ahora.toISOString(), p_lease_seg: leaseSeg };
  let repartoFallo = false;
  try {
    const eq = await acotada(supabaseAdmin().rpc('reclamar_entregas_correo_equitativo', args), 'liqcorreo.reclamar_equitativo') as unknown as { data: Fila[] | null; error: ErrorPg };
    if (!eq.error) return { ok: true, valor: (eq.data ?? []).map(aEntrega) };
    if (!funcionAusente(eq.error)) {
      repartoFallo = true;
      logger.error('liqcorreo.reclamo_equitativo_fallo', { code: eq.error.code ?? null, err: eq.error.message ?? 'error de base' });
    }
  } catch (err) {
    repartoFallo = true;
    logger.error('liqcorreo.reclamo_equitativo_fallo', { err: err instanceof Error ? err.message : String(err) });
  }
  const res = await acotada(supabaseAdmin().rpc('reclamar_entregas_correo', args), 'liqcorreo.reclamar');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.reclamar');
  if (!l.ok) return { ...l, ...(repartoFallo ? { repartoFallo } : {}) };
  return { ok: true, valor: (l.valor ?? []).map(aEntrega), ...(repartoFallo ? { repartoFallo } : {}) };
}

/**
 * 30-nov-2026: `created_at` de la entrega `rh` más nueva de la flota que sigue en cola (`pendiente` o `enviando`). El lote espera
 * contra ella para no partir una corrida que llega en tandas. `null` si no hay o si no se pudo leer (el lote usa lo reclamado).
 */
export async function masNuevaRhEnCola(tenantId: string): Promise<string | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').select('created_at')
    .eq('tenant_id', tenantId).eq('rol', 'rh').in('estado', ['pendiente', 'enviando'])
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1), 'liqcorreo.mas_nueva_rh');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.mas_nueva_rh');
  if (!l.ok) return null;
  const f = (l.valor ?? [])[0];
  return f ? String(f.created_at) : null;
}

/**
 * F15: tope de filas `rh` que UNA flota reclama por pasada. Es una página de PostgREST (`PAGINA`, 1,000: pedir más se recorta en silencio) y
 * alcanza de sobra para lo que cabe en el reloj de una pasada (una corrida típica son 18-48 desgloses, 54-144 filas; la carga única de 447
 * desgloses, 1,341 filas, sale en dos pasadas). Lo que pase del tope se queda `pendiente` y sale en la siguiente: una flota que encola miles
 * de desgloses ya no reclama su cola entera ni la tiene que soltar fila por fila cuando se acaba el reloj.
 */
export const TOPE_COLA_RH_POR_PASADA = 1_000;
/** Las filas de un correo de lote ya intentado empiezan con esto (`MARCA_LOTE` de entrega_correo.ts): se reclaman primero y completas. */
const PREFIJO_MARCA_LOTE = 'lote:';
/**
 * Ids por petición al reclamar la cola `rh` y filas por petición al soltarla. La lista viaja en la URL (al soltar, también los tokens) y el
 * criterio del proyecto (`IDS_POR_TANDA`, pg.ts) es no pasar de ~8 KB: aquí la URL lleva además los filtros y las columnas, así que cada
 * petición lleva menos ids que una tanda de lectura por llave.
 */
const IDS_POR_PETICION_COLA = 100;
const FILAS_POR_PETICION_LIBERAR = 60;

/**
 * C01 (auditoría 30-nov-2026): reclama la cola `rh` LISTA de la flota (pendientes vencidas y `enviando` con lease vencido), con un token propio.
 * Es el complemento del reclamo global (`reclamarEntregas`, tope de 150 filas de todas las flotas): el lote de RH sale por corrida y no por las
 * filas que tocaron en el reclamo.
 *
 * F15: ACOTADO a `tope` filas por pasada. Se eligen los ids (primero las de un lote ya marcado, que tienen que repetirse completas e idénticas;
 * después por llegada, y las filas de un mismo desglose juntas para no partirlo en el borde) y se reclaman en tandas de
 * `IDS_POR_PETICION_COLA`. Cada UPDATE sigue condicionado por estado: una fila que otro trabajador tomó en el ínterin ya no cumple la condición
 * y no se toca. Si una tanda falla después de que otras ya reclamaron, se devuelve lo reclamado (perderlo dejaría esas filas `enviando` hasta
 * que venza su lease) y lo que falte sale en la siguiente pasada.
 */
export async function reclamarColaRhFlota(
  tenantId: string, ahora: Date, leaseSeg = 120, tope: number = TOPE_COLA_RH_POR_PASADA,
): Promise<Lectura<EntregaCorreo[]>> {
  const maximo = Math.min(Math.max(1, Math.trunc(tope)), TOPE_COLA_RH_POR_PASADA);
  const iso = ahora.toISOString();
  const listas = `and(estado.eq.pendiente,proximo_intento_en.lte.${iso}),and(estado.eq.enviando,claim_expira_en.lte.${iso})`;
  const ids = (soloMarcadas: boolean) => {
    let q = supabaseAdmin().from('liquidacion_entrega_correo').select('id').eq('tenant_id', tenantId).eq('rol', 'rh').or(listas);
    if (soloMarcadas) q = q.like('ultimo_error', `${PREFIJO_MARCA_LOTE}%`);
    return q.order('created_at').order('liquidacion_externa_id').order('id').limit(maximo);
  };

  const marcadas = leer(await acotada(ids(true), 'liqcorreo.cola_rh_marcadas') as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.cola_rh_marcadas');
  if (!marcadas.ok) return marcadas;
  const todas = leer(await acotada(ids(false), 'liqcorreo.cola_rh_ids') as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.cola_rh_ids');
  if (!todas.ok) return todas;
  const elegidas = [...new Set([...(marcadas.valor ?? []), ...(todas.valor ?? [])].map((f) => String(f.id)))].slice(0, maximo);

  const token = randomUUID();
  const vence = new Date(ahora.getTime() + leaseSeg * 1000).toISOString();
  const reclamadas: Fila[] = [];
  try {
    for (let i = 0; i < elegidas.length; i += IDS_POR_PETICION_COLA) {
      const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo')
        .update({ estado: 'enviando', claim_token: token, claim_expira_en: vence, updated_at: iso })
        .eq('tenant_id', tenantId).eq('rol', 'rh').in('id', elegidas.slice(i, i + IDS_POR_PETICION_COLA)).or(listas)
        .select(COLS_ENTREGA), 'liqcorreo.reclamar_cola_rh');
      const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.reclamar_cola_rh');
      if (!l.ok) return l;
      reclamadas.push(...(l.valor ?? []));
    }
  } catch (err) {
    if (reclamadas.length === 0) throw err;
    logger.warn('liqcorreo.cola_rh_reclamo_parcial', { tenant: tenantId, reclamadas: reclamadas.length, err: err instanceof Error ? err.message : String(err) });
  }
  return { ok: true, valor: reclamadas.map(aEntrega) };
}

/** C01/C04: todas las entregas `rh` de esas liquidaciones, en cualquier estado (completitud del desglose y fusible de repetidos). */
export async function entregasRhDe(tenantId: string, liquidacionIds: string[]): Promise<EntregaCorreo[]> {
  const ids = [...new Set(liquidacionIds)];
  if (ids.length === 0) return [];
  const filas = await traerPorIds<Fila>(ids, (tanda) => acotada(supabaseAdmin().from('liquidacion_entrega_correo').select(COLS_ENTREGA)
    .eq('tenant_id', tenantId).eq('rol', 'rh').in('liquidacion_externa_id', tanda).order('id'), 'liqcorreo.entregas_rh') as unknown as PromiseLike<RespuestaPg<Fila[]>>, 'liqcorreo.entregas_rh');
  return filas.map(aEntrega);
}

/**
 * C02: escribe la marca del correo de lote (`lote: [desde …] [llave …] [parte …]`) en TODAS sus filas en UN update, ANTES de llamar al
 * proveedor. Solo filas `enviando` con el token de quien las tiene. Devuelve cuántas marcó (quien llama no envía si no son todas).
 */
export async function marcarLotePrevio(tenantId: string, filas: Array<{ id: string; claimToken: string }>, marca: string): Promise<number> {
  if (filas.length === 0) return 0;
  const etiqueta = 'liqcorreo.marcar_lote_previo';
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo')
    .update({ ultimo_error: recortar(marca), updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('estado', 'enviando')
    .in('id', filas.map((f) => f.id)).in('claim_token', [...new Set(filas.map((f) => f.claimToken))]).select('id'), etiqueta);
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta) ?? []).length;
}

/**
 * C02/C03: anota `enviada` en TODAS las filas de un correo de lote aceptado, en UNA sentencia (RPC 1016), cada una con
 * `<resendId>/<fila>` (único por fila; el webhook casa el lote por el prefijo `<resendId>/`). Sin la migración 1016 cae a fila por fila.
 * Devuelve cuántas anotó.
 */
export async function anotarLoteEnviado(tenantId: string, filas: Array<{ id: string; claimToken: string }>, resendId: string, ahora: Date): Promise<number> {
  if (filas.length === 0) return 0;
  const etiqueta = 'liqcorreo.anotar_lote';
  const res = await acotada(supabaseAdmin().rpc('marcar_lote_correo_enviado', {
    p_tenant: tenantId, p_ids: filas.map((f) => f.id), p_tokens: filas.map((f) => f.claimToken), p_resend_id: resendId, p_ahora: ahora.toISOString(),
  }), etiqueta) as unknown as { data: unknown; error: ErrorPg };
  if (tablaAusente(res.error)) {
    let n = 0;
    for (const f of filas) if (await marcarEnviada(tenantId, f.id, f.claimToken, `${resendId}/${f.id}`, ahora)) n += 1;
    return n;
  }
  if (res.error) throw new Error(`${etiqueta}: ${res.error.message ?? 'error de base'}`);
  return Number(res.data ?? 0);
}

/** UPDATE condicionado por tenant, id, estado y (si se da) claim_token. `true` si cambió una fila. */
async function transicionarEntrega(
  tenantId: string, id: string, desde: EstadoEntregaCorreo[], set: Fila, claimToken: string | null, etiqueta: string,
): Promise<boolean> {
  let q = supabaseAdmin().from('liquidacion_entrega_correo').update({ ...set, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('id', id).in('estado', desde);
  if (claimToken) q = q.eq('claim_token', claimToken);
  const res = await acotada(q.select('id'), etiqueta);
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta) ?? []).length > 0;
}

const SIN_LEASE = { claim_token: null, claim_expira_en: null };

/** Quien tiene el lease confirma que el proveedor aceptó el mensaje. Solo desde `enviando` y con SU token. */
export const marcarEnviada = (tenantId: string, id: string, claimToken: string, resendId: string, ahora: Date): Promise<boolean> =>
  transicionarEntrega(tenantId, id, ['enviando'], { estado: 'enviada', resend_id: resendId, enviada_en: ahora.toISOString(), ultimo_error: null, ...SIN_LEASE }, claimToken, 'liqcorreo.marcar_enviada');

export const marcarEntregada = (tenantId: string, id: string, ahora: Date): Promise<boolean> =>
  transicionarEntrega(tenantId, id, ['enviada'], { estado: 'entregada', entregada_en: ahora.toISOString() }, null, 'liqcorreo.marcar_entregada');

export const marcarRebotada = (tenantId: string, id: string, ahora: Date, motivo?: string): Promise<boolean> =>
  transicionarEntrega(tenantId, id, ['enviada', 'entregada'], { estado: 'rebotada', rebotada_en: ahora.toISOString(), ultimo_error: recortar(motivo) }, null, 'liqcorreo.marcar_rebotada');

export const marcarFallida = (tenantId: string, id: string, claimToken: string | null, error: string): Promise<boolean> =>
  transicionarEntrega(tenantId, id, ['enviando', 'pendiente'], { estado: 'fallida', ultimo_error: recortar(error), ...SIN_LEASE }, claimToken, 'liqcorreo.marcar_fallida');

export const marcarOmitida = (tenantId: string, id: string, motivo: string): Promise<boolean> =>
  transicionarEntrega(tenantId, id, ['pendiente', 'enviando'], { estado: 'omitida', ultimo_error: recortar(motivo), ...SIN_LEASE }, null, 'liqcorreo.marcar_omitida');

/**
 * A1-01 / A1-02: pasa a `omitida` las entregas `pendiente` de esas liquidaciones (UPDATE condicionado por flota y estado, idempotente).
 * Devuelve cuántas cambió. H759-7: una `enviando` NO se toca: su correo ya está en vuelo, y pasarla a `omitida` hacía que `marcarEnviada`
 * (solo desde `enviando`) fallara y se perdieran su `resend_id` y su evento (los rebotes no casarían); el envío en curso termina y el resto
 * de la cola no sale.
 */
export async function omitirEntregasPendientes(tenantId: string, liquidacionIds: string[], motivo: string): Promise<number> {
  if (liquidacionIds.length === 0) return 0;
  const etiqueta = 'liqcorreo.omitir_pendientes';
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo')
    .update({ estado: 'omitida', ultimo_error: recortar(motivo), ...SIN_LEASE, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).in('liquidacion_externa_id', liquidacionIds).eq('estado', 'pendiente').select('id'), etiqueta);
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta) ?? []).length;
}

const MOTIVO_ANTERIOR_AL_CORTE = 'omitida: el periodo termina antes de la fecha de corte del arranque';
const PAGINA_OMITIR_CORTE = 500;
const MAX_PAGINAS_OMITIR_CORTE = 40;

/**
 * H759-3: pasa a `omitida` las entregas `pendiente` de la flota cuyo desglose termina ANTES de la fecha de corte (`periodo_hasta < corte`).
 * Es lo que cubre el histórico subido mientras el envío estaba apagado y sin corte (las entregas nacieron `pendiente`, esperando): al fijar
 * o mover el corte, o al activar, ya no salen. Solo `pendiente` (una `enviando` termina su envío). Idempotente y acotado a la flota;
 * devuelve cuántas cambió. Lanza ante un error de base: quien activa NO debe adelantar la cola si esto falló.
 */
export async function omitirPendientesAnterioresAlCorte(tenantId: string, corte: string): Promise<number> {
  let total = 0;
  for (let pagina = 0; pagina < MAX_PAGINAS_OMITIR_CORTE; pagina++) {
    const etiquetaSel = 'liqcorreo.omitir_corte_leer';
    const sel = await acotada(supabaseAdmin().from('liquidacion_entrega_correo')
      .select('id, liquidacion_externa!inner(periodo_hasta)')
      .eq('tenant_id', tenantId).eq('estado', 'pendiente').lt('liquidacion_externa.periodo_hasta', corte).order('id').limit(PAGINA_OMITIR_CORTE), etiquetaSel);
    const filas = exigirEscritura(sel as unknown as { data: Fila[] | null; error: ErrorPg }, etiquetaSel) ?? [];
    if (filas.length === 0) return total;
    const etiqueta = 'liqcorreo.omitir_corte';
    const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo')
      .update({ estado: 'omitida', ultimo_error: MOTIVO_ANTERIOR_AL_CORTE, ...SIN_LEASE, updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId).in('id', filas.map((f) => String(f.id))).eq('estado', 'pendiente').select('id'), etiqueta);
    const n = (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta) ?? []).length;
    total += n;
    if (filas.length < PAGINA_OMITIR_CORTE || n === 0) return total;
  }
  return total;
}

/** Devuelve la entrega a `pendiente` con su siguiente intento (backoff lo decide quien llama). */
export const reprogramarEntrega = (tenantId: string, id: string, claimToken: string, intentos: number, proximoIntentoEn: Date, error: string | null): Promise<boolean> =>
  transicionarEntrega(tenantId, id, ['enviando'], { estado: 'pendiente', intentos, proximo_intento_en: proximoIntentoEn.toISOString(), ultimo_error: recortar(error), ...SIN_LEASE }, claimToken, 'liqcorreo.reprogramar');

/**
 * F15: devuelve a `pendiente` VARIAS entregas de una flota en pocas peticiones (una por cada `FILAS_POR_PETICION_LIBERAR`), SIN gastar intento:
 * los `intentos` no se tocan. Es la «liberación» de lo que una pasada reclamó y no alcanzó a hacer; hecha fila por fila (`reprogramarEntrega`)
 * cuesta una petición por fila y, justo cuando se acabó el reloj, es lo que no hay. `error` indefinido deja el `ultimo_error` de cada fila como
 * está (una fila con marca de lote la conserva); con texto o `null` lo escribe en todas. Solo se suelta una fila `enviando` cuyo id Y cuyo token
 * están en la lista (los tokens son UUID del reclamo: otro trabajador que la tomó con el lease vencido tiene otro y no se toca). Una tanda que
 * falla no impide intentar las demás; al final lanza el primer error. Devuelve cuántas liberó.
 */
export async function reprogramarEntregasEnLote(
  tenantId: string, filas: Array<{ id: string; claimToken: string }>, proximoIntentoEn: Date, error?: string | null,
): Promise<number> {
  if (filas.length === 0) return 0;
  const etiqueta = 'liqcorreo.reprogramar_lote';
  const ahora = new Date().toISOString();
  const set: Fila = { estado: 'pendiente', proximo_intento_en: proximoIntentoEn.toISOString(), ...SIN_LEASE, updated_at: ahora };
  if (error !== undefined) set.ultimo_error = recortar(error);
  let liberadas = 0;
  let primerFallo: unknown = null;
  for (let i = 0; i < filas.length; i += FILAS_POR_PETICION_LIBERAR) {
    const tanda = filas.slice(i, i + FILAS_POR_PETICION_LIBERAR);
    try {
      const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').update(set)
        .eq('tenant_id', tenantId).eq('estado', 'enviando')
        .in('id', tanda.map((f) => f.id)).in('claim_token', [...new Set(tanda.map((f) => f.claimToken))]).select('id'), etiqueta);
      liberadas += (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta) ?? []).length;
    } catch (err) {
      if (primerFallo === null) primerFallo = err;
    }
  }
  if (primerFallo) throw primerFallo;
  return liberadas;
}

// ── Noticia de entrega del proveedor (T-A1-18) ──────────────────────────────

export type EventoEntregaCorreo = 'entregada' | 'rebotada' | 'queja';
export interface ResultadoEntregaCorreo {
  /**
   * `sin_entrega`: ese id de Resend no es de una entrega por correo (el webhook sigue su flujo de siempre).
   * `aplicada`: la entrega cambió de estado. `sin_cambio`: la noticia llegó tarde, repetida o desordenada.
   */
  resultado: 'sin_entrega' | 'aplicada' | 'sin_cambio';
  rol?: RolDestinatario;
  /** El correo del operador quedó marcado como rebotado (y su excepción abierta). */
  operadorMarcado?: boolean;
}

export const enmascarar = (c: string): string => {
  const [u = '', d = ''] = c.split('@');
  return `${u.slice(0, 1)}***@${d}`;
};

/**
 * Casa el webhook de Resend con la entrega por correo del desglose por `resend_id` (índice único). Es, junto con
 * `reclamarEntregas`, lo único de este archivo que NO parte de un `tenant_id`: el webhook no sabe de qué flota es el
 * mensaje. Apenas se encuentra la fila, TODO lo siguiente se ancla a su `tenant_id`.
 *
 * Reglas (las mismas del buzón): `entregada` solo escribe sobre `enviada`; `rebotada`/`queja` pisan a `entregada`
 * (la mala noticia es la que opera); una mala noticia sobre otra mala noticia no cambia nada. Si rebota el correo del
 * OPERADOR: se marca `operador.correo_rebotado_en` (solo si ese sigue siendo su correo: si ya lo corrigieron, el rebote
 * es viejo) y se abre la excepción `operador_sin_correo`. Esos efectos son idempotentes y se repiten aunque la entrega
 * ya estuviera rebotada, para que un reintento de Resend tras un fallo a medias los complete. NO suprime ninguna
 * dirección: la lista de supresión es de campañas.
 *
 * C03 (auditoría 30-nov-2026): un correo de LOTE de RH cubre muchas filas, cada una con `<id>/<fila>` (y, antes de la 1016, la
 * primera con el id exacto). El evento casa TODAS por el prefijo `<id>/`: `entregada` las marca todas; un rebote o una queja solo
 * las del buzón que el evento nombra (`direcciones`), o todas si el lote tenía un solo buzón; sin dirección y con varios buzones
 * no se marca nada a ciegas.
 */
/** Las filas de un correo de lote: `resend_id` que empieza con `<emailId>/` (comodines de LIKE escapados). */
/**
 * A65-SEC-02 / A65-DAT-01 (auditoría 65) — LA FORMA DEL ID, NO SOLO SU ESCAPE.
 *
 * `filasDeLote` casa por PREFIJO (`resend_id LIKE '<emailId>/%'`) y es la ÚNICA
 * consulta de este módulo sin filtro de flota: su resultado gobierna ESCRITURAS
 * (`confirmarLote` marca `entregada`/`rebotada`). El escape de la casa
 * —`/[\\%_]/g`, copiado en cinco sitios del repo— **no cubre `*`**, y ahí está el
 * hueco: `postgrest-js` no escapa NADA (`dist/index.mjs:1614`: `like.${pattern}`
 * tal cual en el query string) y PostgREST convierte `*` en `%` a propósito.
 *
 * Con `data.email_id` = un solo asterisco, el patrón queda asterisco + barra + `%`,
 * es decir `resend_id LIKE '%/%'`, que
 * casa las filas de lote de TODAS LAS FLOTAS, y un `email.delivered` las marcaría
 * `entregada` sin una sola prueba de entrega. No es una fuga: es **fabricar un
 * dato fiscal cruzando flotas**, justo lo que «nunca inventar una cifra» prohíbe.
 * (Exige la firma Svix válida, así que el alcance es Resend o su secreto.)
 *
 * El arreglo no es añadir `*` al escape y seguir adivinando qué metacaracter falta:
 * es una LISTA BLANCA de la forma del id, y es la MISMA que la base ya exige para
 * este valor en `1024_c03_cerrar_entregas_correo_a_mano.sql:50`
 * (`^[A-Za-z0-9_.:-]{1,120}$`). Una sola verdad sobre «qué forma tiene un id del
 * proveedor», en el código y en la base. Lo que no casa, no consulta: falla cerrado.
 */
export const FORMA_ID_PROVEEDOR = /^[A-Za-z0-9_.:-]{1,120}$/;

/**
 * El patrón LIKE del lote, o `null` si `emailId` no tiene forma de id del proveedor.
 * PURA y exportada para poder probarla sin PostgREST.
 */
export function patronLoteDeEmailId(emailId: string): string | null {
  const id = String(emailId ?? '');
  if (!FORMA_ID_PROVEEDOR.test(id)) return null;
  // La lista blanca ya excluye `\`, `%` y `*`; el escape queda como segunda valla
  // (defensa en profundidad) para que cambiar la lista no reabra el hueco en silencio.
  return `${id.replace(/[\\%_*]/g, (c) => `\\${c}`)}/%`;
}

async function filasDeLote(emailId: string): Promise<EntregaCorreo[]> {
  const patron = patronLoteDeEmailId(emailId);
  if (patron === null) return [];
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').select(COLS_ENTREGA)
    .like('resend_id', patron).order('id').limit(5000), 'liqcorreo.confirmar_lote');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.confirmar_lote');
  return l.ok && Array.isArray(l.valor) ? l.valor.map(aEntrega) : [];
}

/** Aplica el evento a las filas de un correo de lote (todas de la misma flota: se ancla al `tenant_id` de cada fila). */
async function confirmarLote(
  filas: EntregaCorreo[], evento: EventoEntregaCorreo, ahora: Date, direcciones: readonly string[],
): Promise<ResultadoEntregaCorreo> {
  const nombradas = new Set(direcciones.map((d) => d.trim().toLowerCase()).filter((d) => d.includes('@')));
  const buzones = new Set(filas.map((f) => f.correo.trim().toLowerCase()));
  const objetivo = evento === 'entregada' ? filas
    : nombradas.size > 0 ? filas.filter((f) => nombradas.has(f.correo.trim().toLowerCase()))
      : buzones.size === 1 ? filas : [];
  if (objetivo.length === 0) {
    logger.warn('liqcorreo.lote_rebote_sin_direccion', { filas: filas.length, buzones: buzones.size, evento });
    return { resultado: 'sin_cambio', rol: filas[0].rol };
  }
  const set: Fila = evento === 'entregada' ? { estado: 'entregada', entregada_en: ahora.toISOString() }
    : evento === 'rebotada' ? { estado: 'rebotada', rebotada_en: ahora.toISOString(), ultimo_error: 'rebote (webhook Resend)' }
      : { estado: 'queja', rebotada_en: ahora.toISOString(), ultimo_error: 'queja de spam (webhook Resend)' };
  const desde: EstadoEntregaCorreo[] = evento === 'entregada' ? ['enviada'] : ['enviada', 'entregada'];
  let cambiadas = 0;
  const porFlota = new Map<string, string[]>();
  for (const f of objetivo) porFlota.set(f.tenantId, [...(porFlota.get(f.tenantId) ?? []), f.id]);
  for (const [tenantId, ids] of porFlota) {
    const etiqueta = 'liqcorreo.confirmar_lote_escribir';
    const up = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').update({ ...set, updated_at: new Date().toISOString() })
      .eq('tenant_id', tenantId).in('id', ids).in('estado', desde).select('id'), etiqueta);
    cambiadas += (exigirEscritura(up as unknown as { data: Fila[] | null; error: ErrorPg }, etiqueta) ?? []).length;
  }
  return { resultado: cambiadas > 0 ? 'aplicada' : 'sin_cambio', rol: filas[0].rol };
}

export async function confirmarEntregaCorreo(
  emailId: string, evento: EventoEntregaCorreo, ahora: Date = new Date(), direcciones: readonly string[] = [],
): Promise<ResultadoEntregaCorreo> {
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').select(COLS_ENTREGA)
    .eq('resend_id', emailId).maybeSingle(), 'liqcorreo.confirmar_buscar');
  const l = leer(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.confirmar_buscar');
  if (!l.ok) return { resultado: 'sin_entrega' };
  const exacta = l.valor ? aEntrega(l.valor) : null;
  if (!exacta || exacta.rol === 'rh') {
    const lote = await filasDeLote(emailId);
    if (lote.length > 0) return confirmarLote([...(exacta ? [exacta] : []), ...lote.filter((x) => x.id !== exacta?.id)], evento, ahora, direcciones);
  }
  if (!exacta) return { resultado: 'sin_entrega' };
  const e = exacta;

  let cambio: boolean;
  if (evento === 'entregada') cambio = await marcarEntregada(e.tenantId, e.id, ahora);
  else if (evento === 'rebotada') cambio = await marcarRebotada(e.tenantId, e.id, ahora, 'rebote (webhook Resend)');
  else {
    cambio = await transicionarEntrega(e.tenantId, e.id, ['enviada', 'entregada'],
      { estado: 'queja', rebotada_en: ahora.toISOString(), ultimo_error: 'queja de spam (webhook Resend)' }, null, 'liqcorreo.marcar_queja');
  }

  const malaNoticia = evento !== 'entregada';
  const yaEraMala = e.estado === 'rebotada' || e.estado === 'queja';
  if (!(malaNoticia && e.rol === 'operador' && (cambio || yaEraMala))) {
    return { resultado: cambio ? 'aplicada' : 'sin_cambio', rol: e.rol };
  }

  const liq = await leerPorId(e.tenantId, e.liquidacionExternaId);
  let operadorMarcado = false;
  if (liq) {
    const up = await acotada(supabaseAdmin().from('operador').update({ correo_rebotado_en: ahora.toISOString() })
      .eq('tenant_id', e.tenantId).eq('id', liq.operadorId).eq('correo', e.correo.trim().toLowerCase()).select('id'), 'liqcorreo.operador_rebote');
    operadorMarcado = (exigirEscritura(up as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.operador_rebote') ?? []).length > 0;
    if (operadorMarcado) {
      await abrirExcepcion(e.tenantId, liq.claveExterna, 'operador_sin_correo', {
        motivo: 'correo_rebotado', rol: 'operador', correo: enmascarar(e.correo), evento,
        accion: 'Corrige el correo del operador y reenvía el desglose.',
      }, ahora);
    }
  }
  return { resultado: cambio ? 'aplicada' : 'sin_cambio', rol: e.rol, operadorMarcado };
}

export async function entregasDe(tenantId: string, liquidacionId: string): Promise<Lectura<EntregaCorreo[]>> {
  const res = await acotada(supabaseAdmin().from('liquidacion_entrega_correo').select(COLS_ENTREGA)
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId)
    .order('generacion').order('rol').order('correo').order('id').limit(200), 'liqcorreo.entregas_de');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.entregas_de');
  if (!l.ok) return l;
  return { ok: true, valor: (l.valor ?? []).map(aEntrega) };
}

/**
 * Las entregas de VARIAS liquidaciones de la flota, por id: lo mismo que `entregasDe` (mismo orden) en una consulta por tanda en vez de
 * una por fila. Cada id pedido está en el mapa (sin entregas ⇒ lista vacía). Completo o LANZA (`traerTodo`), también si falta la tabla:
 * quien pinta la lista no puede tomar «no se leyó» por «sin entregas».
 */
export async function entregasDeVarias(tenantId: string, liquidacionIds: string[]): Promise<Map<string, EntregaCorreo[]>> {
  const ids = [...new Set(liquidacionIds)];
  const salida = new Map<string, EntregaCorreo[]>(ids.map((id) => [id, []]));
  for (let i = 0; i < ids.length; i += 100) {
    const tanda = ids.slice(i, i + 100);
    const filas = await traerTodo<Fila>(
      (a, b) => acotada(supabaseAdmin().from('liquidacion_entrega_correo').select(COLS_ENTREGA, a === 0 ? { count: 'exact' } : {})
        .eq('tenant_id', tenantId).in('liquidacion_externa_id', tanda)
        .order('generacion').order('rol').order('correo').order('id').range(a, b), 'liqcorreo.entregas_de_varias') as never,
      'liqcorreo.entregas_de_varias');
    for (const r of filas) {
      const e = aEntrega(r);
      salida.get(e.liquidacionExternaId)?.push(e);
    }
  }
  return salida;
}

// ── Excepciones ─────────────────────────────────────────────────────────────

const COLS_EXCEPCION = 'id, clave_externa, tipo, detalle, primera_vez, ultima_vez, resuelta_en';
const aExcepcion = (r: Fila): Excepcion => ({
  id: Number(r.id), claveExterna: String(r.clave_externa), tipo: r.tipo as TipoExcepcion,
  detalle: (r.detalle as Record<string, unknown>) ?? {}, primeraVez: String(r.primera_vez), ultimaVez: String(r.ultima_vez),
  resueltaEn: (r.resuelta_en as string | null) ?? null,
});

/**
 * Abre la excepción o, si ya hay una abierta de la misma flota+clave+tipo, solo actualiza `ultima_vez` y el detalle
 * (índice único parcial de la 0786). `detalle` es solo ids y motivos: nunca importes ni nombres.
 */
export async function abrirExcepcion(
  tenantId: string, claveExterna: string, tipo: TipoExcepcion, detalle: Record<string, unknown>, ahora: Date,
): Promise<{ id: number; nueva: boolean }> {
  const marca = ahora.toISOString();
  const refrescar = async (): Promise<number | null> => {
    const r = await acotada(supabaseAdmin().from('liquidacion_excepcion').update({ ultima_vez: marca, detalle })
      .eq('tenant_id', tenantId).eq('clave_externa', claveExterna).eq('tipo', tipo).is('resuelta_en', null).select('id'), 'liqcorreo.excepcion_refrescar');
    const filas = exigirEscritura(r as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.excepcion_refrescar') ?? [];
    return filas.length > 0 ? Number(filas[0].id) : null;
  };
  const previa = await refrescar();
  if (previa !== null) return { id: previa, nueva: false };

  const ins = await acotada(supabaseAdmin().from('liquidacion_excepcion')
    .insert({ tenant_id: tenantId, clave_externa: claveExterna, tipo, detalle, primera_vez: marca, ultima_vez: marca }).select('id'), 'liqcorreo.excepcion_abrir');
  const ri = ins as unknown as { data: Fila[] | null; error: ErrorPg };
  if (esDuplicado(ri.error)) { // otra corrida la abrió entre la lectura y la inserción
    const id = await refrescar();
    if (id !== null) return { id, nueva: false };
  }
  const filas = exigirEscritura(ri, 'liqcorreo.excepcion_abrir') ?? [];
  return { id: Number(filas[0]?.id), nueva: true };
}

// ── La versión propuesta de una bitácora (1040): PRIVADA, trae importes ─────

export interface PropuestaCorreccion { huella: string; desglose: unknown; sistemaOrigen: string | null; recibidaEn: string }

/** Guarda (o reemplaza) la versión distinta que reenvió el origen. Una por bitácora: vale la última que llegó. */
export async function guardarPropuestaCorreccion(
  tenantId: string, liquidacionId: string, p: { huella: string; desglose: unknown; sistemaOrigen: string }, ahora: Date,
): Promise<void> {
  const res = await acotada(supabaseAdmin().from('liquidacion_correccion_propuesta').upsert({
    liquidacion_externa_id: liquidacionId, tenant_id: tenantId, huella: p.huella, desglose: p.desglose,
    sistema_origen: p.sistemaOrigen.slice(0, 60), recibida_en: ahora.toISOString(),
  }, { onConflict: 'liquidacion_externa_id' }).select('liquidacion_externa_id'), 'liqcorreo.propuesta_guardar');
  exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.propuesta_guardar');
}

export async function leerPropuestaCorreccion(tenantId: string, liquidacionId: string): Promise<PropuestaCorreccion | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_correccion_propuesta').select('huella, desglose, sistema_origen, recibida_en')
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).maybeSingle(), 'liqcorreo.propuesta_leer');
  const r = exigirEscritura(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.propuesta_leer');
  return r ? { huella: String(r.huella), desglose: r.desglose, sistemaOrigen: (r.sistema_origen as string | null) ?? null, recibidaEn: String(r.recibida_en) } : null;
}

/** Borra la propuesta recibida hasta `hasta`: una más nueva, que llegó mientras se aplicaba la anterior, se conserva. */
export async function borrarPropuestaCorreccion(tenantId: string, liquidacionId: string, hasta: Date): Promise<void> {
  const res = await acotada(supabaseAdmin().from('liquidacion_correccion_propuesta').delete()
    .eq('tenant_id', tenantId).eq('liquidacion_externa_id', liquidacionId).lte('recibida_en', hasta.toISOString()).select('liquidacion_externa_id'), 'liqcorreo.propuesta_borrar');
  exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.propuesta_borrar');
}

export async function resolverExcepcion(tenantId: string, id: number, ahora: Date): Promise<boolean> {
  const res = await acotada(supabaseAdmin().from('liquidacion_excepcion').update({ resuelta_en: ahora.toISOString() })
    .eq('tenant_id', tenantId).eq('id', id).is('resuelta_en', null).select('id'), 'liqcorreo.excepcion_resolver');
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.excepcion_resolver') ?? []).length > 0;
}

export async function listarExcepciones(
  tenantId: string, opts: { soloAbiertas?: boolean; tipo?: TipoExcepcion; clave?: string; limite?: number } = {},
): Promise<Lectura<Excepcion[]>> {
  let q = supabaseAdmin().from('liquidacion_excepcion').select(COLS_EXCEPCION).eq('tenant_id', tenantId);
  if (opts.soloAbiertas !== false) q = q.is('resuelta_en', null);
  if (opts.tipo) q = q.eq('tipo', opts.tipo);
  if (opts.clave) q = q.eq('clave_externa', opts.clave);
  const res = await acotada(q.order('ultima_vez', { ascending: false }).order('id').limit(Math.min(Math.max(Math.trunc(opts.limite ?? 100), 1), 500)), 'liqcorreo.excepciones_listar');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.excepciones_listar');
  if (!l.ok) return l;
  return { ok: true, valor: (l.valor ?? []).map(aExcepcion) };
}

/** Todos los tipos de excepción, en el orden en que la pantalla los agrupa (primero lo que pide un dato de contacto o una decisión). */
export const TIPOS_EXCEPCION: readonly TipoExcepcion[] = [
  'operador_sin_correo', 'coordinador_sin_correo', 'operador_no_encontrado', 'tipo_sin_regla', 'neto_negativo', 'sin_poliza',
  'correccion_pendiente', 'concepto_prohibido', 'total_no_cuadra', 'mapeo_invalido', 'unidades_mezcladas',
];

/** Cuántas excepciones ABIERTAS hay por causa, contadas en la base (`count` exacto con `head: true`, sin tope de filas). Solo lectura.
 *  Un tipo que no se pudo contar es `null` (la pantalla pinta «—», jamás un cero sin medir). */
export async function contarExcepcionesAbiertasPorTipo(tenantId: string): Promise<Record<TipoExcepcion, number | null>> {
  const pares = await Promise.all(TIPOS_EXCEPCION.map(async (tipo) => {
    try {
      const res = await acotada(supabaseAdmin().from('liquidacion_excepcion').select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId).eq('tipo', tipo).is('resuelta_en', null), 'liqcorreo.excepciones_por_tipo');
      const r = res as unknown as { count?: number | null; error: ErrorPg };
      return [tipo, r.error || typeof r.count !== 'number' ? null : r.count] as const;
    } catch {
      return [tipo, null] as const;
    }
  }));
  return Object.fromEntries(pares) as Record<TipoExcepcion, number | null>;
}

// ── Cursor del pull ─────────────────────────────────────────────────────────

const COLS_PULL = 'cursor, ultima_corrida, ultimo_exito, ultimo_error, leidas, importadas, excepciones';

function aCursor(v: unknown): CursorDesglose | null {
  if (!v || typeof v !== 'object') return null;
  const { desde, despuesDe } = v as Record<string, unknown>;
  return typeof desde === 'string' && typeof despuesDe === 'string' ? { desde, despuesDe } : null;
}

export async function leerCursorPull(tenantId: string): Promise<Lectura<EstadoPull>> {
  const res = await acotada(supabaseAdmin().from('liquidacion_pull_estado').select(COLS_PULL)
    .eq('tenant_id', tenantId).maybeSingle(), 'liqcorreo.pull_leer');
  const l = leer(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.pull_leer');
  if (!l.ok) return l;
  const r = l.valor;
  return {
    ok: true,
    valor: {
      cursor: aCursor(r?.cursor), ultimaCorrida: (r?.ultima_corrida as string | null) ?? null, ultimoExito: (r?.ultimo_exito as string | null) ?? null,
      ultimoError: (r?.ultimo_error as string | null) ?? null, leidas: Number(r?.leidas ?? 0), importadas: Number(r?.importadas ?? 0),
      excepciones: Number(r?.excepciones ?? 0),
    },
  };
}

/** `cursor` solo se pasa cuando la corrida terminó bien: una corrida fallida NO adelanta el cursor (se re-lee). */
export async function guardarCursorPull(
  tenantId: string,
  e: { cursor?: CursorDesglose | null; ahora: Date; exito: boolean; error?: string | null; leidas: number; importadas: number; excepciones: number },
): Promise<void> {
  const fila: Fila = {
    tenant_id: tenantId, ultima_corrida: e.ahora.toISOString(), ultimo_error: e.exito ? null : recortar(e.error ?? 'error sin detalle'),
    leidas: e.leidas, importadas: e.importadas, excepciones: e.excepciones,
  };
  if (e.exito) fila.ultimo_exito = e.ahora.toISOString();
  if (e.exito && e.cursor !== undefined) fila.cursor = e.cursor;
  const res = await acotada(supabaseAdmin().from('liquidacion_pull_estado').upsert(fila, { onConflict: 'tenant_id' }).select('tenant_id'), 'liqcorreo.pull_guardar');
  exigirEscritura(res as unknown as { data: unknown; error: ErrorPg }, 'liqcorreo.pull_guardar');
}

// ── Conteos para insights ───────────────────────────────────────────────────

/** Conteos del periodo [desde, hasta) por `created_at`, completos y demostrados (`traerTodo`). Sin tablas ⇒ `no_disponible`. */
export async function contarParaInsights(tenantId: string, desde: Date, hasta: Date): Promise<Lectura<ConteoInsights>> {
  const d = desde.toISOString();
  const h = hasta.toISOString();
  const ds = await acotada(supabaseAdmin().from('liquidacion_desglose').select('liquidacion_externa_id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).gte('created_at', d).lt('created_at', h), 'liqcorreo.insights_desgloses');
  const rd = ds as unknown as { count?: number | null; error: ErrorPg; data: unknown };
  if (rd.error) {
    if (tablaAusente(rd.error)) return { ok: false, motivo: 'no_disponible' };
    throw new Error(`liqcorreo.insights_desgloses: ${rd.error.message ?? 'error de base'}`);
  }
  const entregas = await traerTodo<{ liquidacion_externa_id: string; rol: RolDestinatario; estado: EstadoEntregaCorreo }>(
    (a, b) => supabaseAdmin().from('liquidacion_entrega_correo').select('liquidacion_externa_id, rol, estado', { count: 'exact' })
      .eq('tenant_id', tenantId).gte('created_at', d).lt('created_at', h).order('id').range(a, b) as never,
    'liqcorreo.insights_entregas');
  const ex = await acotada(supabaseAdmin().from('liquidacion_excepcion').select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId).is('resuelta_en', null), 'liqcorreo.insights_excepciones');
  const re = ex as unknown as { count?: number | null; error: ErrorPg };
  if (re.error) throw new Error(`liqcorreo.insights_excepciones: ${re.error.message ?? 'error de base'}`);
  const porEstado: Partial<Record<EstadoEntregaCorreo, number>> = {};
  // A68-FRO-01 · `liquidacion_entrega_correo` tiene una fila POR DESTINATARIO (ver `insertarEntregas`), así que sus
  // filas NO son desgloses: sumar `entregasPorEstado` multiplicaba la cifra por los roles que reciben copia (con la
  // config por omisión, 31 desgloses se leían como 93 «enviados» al lado de 31 «recibidos»). `desglosesEnviados`
  // cuenta liquidaciones DISTINTAS que salieron al destinatario; la copia del REVISOR no es una salida, igual que en
  // `estadoFicha` (`atencion_lectura.ts`), `reenvio_correo.ts` y `liberar_envio.ts`. Se calcula en la MISMA pasada:
  // ni una consulta más.
  const salieron = new Set<string>();
  for (const e of entregas) {
    porEstado[e.estado] = (porEstado[e.estado] ?? 0) + 1;
    if (e.rol !== 'revisor' && (e.estado === 'enviada' || e.estado === 'entregada')) salieron.add(String(e.liquidacion_externa_id));
  }
  return { ok: true, valor: { desgloses: rd.count ?? 0, entregasPorEstado: porEstado, desglosesEnviados: salieron.size, excepcionesAbiertas: re.count ?? 0 } };
}

// ── Storage del .xlsx ───────────────────────────────────────────────────────

/** Ruta del Excel, direccionada por contenido y SIEMPRE bajo la carpeta del tenant (la clave va hasheada). Pura. */
export function rutaXlsxDesglose(tenantId: string, claveExterna: string, huella: string): string {
  return rutaExcelExterno(rutaPdfExterno(tenantId, claveExterna, huella));
}

/** ¿El almacén dijo que el archivo NO existe? Todo lo demás (red, tiempo agotado, permiso) es una falla que se puede reintentar. */
export const esArchivoInexistente = (e: unknown): boolean => /object not found/i.test(e instanceof Error ? e.message : String(e));

/** Una ruta ajena (otra flota, `..`, absoluta) NO se firma ni se sube: es el cierre del escape entre flotas. */
function exigirRutaDelTenant(tenantId: string, ruta: string): void {
  if (!ruta.startsWith(`${tenantId}/`) || ruta.split('/').includes('..') || ruta.includes('\\') || !ruta.endsWith('.xlsx')) {
    throw new DatoInvalido('La ruta del Excel no pertenece a esta flota');
  }
}

export async function subirXlsx(tenantId: string, claveExterna: string, huella: string, bytes: Uint8Array): Promise<string> {
  const ruta = rutaXlsxDesglose(tenantId, claveExterna, huella);
  exigirRutaDelTenant(tenantId, ruta);
  await subirArchivoExterno(ruta, bytes, TIPO_XLSX);
  return ruta;
}

export async function firmarXlsx(tenantId: string, ruta: string, ttlSegundos: number, descarga?: string): Promise<string> {
  exigirRutaDelTenant(tenantId, ruta);
  return firmarPdfExterno(ruta, ttlSegundos, descarga);
}

// ── «Necesitan atención» (30-nov-2026) ──────────────────────────────────────
// Las lecturas de la bandeja, de la ficha del operador y del aviso al encargado. TODAS con `tenant_id` (salvo `flotasConCorreo`, que
// solo ENUMERA flotas para el cron, igual que la RPC de reclamo) y por `acotada`. Las listas se leen COMPLETAS y demostradas
// (`traerTodo`/`traerPorIds`): la bandeja pagina en memoria sobre el conjunto entero, sin el tope silencioso de 50/200.

/** Lo mínimo de una liquidación con su encabezado y su operador (la fila de la bandeja). */
export interface ResumenLiquidacionFila {
  /** 1040: ausente = cuenta en totales. */
  fueraDeTotales?: 'cancelada' | 'reemplazada';
  id: string; claveExterna: string; bitacora: string; operadorId: string | null; operadorNombre: string | null; numeroEmpleado: string | null;
  periodoDesde: string | null; periodoHasta: string | null; neto: number | null; moneda: 'MXN' | 'USD'; creadoEn: string;
  retenidaMotivo: string | null; poliza: string | null; tipoOperador: string | null; unidad: string | null;
}

const COLS_RESUMEN_BASE = 'id, clave_externa, operador_id, total, moneda, periodo_desde, periodo_hasta, created_at, fuera_de_totales, operador:operador_id(nombre, numero_empleado)';
const COLS_DESGLOSE_RESUMEN = 'bitacora, folio_origen, poliza, unidad, tipo_operador, retenida_motivo';

/** El encabezado embebido puede venir como objeto (uno a uno) o como lista de uno: se aceptan los dos. */
function embebido(v: unknown): Fila | null {
  if (Array.isArray(v)) return (v[0] as Fila | undefined) ?? null;
  return v && typeof v === 'object' ? (v as Fila) : null;
}

function aResumenFila(r: Fila): ResumenLiquidacionFila {
  const d = embebido(r.liquidacion_desglose);
  const op = embebido(r.operador);
  const folio = d && typeof d.folio_origen === 'string' && d.folio_origen.trim() !== '' ? d.folio_origen.trim() : null;
  return {
    id: String(r.id), claveExterna: String(r.clave_externa),
    bitacora: folio ?? (d && typeof d.bitacora === 'string' ? d.bitacora : String(r.clave_externa)),
    operadorId: (r.operador_id as string | null) ?? null,
    operadorNombre: op && typeof op.nombre === 'string' ? op.nombre : null,
    numeroEmpleado: op && typeof op.numero_empleado === 'string' ? op.numero_empleado : null,
    periodoDesde: (r.periodo_desde as string | null) ?? null, periodoHasta: (r.periodo_hasta as string | null) ?? null,
    neto: r.total == null ? null : Number(r.total), moneda: r.moneda === 'USD' ? 'USD' : 'MXN', creadoEn: String(r.created_at),
    retenidaMotivo: d ? ((d.retenida_motivo as string | null) ?? null) : null, poliza: d ? ((d.poliza as string | null) ?? null) : null,
    tipoOperador: d ? ((d.tipo_operador as string | null) ?? null) : null, unidad: d ? ((d.unidad as string | null) ?? null) : null,
    ...(r.fuera_de_totales ? { fueraDeTotales: r.fuera_de_totales as 'cancelada' | 'reemplazada' } : {}),
  };
}

/** TODOS los desgloses retenidos de la flota (con o sin decisión), con su liquidación y su operador. Lanza si no puede demostrar que trajo todo. */
export async function leerRetenidasAtencion(tenantId: string): Promise<ResumenLiquidacionFila[]> {
  const filas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_externa')
      .select(`${COLS_RESUMEN_BASE}, liquidacion_desglose!inner(${COLS_DESGLOSE_RESUMEN})`, a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).is('fuera_de_totales', null).not('liquidacion_desglose.retenida_motivo', 'is', null).order('id').range(a, b), 'liqcorreo.atencion_retenidas') as never,
    'liqcorreo.atencion_retenidas');
  return filas.map(aResumenFila);
}

/** Las liquidaciones de estos ids (de la flota), con su encabezado si lo tienen. Sin techo: por tandas (`traerPorIds`). */
export async function leerResumenLiquidaciones(tenantId: string, ids: string[]): Promise<ResumenLiquidacionFila[]> {
  if (ids.length === 0) return [];
  const filas = await traerPorIds<Fila>([...new Set(ids)],
    (tanda) => acotada(supabaseAdmin().from('liquidacion_externa')
      .select(`${COLS_RESUMEN_BASE}, liquidacion_desglose(${COLS_DESGLOSE_RESUMEN})`)
      .eq('tenant_id', tenantId).in('id', tanda).order('id'), 'liqcorreo.atencion_resumen') as never,
    'liqcorreo.atencion_resumen');
  return filas.map(aResumenFila);
}

export interface EventoAtencion { id: number; liquidacionId: string; tipo: string; detalle: Record<string, unknown>; creadoEn: string }
const aEventoAtencion = (r: Fila): EventoAtencion => ({
  id: Number(r.id), liquidacionId: String(r.liquidacion_externa_id), tipo: String(r.tipo),
  detalle: (r.detalle as Record<string, unknown> | null) ?? {}, creadoEn: String(r.created_at),
});
const TIPOS_EVENTO_ATENCION = ['reintento_manual', 'aviso_oficina'];

/** Los eventos de la flota cuya `detalle.accion` está en `acciones` (decisiones, marcas, avisos). `desde` acota por fecha. Completo o lanza. */
export async function leerEventosAtencion(tenantId: string, acciones: readonly string[], desde?: string): Promise<EventoAtencion[]> {
  if (acciones.length === 0) return [];
  const filas = await traerTodo<Fila>((a, b) => {
    let q = supabaseAdmin().from('liquidacion_externa_evento')
      .select('id, liquidacion_externa_id, tipo, detalle, created_at', a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).in('tipo', TIPOS_EVENTO_ATENCION).in('detalle->>accion', [...acciones]);
    if (desde) q = q.gte('created_at', desde);
    return acotada(q.order('id').range(a, b), 'liqcorreo.atencion_eventos') as never;
  }, 'liqcorreo.atencion_eventos');
  return filas.map(aEventoAtencion);
}

/** Los mismos eventos, pero solo de estas liquidaciones (detalle, ficha del operador). */
export async function leerEventosAtencionDe(tenantId: string, liquidacionIds: string[], acciones: readonly string[]): Promise<EventoAtencion[]> {
  const ids = [...new Set(liquidacionIds)];
  if (ids.length === 0 || acciones.length === 0) return [];
  const salida: EventoAtencion[] = [];
  // Por tandas de 100 ids y cada tanda COMPLETA (`traerTodo`): varios eventos por liquidación no pueden recortar la lista en silencio.
  for (let i = 0; i < ids.length; i += 100) {
    const tanda = ids.slice(i, i + 100);
    const filas = await traerTodo<Fila>(
      (a, b) => acotada(supabaseAdmin().from('liquidacion_externa_evento')
        .select('id, liquidacion_externa_id, tipo, detalle, created_at', a === 0 ? { count: 'exact' } : {})
        .eq('tenant_id', tenantId).in('liquidacion_externa_id', tanda).in('tipo', TIPOS_EVENTO_ATENCION).in('detalle->>accion', [...acciones])
        .order('id').range(a, b), 'liqcorreo.atencion_eventos_de') as never,
      'liqcorreo.atencion_eventos_de');
    salida.push(...filas.map(aEventoAtencion));
  }
  return salida;
}

/** El historial (neto y conceptos) de estos operadores desde `desde`: para la regla de «extraordinaria». Por tandas de 100 operadores. */
export async function leerHistorialOperadores(
  tenantId: string, operadorIds: string[], desde: string,
): Promise<Array<{ id: string; operadorId: string; total: number; conceptos: Array<{ descripcion: string }>; creadoEn: string }>> {
  const ids = [...new Set(operadorIds)];
  const salida: Array<{ id: string; operadorId: string; total: number; conceptos: Array<{ descripcion: string }>; creadoEn: string }> = [];
  for (let i = 0; i < ids.length; i += 100) {
    const tanda = ids.slice(i, i + 100);
    const filas = await traerTodo<Fila>(
      (a, b) => acotada(supabaseAdmin().from('liquidacion_externa')
        .select('id, operador_id, total, conceptos, created_at', a === 0 ? { count: 'exact' } : {})
        .eq('tenant_id', tenantId).is('fuera_de_totales', null).in('operador_id', tanda).gte('created_at', desde).order('id').range(a, b), 'liqcorreo.atencion_historial') as never,
      'liqcorreo.atencion_historial');
    for (const r of filas) {
      salida.push({
        id: String(r.id), operadorId: String(r.operador_id), total: Number(r.total), creadoEn: String(r.created_at),
        conceptos: (Array.isArray(r.conceptos) ? r.conceptos : []).map((c) => ({ descripcion: String((c as { descripcion?: unknown }).descripcion ?? '') })),
      });
    }
  }
  return salida;
}

/** Las liquidaciones CON desglose que llegaron desde `desde` (las candidatas a «extraordinaria» de esta corrida). Completo o lanza. */
export async function leerDesglosesRecientes(
  tenantId: string, desde: string,
): Promise<Array<{ id: string; operadorId: string; total: number; conceptos: Array<{ descripcion: string }>; creadoEn: string; retenidaMotivo: string | null }>> {
  const filas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_externa')
      .select('id, operador_id, total, conceptos, created_at, liquidacion_desglose!inner(retenida_motivo)', a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).is('fuera_de_totales', null).gte('created_at', desde).order('id').range(a, b), 'liqcorreo.atencion_recientes') as never,
    'liqcorreo.atencion_recientes');
  return filas.map((r) => ({
    id: String(r.id), operadorId: String(r.operador_id), total: Number(r.total), creadoEn: String(r.created_at),
    conceptos: (Array.isArray(r.conceptos) ? r.conceptos : []).map((c) => ({ descripcion: String((c as { descripcion?: unknown }).descripcion ?? '') })),
    retenidaMotivo: (embebido(r.liquidacion_desglose)?.retenida_motivo as string | null | undefined) ?? null,
  }));
}

/**
 * Lo que llegó del TMS desde `desde` (para la copia del lote a la oficina): una fila por liquidación CON desglose, con su bitácora y su
 * motivo de retención (`retenidaMotivo`, `null` si no está retenida: una liberada ya no lo trae). Sin importes que el correo vaya a usar.
 * Completo o lanza (`traerTodo`: pagina con `.order('id')` y verifica el total).
 */
export async function leerLlegadasDesde(tenantId: string, desde: string): Promise<ResumenLiquidacionFila[]> {
  const filas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_externa')
      .select('id, clave_externa, created_at, liquidacion_desglose!inner(bitacora, folio_origen, retenida_motivo)', a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).is('fuera_de_totales', null).gte('created_at', desde).order('id').range(a, b), 'liqcorreo.corrida_llegadas') as never,
    'liqcorreo.corrida_llegadas');
  return filas.map(aResumenFila);
}

/** Cuántos DESGLOSES (no filas: una por buzón) salieron a RH desde `desde`. Completo o lanza. */
export async function contarDesglosesEnviadosRhDesde(tenantId: string, desde: string): Promise<number> {
  const filas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_entrega_correo')
      .select('id, liquidacion_externa_id', a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).eq('rol', 'rh').in('estado', ['enviada', 'entregada', 'rebotada', 'queja']).gte('enviada_en', desde)
      .order('id').range(a, b), 'liqcorreo.corrida_enviadas') as never,
    'liqcorreo.corrida_enviadas');
  return new Set(filas.map((f) => String(f.liquidacion_externa_id))).size;
}

/**
 * Las excepciones de estos tipos para la bandeja: las ABIERTAS y, desde `decididasDesde`, las resueltas por una decisión humana
 * (`detalle.decisiones`), para que «descartada» se pueda filtrar. Completo o lanza.
 */
export async function leerExcepcionesAtencion(tenantId: string, tipos: readonly TipoExcepcion[], decididasDesde: string): Promise<Excepcion[]> {
  const abiertas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_excepcion').select(COLS_EXCEPCION, a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).is('resuelta_en', null).in('tipo', [...tipos]).order('id').range(a, b), 'liqcorreo.atencion_excepciones') as never,
    'liqcorreo.atencion_excepciones');
  const decididas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_excepcion').select(COLS_EXCEPCION, a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).not('resuelta_en', 'is', null).gte('resuelta_en', decididasDesde).not('detalle->decisiones', 'is', null)
      .in('tipo', [...tipos]).order('id').range(a, b), 'liqcorreo.atencion_excepciones_decididas') as never,
    'liqcorreo.atencion_excepciones_decididas');
  return [...abiertas, ...decididas].map(aExcepcion);
}

/** UNA excepción de la flota por id. `null` = no existe en esta flota. */
export async function leerExcepcionPorId(tenantId: string, id: number): Promise<Excepcion | null> {
  const res = await acotada(supabaseAdmin().from('liquidacion_excepcion').select(COLS_EXCEPCION)
    .eq('tenant_id', tenantId).eq('id', id).maybeSingle(), 'liqcorreo.excepcion_leer');
  const fila = exigirEscritura(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.excepcion_leer');
  return fila ? aExcepcion(fila) : null;
}

/**
 * Anota una decisión humana en `detalle.decisiones` de una excepción ABIERTA y, si `cerrar`, la resuelve. UPDATE condicionado a que
 * siga abierta y a que su `ultima_vez` no haya cambiado (si la recepción la refrescó entre la lectura y la escritura, no se pisa:
 * `false`, y quien decide vuelve a intentarlo sobre el dato nuevo).
 */
export async function anotarDecisionExcepcion(
  tenantId: string, x: Excepcion, decision: Record<string, unknown>, cerrar: boolean, ahora: Date,
): Promise<boolean> {
  const previas = Array.isArray(x.detalle.decisiones) ? x.detalle.decisiones : [];
  const detalle = { ...x.detalle, decisiones: [...previas, decision].slice(-20) };
  const res = await acotada(supabaseAdmin().from('liquidacion_excepcion')
    .update({ detalle, ...(cerrar ? { resuelta_en: ahora.toISOString() } : {}) })
    .eq('tenant_id', tenantId).eq('id', x.id).is('resuelta_en', null).eq('ultima_vez', x.ultimaVez).select('id'), 'liqcorreo.excepcion_decidir');
  return (exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.excepcion_decidir') ?? []).length > 0;
}

/**
 * Las flotas con el desglose por correo (canal `correo` o `ambos`). Es una ENUMERACIÓN para el cron (como la RPC de reclamo): no
 * lee datos de ninguna flota, solo su id; todo lo que se hace después se ancla a ese `tenant_id`.
 */
export async function flotasConCorreo(): Promise<string[]> {
  const res = await acotada(supabaseAdmin().from('liquidacion_correo_config').select('tenant_id')
    .in('canal', ['correo', 'ambos']).order('tenant_id').limit(1000), 'liqcorreo.flotas_correo');
  const l = leer(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.flotas_correo');
  return l.ok ? (l.valor ?? []).map((f) => String(f.tenant_id)) : [];
}

// ── Ficha del operador ──────────────────────────────────────────────────────

export interface OperadorFicha {
  id: string; nombre: string; telefono: string | null; numeroEmpleado: string | null; correo: string | null; activo: boolean; altaEn: string | null;
}

/** El operador de la flota para su ficha. `null` = no existe en esta flota. */
export async function leerOperadorFicha(tenantId: string, operadorId: string): Promise<OperadorFicha | null> {
  const res = await acotada(supabaseAdmin().from('operador').select('id, nombre, telefono, numero_empleado, correo, activo, created_at')
    .eq('tenant_id', tenantId).eq('id', operadorId).maybeSingle(), 'liqcorreo.operador_ficha');
  const r = exigirEscritura(res as unknown as { data: Fila | null; error: ErrorPg }, 'liqcorreo.operador_ficha');
  if (!r) return null;
  return {
    id: String(r.id), nombre: String(r.nombre ?? ''), telefono: (r.telefono as string | null) ?? null,
    numeroEmpleado: (r.numero_empleado as string | null) ?? null, correo: (r.correo as string | null) ?? null,
    activo: r.activo !== false, altaEn: (r.created_at as string | null) ?? null,
  };
}

/** UNA página de las liquidaciones del operador, de la más nueva a la más vieja, con el total contado por la base. */
export async function paginaLiquidacionesOperador(
  tenantId: string, operadorId: string, pagina: number, porPagina: number,
): Promise<{ filas: ResumenLiquidacionFila[]; total: number }> {
  const desde = (Math.max(1, Math.trunc(pagina)) - 1) * porPagina;
  const res = await acotada(supabaseAdmin().from('liquidacion_externa')
    .select(`${COLS_RESUMEN_BASE}, liquidacion_desglose(${COLS_DESGLOSE_RESUMEN})`, { count: 'exact' })
    .eq('tenant_id', tenantId).eq('operador_id', operadorId)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).range(desde, desde + porPagina - 1), 'liqcorreo.operador_pagina');
  const r = res as unknown as { data: Fila[] | null; error: ErrorPg; count?: number | null };
  const filas = exigirEscritura(r, 'liqcorreo.operador_pagina') ?? [];
  if (typeof r.count !== 'number') throw new Error('liqcorreo.operador_pagina: la base no devolvió el total');
  return { filas: filas.map(aResumenFila), total: r.count };
}

/** TODAS las bitácoras del operador (para su perfil calculado). Completo o lanza. */
export async function historialCompletoOperador(
  tenantId: string, operadorId: string,
): Promise<Array<{ id: string; total: number; moneda: 'MXN' | 'USD'; conceptos: Array<{ descripcion: string }>; creadoEn: string; unidad: string | null; tipoOperador: string | null; retenida: boolean }>> {
  const filas = await traerTodo<Fila>(
    (a, b) => acotada(supabaseAdmin().from('liquidacion_externa')
      .select('id, total, moneda, conceptos, created_at, liquidacion_desglose(unidad, tipo_operador, retenida_motivo)', a === 0 ? { count: 'exact' } : {})
      .eq('tenant_id', tenantId).is('fuera_de_totales', null).eq('operador_id', operadorId).order('id').range(a, b), 'liqcorreo.operador_historial') as never,
    'liqcorreo.operador_historial');
  return filas.map((r) => {
    const d = embebido(r.liquidacion_desglose);
    return {
      id: String(r.id), total: Number(r.total), moneda: r.moneda === 'USD' ? 'USD' as const : 'MXN' as const, creadoEn: String(r.created_at),
      conceptos: (Array.isArray(r.conceptos) ? r.conceptos : []).map((c) => ({ descripcion: String((c as { descripcion?: unknown }).descripcion ?? '') })),
      unidad: d ? ((d.unidad as string | null) ?? null) : null, tipoOperador: d ? ((d.tipo_operador as string | null) ?? null) : null,
      retenida: !!d && typeof d.retenida_motivo === 'string' && d.retenida_motivo !== '',
    };
  });
}

/** El operador de la flota con ese número de empleado (activo o de baja), para enlazar su ficha desde una excepción. `null` = ninguno o más de uno. */
export async function buscarOperadorPorNumero(tenantId: string, numeroEmpleado: string): Promise<string | null> {
  const res = await acotada(supabaseAdmin().from('operador').select('id')
    .eq('tenant_id', tenantId).eq('numero_empleado', numeroEmpleado).order('id').limit(2), 'liqcorreo.operador_por_numero');
  const filas = exigirEscritura(res as unknown as { data: Fila[] | null; error: ErrorPg }, 'liqcorreo.operador_por_numero') ?? [];
  return filas.length === 1 ? String(filas[0].id) : null;
}

// ── Total neto de la flota (Fase 3, D5: lo que ve Nómina y RH) ─────────────────────────────────────────────────────────────────
// Suma `liquidacion_externa.total` (el neto de cada desglose) por moneda, en una ventana de `created_at` (la recepción). Nunca
// mezcla monedas, nunca rellena: un total con neto vacío se cuenta aparte, y si no se pudo leer TODO lanza (`traerTodo`), para que la
// pantalla diga que no se pudo leer en lugar de pintar una suma parcial.

/** El neto de una moneda en la ventana: la suma, cuántos desgloses la forman y cuántos llegaron sin neto (no se suman). */
export interface TotalNetoMoneda { moneda: 'MXN' | 'USD'; neto: number; desgloses: number; sinNeto: number }

/** Los netos de la flota desde (y hasta) una fecha, por recepción o por envío. Completo o lanza: es la lectura de las dos sumas de abajo. */
function netosDesde(tenantId: string, columna: 'created_at' | 'enviada_en', desde: string, hasta: string | null, consulta: string): Promise<Fila[]> {
  return traerTodo<Fila>((a, b) => {
    const q = supabaseAdmin().from('liquidacion_externa')
      .select('id, total, moneda, enviada_en', a === 0 ? { count: 'exact' } : {}).eq('tenant_id', tenantId).is('fuera_de_totales', null).gte(columna, desde);
    return acotada((hasta === null ? q : q.lt(columna, hasta)).order('id').range(a, b), consulta) as never;
  }, consulta);
}

export async function totalNetoDeLaFlota(tenantId: string, ventana: { desde: string; hasta: string }): Promise<TotalNetoMoneda[]> {
  const filas = await netosDesde(tenantId, 'created_at', ventana.desde, ventana.hasta, 'liqcorreo.total_neto');
  const porMoneda = new Map<'MXN' | 'USD', TotalNetoMoneda>();
  for (const r of filas) {
    const moneda = r.moneda === 'USD' ? 'USD' : 'MXN';
    const t = porMoneda.get(moneda) ?? { moneda, neto: 0, desgloses: 0, sinNeto: 0 };
    if (r.total == null || !Number.isFinite(Number(r.total))) t.sinNeto += 1;
    else { t.neto += Number(r.total); t.desgloses += 1; }
    porMoneda.set(moneda, t);
  }
  // Centavos exactos: la suma en flotante se redondea una vez, al final.
  return [...porMoneda.values()].map((t) => ({ ...t, neto: Math.round(t.neto * 100) / 100 }))
    .sort((x, y) => (x.moneda === y.moneda ? 0 : x.moneda === 'MXN' ? -1 : 1));
}

// ── Neto enviado por día (la gráfica de Liquidaciones) ───────────────────────

/** Una liquidación que salió, con su neto y el instante en que quedó `enviada`. */
export interface EnvioConNeto { id: string; neto: number | null; moneda: 'MXN' | 'USD'; enviadaEn: string }

/**
 * Las liquidaciones que quedaron enviadas desde `desde`, una vez cada una. `enviada_en` lo ponen los tres caminos (operador por correo, RH por
 * correo, WhatsApp) al salir de `pendiente`, y una reposición no lo cambia: un reenvío no la vuelve a contar. Completo o lanza (`traerTodo`).
 */
export async function leerEnviosDesde(tenantId: string, desde: string): Promise<EnvioConNeto[]> {
  const filas = await netosDesde(tenantId, 'enviada_en', desde, null, 'liqcorreo.neto_por_dia');
  return filas.map((l) => {
    const total = l.total == null ? Number.NaN : Number(l.total);
    return { id: String(l.id), neto: Number.isFinite(total) ? total : null, moneda: l.moneda === 'USD' ? 'USD' : 'MXN', enviadaEn: String(l.enviada_en) };
  });
}
