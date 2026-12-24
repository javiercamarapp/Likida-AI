// LIF 2027 (DOF 13-nov-2026): el tope de ingresos del estímulo de peaje baja de $300M a $250M; el diésel sigue igual.
import { describe, expect, it } from 'vitest';
import { citaLif, topeIngresosPeajeMxn } from './lif';
import { NORMAS } from './indice';
import { guardiaFundamento } from './fundamento';
import { normasPorTema } from './consulta';
import { calificaEstimuloPeaje, declararHechos, onboardingFiscalListo, rangoIngresos, umbralPeajeDeclarado, valorRangoIngresos } from '../perfil/preguntas';
import { interpretarTurno } from '../perfil/entrevista';
import { filasAcreditables } from '../liquidacion/acreditable';

const perfil = (rango: string) => declararHechos({ ...rangoIngresos(rango)!, parteRelacionada: false });
const monto = (n: number) => ({ ingresosAnualesMxn: { valor: n, procedencia: 'declarado' }, parteRelacionada: { valor: false, procedencia: 'declarado' } });

describe('tope de ingresos del estímulo de peaje por ejercicio', () => {
  it('2026: $300M; 2027: $250M; un año sin ley cargada no hereda ninguno', () => {
    expect([2026, 2027, 2028].map(topeIngresosPeajeMxn)).toEqual([300_000_000, 250_000_000, null]);
    expect(calificaEstimuloPeaje(monto(1), 2028).elegible).toBeNull();
  });

  it('una flota de $280M califica en 2026 y ya no en 2027; $250M exactos tampoco', () => {
    expect(calificaEstimuloPeaje(monto(280_000_000), 2026).elegible).toBe(true);
    expect(calificaEstimuloPeaje(monto(280_000_000), 2027).elegible).toBe(false);
    expect(calificaEstimuloPeaje(monto(250_000_000), 2027).elegible).toBe(false);
    expect(calificaEstimuloPeaje(monto(249_999_999), 2027).elegible).toBe(true);
  });

  it('los tres rangos deciden los dos ejercicios', () => {
    const de = (r: string) => [2026, 2027].map((a) => calificaEstimuloPeaje(perfil(r), a).elegible);
    expect(de('menor_250')).toEqual([true, true]);
    expect(de('entre_250_300')).toEqual([true, false]);
    expect(de('mayor')).toEqual([false, false]);
  });

  it('la respuesta vieja «menores a $300M» no autoriza 2027, y no vuelve a cerrar el panel', () => {
    expect(calificaEstimuloPeaje(perfil('menor'), 2026).elegible).toBe(true);
    expect(calificaEstimuloPeaje(perfil('menor'), 2027).elegible).toBeNull();
    expect(onboardingFiscalListo(perfil('menor'))).toBe(true);
  });

  it('el select se prellena con lo declarado, y vacío si falta el tope de 2027', () => {
    for (const r of ['menor_250', 'entre_250_300', 'mayor']) expect(valorRangoIngresos(umbralPeajeDeclarado(perfil(r)))).toBe(r);
    expect(valorRangoIngresos(umbralPeajeDeclarado(perfil('menor')))).toBe('');
  });

  it('la entrevista entiende los rangos escritos', () => {
    expect(interpretarTurno({}, 'menores a 250 millones').hechos).toMatchObject({ ingresosMenoresA300M: true, ingresosMenoresA250M: true });
    expect(interpretarTurno({}, 'entre 250 y 300 millones').hechos).toMatchObject({ ingresosMenoresA300M: true, ingresosMenoresA250M: false });
    expect(interpretarTurno({}, 'no fueron menores a 250 millones').hechos.ingresosMenoresA250M).toBeUndefined();
  });
});

describe('el papel cita la ley del ejercicio de los comprobantes', () => {
  const liq = { ivaAcreditable: 0, peajeAcreditable: 500, litrosDieselAcreditables: 100 };
  const texto = (anio?: number) => JSON.stringify(filasAcreditables(liq, anio));

  it('2026 no cambia; 2027 cita su ley y su tope', () => {
    expect(texto(2026)).toBe(texto());
    expect(texto(2026)).toMatch(/LIF 2026.*\$300 millones/);
    expect(texto(2027)).toMatch(/LIF 2027.*\$250 millones/);
    expect(texto(2027)).not.toMatch(/LIF 2026|\$300/);
    expect(citaLif(2028)).toMatch(/confirma la ley del ejercicio 2028/);
  });
});

describe('las dos fichas anuales no se confunden', () => {
  const [a26, a27] = ['lif-2026-art-20-A', 'lif-2027-art-20-A'];
  const ene = new Date('2027-01-08T18:00:00Z');
  const dic = new Date('2026-12-24T18:00:00Z');

  it('vigencias contiguas, sin hueco ni traslape', () => {
    expect(NORMAS[a26].exigibleHasta).toBe('2026-12-31');
    expect(NORMAS[a27].exigibleDesde).toBe('2027-01-01');
    const afirmable = (d: Date) => normasPorTema('peajes_y_casetas', d).filter((n) => n.norma_id.startsWith('lif-') && n.afirmable).map((n) => n.norma_id);
    expect(afirmable(dic)).toEqual([a26]);
    expect(afirmable(ene)).toEqual([a27]);
  });

  it('sin año, la cita se atribuye a la ley que rige hoy y no se borra', () => {
    const t = 'Te aplica el estímulo conforme al 20-A LIF.';
    for (const d of [dic, ene]) expect(guardiaFundamento(t, [a26, a27], '', d)).toMatchObject({ reply: t, forzado: false });
  });

  it('con año manda el año: 2027 pasa en enero; 2026 en presente se retira', () => {
    const t = (y: number) => `Te aplica el estímulo conforme a la LIF ${y} Art. 20-A.`;
    expect(guardiaFundamento(t(2027), [a26, a27], '', ene).forzado).toBe(false);
    expect(guardiaFundamento(t(2026), [a26, a27], '', dic).forzado).toBe(false);
    expect(guardiaFundamento(t(2026), [a26, a27], '', ene).reply).not.toContain('LIF 2026 Art. 20-A');
    expect(guardiaFundamento(t(2027), [a26], '', dic).forzado).toBe(true);
  });
});
