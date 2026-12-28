import type { DiaDeSerie } from '../periodos_grafica';
import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';

// ═══════════════════════════════════════════════════════════════════════════
// EL ANÁLISIS DE LAS LIQUIDACIONES (23-dic-2026): montos, histórico, operadores y conceptos de TODAS las bitácoras guardadas, por la fecha
// en que termina cada una. Puro. Solo pesos: las de otra moneda se cuentan aparte. Una bitácora corregida (`-R<n>`) cuenta una vez: la última.
// ═══════════════════════════════════════════════════════════════════════════

// ── El cuadre: cada bitácora está en UN solo grupo, así que los grupos suman el total ─────────────────────────────────────

/** enviada: ya salió · cola: por salir · negativo / otro: detenida para revisión · fallida: no se pudo entregar · descartada: una persona decidió no enviarla · no_enviada: anterior al arranque (prueba piloto). */
export const GRUPOS = ['enviada', 'cola', 'negativo', 'otro', 'fallida', 'descartada', 'no_enviada'] as const;
export type GrupoCuadre = (typeof GRUPOS)[number];
/** Cada grupo en palabras (para el chat; las pantallas usan su i18n). */
export const MOTIVO_GRUPO: Record<GrupoCuadre, string> = {
  enviada: 'Enviada', cola: 'Por salir', negativo: 'Detenida: neto negativo', otro: 'Detenida: por revisar', fallida: 'No se pudo entregar',
  descartada: 'Descartada', no_enviada: 'Prueba piloto (anterior al arranque, no se envía)',
};

export function grupoDe(f: { estado: string; enviadaEn: string | null; retenidaMotivo: string | null; decisionFinal: string | null; entregas: readonly string[]; neto: number }): GrupoCuadre {
  if (f.enviadaEn !== null || f.estado === 'enviada' || f.estado === 'acusada') return 'enviada';
  if (f.decisionFinal === 'descartar') return 'descartada';
  if (f.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA)) return 'no_enviada';
  if (f.retenidaMotivo) return f.neto < 0 ? 'negativo' : 'otro';
  if (f.estado === 'en_cola' || f.entregas.some((e) => e === 'pendiente' || e === 'enviando')) return 'cola';
  return f.estado === 'fallida' || f.entregas.some((e) => e === 'fallida' || e === 'rebotada') ? 'fallida' : 'no_enviada';
}

export interface ParteCuadre { grupo: GrupoCuadre; n: number; neto: number; pct: number; extraordinarias: number }

/** Porcentajes a un decimal que suman 100.0 exactos (el resto se da a las fracciones más grandes). */
export function porcentajesExactos(ns: readonly number[]): number[] {
  const total = ns.reduce((a, b) => a + b, 0);
  if (total === 0) return ns.map(() => 0);
  const crudo = ns.map((n) => (n / total) * 1000);
  const base = crudo.map(Math.floor);
  const orden = crudo.map((c, i) => [c - base[i], i] as const).sort((a, b) => b[0] - a[0]);
  for (let falta = 1000 - base.reduce((a, b) => a + b, 0), k = 0; falta > 0; falta--, k++) base[orden[k][1]] += 1;
  return base.map((b) => b / 10);
}

export interface FilaAnalisis {
  id?: string;
  grupo: GrupoCuadre; extraordinaria: boolean;
  /** 1040: una persona la canceló. No entra en ninguna suma: se cuenta aparte. */
  cancelada?: boolean;
  /** El ordinal guardado de la corrección (0 = original). Ausente = se mira la clave. */
  correccionN?: number;
  claveExterna: string; operadorId: string; operador: string | null; tipo: string | null; fecha: string; neto: number; moneda: string;
  conceptos: Array<{ tipo: string; descripcion: string; monto: number }>;
  /** Día de México en que Likida la recibió y el texto de la retención: solo los pide el chat. */
  recibida?: string | null; retenidaMotivo?: string | null;
}
export interface FiltroAnalisis { desde: string | null; hasta: string | null; tipo: string | null }
export interface OperadorAnalisis { operadorId: string; operador: string | null; tipo: string | null; n: number; neto: number; ultima: string }
export interface MontoDe { etiqueta: string; valor: number; n: number }
export interface Analisis {
  n: number; enviadas: number; neto: number; percepciones: number; deducciones: number; otraMoneda: number;
  cuadre: ParteCuadre[]; serie: DiaDeSerie[]; porTipo: MontoDe[]; percepcionesDe: MontoDe[]; deduccionesDe: MontoDe[]; operadores: OperadorAnalisis[];
  /** Las canceladas del mismo filtro, FUERA de todo lo anterior. */
  canceladas?: { n: number; neto: number };
}

const centavos = (x: number) => Math.round(x * 100) / 100;

/** De cada bitácora, solo su última corrección. */
export function sinReemplazadas<T extends { claveExterna: string; correccionN?: number }>(filas: readonly T[]): T[] {
  const ultima = new Map<string, { r: number; f: T }>();
  for (const f of filas) {
    const m = f.correccionN === 0 ? null : /^(.*)-R(\d+)$/.exec(f.claveExterna);
    const [base, r] = m ? [m[1], Number(m[2])] : [f.claveExterna, 0];
    const previa = ultima.get(base);
    if (!previa || r > previa.r) ultima.set(base, { r, f });
  }
  return [...ultima.values()].map((x) => x.f);
}

