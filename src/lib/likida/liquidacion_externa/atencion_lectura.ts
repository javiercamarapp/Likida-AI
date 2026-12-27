// ═══════════════════════════════════════════════════════════════════════════
// LECTURAS DE «NECESITAN ATENCIÓN» Y DE LA FICHA DEL OPERADOR (30-nov-2026).
//
// Arman, con el acceso a datos de `repo_correo.ts` y la lógica pura de `atencion.ts`, lo que pintan la bandeja, su detalle y la ficha
// del operador. Reglas:
//   · la bandeja lee COMPLETO (retenidas, marcas, decisiones, excepciones) y pagina en memoria: ni un tope silencioso;
//   · una lectura que falla es `{ ok: false }` (la pantalla enseña su error), jamás una bandeja vacía;
//   · todo va anclado al `tenantId` de la sesión: un id de otra flota cae en «no encontrado».
// ═══════════════════════════════════════════════════════════════════════════

import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import { hoyMx } from '@/lib/formato';
import {
  ACCION_AVISO_ATENCION, ACCION_LIBERAR_ENVIO, ACCION_MARCA_EXTRAORDINARIA, ACCIONES_DECISION, TIPOS_NO_SE_GUARDA, armarItems, calcularPerfil,
  contarAbiertas, pideDecision, decisionDeEvento, decisionesDeExcepcion, esExcepcionSinDesglose, estadoDeDecisiones, evaluarExtraordinaria, filtrarItems,
  esCambioDeCorreo, esCorreoReemplazado, motivoDeExcepcion, motivosDeMarca, motivosDeRetencion, motivosDeTipos, nombreDescarga, paginarItems, POR_PAGINA_ATENCION,
  type DecisionRegistrada, type EstadoDecision, type FiltroAtencion, type ItemAtencion, type MotivoAtencion, type MotivoExtraordinaria,
  liberablesSinRegla, type LiberablesSinRegla, type PerfilOperador, type ResumenLiquidacion,
} from './atencion';
import type { EventoAtencion, Excepcion, OperadorFicha, ResumenLiquidacionFila, TipoExcepcion } from './repo_correo';

const DIA_MS = 24 * 3600 * 1000;
/** Cuánto atrás se buscan las excepciones ya DECIDIDAS (descartadas) para el filtro por estado. */
const DIAS_EXCEPCIONES_DECIDIDAS = 180;
const diaMx = (iso: string): string => hoyMx(new Date(iso));

export type LecturaBandeja =
  | { ok: false }
  | { ok: true; items: ItemAtencion[]; pagina: number; paginas: number; filtradas: number; abiertas: number; total: number; sinRegla?: LiberablesSinRegla;
      /** De TODA la flota: sin revisar, dejadas pendientes por una persona y, aparte, el histórico omitido (no se envía ni pide nada). */
      resumen?: { sinRevisar: number; pendientes: number; historicas: number } };

function agrupar(eventos: ReadonlyArray<EventoAtencion>) {
  const decisiones = new Map<string, DecisionRegistrada[]>();
  const marcas = new Map<string, MotivoExtraordinaria[]>();
  const motivosLiberados = new Map<string, string[]>();
  for (const e of eventos) {
    const d = decisionDeEvento(e);
    if (d) decisiones.set(e.liquidacionId, [...(decisiones.get(e.liquidacionId) ?? []), d]);
    if (e.detalle.accion === ACCION_MARCA_EXTRAORDINARIA) marcas.set(e.liquidacionId, motivosDeMarca(e.detalle));
    if (e.detalle.accion === ACCION_LIBERAR_ENVIO && Array.isArray(e.detalle.motivos)) motivosLiberados.set(e.liquidacionId, e.detalle.motivos.map(String));
  }
  return { decisiones, marcas, motivosLiberados };
}

const aResumen = (r: ResumenLiquidacionFila): ResumenLiquidacion => r;

