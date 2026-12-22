import { hoyMx } from '@/lib/formato';

// Las series por mes de las gráficas del back-office. Todo es PURO: recibe filas ya leídas y los meses que se quieren (`AAAA-MM-01`, del más
// viejo al más reciente). Un mes sin filas DENTRO de la historia es un cero medido; lo anterior al primer dato no existe y no se dibuja.

export const VENTANAS_MESES = [3, 6, 12] as const;
export type VentanaMeses = (typeof VENTANAS_MESES)[number];

/** `?meses=3|6|12`; cualquier otra cosa, 12 (como el prototipo). */
export const leerVentana = (v: unknown): VentanaMeses => VENTANAS_MESES.find((n) => String(n) === v) ?? 12;

const mesDe = (dia: string): string => `${dia.slice(0, 7)}-01`;

/** Quita los meses anteriores al primer dato y deja los últimos `n`. `inicio` = el primer mes con dato, si ya se sabe (puede ser anterior a la serie). */
export function recortarSerie<T extends { periodo: string }>(serie: readonly T[], n: number, tieneDato: (x: T) => boolean, inicio?: string | null): T[] {
  const desde = inicio ?? serie.find(tieneDato)?.periodo;
  return desde === undefined ? [] : serie.filter((x) => x.periodo >= desde).slice(-n);
}

/** Altas por mes de México. `null` si a alguna flota le falta su fecha: un conteo incompleto no se dibuja como completo. */
export function altasPorMes(flotas: ReadonlyArray<{ creadaEn?: string | null }>, periodos: readonly string[]): { serie: Array<{ periodo: string; n: number }>; inicio: string | null } | null {
  if (flotas.some((f) => !f.creadaEn || Number.isNaN(Date.parse(f.creadaEn)))) return null;
  const meses = flotas.map((f) => mesDe(hoyMx(new Date(f.creadaEn!)))).sort();
  return { serie: periodos.map((periodo) => ({ periodo, n: meses.filter((m) => m === periodo).length })), inicio: meses[0] ?? null };
}

interface FacturaMes { periodoInicio: string; periodoFin: string; monto: number; subtotal: number | null; estado: string; pagadaEn: string | null }

/**
 * Ingreso recurrente por mes: las mensualidades emitidas para ese mes, SIN IVA (la misma base que `getMrr`); una cancelada no cuenta. El mes
 * queda en `null` si alguna factura no trae desglose o cubre más de un mes: repartirla sería inventar.
 */
export function recurrentePorMes(facturas: readonly FacturaMes[], periodos: readonly string[]): Array<{ periodo: string; monto: number | null }> {
  return periodos.map((periodo) => {
    const suyas = facturas.filter((f) => f.estado !== 'cancelada' && mesDe(f.periodoInicio) === periodo);
    const medible = suyas.every((f) => f.subtotal !== null && (Date.parse(f.periodoFin) - Date.parse(f.periodoInicio)) / 86_400_000 <= 31);
    return { periodo, monto: medible ? suyas.reduce((a, f) => a + f.subtotal!, 0) : null };
  });
}

/** Lo facturado (por el mes que cubre la factura) y lo cobrado (por el mes de México en que se pagó), con IVA. */
export function facturacionPorMes(facturas: readonly FacturaMes[], periodos: readonly string[]): Array<{ periodo: string; facturado: number; cobrado: number }> {
  const suma = (fs: readonly FacturaMes[]) => fs.reduce((a, f) => a + f.monto, 0);
  return periodos.map((periodo) => ({
    periodo,
    facturado: suma(facturas.filter((f) => f.estado !== 'cancelada' && mesDe(f.periodoInicio) === periodo)),
    cobrado: suma(facturas.filter((f) => f.estado === 'pagada' && f.pagadaEn !== null && mesDe(hoyMx(new Date(f.pagadaEn))) === periodo)),
  }));
}

/** El costo de IA por mes, a partir de la serie por día (UTC) de `costoIaDesde`. */
export function costoPorMes(porDia: ReadonlyArray<{ dia: string; costoUsd: number }>, periodos: readonly string[]): Array<{ periodo: string; usd: number }> {
  return periodos.map((periodo) => ({ periodo, usd: porDia.filter((d) => mesDe(d.dia) === periodo).reduce((a, d) => a + d.costoUsd, 0) }));
}
