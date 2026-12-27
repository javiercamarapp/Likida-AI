// ═══════════════════════════════════════════════════════════════════════════
// «NECESITAN ATENCIÓN» — la lógica PURA de la bandeja de Liquidaciones (30-nov-2026).
//
// Junta en una sola lista lo que espera a una persona antes (o después) de que el desglose salga:
//
//   (a) RETENIDAS: `liquidacion_desglose.retenida_motivo` no nulo (neto negativo, concepto prohibido, tipo sin regla, póliza
//       provisional). Un histórico omitido (`MARCA_RETENIDA_OMITIDA`) NO entra: nadie lo va a enviar ni a liberar.
//   (b) EXTRAORDINARIAS: marcan, NO retienen. El neto pasa de `factor` veces el promedio de las últimas `ventana` bitácoras del
//       operador, o trae un concepto que el operador nunca había tenido. Ambas reglas exigen `minimoPrevias` bitácoras previas: con
//       menos historia no hay contra qué comparar y marcar sería ruido.
//   (c) EXCEPCIONES SIN DESGLOSE (la familia «no se guarda»): operador no encontrado, corrección pendiente, unidades mezcladas,
//       sin póliza (no provisional) y datos inválidos. Nada se guardó, así que solo existe la excepción.
//
// Las DECISIONES (liberar y enviar, dejar pendiente con nota, descartar con motivo) viven como eventos de
// `liquidacion_externa_evento` con `detalle.accion` (la tabla tiene CHECK de tipos desde la 0370/0561: se reutilizan
// `reintento_manual` y `aviso_oficina` en vez de migrar). Las de una excepción sin desglose viven en su `detalle.decisiones`.
//
// Nada de este archivo lee la base ni manda correos: recibe lo ya leído y devuelve lo que se pinta.
// ═══════════════════════════════════════════════════════════════════════════

import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import { POLIZA_PROVISIONAL } from './poliza_provisional';
import type { Excepcion, TipoExcepcion } from './repo_correo';

// ── Umbrales de «extraordinaria» ───────────────────────────────────────────

/**
 * Umbral de la marca «extraordinaria». Constantes (no configuración por flota): guardarlo por flota exigiría columnas nuevas en
 * `liquidacion_correo_config`, y esta función se construyó sin migraciones. Si una flota lo pide, se mueve a su configuración.
 *   · `factor`: el neto de la bitácora es MAYOR que `factor` × el promedio del neto de sus previas (2 = el doble).
 *   · `ventana`: cuántas bitácoras previas del operador entran al promedio (las más recientes).
 *   · `minimoPrevias`: sin al menos estas previas no se marca nada (ni neto ni concepto nuevo).
 */
export const UMBRAL_EXTRAORDINARIA = { factor: 2, ventana: 8, minimoPrevias: 3 } as const;
export interface UmbralExtraordinaria { factor: number; ventana: number; minimoPrevias: number }

/** Una bitácora del historial de un operador, lo mínimo para comparar. */
export interface BitacoraHistorial {
  id: string;
  operadorId: string;
  total: number;
  conceptos: ReadonlyArray<{ descripcion: string }>;
  creadoEn: string;
}

export type MotivoExtraordinaria =
  | { tipo: 'neto_alto'; promedio: number; factor: number; previas: number }
  | { tipo: 'concepto_nuevo'; conceptos: string[]; previas: number };