/** TODOS los renglones de la bandeja de la flota (sin filtrar). Lanza si algo no se pudo leer completo. */
export async function leerItemsAtencion(tenantId: string, ahora: Date = new Date()): Promise<ItemAtencion[]> {
  return (await leerBandejaCompleta(tenantId, ahora)).items;
}

async function leerBandejaCompleta(tenantId: string, ahora: Date): Promise<{ items: ItemAtencion[]; retenidas: ResumenLiquidacionFila[] }> {
  const rc = await import('./repo_correo');
  const [retenidas, eventos, excepciones] = await Promise.all([
    rc.leerRetenidasAtencion(tenantId),
    rc.leerEventosAtencion(tenantId, [...ACCIONES_DECISION, ACCION_MARCA_EXTRAORDINARIA]),
    rc.leerExcepcionesAtencion(tenantId, TIPOS_NO_SE_GUARDA, new Date(ahora.getTime() - DIAS_EXCEPCIONES_DECIDIDAS * DIA_MS).toISOString()),
  ]);
  const { decisiones, marcas, motivosLiberados } = agrupar(eventos);
  const deRetenidas = new Set(retenidas.map((r) => r.id));
  const otrasIds = [...new Set([...marcas.keys(), ...decisiones.keys()])].filter((id) => !deRetenidas.has(id));
  const otras = new Map((await rc.leerResumenLiquidaciones(tenantId, otrasIds)).map((r) => [r.id, aResumen(r)] as const));
  return { items: armarItems({ retenidas: retenidas.map(aResumen), marcas, otras, decisiones, motivosLiberados, excepciones }), retenidas };
}

const contarHistoricas = (retenidas: ReadonlyArray<{ retenidaMotivo: string | null }>): number =>
  retenidas.filter((r) => r.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA)).length;

/** La bandeja filtrada y paginada (25 por página). `abiertas` cuenta lo que necesita atención en TODA la flota, sin filtros. */
export async function cargarBandeja(tenantId: string, filtro: FiltroAtencion, pagina: number): Promise<LecturaBandeja> {
  try {
    const { items: todos, retenidas } = await leerBandejaCompleta(tenantId, new Date());
    const filtrados = filtrarItems(todos, filtro, diaMx);
    const p = paginarItems(filtrados, pagina, POR_PAGINA_ATENCION);
    return { ok: true, items: p.items, pagina: p.pagina, paginas: p.paginas, filtradas: p.total, abiertas: contarAbiertas(todos), total: todos.length, sinRegla: liberablesSinRegla(todos),
      resumen: {
        sinRevisar: todos.filter((i) => i.estado === 'sin_revisar' && pideDecision(i)).length, pendientes: todos.filter((i) => i.estado === 'pendiente').length,
        historicas: contarHistoricas(retenidas),
      } };
  } catch {
    return { ok: false };
  }
}

/** «N necesitan atención» para la cabecera de Liquidaciones. `null` = no se pudo contar (no se pinta un cero sin medir). */
export async function contarAtencion(tenantId: string): Promise<number | null> {
  try {
    return contarAbiertas(await leerItemsAtencion(tenantId));
  } catch {
    return null;
  }
}

/** Las cifras de Liquidaciones con UNA lectura: cuánto necesita atención, cuántas retenidas esperan decisión y, aparte, cuántas son del
 *  histórico omitido (no se envían ni piden nada). `null` = no se pudo leer. */
export async function resumirAtencion(tenantId: string): Promise<{ abiertas: number; retenidasEsperan: number; retenidasHistoricas: number } | null> {
  try {
    const { items, retenidas } = await leerBandejaCompleta(tenantId, new Date());
    return {
      abiertas: contarAbiertas(items),
      retenidasEsperan: contarAbiertas(items.filter((i) => i.tipos.includes('retenida'))),
      retenidasHistoricas: contarHistoricas(retenidas),
    };
  } catch {
    return null;
  }
}

// ── Detalle ────────────────────────────────────────────────────────────────

export interface DecisionVista extends DecisionRegistrada { actorNombre: string | null }

