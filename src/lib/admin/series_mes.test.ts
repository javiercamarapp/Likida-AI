import { describe, expect, it } from 'vitest';
import { altasPorMes, costoPorMes, facturacionPorMes, leerVentana, recortarSerie, recurrentePorMes } from './series_mes';

const P = ['2026-10-01', '2026-11-01', '2026-12-01'];
const F = (x: Record<string, unknown> = {}) => ({ periodoInicio: '2026-11-01', periodoFin: '2026-11-30', monto: 1160, subtotal: 1000, estado: 'pendiente', pagadaEn: null, ...x }) as Parameters<typeof facturacionPorMes>[0][number];

it('la ventana solo acepta 3, 6 o 12; lo demás es 12', () => {
  expect([leerVentana('3'), leerVentana('6'), leerVentana('99'), leerVentana(undefined)]).toEqual([3, 6, 12, 12]);
});

describe('recortarSerie', () => {
  const s = [0, 5, 0].map((n, i) => ({ periodo: P[i], n }));
  it('empieza en el primer mes con dato y conserva los ceros de en medio', () => {
    expect(recortarSerie(s, 12, (x) => x.n > 0).map((x) => x.n)).toEqual([5, 0]);
    expect(recortarSerie(s, 1, (x) => x.n > 0).map((x) => x.n)).toEqual([0]);
    expect(recortarSerie(s, 12, () => false)).toEqual([]);
  });
  it('con historia anterior a la ventana, los ceros de la ventana son reales', () => {
    expect(recortarSerie(s, 12, (x) => x.n > 0, '2025-01-01')).toHaveLength(3);
  });
});

it('las altas caen en el mes de México, no en el de UTC; una fecha ausente deja la serie sin dato', () => {
  const r = altasPorMes([{ creadaEn: '2026-12-01T03:00:00Z' }, { creadaEn: '2026-12-01T07:00:00Z' }], P);
  expect(r?.serie.map((x) => x.n)).toEqual([0, 1, 1]);
  expect(r?.inicio).toBe('2026-11-01');
  expect(altasPorMes([{ creadaEn: null }], P)).toBeNull();
});

it('el ingreso recurrente va sin IVA y sin canceladas; sin desglose o con una factura de varios meses no se inventa', () => {
  expect(recurrentePorMes([F(), F({ estado: 'cancelada' }), F({ periodoInicio: '2026-12-01', periodoFin: '2026-12-31' })], P).map((x) => x.monto)).toEqual([0, 1000, 1000]);
  expect(recurrentePorMes([F({ subtotal: null })], P)[1].monto).toBeNull();
  expect(recurrentePorMes([F({ periodoFin: '2027-10-31' })], P)[1].monto).toBeNull();
});

it('lo facturado va al mes que cubre y lo cobrado al mes de México en que se pagó', () => {
  const r = facturacionPorMes([F({ estado: 'pagada', pagadaEn: '2026-12-01T03:00:00Z' }), F({ estado: 'cancelada', pagadaEn: '2026-11-02T00:00:00Z' }), F({ estado: 'pagada', pagadaEn: '2026-12-05T18:00:00Z' })], P);
  expect(r).toEqual([{ periodo: P[0], facturado: 0, cobrado: 0 }, { periodo: P[1], facturado: 2320, cobrado: 1160 }, { periodo: P[2], facturado: 0, cobrado: 1160 }]);
});

it('el costo de IA suma los días de cada mes', () => {
  expect(costoPorMes([{ dia: '2026-10-31', costoUsd: 1.5 }, { dia: '2026-12-01', costoUsd: 2 }, { dia: '2026-12-02', costoUsd: 0.25 }], P).map((x) => x.usd)).toEqual([1.5, 0, 2.25]);
});