/** Un concepto se compara sin acentos, mayúsculas ni espacios repetidos: «Viáticos » y «VIATICOS» son el mismo. */
export function normalizarConceptoAtencion(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** ¿`a` es anterior a `b`? Por fecha de creación y, si empatan, por id (orden total: una corrida guarda varias en el mismo instante). */
const anterior = (a: Pick<BitacoraHistorial, 'creadoEn' | 'id'>, b: Pick<BitacoraHistorial, 'creadoEn' | 'id'>): boolean =>
  a.creadoEn < b.creadoEn || (a.creadoEn === b.creadoEn && a.id < b.id);

const redondear2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * ¿Es extraordinaria esta bitácora frente a SU historial? Pura. `historial` puede traer cualquier bitácora del operador (incluida la
 * propia y las posteriores): solo cuentan las ANTERIORES. Devuelve los motivos (vacío = no es extraordinaria).
 */
export function evaluarExtraordinaria(
  actual: BitacoraHistorial, historial: ReadonlyArray<BitacoraHistorial>, umbral: UmbralExtraordinaria = UMBRAL_EXTRAORDINARIA,
): MotivoExtraordinaria[] {
  const previas = historial
    .filter((h) => h.id !== actual.id && h.operadorId === actual.operadorId && anterior(h, actual))
    .sort((a, b) => (anterior(a, b) ? 1 : -1));
  if (previas.length < umbral.minimoPrevias) return [];
  const motivos: MotivoExtraordinaria[] = [];

  const ventana = previas.slice(0, Math.max(1, umbral.ventana));
  const promedio = ventana.reduce((s, p) => s + p.total, 0) / ventana.length;
  // Un promedio ≤ 0 no da una escala: «el doble de nada» marcaría cualquier pago normal.
  if (promedio > 0 && actual.total > umbral.factor * promedio) {
    motivos.push({ tipo: 'neto_alto', promedio: redondear2(promedio), factor: umbral.factor, previas: ventana.length });
  }

  // «Nunca había tenido»: contra TODAS las previas leídas, no solo la ventana del promedio.
  const conocidos = new Set(previas.flatMap((p) => p.conceptos.map((c) => normalizarConceptoAtencion(c.descripcion))));
  const nuevos: string[] = [];
  const vistos = new Set<string>();
  for (const c of actual.conceptos) {
    const n = normalizarConceptoAtencion(c.descripcion);
    if (n === '' || conocidos.has(n) || vistos.has(n)) continue;
    vistos.add(n);
    nuevos.push(c.descripcion.trim());
  }
  if (nuevos.length > 0) motivos.push({ tipo: 'concepto_nuevo', conceptos: nuevos, previas: previas.length });
  return motivos;
}

/** Evalúa un lote contra el historial de sus operadores (una sola pasada en memoria; el historial se lee de una vez). */
export function evaluarLote(
  objetivos: ReadonlyArray<BitacoraHistorial>, historial: ReadonlyArray<BitacoraHistorial>, umbral: UmbralExtraordinaria = UMBRAL_EXTRAORDINARIA,
): Map<string, MotivoExtraordinaria[]> {
  const porOperador = new Map<string, BitacoraHistorial[]>();
  for (const h of [...historial, ...objetivos]) {
    const xs = porOperador.get(h.operadorId) ?? [];
    if (!xs.some((x) => x.id === h.id)) xs.push(h);
    porOperador.set(h.operadorId, xs);
  }
  const salida = new Map<string, MotivoExtraordinaria[]>();
  for (const o of objetivos) {
    const m = evaluarExtraordinaria(o, porOperador.get(o.operadorId) ?? [], umbral);
    if (m.length > 0) salida.set(o.id, m);
  }
  return salida;
}

// ── Decisiones ─────────────────────────────────────────────────────────────

export type AccionDecision = 'liberar' | 'pendiente' | 'descartar';
export type EstadoDecision = 'sin_revisar' | 'pendiente' | 'liberada' | 'descartada';
export const ESTADOS_DECISION: readonly EstadoDecision[] = ['sin_revisar', 'pendiente', 'liberada', 'descartada'];

/** `detalle.accion` de los eventos de decisión. `liberar_envio` es el que ya escribía `liberarEnvio` (T-A1-29). */
export const ACCION_EVENTO: Record<AccionDecision, string> = {
  liberar: 'atencion_liberar', pendiente: 'atencion_pendiente', descartar: 'atencion_descartar',
};
export const ACCION_LIBERAR_ENVIO = 'liberar_envio';
/** La marca de «extraordinaria» que deja el cron (evento `aviso_oficina`). */
export const ACCION_MARCA_EXTRAORDINARIA = 'marca_extraordinaria';
/** El aviso al encargado ya incluyó esta bitácora (evento `aviso_oficina`): no se repite. */
export const ACCION_AVISO_ATENCION = 'aviso_atencion';
/** 1040: el recordatorio semanal de retenidas sin decidir (evento `aviso_oficina`, uno por correo). */
export const ACCION_RECORDATORIO_ATENCION = 'recordatorio_atencion';
/** 1040: cancelación (la escribe la base) y aviso a quien ya la había recibido (uno por dirección, con su huella en `destino`). */
export const ACCION_CANCELAR = 'cancelar';
export const ACCION_AVISO_CANCELACION = 'aviso_cancelacion';
/** Todas las `detalle.accion` que son una decisión humana. */
export const ACCIONES_DECISION: readonly string[] = [ACCION_LIBERAR_ENVIO, ...Object.values(ACCION_EVENTO)];

export interface DecisionRegistrada { accion: AccionDecision; actor: string | null; nota: string | null; en: string }

/** Un evento (`detalle` + fecha) → la decisión que registra, o `null` si no es una decisión. */
export function decisionDeEvento(ev: { detalle: Record<string, unknown>; creadoEn: string }): DecisionRegistrada | null {
  const a = ev.detalle.accion;
  const accion: AccionDecision | null = a === ACCION_LIBERAR_ENVIO || a === ACCION_EVENTO.liberar ? 'liberar'
    : a === ACCION_EVENTO.pendiente ? 'pendiente' : a === ACCION_EVENTO.descartar ? 'descartar' : null;
  if (!accion) return null;
  return {
    accion,
    actor: typeof ev.detalle.actor === 'string' ? ev.detalle.actor : null,
    nota: typeof ev.detalle.nota === 'string' && ev.detalle.nota.trim() !== '' ? ev.detalle.nota : null,
    en: ev.creadoEn,
  };
}

/** Las decisiones de una excepción viven en su `detalle.decisiones` (no tiene liquidación a la que colgar un evento). */
export function decisionesDeExcepcion(detalle: Record<string, unknown>): DecisionRegistrada[] {
  const xs = Array.isArray(detalle.decisiones) ? detalle.decisiones : [];
  return xs.flatMap((x): DecisionRegistrada[] => {
    if (!x || typeof x !== 'object') return [];
    const r = x as Record<string, unknown>;
    if (r.accion !== 'pendiente' && r.accion !== 'descartar' && r.accion !== 'liberar') return [];
    return [{
      accion: r.accion, actor: typeof r.actor === 'string' ? r.actor : null,
      nota: typeof r.nota === 'string' ? r.nota : null, en: typeof r.en === 'string' ? r.en : '',
    }];
  });
}

/** El estado vigente: el de la ÚLTIMA decisión (por fecha). Sin decisiones, «sin revisar». */
export function estadoDeDecisiones(ds: ReadonlyArray<DecisionRegistrada>): EstadoDecision {
  const ultima = ultimaDecision(ds);
  if (!ultima) return 'sin_revisar';
  return ultima.accion === 'liberar' ? 'liberada' : ultima.accion === 'descartar' ? 'descartada' : 'pendiente';
}

export function ultimaDecision(ds: ReadonlyArray<DecisionRegistrada>): DecisionRegistrada | null {
  return [...ds].sort((a, b) => (a.en < b.en ? -1 : a.en > b.en ? 1 : 0)).at(-1) ?? null;
}

/** Liberada y descartada son finales: ya no se vuelve a decidir sobre ellas ni cuentan como «necesitan atención». */
export const esEstadoFinal = (e: EstadoDecision): boolean => e === 'liberada' || e === 'descartada';

// ── Motivos en lenguaje claro ──────────────────────────────────────────────

export type MotivoAtencion =
  | { tipo: 'neto_negativo'; neto: number | null }
  | { tipo: 'concepto_prohibido'; conceptos: string[] }
  | { tipo: 'tipo_sin_regla'; tipoOperador: string | null }
  | { tipo: 'poliza_provisional' }
  | { tipo: 'sin_poliza' }
  | MotivoExtraordinaria
  | { tipo: 'operador_no_encontrado'; motivo: string | null; numeroEmpleado: string | null; nombre: string | null }
  | { tipo: 'correccion_pendiente'; cambioElNeto: boolean | null; /** Se nombró como corrección de una bitácora que no existe. */ sinOriginal?: true }
  /** La llave de ingesta pidió cambiar un correo ya registrado (`cambio_correo.ts`). `correo` = null si ya se decidió. */
  | { tipo: 'cambio_correo'; numeroEmpleado: string | null; correo: string | null }
  /** Aviso: el correo registrado rebotaba y se aceptó el que mandó el origen. `correo` va enmascarado. */
  | { tipo: 'correo_reemplazado'; numeroEmpleado: string | null; correo: string | null }
  | { tipo: 'unidades_mezcladas'; unidades: string[] }
  | { tipo: 'mapeo_invalido'; detalle: string | null }
  | { tipo: 'otro'; texto: string };

export type TipoMotivo = MotivoAtencion['tipo'];
export const TIPOS_MOTIVO: readonly TipoMotivo[] = [
  'neto_negativo', 'concepto_prohibido', 'tipo_sin_regla', 'poliza_provisional', 'sin_poliza', 'neto_alto', 'concepto_nuevo',
  'operador_no_encontrado', 'correccion_pendiente', 'cambio_correo', 'correo_reemplazado', 'unidades_mezcladas', 'mapeo_invalido', 'otro',
];

/**
 * El texto de `retenida_motivo` (las líneas de `guardasPreEnvio`, `desglose_reglas.ts`) → motivos con su dato. Lo que no se reconoce
 * queda como `otro` con el texto completo: jamás se esconde un motivo por no saber clasificarlo.
 */
export function motivosDeRetencion(retenidaMotivo: string, ctx: { neto: number | null; poliza?: string | null } = { neto: null }): MotivoAtencion[] {
  const texto = retenidaMotivo.startsWith(MARCA_RETENIDA_OMITIDA) ? retenidaMotivo.slice(MARCA_RETENIDA_OMITIDA.length) : retenidaMotivo;
  const motivos: MotivoAtencion[] = [];
  let resto = texto;
  const quitar = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(resto);
    if (m) resto = resto.replace(m[0], ' ');
    return m;
  };
  if (quitar(/P[óo]liza provisional:[^.]*\./i) || ctx.poliza === POLIZA_PROVISIONAL) motivos.push({ tipo: 'poliza_provisional' });
  if (quitar(/El neto es negativo\./i)) motivos.push({ tipo: 'neto_negativo', neto: ctx.neto });
  const prohibido = quitar(/Concepto no permitido en el desglose: (.+?)\.(?=\s|$)/i);
  if (prohibido) motivos.push({ tipo: 'concepto_prohibido', conceptos: prohibido[1].split(',').map((c) => c.trim()).filter(Boolean) });
  if (quitar(/El tipo de operador no viene en el desglose\./i)) motivos.push({ tipo: 'tipo_sin_regla', tipoOperador: null });
  const sinRegla = quitar(/No hay regla de env[íi]o para operadores de tipo (\S+?)\.(?=\s|$)/i);
  if (sinRegla) motivos.push({ tipo: 'tipo_sin_regla', tipoOperador: sinRegla[1] });
  if (quitar(/El desglose no trae p[óo]liza\./i)) motivos.push({ tipo: 'sin_poliza' });
  const sobra = resto.replace(/\s+/g, ' ').trim();
  if (sobra !== '' || motivos.length === 0) motivos.push({ tipo: 'otro', texto: sobra !== '' ? sobra : texto.trim() });
  return motivos;
}

