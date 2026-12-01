import type { ConteosPlataforma } from '@/lib/admin/negocio';

// Las cifras de liquidaciones del Inicio de /admin (número norte y dona por estatus). Modelo puro.
// C08 (auditoría 30-nov-2026): una flota que liquida por desgloses externos (TMS) no escribe `liquidacion`; sin sumarlas, el
// superadmin veía 0 liquidaciones en la única flota que produce. En revisión = la bandeja interna + los desgloses retenidos.

export interface CifrasLiquidaciones { total: number | null; enRevision: number | null; sinHumano: number | null }

export function cifrasLiquidaciones(
  c: Pick<ConteosPlataforma, 'liquidaciones' | 'liquidacionesExternas' | 'externasRetenidas'> | null,
  revisarInternas: number | null,
): CifrasLiquidaciones {
  const total = c ? c.liquidaciones + c.liquidacionesExternas : null;
  const enRevision = c && revisarInternas !== null ? revisarInternas + c.externasRetenidas : null;
  return { total, enRevision, sinHumano: total === null || enRevision === null ? null : total - enRevision };
}
