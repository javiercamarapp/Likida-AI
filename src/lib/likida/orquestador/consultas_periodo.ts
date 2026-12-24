import { GRUPOS, MOTIVO_GRUPO, analizar, sinReemplazadas, type FilaAnalisis, type GrupoCuadre } from '../liquidacion_externa/analisis';
import { MARCA_RETENIDA_OMITIDA } from '../liquidacion_externa/desglose_reglas';
import { ETIQUETA_CATEGORIA_COBRO, type CategoriaCobro } from '../peajes/reglas_cobro';
import { resolverNombre } from './filtros';
import type { CobrosPeaje, RevisionPeaje } from './fuentes';
import { nombreSeguro } from './resumenes';
import { esRutaDeReporte } from './ruta_reporte';

// ═══════════════════════════════════════════════════════════════════════════
// LAS CONSULTAS POR PERIODO DE «PREGÚNTALE»: bitácoras (Agente 1) y peajes (Agente 2) con fechas, operador, caseta y unidad.
//
// Puro. Recibe las filas ya leídas de UNA flota y devuelve el recorte que ve el modelo: chico, con la ventana dicha en palabras y con las
// mismas cuentas que las pantallas (`analizar` es la del Resumen y el Análisis). El modelo solo elige enumeraciones, fechas y nombres que
// se buscan en memoria; una fecha mal escrita se rechaza, no se adivina.
// ═══════════════════════════════════════════════════════════════════════════

const TOPE = 10;
/** Archivos de peaje que se leen por pregunta: ~9 mil cobros cada uno. */
export const MAX_ARCHIVOS_PEAJE = 6;
const FECHA = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const centavos = (n: number) => Math.round(n * 100) / 100;
const norma = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

export interface Ventana { desde: string | null; hasta: string | null }
export type Reporte = { etiqueta: string; ruta: string };

export function leerVentana(args: Record<string, unknown>): { ok: true; valor: Ventana } | { ok: false; error: { error: string; instruccion: string } } {
  const leer = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const [desde, hasta] = [leer(args.desde), leer(args.hasta)];
  for (const f of [desde, hasta]) {
    if (f !== null && (!FECHA.test(f) || new Date(`${f}T00:00:00Z`).toISOString().slice(0, 10) !== f)) {
      return { ok: false, error: { error: 'fecha_invalida', instruccion: 'Las fechas van como AAAA-MM-DD y tienen que existir en el calendario. Corrígelas y vuelve a llamar.' } };
    }
  }
  if (desde && hasta && desde > hasta) return { ok: false, error: { error: 'rango_al_reves', instruccion: '«desde» es posterior a «hasta». Corrígelo y vuelve a llamar.' } };
  return { ok: true, valor: { desde, hasta } };
}

const enPalabras = (v: Ventana): string =>
  v.desde && v.hasta ? (v.desde === v.hasta ? `el ${v.desde}` : `del ${v.desde} al ${v.hasta}`)
    : v.desde ? `desde el ${v.desde}` : v.hasta ? `hasta el ${v.hasta}` : 'todo el historial guardado';

const opcion = <T extends string>(v: unknown, lista: readonly T[]): T => (lista as readonly unknown[]).includes(v) ? (v as T) : lista[0];

// ── Bitácoras ───────────────────────────────────────────────────────────────

export const ENFOQUES_BITACORAS = ['resumen', 'detenidas', 'operadores', 'conceptos', 'por_dia'] as const;
export const BASES_BITACORAS = ['fin_de_bitacora', 'recepcion'] as const;
const DETENIDAS: ReadonlySet<GrupoCuadre> = new Set<GrupoCuadre>(['negativo', 'otro', 'fallida']);

const motivoLimpio = (f: FilaAnalisis): string => {
  const m = f.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA) ? f.retenidaMotivo.slice(MARCA_RETENIDA_OMITIDA.length) : f.retenidaMotivo;
  return nombreSeguro(m, 160) ?? MOTIVO_GRUPO[f.grupo];
};
const diasEntre = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000;