/** Los motivos guardados por `liberarEnvio` (`detalle.motivos`: tipos de excepción) → motivos de la bandeja. */
export function motivosDeTipos(tipos: ReadonlyArray<string>, neto: number | null): MotivoAtencion[] {
  return tipos.flatMap((t): MotivoAtencion[] => {
    if (t === 'neto_negativo') return [{ tipo: 'neto_negativo', neto }];
    if (t === 'tipo_sin_regla') return [{ tipo: 'tipo_sin_regla', tipoOperador: null }];
    if (t === 'concepto_prohibido') return [{ tipo: 'concepto_prohibido', conceptos: [] }];
    if (t === 'sin_poliza') return [{ tipo: 'poliza_provisional' }];
    return [];
  });
}

/** Las excepciones de la familia «no se guarda»: no hay desglose, solo la excepción. */
export const TIPOS_NO_SE_GUARDA: readonly TipoExcepcion[] = ['operador_no_encontrado', 'correccion_pendiente', 'unidades_mezcladas', 'sin_poliza', 'mapeo_invalido'];

/** ¿Esta excepción es de la familia «no se guarda»? Una `sin_poliza` provisional SÍ tiene desglose (sale como retenida). */
export function esExcepcionSinDesglose(x: Pick<Excepcion, 'tipo' | 'detalle'>): boolean {
  if (!TIPOS_NO_SE_GUARDA.includes(x.tipo)) return false;
  return !(x.tipo === 'sin_poliza' && x.detalle.provisional === true);
}

