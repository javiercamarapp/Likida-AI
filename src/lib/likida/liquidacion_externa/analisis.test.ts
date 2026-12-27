import { describe, expect, it } from 'vitest';
import { analizar, fechasDe, grupoDe, porcentajesExactos, sinReemplazadas, type FilaAnalisis } from './analisis';

// Datos 100 % sintéticos.
const f = (claveExterna: string, extra: Partial<FilaAnalisis> = {}): FilaAnalisis => ({
  claveExterna, operadorId: 'o1', operador: 'Ana', tipo: 'foraneo', fecha: '2026-12-01', neto: 100.1, moneda: 'MXN', grupo: 'enviada', extraordinaria: false,
  conceptos: [{ tipo: 'percepcion', descripcion: 'Sueldo', monto: 150.1 }, { tipo: 'deduccion', descripcion: 'IMSS', monto: 50 }], ...extra,
});
const TODO = { desde: null, hasta: null, tipo: null };

describe('análisis de liquidaciones', () => {
  it('suma neto, percepciones y deducciones, y junta por operador, tipo y concepto', () => {
    const a = analizar([f('A'), f('B', { fecha: '2026-12-02', neto: 200.2, grupo: 'no_enviada' }), f('C', { operadorId: 'o2', operador: 'Beto', tipo: 'local', neto: 10 })], TODO);
    expect(a).toMatchObject({ n: 3, enviadas: 2, neto: 310.3, percepciones: 450.3, deducciones: 150 });
    expect(a.operadores.map((o) => [o.operador, o.n, o.neto, o.ultima])).toEqual([['Ana', 2, 300.3, '2026-12-02'], ['Beto', 1, 10, '2026-12-01']]);
    expect(a.porTipo.map((x) => [x.etiqueta, x.valor])).toEqual([['foraneo', 300.3], ['local', 10]]);
  });
  it('el mismo concepto en mayúsculas y minúsculas es uno', () => {
    const a = analizar([f('A'), f('B', { conceptos: [{ tipo: 'percepcion', descripcion: 'SUELDO', monto: 1 }] })], TODO);
    expect(a.percepcionesDe).toEqual([{ etiqueta: 'Sueldo', valor: 151.1, n: 2 }]);
  });
  it('una bitácora corregida cuenta una sola vez, con su última corrección', () => {
    expect(sinReemplazadas([f('A'), f('A-R2', { neto: 3 }), f('A-R1')]).map((x) => x.neto)).toEqual([3]);
    expect(analizar([f('A'), f('A-R1', { neto: 90 })], TODO)).toMatchObject({ n: 1, neto: 90 });
    // Una bitácora que solo se LLAMA así (ordinal guardado 0) no reemplaza a otra.
    expect(sinReemplazadas([f('A'), f('A-R1', { neto: 90, correccionN: 0 })])).toHaveLength(2);
  });
  it('filtra por fecha y tipo; otra moneda se cuenta y no se suma', () => {
    expect(analizar([f('A'), f('B', { fecha: '2026-11-30' }), f('C', { tipo: 'local' })], { desde: '2026-12-01', hasta: '2026-12-31', tipo: 'foraneo' }).n).toBe(1);
    expect(analizar([f('A'), f('B', { moneda: 'USD', neto: 9999 })], TODO)).toMatchObject({ n: 2, neto: 100.1, otraMoneda: 1 });
  });
  it('cada bitácora cae en un solo grupo', () => {
    const b = { estado: 'pendiente', enviadaEn: null, retenidaMotivo: null, decisionFinal: null, entregas: [] as string[], neto: 10 };
    expect(grupoDe({ ...b, estado: 'enviada', entregas: ['rebotada', 'pendiente'] })).toBe('enviada');
    expect(grupoDe({ ...b, entregas: ['pendiente'] })).toBe('cola');
    expect(grupoDe({ ...b, retenidaMotivo: 'El neto es negativo.', neto: -1 })).toBe('negativo');
    expect(grupoDe({ ...b, retenidaMotivo: 'Trae un concepto que se retiene.' })).toBe('otro');
    expect(grupoDe({ ...b, retenidaMotivo: 'El neto es negativo.', neto: -1, decisionFinal: 'descartar' })).toBe('no_enviada');
    expect(grupoDe({ ...b, retenidaMotivo: 'NO SE ENVÍA (histórico omitido): x', neto: -1 })).toBe('no_enviada');
    expect(grupoDe({ ...b, entregas: ['rebotada'] })).toBe('fallida');
    expect(grupoDe(b)).toBe('no_enviada');
  });
  it('el cuadre suma el total de bitácoras, de dinero y 100 %', () => {
    const a = analizar([f('A', { extraordinaria: true }), f('B', { grupo: 'cola', neto: 5.05 }), f('C', { grupo: 'negativo', neto: -20.1 })], TODO);
    expect(a.cuadre.map((p) => [p.grupo, p.n, p.neto, p.extraordinarias])).toEqual([['enviada', 1, 100.1, 1], ['cola', 1, 5.05, 0], ['negativo', 1, -20.1, 0]]);
    expect(a.cuadre.reduce((s, p) => s + p.n, 0)).toBe(a.n);
    expect(Math.round(a.cuadre.reduce((s, p) => s + p.neto, 0) * 100)).toBe(Math.round(a.neto * 100));
    expect(porcentajesExactos([1, 1, 1])).toEqual([33.4, 33.3, 33.3]);
    expect(porcentajesExactos([0, 0])).toEqual([0, 0]);
  });
  it('los rangos con nombre avanzan con la fecha, también en enero', () => {
    expect(fechasDe('mes_pasado', '2027-01-05')).toEqual({ desde: '2026-12-01', hasta: '2026-12-31' });
    expect(fechasDe('semana', '2026-12-23')).toEqual({ desde: '2026-12-17', hasta: '2026-12-23' });
  });
});

describe('canceladas', () => {
  it('salen de todas las sumas y quedan en su grupo aparte; la reemplazada no aparece dos veces', () => {
    const a = analizar([f('A'), f('B', { cancelada: true, neto: 70 }), f('C'), f('C-R1', { cancelada: true, neto: 30 })], TODO);
    expect(a).toMatchObject({ n: 1, neto: 100.1, canceladas: { n: 2, neto: 100 } });
    expect(a.cuadre.reduce((s, p) => s + p.n, 0)).toBe(1);
    expect(analizar([f('A')], TODO).canceladas).toBeUndefined();
  });
});