export function consultarBitacoras(todas: readonly FilaAnalisis[], args: Record<string, unknown>) {
  const v = leerVentana(args);
  if (!v.ok) return v.error;
  const enfoque = opcion(args.enfoque, ENFOQUES_BITACORAS);
  const base = opcion(args.base, BASES_BITACORAS);
  const catalogo = [...new Map(todas.filter((f) => f.operador).map((f) => [f.operadorId, { id: f.operadorId, nombre: f.operador as string }])).values()];
  const op = resolverNombre(args.operador, catalogo);
  if (op.tipo === 'ambiguo') return { error: 'operador_ambiguo', opciones: op.opciones, instruccion: 'Hay varios operadores con ese nombre: pregúntale a la persona cuál de las opciones quiere.' };
  if (op.tipo === 'no_encontrado') return { error: 'operador_no_encontrado', instruccion: 'Ningún operador con bitácoras tiene ese nombre. Dilo así y pide que lo revisen; no des cifras de otra persona.' };

  // La fecha que manda es la elegida; `analizar` filtra por `fecha`, así que se sustituye antes.
  const vigentes = sinReemplazadas(todas).filter((f) => op.tipo !== 'ok' || f.operadorId === op.id);
  const sinFechaDeRecepcion = base === 'recepcion' ? vigentes.filter((f) => !f.recibida).length : 0;
  const filas = base === 'recepcion' ? vigentes.filter((f) => f.recibida).map((f) => ({ ...f, fecha: f.recibida as string })) : vigentes;
  const a = analizar(filas, { ...v.valor, tipo: null });
  const dentro = filas.filter((f) => (!v.valor.desde || f.fecha >= v.valor.desde) && (!v.valor.hasta || f.fecha <= v.valor.hasta));
  const comun = {
    ventana: enPalabras(v.valor),
    fechaUsada: base === 'recepcion' ? 'la fecha en que Likida recibió la bitácora' : 'la fecha en que termina la bitácora (la misma de las pantallas)',
    ...(op.tipo === 'ok' ? { operador: nombreSeguro(op.nombre) } : {}),
    ...(sinFechaDeRecepcion > 0 ? { sinFechaDeRecepcion } : {}),
    bitacoras: a.n, netoMxn: a.neto,
    ...(a.otraMoneda > 0 ? { enOtraMonedaNoSumadas: a.otraMoneda } : {}),
    ver: '/dashboard/agentes/liquidacion',
  };
  const d = v.valor.desde; const h = v.valor.hasta;
  // El CSV del panel corta por fecha de RECEPCIÓN y admite hasta tres meses: solo se ofrece cuando es exactamente lo que se consultó.
  const reporte: Reporte | null = base === 'recepcion' && op.tipo !== 'ok' && a.n > 0 && d && h && diasEntre(d, h) <= 89
    ? { etiqueta: `Bitácoras recibidas del ${d} al ${h} (CSV)`, ruta: `/api/export/liquidaciones-externas?desde=${d}&hasta=${h}` } : null;
  const conReporte = reporte ? { reportes: [reporte] } : {};
  if (a.n === 0) return { ...comun, nota: 'No hay bitácoras en esa ventana. Dilo así; no uses cifras de otra fecha.' };

  if (enfoque === 'operadores') {
    return { ...comun, ...conReporte, operadores: a.operadores.length, mayorNeto: a.operadores.slice(0, TOPE).map((o) => ({ operador: nombreSeguro(o.operador), bitacoras: o.n, netoMxn: o.neto })) };
  }
  if (enfoque === 'conceptos') {
    const lista = (l: typeof a.percepcionesDe) => l.slice(0, TOPE).map((c) => ({ concepto: nombreSeguro(c.etiqueta), veces: c.n, montoMxn: c.valor }));
    return { ...comun, ...conReporte, percepcionesMxn: a.percepciones, deduccionesMxn: a.deducciones, percepciones: lista(a.percepcionesDe), deducciones: lista(a.deduccionesDe) };
  }
  if (enfoque === 'por_dia') {
    const serie = [...a.serie].sort((x, y) => (x.dia < y.dia ? -1 : 1));
    return { ...comun, ...conReporte, dias: serie.length, ...(serie.length > 45 ? { soloUltimosDias: 45 } : {}), porDia: serie.slice(-45).map((x) => ({ dia: x.dia, bitacoras: x.enviadas, netoMxn: x.monto })) };
  }
  if (enfoque === 'detenidas') {
    const det = dentro.filter((f) => DETENIDAS.has(f.grupo)).sort((x, y) => (x.fecha < y.fecha ? 1 : -1));
    const motivos = new Map<string, number>();
    for (const f of det) motivos.set(motivoLimpio(f), (motivos.get(motivoLimpio(f)) ?? 0) + 1);
    return {
      ...comun, ...conReporte, detenidas: det.length, operadoresConDetenidas: new Set(det.map((f) => f.operadorId)).size,
      porMotivo: [...motivos].sort((x, y) => y[1] - x[1]).map(([motivo, n]) => ({ motivo, bitacoras: n })),
      lista: det.slice(0, 20).map((f) => ({ operador: nombreSeguro(f.operador), fecha: f.fecha, netoMxn: Number.isFinite(f.neto) ? centavos(f.neto) : null, motivo: motivoLimpio(f) })),
      ...(det.length > 20 ? { noMostradas: det.length - 20 } : {}),
      nota: 'Detenida = llegó pero no ha salido: una persona tiene que revisarla. Las anteriores al arranque no cuentan aquí.',
      ver: '/dashboard/agentes/liquidacion/atencion',
    };
  }
  return {
    ...comun, ...conReporte, percepcionesMxn: a.percepciones, deduccionesMxn: a.deducciones, operadores: a.operadores.length,
    detenidas: dentro.filter((f) => DETENIDAS.has(f.grupo)).length,
    porEstado: GRUPOS.map((g) => a.cuadre.find((p) => p.grupo === g)).filter((p) => p !== undefined)
      .map((p) => ({ estado: MOTIVO_GRUPO[p.grupo], bitacoras: p.n, porcentaje: p.pct, netoMxn: p.neto })),
    porTipoDeOperador: a.porTipo.slice(0, TOPE).map((t) => ({ tipo: nombreSeguro(t.etiqueta) ?? 'sin tipo', bitacoras: t.n, netoMxn: t.valor })),
  };
}