const texto = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** `detalle.motivo` de la `correccion_pendiente` que retiene un cambio de correo y no una bitácora. */
export const MOTIVO_CAMBIO_CORREO = 'cambio_de_correo';
export const esCambioDeCorreo = (x: Pick<Excepcion, 'tipo' | 'detalle'>): boolean =>
  x.tipo === 'correccion_pendiente' && x.detalle.motivo === MOTIVO_CAMBIO_CORREO;
/** El aviso de que se aceptó un correo nuevo porque el registrado rebotaba: no hay nada que aprobar, solo darlo por visto. */
export const MOTIVO_CORREO_REEMPLAZADO = 'correo_reemplazado';
export const esCorreoReemplazado = (x: Pick<Excepcion, 'tipo' | 'detalle'>): boolean =>
  x.tipo === 'correccion_pendiente' && x.detalle.motivo === MOTIVO_CORREO_REEMPLAZADO;

export function motivoDeExcepcion(x: Pick<Excepcion, 'tipo' | 'detalle'>): MotivoAtencion {
  const d = x.detalle;
  if (esCambioDeCorreo(x)) return { tipo: 'cambio_correo', numeroEmpleado: texto(d.numeroEmpleado), correo: texto(d.correoPropuesto) };
  if (esCorreoReemplazado(x)) return { tipo: 'correo_reemplazado', numeroEmpleado: texto(d.numeroEmpleado), correo: texto(d.correo) };
  switch (x.tipo) {
    case 'operador_no_encontrado':
      return { tipo: 'operador_no_encontrado', motivo: texto(d.motivo), numeroEmpleado: texto(d.numeroEmpleado), nombre: texto(d.nombreOperador) };
    case 'correccion_pendiente': return { tipo: 'correccion_pendiente', cambioElNeto: typeof d.cambioElNeto === 'boolean' ? d.cambioElNeto : null, ...(d.motivo === 'sin_original' ? { sinOriginal: true as const } : {}) };
    case 'unidades_mezcladas': return { tipo: 'unidades_mezcladas', unidades: Array.isArray(d.unidades) ? d.unidades.map(String) : [] };
    case 'sin_poliza': return { tipo: 'sin_poliza' };
    case 'mapeo_invalido': return { tipo: 'mapeo_invalido', detalle: texto(d.motivo) ?? texto(d.campo) ?? texto(d.error) };
    default: return { tipo: 'otro', texto: x.tipo };
  }
}