export interface DetalleAtencionLiquidacion {
  tipo: 'liquidacion';
  liquidacionId: string;
  bitacora: string;
  claveExterna: string;
  operadorId: string | null;
  operadorNombre: string | null;
  periodoDesde: string;
  periodoHasta: string;
  terminal: string | null;
  unidad: string | null;
  tipoOperador: string | null;
  neto: number;
  moneda: 'MXN' | 'USD';
  totalOrigen: 'tms' | 'calculado';
  /** ¿La base guarda un PDF de esta liquidación? */
  pdf: boolean;
  percepciones: Array<{ descripcion: string; monto: number }>;
  deducciones: Array<{ descripcion: string; monto: number }>;
  /** Folios de viaje que trae la liquidación (los «movimientos»). */
  viajes: string[];
  creadoEn: string;
  /** El texto tal cual de `retenida_motivo` (null = no está retenida). */
  retenidaMotivo: string | null;
  motivos: MotivoAtencion[];
  /** La regla de extraordinaria evaluada AHORA (con el promedio real). */
  extraordinaria: MotivoExtraordinaria[];
  /** El cron la marcó como extraordinaria. */
  marcada: boolean;
  estado: EstadoDecision;
  /** 1040: cancelada o reemplazada por una corrección: ya no se decide sobre ella. */
  fueraDeTotales?: 'cancelada' | 'reemplazada';
  decisiones: DecisionVista[];
  avisadaEn: string | null;
  excepciones: Excepcion[];
  /** Retenida y liberable (sin concepto prohibido abierto). */
  liberable: boolean;
  descargaUrl: string | null;
  /** El almacén contestó que el archivo NO existe (no es una falla pasajera). */
  sinArchivo?: boolean;
  descargaNombre: string;
}

export interface DetalleAtencionExcepcion {
  tipo: 'excepcion';
  excepcionId: number;
  tipoExcepcion: TipoExcepcion;
  bitacora: string;
  claveExterna: string;
  numeroEmpleado: string | null;
  motivo: MotivoAtencion;
  primeraVez: string;
  ultimaVez: string;
  resueltaEn: string | null;
  /** Lo legible del detalle de la excepción (solo textos y números, nunca importes: la 0786 no los guarda). */
  datos: Array<[string, string]>;
  estado: EstadoDecision;
  decisiones: DecisionVista[];
  operadorId: string | null;
  /** La liquidación que ya existe con esa clave (corrección pendiente): su detalle sí se puede abrir. */
  liquidacionExistenteId: string | null;
}

export type LecturaDetalleAtencion =
  | { estado: 'error' } | { estado: 'no_encontrado' }
  | { estado: 'ok'; detalle: DetalleAtencionLiquidacion | DetalleAtencionExcepcion };

const DIA_SEG = 24 * 3600;

export async function nombresDeActores(tenantId: string, ids: Array<string | null>): Promise<Map<string, string>> {
  if (!ids.some(Boolean)) return new Map();
  try {
    const { usuariosAvisables } = await import('@/lib/likida/agentes/notificaciones');
    return new Map((await usuariosAvisables(tenantId)).filter((u) => u.nombre).map((u) => [u.id, String(u.nombre)] as const));
  } catch {
    return new Map();
  }
}

const conNombres = (ds: DecisionRegistrada[], nombres: Map<string, string>): DecisionVista[] =>
  [...ds].sort((a, b) => (a.en < b.en ? -1 : 1)).map((d) => ({ ...d, actorNombre: d.actor ? (nombres.get(d.actor) ?? null) : null }));

