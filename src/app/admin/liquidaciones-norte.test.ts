import { describe, expect, it } from 'vitest';
import { cifrasLiquidaciones } from './liquidaciones-norte';

// C08 (auditoría 30-nov-2026): el número norte y la dona del superadmin cuentan también las liquidaciones externas (desgloses del TMS).
describe('cifrasLiquidaciones', () => {
  it('suma internas y externas; en revisión = bandeja interna + desgloses retenidos', () => {
    expect(cifrasLiquidaciones({ liquidaciones: 0, liquidacionesExternas: 679, externasRetenidas: 39 }, 0))
      .toEqual({ total: 679, enRevision: 39, sinHumano: 640 });
    expect(cifrasLiquidaciones({ liquidaciones: 10, liquidacionesExternas: 5, externasRetenidas: 1 }, 2))
      .toEqual({ total: 15, enRevision: 3, sinHumano: 12 });
  });
  it('una lectura caída es null, nunca 0', () => {
    expect(cifrasLiquidaciones(null, 0)).toEqual({ total: null, enRevision: null, sinHumano: null });
    expect(cifrasLiquidaciones({ liquidaciones: 1, liquidacionesExternas: 1, externasRetenidas: 0 }, null))
      .toEqual({ total: 2, enRevision: null, sinHumano: null });
  });
});