/** Los motivos de la marca (evento) → los de la bandeja. El promedio se recalcula al leer el detalle; aquí basta el tipo. */
export function motivosDeMarca(detalle: Record<string, unknown>): MotivoExtraordinaria[] {
  const tipos = Array.isArray(detalle.motivos) ? detalle.motivos.map(String) : [];
  const previas = typeof detalle.previas === 'number' ? detalle.previas : 0;
  const factor = typeof detalle.factor === 'number' ? detalle.factor : UMBRAL_EXTRAORDINARIA.factor;
  const out: MotivoExtraordinaria[] = [];
  if (tipos.includes('neto_alto')) out.push({ tipo: 'neto_alto', promedio: typeof detalle.promedio === 'number' ? detalle.promedio : 0, factor, previas });
  if (tipos.includes('concepto_nuevo')) {
    out.push({ tipo: 'concepto_nuevo', conceptos: Array.isArray(detalle.conceptosNuevos) ? detalle.conceptosNuevos.map(String) : [], previas });
  }
  return out;
}

// ── La bandeja ─────────────────────────────────────────────────────────────

export type TipoAtencion = 'retenida' | 'extraordinaria' | 'excepcion';
export const TIPOS_ATENCION: readonly TipoAtencion[] = ['retenida', 'extraordinaria', 'excepcion'];

/** Lo que se sabe de una liquidación con desglose (una lectura con su encabezado y su operador). */
export interface ResumenLiquidacion {
  id: string;
  claveExterna: string;
  bitacora: string;
  operadorId: string | null;
  operadorNombre: string | null;
  numeroEmpleado: string | null;
  periodoDesde: string | null;
  periodoHasta: string | null;
  neto: number | null;
  moneda: 'MXN' | 'USD';
  creadoEn: string;
  retenidaMotivo: string | null;
  poliza: string | null;
  tipoOperador: string | null;
  unidad: string | null;
}

export interface ItemAtencion {
  /** `liq:<uuid>` o `exc:<id>`: única en la bandeja. */
  clave: string;
  tipo: TipoAtencion;
  /** Una retenida también puede ser extraordinaria: se dicen las dos. */
  tipos: TipoAtencion[];
  liquidacionId: string | null;
  excepcionId: number | null;
  bitacora: string;
  operadorId: string | null;
  operadorNombre: string | null;
  numeroEmpleado: string | null;
  fecha: string;
  periodoDesde: string | null;
  periodoHasta: string | null;
  neto: number | null;
  moneda: 'MXN' | 'USD';
  motivos: MotivoAtencion[];
  estado: EstadoDecision;
  ultima: DecisionRegistrada | null;
}