// ── Peajes ──────────────────────────────────────────────────────────────────

export const ENFOQUES_PEAJES = ['resumen', 'casetas', 'unidades', 'por_dia', 'por_revisar'] as const;

export interface ArchivoPeaje { id: string; nombre: string | null; proveedor: string | null; desde: string | null; hasta: string | null; medidoDesde: string | null; medidoHasta: string | null }

/**
 * Qué archivos contestan la ventana y con qué criterio. Si la ventana abarca archivos completos se usa el PERIODO FACTURADO (la cifra del
 * panel, incluidos los cobros tardíos); si corta un archivo a la mitad, la fecha de cada cruce. Sin ventana: el último archivo.
 */
export function elegirArchivos(archivos: readonly ArchivoPeaje[], v: Ventana): { criterio: 'archivo' | 'cruce'; archivos: ArchivoPeaje[] } {
  const ini = (a: ArchivoPeaje) => a.desde ?? a.medidoDesde;
  const fin = (a: ArchivoPeaje) => a.hasta ?? a.medidoHasta;
  const orden = [...archivos].sort((a, b) => ((fin(a) ?? '') < (fin(b) ?? '') ? 1 : -1));
  if (!v.desde && !v.hasta) return { criterio: 'archivo', archivos: orden.slice(0, 1) };
  const toca = (d: string | null, h: string | null) => d !== null && h !== null && (!v.hasta || d <= v.hasta) && (!v.desde || h >= v.desde);
  const facturados = orden.filter((a) => toca(ini(a), fin(a)));
  const completos = facturados.every((a) => (!v.desde || (ini(a) as string) >= v.desde) && (!v.hasta || (fin(a) as string) <= v.hasta));
  if (facturados.length > 0 && completos) return { criterio: 'archivo', archivos: facturados };
  return { criterio: 'cruce', archivos: orden.filter((a) => toca(a.medidoDesde ?? a.desde, a.medidoHasta ?? a.hasta) || facturados.includes(a)) };
}

const periodoDe = (a: ArchivoPeaje) => (a.desde && a.hasta ? `${a.desde} a ${a.hasta}` : nombreSeguro(a.nombre) ?? 'sin periodo');

