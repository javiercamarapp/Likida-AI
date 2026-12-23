import { describe, expect, it } from 'vitest';
import { barrasDe, periodosDisponibles, type DiaDeSerie } from './periodos_grafica';

const d = (dia: string, monto = 10.1, enviadas = 1): DiaDeSerie => ({ dia, monto, enviadas, acusadas: 0, otraMoneda: 0 });

describe('periodos de una gráfica', () => {
  it('con un mes de historia ofrece días, semanas y meses, no años', () => {
    const p = periodosDisponibles([d('2026-11-22'), d('2026-12-01'), d('2026-12-21')], '2026-12-23');
    expect(p.map((x) => x.clave)).toEqual(['dia', 'semana', 'mes']);
    expect(p[2].barras.map((b) => [b.desde, b.hasta, b.monto])).toEqual([['2026-11-01', '2026-11-30', 10.1], ['2026-12-01', '2026-12-23', 20.2]]);
  });
  it('avanza sola: al cambiar de año aparece «año» y la barra en curso termina hoy', () => {
    const p = periodosDisponibles([d('2026-12-21'), d('2027-01-02')], '2027-01-05');
    expect(p.find((x) => x.clave === 'anio')?.barras.map((b) => [b.desde, b.hasta])).toEqual([['2026-01-01', '2026-12-31'], ['2027-01-01', '2027-01-05']]);
  });
  it('las semanas van de lunes a domingo, un hueco es 0 y no pasa del máximo', () => {
    const s = barrasDe([d('2026-11-22'), d('2026-12-13'), d('2026-12-14')], 'semana', '2026-12-16');
    expect(s.map((b) => [b.desde, b.enviadas])).toEqual([['2026-11-16', 1], ['2026-11-23', 0], ['2026-11-30', 0], ['2026-12-07', 1], ['2026-12-14', 1]]);
    expect(barrasDe([d('2025-01-01'), d('2026-12-14')], 'semana', '2026-12-16')).toHaveLength(12);
  });
  it('sin envíos o con un solo periodo no ofrece nada que comparar', () => {
    expect(periodosDisponibles([], '2026-12-23')).toEqual([]);
    expect(periodosDisponibles([d('2026-12-23')], '2026-12-23')).toEqual([]);
  });
});