export interface EntradaBandeja {
  /** Desgloses con `retenida_motivo` (con o sin decisión). */
  retenidas: ReadonlyArray<ResumenLiquidacion>;
  /** Marcas de extraordinaria: id de liquidación → motivos guardados en la marca. */
  marcas: ReadonlyMap<string, MotivoExtraordinaria[]>;
  /** Las liquidaciones que no son retenidas pero sí importan (marcadas o con decisión). */
  otras: ReadonlyMap<string, ResumenLiquidacion>;
  /** Decisiones por liquidación (eventos). */
  decisiones: ReadonlyMap<string, DecisionRegistrada[]>;
  /** Motivos con los que se liberó una que ya no está retenida (`liberar_envio.detalle.motivos`). */
  motivosLiberados?: ReadonlyMap<string, string[]>;
  /** Excepciones (abiertas o decididas) de la familia «no se guarda». */
  excepciones: ReadonlyArray<Excepcion>;
}

/** Arma los renglones de la bandeja (sin filtrar ni paginar), del más nuevo al más viejo. */
export function armarItems(e: EntradaBandeja): ItemAtencion[] {
  const items: ItemAtencion[] = [];
  const vistos = new Set<string>();
  const deLiquidacion = (r: ResumenLiquidacion, retenida: boolean): ItemAtencion | null => {
    const marca = e.marcas.get(r.id) ?? [];
    const decisiones = e.decisiones.get(r.id) ?? [];
    const motivosRet = retenida && r.retenidaMotivo ? motivosDeRetencion(r.retenidaMotivo, { neto: r.neto, poliza: r.poliza }) : [];
    const liberados = !retenida ? motivosDeTipos(e.motivosLiberados?.get(r.id) ?? [], r.neto) : [];
    const tipos: TipoAtencion[] = [
      ...(retenida || liberados.length > 0 ? ['retenida' as const] : []),
      ...(marca.length > 0 ? ['extraordinaria' as const] : []),
    ];
    if (tipos.length === 0) return null;
    return {
      clave: `liq:${r.id}`, tipo: tipos[0], tipos, liquidacionId: r.id, excepcionId: null, bitacora: r.bitacora,
      operadorId: r.operadorId, operadorNombre: r.operadorNombre, numeroEmpleado: r.numeroEmpleado, fecha: r.creadoEn,
      periodoDesde: r.periodoDesde, periodoHasta: r.periodoHasta, neto: r.neto, moneda: r.moneda,
      motivos: [...motivosRet, ...liberados, ...marca], estado: estadoDeDecisiones(decisiones), ultima: ultimaDecision(decisiones),
    };
  };
  for (const r of e.retenidas) {
    // Un histórico omitido no se envía ni se libera: no pide a nadie.
    if (!r.retenidaMotivo || r.retenidaMotivo.startsWith(MARCA_RETENIDA_OMITIDA)) continue;
    const it = deLiquidacion(r, true);
    if (it) { items.push(it); vistos.add(r.id); }
  }
  for (const [id, r] of e.otras) {
    if (vistos.has(id)) continue;
    if (r.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA)) continue;
    const it = deLiquidacion(r, r.retenidaMotivo !== null);
    if (it) { items.push(it); vistos.add(id); }
  }
  for (const x of e.excepciones) {
    if (!esExcepcionSinDesglose(x)) continue;
    const ds = decisionesDeExcepcion(x.detalle);
    // Resuelta sin decisión humana (la recepción la cerró sola: llegó la póliza, se dio de alta al operador) ya no pide nada.
    const estado = x.resueltaEn !== null ? (ds.length > 0 ? estadoDeDecisiones(ds) : null) : estadoDeDecisiones(ds);
    if (estado === null) continue;
    const m = motivoDeExcepcion(x);
    items.push({
      clave: `exc:${x.id}`, tipo: 'excepcion', tipos: ['excepcion'], liquidacionId: null, excepcionId: x.id,
      bitacora: texto(x.detalle.bitacora) ?? x.claveExterna, operadorId: null,
      operadorNombre: m.tipo === 'operador_no_encontrado' ? m.nombre : null,
      numeroEmpleado: m.tipo === 'operador_no_encontrado' ? m.numeroEmpleado : texto(x.detalle.numeroEmpleado),
      fecha: x.primeraVez, periodoDesde: texto(x.detalle.desde), periodoHasta: texto(x.detalle.hasta), neto: null, moneda: 'MXN',
      motivos: [m], estado, ultima: ultimaDecision(ds),
    });
  }
  return items.sort((a, b) => (a.fecha < b.fecha ? 1 : a.fecha > b.fecha ? -1 : a.clave.localeCompare(b.clave)));
}

export interface FiltroAtencion {
  tipo: TipoAtencion | null;
  motivo: TipoMotivo | null;
  /** `abiertas` = sin revisar + pendientes (lo que «necesita atención»). `null` = todas. */
  estado: EstadoDecision | 'abiertas' | null;
  /** Texto libre: nombre, número de empleado o bitácora. */
  operador: string | null;
  /** Días AAAA-MM-DD de México, inclusivos, sobre la fecha en que llegó. */
  desde: string | null;
  hasta: string | null;
}