export async function cargarDetalleLiquidacion(tenantId: string, id: string): Promise<LecturaDetalleAtencion> {
  try {
    const [repo, rc, { bitacoraVisible }] = await Promise.all([import('./repo'), import('./repo_correo'), import('./desglose_contrato')]);
    const liq = await repo.leerPorId(tenantId, id);
    if (!liq) return { estado: 'no_encontrado' };
    const [cab, ent, exc, eventos, historial] = await Promise.all([
      rc.leerDesglose(tenantId, id), rc.entregasDe(tenantId, id), rc.listarExcepciones(tenantId, { clave: liq.claveExterna, limite: 100 }),
      rc.leerEventosAtencionDe(tenantId, [id], [...ACCIONES_DECISION, ACCION_MARCA_EXTRAORDINARIA, ACCION_AVISO_ATENCION]),
      rc.leerHistorialOperadores(tenantId, [liq.operadorId], new Date(Date.now() - 365 * DIA_MS).toISOString()),
    ]);
    if (!cab.ok || !ent.ok || !exc.ok) return { estado: 'error' };
    if (!cab.valor) return { estado: 'no_encontrado' };
    const desglose = cab.valor;
    const decisiones = eventos.map(decisionDeEvento).filter((d): d is DecisionRegistrada => d !== null);
    const marcada = eventos.some((e) => e.detalle.accion === ACCION_MARCA_EXTRAORDINARIA);
    const aviso = eventos.filter((e) => e.detalle.accion === ACCION_AVISO_ATENCION).map((e) => e.creadoEn).sort()[0] ?? null;
    const extraordinaria = evaluarExtraordinaria(
      { id: liq.id, operadorId: liq.operadorId, total: liq.total, conceptos: liq.conceptos, creadoEn: liq.creadaEn }, historial,
    );
    const liberadoCon = eventos.find((e) => e.detalle.accion === ACCION_LIBERAR_ENVIO && Array.isArray(e.detalle.motivos));
    const motivos: MotivoAtencion[] = desglose.retenidaMotivo
      ? motivosDeRetencion(desglose.retenidaMotivo, { neto: liq.total, poliza: desglose.poliza })
      : liberadoCon ? motivosDeTipos((liberadoCon.detalle.motivos as unknown[]).map(String), liq.total) : [];
    const abiertas = exc.valor.filter((x) => x.resueltaEn === null);
    const conArchivo = [...ent.valor].filter((x) => x.xlsxRuta).sort((a, b) => b.generacion - a.generacion)[0];
    const ruta = conArchivo?.xlsxRuta ?? rc.rutaXlsxDesglose(tenantId, liq.claveExterna, liq.huella);
    const visible = bitacoraVisible(desglose);
    let descargaUrl: string | null = null;
    let sinArchivo = false;
    try { descargaUrl = await rc.firmarXlsx(tenantId, ruta, DIA_SEG, nombreDescarga(visible)); } catch (e) { sinArchivo = rc.esArchivoInexistente(e); }
    const nombres = await nombresDeActores(tenantId, decisiones.map((d) => d.actor));
    const { conceptosLegibles } = await import('./conceptos_legibles');
    const config = await rc.leerConfigCorreo(tenantId).then((c) => (c.ok ? c.valor : null)).catch(() => null);
    const renglones = conceptosLegibles(liq.conceptos, desglose.tipoOperador, config);
    return {
      estado: 'ok',
      detalle: {
        tipo: 'liquidacion', liquidacionId: liq.id, bitacora: visible, claveExterna: liq.claveExterna, operadorId: liq.operadorId,
        operadorNombre: liq.operadorNombre, periodoDesde: liq.periodoDesde, periodoHasta: liq.periodoHasta, terminal: desglose.terminal,
        unidad: desglose.unidad, tipoOperador: desglose.tipoOperador, neto: liq.total, moneda: liq.moneda, totalOrigen: desglose.totalOrigen,
        ...renglones, pdf: !!liq.pdfRuta,
        viajes: liq.foliosViaje, creadoEn: liq.creadaEn, retenidaMotivo: desglose.retenidaMotivo, motivos,
        extraordinaria, marcada, estado: estadoDeDecisiones(decisiones), decisiones: conNombres(decisiones, nombres), avisadaEn: aviso,
        excepciones: abiertas, ...(liq.fueraDeTotales ? { fueraDeTotales: liq.fueraDeTotales } : {}),
        liberable: desglose.retenidaMotivo !== null && !abiertas.some((x) => x.tipo === 'concepto_prohibido'),
        descargaUrl, ...(sinArchivo ? { sinArchivo: true } : {}), descargaNombre: nombreDescarga(visible),
      },
    };
  } catch {
    return { estado: 'error' };
  }
}

