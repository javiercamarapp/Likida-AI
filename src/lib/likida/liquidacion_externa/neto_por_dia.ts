import { hoyMx, inicioDiaMx } from '@/lib/formato';
import type { EnvioConNeto } from './repo_correo';

// ═══════════════════════════════════════════════════════════════════════════
// NETO ENVIADO POR DÍA: de los envíos reales a las barras. Puro. Días de México, todos los de la ventana (un día sin envíos es un 0
// medido: la lectura vino completa). Solo pesos: los dólares y los que llegaron sin neto se cuentan aparte y se dicen, no se suman.
// ═══════════════════════════════════════════════════════════════════════════

export const DIAS_NETO = 14;
const DIA_MS = 24 * 3600 * 1000;

export interface NetoPorDia {
  dias: Array<{ dia: string; neto: number; n: number }>;
  total: number;
  /** Liquidaciones en pesos con neto que forman el total. */
  n: number;
  enDolares: number;
  sinNeto: number;
}

/** Los días AAAA-MM-DD de la ventana, del más viejo a hoy. */
export function diasDeVentana(hoy: string, cuantos = DIAS_NETO): string[] {
  const base = Date.parse(inicioDiaMx(hoy));
  return Array.from({ length: cuantos }, (_, i) => hoyMx(new Date(base - (cuantos - 1 - i) * DIA_MS)));
}

export function agruparNetoPorDia(envios: readonly EnvioConNeto[], dias: readonly string[]): NetoPorDia {
  const por = new Map(dias.map((dia) => [dia, { dia, neto: 0, n: 0 }]));
  const r: NetoPorDia = { dias: [], total: 0, n: 0, enDolares: 0, sinNeto: 0 };
  for (const e of envios) {
    const d = por.get(hoyMx(new Date(e.enviadaEn)));
    if (!d) continue;
    if (e.neto === null) { r.sinNeto += 1; continue; }
    if (e.moneda === 'USD') { r.enDolares += 1; continue; }
    d.neto += e.neto; d.n += 1; r.total += e.neto; r.n += 1;
  }
  // La suma en flotante se redondea una vez, al final.
  const centavos = (x: number) => Math.round(x * 100) / 100;
  r.dias = [...por.values()].map((d) => ({ ...d, neto: centavos(d.neto) }));
  r.total = centavos(r.total);
  return r;
}