export const FILTRO_ATENCION_VACIO: FiltroAtencion = { tipo: null, motivo: null, estado: 'abiertas', operador: null, desde: null, hasta: null };

/**
 * ¿Espera a una persona? Decisión del dueño (23-dic-2026): solo lo RETENIDO (neto negativo u otro motivo) y los errores. Una que solo es
 * «extraordinaria» (concepto nuevo, neto alto) ya siguió su envío: es un aviso que se consulta con su filtro, no un pendiente. Si alguien
 * la dejó «pendiente» a propósito, sí cuenta. Antes se sumaban y cientos de desgloses ya enviados parecían por decidir.
 */
export const pideDecision = (i: Pick<ItemAtencion, 'tipos' | 'estado'>): boolean =>
  !esEstadoFinal(i.estado) && (i.estado === 'pendiente' || i.tipos.some((t) => t !== 'extraordinaria'));

/** `dia` convierte el instante ISO al día de México (lo inyecta quien llama: esta función no sabe de zonas horarias). */
export function filtrarItems(items: ReadonlyArray<ItemAtencion>, f: FiltroAtencion, dia: (iso: string) => string): ItemAtencion[] {
  const q = f.operador ? normalizarConceptoAtencion(f.operador) : '';
  return items.filter((it) => {
    if (f.tipo && !it.tipos.includes(f.tipo)) return false;
    if (f.motivo && !it.motivos.some((m) => m.tipo === f.motivo)) return false;
    if (f.estado === 'abiertas' && esEstadoFinal(it.estado)) return false;
    // Las que solo son aviso se ven al pedirlas («Extraordinaria» o «Todas»), no mezcladas con lo que espera decisión.
    if ((f.estado === 'abiertas' || f.estado === 'sin_revisar') && f.tipo !== 'extraordinaria' && !pideDecision(it)) return false;
    if (f.estado && f.estado !== 'abiertas' && it.estado !== f.estado) return false;
    if (q !== '') {
      const pajar = [it.operadorNombre, it.numeroEmpleado, it.bitacora].filter(Boolean).map((s) => normalizarConceptoAtencion(String(s)));
      if (!pajar.some((s) => s.includes(q))) return false;
    }
    if (f.desde || f.hasta) {
      const d = dia(it.fecha);
      if (f.desde && d < f.desde) return false;
      if (f.hasta && d > f.hasta) return false;
    }
    return true;
  });
}

/**
 * Liberación en bloque de las retenidas por «tipo de operador sin regla» (ronda 3, flota piloto). NO decide la política: solo junta, para
 * un gesto único con confirmación, las retenidas CUYO ÚNICO motivo es `tipo_sin_regla` (una con neto negativo, concepto prohibido, sin
 * póliza o extraordinaria además NO entra: esas se deciden una por una). Quedan fuera las que ya tienen decisión final y las excepciones.
 */
export interface LiberablesSinRegla { ids: string[]; porTipo: Record<string, number> }
export const TIPO_SIN_DATO = '(sin tipo)';
export function liberablesSinRegla(items: ReadonlyArray<ItemAtencion>, tipoElegido?: string): LiberablesSinRegla {
  const ids: string[] = [];
  const porTipo: Record<string, number> = {};
  for (const it of items) {
    if (it.liquidacionId === null || !it.tipos.includes('retenida') || esEstadoFinal(it.estado)) continue;
    // Los avisos (neto alto, concepto nuevo) no retienen nada: no sacan a la bitácora del bloque. Un neto negativo sí.
    const retiene = it.motivos.filter((m) => m.tipo !== 'neto_alto' && m.tipo !== 'concepto_nuevo');
    if (retiene.length === 0 || !retiene.every((m) => m.tipo === 'tipo_sin_regla')) continue;
    const tipo = retiene.map((m) => (m.tipo === 'tipo_sin_regla' && m.tipoOperador ? m.tipoOperador : TIPO_SIN_DATO))[0];
    // R4 (re-auditoría 2, 1-dic): «(sin tipo)» NO se libera en bloque (no se sabe de qué tipo es: se decide una por una), y el bloque
    // solo toca el tipo que la persona vio y confirmó.
    if (tipo === TIPO_SIN_DATO) continue;
    if (tipoElegido !== undefined && tipo !== tipoElegido) continue;
    ids.push(it.liquidacionId);
    porTipo[tipo] = (porTipo[tipo] ?? 0) + 1;
  }
  return { ids, porTipo };
}
/** Tope por gesto: cada liberación envía correos y toma su candado; un gesto no debe correr sin límite (el resto queda para otro). */
export const TOPE_LIBERAR_EN_BLOQUE = 40;

