import { round2 } from '@/lib/formato';

// ═══════════════════════════════════════════════════════════════════════════
// LOS PERIODOS DE UNA GRÁFICA: de los totales por día a barras por día, semana, mes o año. Puro. Cada periodo avanza solo con `hoy`, y solo
// se ofrece cuando la historia alcanza para comparar (dos barras): con un mes de datos no hay «Año» que enseñar.
// ═══════════════════════════════════════════════════════════════════════════

export type ClavePeriodo = 'dia' | 'semana' | 'mes' | 'anio';
export interface DiaDeSerie { dia: string; monto: number; enviadas: number; acusadas: number; otraMoneda: number }
/** `desde` y `hasta` son días simples; `hasta` nunca pasa de hoy. */
export interface Barra extends Omit<DiaDeSerie, 'dia'> { desde: string; hasta: string }

const DIA_MS = 86_400_000;
const masDias = (dia: string, n: number): string => new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const lunes = (dia: string): string => masDias(dia, -((new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7));
const inicioDe: Record<ClavePeriodo, (dia: string) => string> = {
  dia: (d) => d, semana: lunes, mes: (d) => `${d.slice(0, 7)}-01`, anio: (d) => `${d.slice(0, 4)}-01-01`,
};
/** Cuántas barras enseña cada periodo como máximo. */
export const MAX_BARRAS: Record<ClavePeriodo, number> = { dia: 14, semana: 12, mes: 12, anio: 5 };

/** Las barras de un periodo, seguidas (un hueco es un 0 medido), de la primera con datos dentro del máximo a la de hoy. */
export function barrasDe(serie: readonly DiaDeSerie[], clave: ClavePeriodo, hoy: string): Barra[] {
  const con = serie.filter((s) => s.enviadas > 0 && s.dia <= hoy);
  if (con.length === 0) return [];
  const inicio = inicioDe[clave];
  const primero = inicio(con.reduce((m, s) => (s.dia < m ? s.dia : m), hoy));
  const barras: Barra[] = [];
  for (let desde = inicio(hoy), hasta = hoy; barras.length < MAX_BARRAS[clave] && desde >= primero; hasta = masDias(desde, -1), desde = inicio(hasta)) {
    barras.unshift({ desde, hasta, monto: 0, enviadas: 0, acusadas: 0, otraMoneda: 0 });
  }
  const por = new Map(barras.map((b) => [b.desde, b]));
  for (const s of con) {
    const b = por.get(inicio(s.dia));
    if (!b) continue;
    b.monto = round2(b.monto + s.monto); b.enviadas += s.enviadas; b.acusadas += s.acusadas; b.otraMoneda += s.otraMoneda;
  }
  return barras;
}

/** Los periodos que la historia de esta flota ya permite comparar, cada uno con sus barras. */
export function periodosDisponibles(serie: readonly DiaDeSerie[], hoy: string): Array<{ clave: ClavePeriodo; barras: Barra[] }> {
  return (['dia', 'semana', 'mes', 'anio'] as const).map((clave) => ({ clave, barras: barrasDe(serie, clave, hoy) })).filter((p) => p.barras.length >= 2);
}