export function consultarPeajes(c: CobrosPeaje, args: Record<string, unknown>, v: Ventana, revisiones: readonly RevisionPeaje[] | null) {
  const enfoque = opcion(args.enfoque, ENFOQUES_PEAJES);
  const busca = (k: string) => (typeof args[k] === 'string' && (args[k] as string).trim() ? norma((args[k] as string).slice(0, 60)) : null);
  const [caseta, unidad] = [busca('caseta'), busca('unidad')];
  const reportes: Reporte[] = c.archivos.slice(0, 3).map((a) => ({ etiqueta: `Revisión de cobros ${periodoDe(a)} (Excel)`, ruta: `/api/export/peajes-revision?desglose=${a.id}` }));
  if (revisiones !== null) {
    const suma = new Map<CategoriaCobro, { n: number; monto: number }>();
    for (const r of revisiones) for (const x of r.porCategoria) {
      const p = suma.get(x.categoria) ?? { n: 0, monto: 0 };
      suma.set(x.categoria, { n: p.n + x.n, monto: centavos(p.monto + x.monto) });
    }
    return {
      archivos: c.archivos.map(periodoDe),
      cobrosPorRevisar: revisiones.reduce((s, r) => s + r.lineasConCandidato, 0), montoPorRevisarMxn: centavos(revisiones.reduce((s, r) => s + r.montoConCandidato, 0)),
      porMotivo: [...suma].filter(([, x]) => x.n > 0).sort((a, b) => b[1].n - a[1].n).map(([k, x]) => ({ motivo: ETIQUETA_CATEGORIA_COBRO[k], cobros: x.n, montoMxn: x.monto })),
      nota: 'Son candidatos para validar con el proveedor, no cobros indebidos confirmados. Un cobro puede caer en dos motivos, así que los motivos no se suman.',
      reportes, ver: '/dashboard/agentes/peajes',
    };
  }
  const lineas = c.lineas.filter((l) => (c.criterio === 'archivo' || (l.fecha !== null && (!v.desde || l.fecha >= v.desde) && (!v.hasta || l.fecha <= v.hasta)))
    && (!caseta || norma(l.caseta ?? '').includes(caseta)) && (!unidad || norma(l.unidad ?? '') === unidad));
  const agrupar = (llave: (l: CobrosPeaje['lineas'][number]) => string | null) => {
    const m = new Map<string, { n: number; monto: number }>();
    for (const l of lineas) { const k = llave(l) ?? 'sin dato'; const p = m.get(k) ?? { n: 0, monto: 0 }; m.set(k, { n: p.n + 1, monto: p.monto + l.monto }); }
    return [...m].map(([k, x]) => ({ k, n: x.n, monto: centavos(x.monto) }));
  };
  const comun = {
    ventana: v.desde || v.hasta ? enPalabras(v) : 'el último archivo recibido',
    criterio: c.criterio === 'archivo' ? 'por periodo facturado: archivos completos del proveedor (la misma cifra del panel; puede traer cruces tardíos de días anteriores)' : 'por la fecha de cada cruce',
    archivos: c.archivos.map(periodoDe),
    ...(caseta ? { filtroCaseta: nombreSeguro(args.caseta as string) } : {}), ...(unidad ? { filtroUnidad: nombreSeguro(args.unidad as string) } : {}),
    cobros: lineas.length, totalMxn: centavos(lineas.reduce((s, l) => s + l.monto, 0)),
    ver: '/dashboard/agentes/peajes',
  };
  if (lineas.length === 0) return { ...comun, nota: 'No hay cobros con ese filtro en esa ventana. Dilo así; no uses cifras de otro periodo ni de otra caseta.' };
  const porMonto = (l: ReturnType<typeof agrupar>) => l.sort((a, b) => b.monto - a.monto);
  if (enfoque === 'por_dia') {
    const dias = agrupar((l) => l.fecha).sort((a, b) => (a.k < b.k ? -1 : 1));
    return { ...comun, porDia: dias.slice(-45).map((x) => ({ dia: x.k, cobros: x.n, montoMxn: x.monto })) };
  }
  const casetas = porMonto(agrupar((l) => nombreSeguro(l.caseta)));
  const unidades = porMonto(agrupar((l) => nombreSeguro(l.unidad, 30)));
  const tope = enfoque === 'resumen' ? 5 : TOPE;
  return {
    ...comun, reportes,
    ...(c.archivos.length > 1 && c.criterio === 'archivo' && !caseta && !unidad
      ? { porArchivo: c.archivos.map((a) => { const x = lineas.filter((l) => l.archivoId === a.id); return { periodo: periodoDe(a), cobros: x.length, montoMxn: centavos(x.reduce((s, l) => s + l.monto, 0)) }; }) } : {}),
    casetasDistintas: casetas.length, unidadesDistintas: unidades.length,
    ...(enfoque !== 'unidades' ? { casetasConMasGasto: casetas.slice(0, tope).map((x) => ({ caseta: x.k, cobros: x.n, montoMxn: x.monto })) } : {}),
    ...(enfoque !== 'casetas' ? { unidadesConMasGasto: unidades.slice(0, tope).map((x) => ({ unidad: x.k, cobros: x.n, montoMxn: x.monto })) } : {}),
  };
}

// ── Reportes descargables ───────────────────────────────────────────────────

/** Los reportes que las HERRAMIENTAS ofrecieron en el turno (nunca el modelo), sin repetir y con la ruta comprobada. */
export function reportesDe(resultados: readonly unknown[]): Reporte[] {
  const vistos = new Map<string, Reporte>();
  for (const r of resultados) {
    const l = r && typeof r === 'object' ? (r as { reportes?: unknown }).reportes : null;
    for (const x of Array.isArray(l) ? (l as Reporte[]) : []) {
      if (esRutaDeReporte(x?.ruta) && typeof x.etiqueta === 'string') vistos.set(x.ruta, { etiqueta: x.etiqueta.slice(0, 120), ruta: x.ruta });
    }
  }
  return [...vistos.values()].slice(0, 3);
}