export function analizar(todas: readonly FilaAnalisis[], filtro: FiltroAnalisis): Analisis {
  const delFiltro = sinReemplazadas(todas).filter((f) =>
    (!filtro.desde || f.fecha >= filtro.desde) && (!filtro.hasta || f.fecha <= filtro.hasta) && (!filtro.tipo || f.tipo === filtro.tipo));
  const filas = delFiltro.filter((f) => !f.cancelada);
  const canceladas = delFiltro.filter((f) => f.cancelada);
  const pesos = filas.filter((f) => f.moneda === 'MXN' && Number.isFinite(f.neto));
  const dias = new Map<string, DiaDeSerie>();
  const ops = new Map<string, OperadorAnalisis>();
  const tipos = new Map<string, MontoDe>();
  const conceptos = { percepcion: new Map<string, MontoDe>(), deduccion: new Map<string, MontoDe>() };
  let [neto, percepciones, deducciones] = [0, 0, 0];
  const suma = (m: Map<string, MontoDe>, clave: string, etiqueta: string, valor: number) => {
    const x = m.get(clave) ?? { etiqueta, valor: 0, n: 0 };
    x.valor += valor; x.n += 1; m.set(clave, x);
  };
  for (const f of pesos) {
    neto += f.neto;
    const d = dias.get(f.fecha) ?? { dia: f.fecha, monto: 0, enviadas: 0, acusadas: 0, otraMoneda: 0 };
    d.monto = centavos(d.monto + f.neto); d.enviadas += 1; dias.set(f.fecha, d);
    const o = ops.get(f.operadorId) ?? { operadorId: f.operadorId, operador: f.operador, tipo: f.tipo, n: 0, neto: 0, ultima: f.fecha };
    o.n += 1; o.neto += f.neto; if (f.fecha >= o.ultima) { o.ultima = f.fecha; o.tipo = f.tipo; } ops.set(f.operadorId, o);
    suma(tipos, f.tipo ?? '', f.tipo ?? '', f.neto);
    for (const c of f.conceptos) {
      if ((c.tipo !== 'percepcion' && c.tipo !== 'deduccion') || !Number.isFinite(c.monto)) continue;
      const nombre = c.descripcion.trim();
      if (c.tipo === 'percepcion') percepciones += c.monto; else deducciones += c.monto;
      suma(conceptos[c.tipo], nombre.toLowerCase(), nombre, c.monto);
    }
  }
  const partes = GRUPOS.map((grupo) => {
    const g = filas.filter((f) => f.grupo === grupo);
    return { grupo, n: g.length, neto: centavos(g.reduce((a, f) => a + (f.moneda === 'MXN' && Number.isFinite(f.neto) ? f.neto : 0), 0)), extraordinarias: g.filter((f) => f.extraordinaria).length };
  }).filter((p) => p.n > 0);
  const pcts = porcentajesExactos(partes.map((p) => p.n));
  const lista = (m: Map<string, MontoDe>) => [...m.values()].map((x) => ({ ...x, valor: centavos(x.valor) })).sort((a, b) => b.valor - a.valor);
  return {
    n: filas.length, enviadas: filas.filter((f) => f.grupo === 'enviada').length, neto: centavos(neto), percepciones: centavos(percepciones), deducciones: centavos(deducciones),
    otraMoneda: filas.length - pesos.length, cuadre: partes.map((p, i) => ({ ...p, pct: pcts[i] })), serie: [...dias.values()], porTipo: lista(tipos),
    percepcionesDe: lista(conceptos.percepcion), deduccionesDe: lista(conceptos.deduccion),
    operadores: [...ops.values()].map((o) => ({ ...o, neto: centavos(o.neto) })).sort((a, b) => b.neto - a.neto),
    ...(canceladas.length > 0 ? { canceladas: { n: canceladas.length, neto: centavos(canceladas.reduce((a, f) => a + (f.moneda === 'MXN' && Number.isFinite(f.neto) ? f.neto : 0), 0)) } } : {}),
  };
}

export type RangoAnalisis = 'todo' | 'semana' | 'mes' | 'mes_pasado';
export const RANGOS: readonly RangoAnalisis[] = ['todo', 'semana', 'mes', 'mes_pasado'];

/** Las fechas de un rango con nombre, respecto a hoy (AAAA-MM-DD, día de México). */
export function fechasDe(rango: RangoAnalisis, hoy: string): { desde: string | null; hasta: string | null } {
  if (rango === 'semana') return { desde: new Date(Date.parse(`${hoy}T00:00:00Z`) - 6 * 86_400_000).toISOString().slice(0, 10), hasta: hoy };
  if (rango === 'mes') return { desde: `${hoy.slice(0, 7)}-01`, hasta: hoy };
  if (rango === 'mes_pasado') {
    const fin = new Date(Date.parse(`${hoy.slice(0, 7)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    return { desde: `${fin.slice(0, 7)}-01`, hasta: fin };
  }
  return { desde: null, hasta: null };
}