/** Los datos del detalle de una excepción que se pueden enseñar (textos cortos, números y listas). */
function datosLegibles(detalle: Record<string, unknown>): Array<[string, string]> {
  const salida: Array<[string, string]> = [];
  for (const [k, v] of Object.entries(detalle)) {
    if (k === 'decisiones') continue;
    if (typeof v === 'string' && v.trim() !== '') salida.push([k, v.slice(0, 200)]);
    else if (typeof v === 'number' || typeof v === 'boolean') salida.push([k, String(v)]);
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string' || typeof x === 'number')) salida.push([k, v.join(', ').slice(0, 200)]);
  }
  return salida;
}

export async function cargarDetalleExcepcion(tenantId: string, id: number): Promise<LecturaDetalleAtencion> {
  try {
    const [rc, repo] = await Promise.all([import('./repo_correo'), import('./repo')]);
    const x = await rc.leerExcepcionPorId(tenantId, id);
    if (!x || !esExcepcionSinDesglose(x)) return { estado: 'no_encontrado' };
    const motivo = motivoDeExcepcion(x);
    const numero = typeof x.detalle.numeroEmpleado === 'string' && x.detalle.numeroEmpleado.trim() !== '' ? x.detalle.numeroEmpleado.trim() : null;
    const [operadorId, existente] = await Promise.all([
      numero ? rc.buscarOperadorPorNumero(tenantId, numero).catch(() => null) : Promise.resolve(null),
      x.tipo === 'correccion_pendiente' ? repo.buscarPorClave(tenantId, x.claveExterna).catch(() => null) : Promise.resolve(null),
    ]);
    const decisiones = decisionesDeExcepcion(x.detalle);
    const nombres = await nombresDeActores(tenantId, decisiones.map((d) => d.actor));
    return {
      estado: 'ok',
      detalle: {
        tipo: 'excepcion', excepcionId: x.id, tipoExcepcion: x.tipo,
        bitacora: typeof x.detalle.bitacora === 'string' ? x.detalle.bitacora : x.claveExterna, claveExterna: x.claveExterna,
        numeroEmpleado: numero, motivo, primeraVez: x.primeraVez, ultimaVez: x.ultimaVez, resueltaEn: x.resueltaEn,
        // El motivo ya dice el correo; lo demás del cambio de correo son identificadores internos.
        datos: esCambioDeCorreo(x) || esCorreoReemplazado(x) ? datosLegibles({ bitacora: x.detalle.bitacora }) : datosLegibles(x.detalle), estado: estadoDeDecisiones(decisiones),
        decisiones: conNombres(decisiones, nombres), operadorId, liquidacionExistenteId: existente?.id ?? null,
      },
    };
  } catch {
    return { estado: 'error' };
  }
}

// ── Ficha del operador ─────────────────────────────────────────────────────

export type EstadoBitacoraFicha = 'enviada' | 'retenida' | 'liberada' | 'descartada' | 'pendiente' | 'por_enviar' | 'omitida';

export interface FilaBitacoraFicha {
  liquidacionId: string; bitacora: string; creadoEn: string; periodoDesde: string | null; periodoHasta: string | null;
  neto: number | null; moneda: 'MXN' | 'USD'; estado: EstadoBitacoraFicha; extraordinaria: boolean; descargaUrl: string | null; descargaNombre: string;
}

export type LecturaFicha =
  | { estado: 'error' } | { estado: 'no_encontrado' }
  | {
    estado: 'ok'; operador: OperadorFicha; tipoOperador: string | null; filas: FilaBitacoraFicha[]; pagina: number; paginas: number; total: number;
    /** `null` = el perfil no se pudo calcular (la página sigue). */
    perfil: PerfilOperador | null;
  };

export const POR_PAGINA_FICHA = 20;