/** Cuántas «necesitan atención»: lo que de verdad espera a una persona (`pideDecision`). */
export const contarAbiertas = (items: ReadonlyArray<ItemAtencion>): number => items.filter(pideDecision).length;

export const POR_PAGINA_ATENCION = 25;

export function paginarItems<T>(items: ReadonlyArray<T>, pagina: number, porPagina = POR_PAGINA_ATENCION): { items: T[]; pagina: number; paginas: number; total: number } {
  const paginas = Math.max(1, Math.ceil(items.length / porPagina));
  const p = Math.min(Math.max(1, Math.trunc(pagina) || 1), paginas);
  return { items: items.slice((p - 1) * porPagina, p * porPagina), pagina: p, paginas, total: items.length };
}

/** `desglose-<bitacora>.xlsx` sin nada que un sistema de archivos o un encabezado HTTP no acepte (mismo criterio que el detalle del desglose). */
export function nombreDescarga(bitacora: string): string {
  const limpia = bitacora.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
  return `desglose-${limpia || 'bitacora'}.xlsx`;
}

// ── Perfil del operador (ficha) ────────────────────────────────────────────

export interface BitacoraPerfil {
  id: string;
  total: number;
  moneda: 'MXN' | 'USD';
  conceptos: ReadonlyArray<{ descripcion: string }>;
  creadoEn: string;
  unidad: string | null;
  retenida: boolean;
}

export interface PerfilOperador {
  bitacoras: number;
  primera: string | null;
  ultima: string | null;
  netoPromedio: number | null;
  netoMinimo: number | null;
  netoMaximo: number | null;
  moneda: 'MXN' | 'USD';
  /** AAAA-MM (México) → cuántas, de la más vieja a la más nueva. */
  porMes: Array<{ mes: string; n: number }>;
  /** Los conceptos más frecuentes: en cuántas bitácoras aparece cada uno. */
  conceptos: Array<{ concepto: string; veces: number }>;
  unidades: string[];
  retenciones: number;
  extraordinarias: number;
}

/** El perfil calculado de un operador sobre TODAS sus bitácoras. `mes` convierte el instante al AAAA-MM de México. */
export function calcularPerfil(
  bs: ReadonlyArray<BitacoraPerfil>, extraordinarias: number, mes: (iso: string) => string, topConceptos = 8,
): PerfilOperador {
  const orden = [...bs].sort((a, b) => (a.creadoEn < b.creadoEn ? -1 : a.creadoEn > b.creadoEn ? 1 : a.id.localeCompare(b.id)));
  const netos = orden.map((b) => b.total);
  const porMes = new Map<string, number>();
  const conceptos = new Map<string, { concepto: string; veces: number }>();
  const unidades = new Set<string>();
  for (const b of orden) {
    const m = mes(b.creadoEn);
    porMes.set(m, (porMes.get(m) ?? 0) + 1);
    const enEsta = new Set<string>();
    for (const c of b.conceptos) {
      const n = normalizarConceptoAtencion(c.descripcion);
      if (n === '' || enEsta.has(n)) continue;
      enEsta.add(n);
      const ya = conceptos.get(n);
      if (ya) ya.veces += 1; else conceptos.set(n, { concepto: c.descripcion.trim(), veces: 1 });
    }
    if (b.unidad && b.unidad.trim() !== '') unidades.add(b.unidad.trim());
  }
  return {
    bitacoras: orden.length,
    primera: orden[0]?.creadoEn ?? null,
    ultima: orden.at(-1)?.creadoEn ?? null,
    netoPromedio: netos.length > 0 ? redondear2(netos.reduce((s, n) => s + n, 0) / netos.length) : null,
    netoMinimo: netos.length > 0 ? Math.min(...netos) : null,
    netoMaximo: netos.length > 0 ? Math.max(...netos) : null,
    moneda: orden.at(-1)?.moneda ?? 'MXN',
    porMes: [...porMes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([m, n]) => ({ mes: m, n })),
    conceptos: [...conceptos.values()].sort((a, b) => b.veces - a.veces || a.concepto.localeCompare(b.concepto)).slice(0, topConceptos),
    unidades: [...unidades].sort(),
    retenciones: orden.filter((b) => b.retenida).length,
    extraordinarias,
  };
}