/** El estado de una bitácora del historial: la decisión manda; si no, retenida / enviada / por enviar según sus entregas. */
export function estadoFicha(
  retenida: boolean, decision: EstadoDecision, entregas: ReadonlyArray<{ estado: string; rol: string }>,
): EstadoBitacoraFicha {
  if (decision === 'descartada') return 'descartada';
  if (decision === 'liberada' && !retenida) return 'liberada';
  if (retenida) return decision === 'pendiente' ? 'pendiente' : 'retenida';
  const propias = entregas.filter((e) => e.rol !== 'revisor');
  if (propias.some((e) => ['enviada', 'entregada', 'rebotada', 'queja'].includes(e.estado))) return 'enviada';
  if (propias.length > 0 && propias.every((e) => e.estado === 'omitida')) return 'omitida';
  return 'por_enviar';
}

export async function cargarFichaOperador(tenantId: string, operadorId: string, pagina: number, conDinero: boolean): Promise<LecturaFicha> {
  try {
    const rc = await import('./repo_correo');
    const operador = await rc.leerOperadorFicha(tenantId, operadorId);
    if (!operador) return { estado: 'no_encontrado' };
    const pag = await rc.paginaLiquidacionesOperador(tenantId, operadorId, pagina, POR_PAGINA_FICHA);
    const ids = pag.filas.map((f) => f.id);
    const [eventos, entregas] = await Promise.all([
      rc.leerEventosAtencionDe(tenantId, ids, [...ACCIONES_DECISION, ACCION_MARCA_EXTRAORDINARIA]),
      Promise.all(ids.map(async (id) => [id, await rc.entregasDe(tenantId, id)] as const)),
    ]);
    const { decisiones, marcas } = agrupar(eventos);
    const porLiq = new Map(entregas.map(([id, l]) => [id, l.ok ? l.valor : []] as const));
    const filas: FilaBitacoraFicha[] = await Promise.all(pag.filas.map(async (f) => {
      const ent = porLiq.get(f.id) ?? [];
      const ruta = [...ent].filter((x) => x.xlsxRuta).sort((a, b) => b.generacion - a.generacion)[0]?.xlsxRuta ?? null;
      let descargaUrl: string | null = null;
      if (conDinero && ruta) { try { descargaUrl = await rc.firmarXlsx(tenantId, ruta, DIA_SEG, nombreDescarga(f.bitacora)); } catch { descargaUrl = null; } }
      return {
        liquidacionId: f.id, bitacora: f.bitacora, creadoEn: f.creadoEn, periodoDesde: f.periodoDesde, periodoHasta: f.periodoHasta,
        neto: conDinero ? f.neto : null, moneda: f.moneda,
        estado: estadoFicha(f.retenidaMotivo !== null, estadoDeDecisiones(decisiones.get(f.id) ?? []), ent),
        extraordinaria: marcas.has(f.id), descargaUrl, descargaNombre: nombreDescarga(f.bitacora),
      };
    }));
    let perfil: PerfilOperador | null = null;
    let tipoOperador: string | null = null;
    try {
      const todas = await rc.historialCompletoOperador(tenantId, operadorId);
      tipoOperador = [...todas].sort((a, b) => (a.creadoEn < b.creadoEn ? 1 : -1)).find((b) => b.tipoOperador)?.tipoOperador ?? null;
      const marcasTodas = await rc.leerEventosAtencionDe(tenantId, todas.map((b) => b.id), [ACCION_MARCA_EXTRAORDINARIA]);
      perfil = calcularPerfil(todas, new Set(marcasTodas.map((m) => m.liquidacionId)).size, (iso) => diaMx(iso).slice(0, 7));
      if (!conDinero) perfil = { ...perfil, netoPromedio: null, netoMinimo: null, netoMaximo: null };
    } catch {
      perfil = null;
    }
    return {
      estado: 'ok', operador, tipoOperador, filas, pagina: Math.max(1, Math.trunc(pagina)), paginas: Math.max(1, Math.ceil(pag.total / POR_PAGINA_FICHA)),
      total: pag.total, perfil,
    };
  } catch {
    return { estado: 'error' };
  }
}
