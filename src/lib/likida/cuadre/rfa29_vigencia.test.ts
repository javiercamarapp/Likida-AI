// ═══════════════════════════════════════════════════════════════════════════
// A71-FIS-01 / A72-FIS-01 — EL MOTOR CITA UNA RESOLUCIÓN QUE EL PROPIO REPO
// TIENE POR MUERTA.
//
// `engine.ts` imprime «RFA 2026 regla 2.9» con el año CABLEADO en las notas que
// lee el contralor, y nunca consultaba `exigibleVencida` —que existe en
// `normas/consulta.ts:135`— contra la vigencia de la ficha. Y la ficha ya trae
// su fecha de muerte escrita: `normas/rfa-2026-2.9.yaml:24`
// (`fecha_vigencia_hasta: 2026-12-31`), que `indice.ts` expone como
// `exigibleHasta`.
//
// El caso NO es imprimir «RFA 2026» en enero de 2027: liquidar en enero un
// gasto del ejercicio 2026 bajo la RFA 2026 es CORRECTO. El caso es un gasto
// del ejercicio 2027 juzgado con la facilidad de una resolución que dejó de
// regir el 31-dic-2026.
//
// Lo que NO cambia: la aritmética del 15%. El motor sigue midiendo igual; lo
// que se corrige es que la nota deje de AFIRMAR como vigente un fundamento
// vencido. Es la regla de la casa: fallar cerrado y decirlo.
// ═══════════════════════════════════════════════════════════════════════════
import { describe, expect, it } from 'vitest';
import { cuadrarViaje, type PoliticaGasto } from './engine';
import { NORMAS } from '../normas/indice';
import type { Gasto } from '@/types/likida';

const politica: PoliticaGasto[] = [{ concepto: 'diesel', topeMonto: 1_000_000 }];
const EST = { peajeFactor: 0.5, viaticosTopeFiscalDiarioMxn: 750, efectivoTopeMxn: 2000, clavesDieselIeps: ['15101505'] };

const diesel = (fecha: string): Gasto => ({
  id: 'g1', concepto: 'diesel', monto: 30_000, folio: 'F1', fecha, ocrConfianza: 0.95,
  cfdiUuid: 'u-g1', xmlVerificado: true, rfcReceptor: 'REC010101AA1', formaPago: '01',
  ivaTraslado: 0, subTotal: 30_000, claveProdServ: '15101505', ocrExtra: { litros: 1_000 },
});

/** Ejercicio de $1,000,000 ⇒ tope 15% = $150,000; ya lleva $180,000 en efectivo. */
const cuadrar = (anioEjercicio: string, fecha: string, hoy: string) =>
  cuadrarViaje({
    viajeId: 'v1', anticipo: 30_000, politica, estimulos: EST, hoy,
    facilidad15: true, anioEjercicio, totalCombustibleEjercicio: 1_000_000,
    efectivoPrevEjercicio: 180_000, gastos: [diesel(fecha)],
  });

const notasRfa = (r: ReturnType<typeof cuadrar>) =>
  r.diferencias.filter((d) => /regla 2\.9/.test(d.nota ?? '')).map((d) => d.nota ?? '');

describe('la cita de la RFA 2.9 dice la verdad sobre su vigencia (A71-FIS-01)', () => {
  it('la ficha trae su fecha de muerte, y es la que se usa', () => {
    expect(NORMAS['rfa-2026-2.9']?.exigibleHasta).toBe('2026-12-31');
  });

  it('ejercicio 2026 liquidado en enero de 2027: la cita queda LIMPIA (sigue siendo el fundamento correcto)', () => {
    const notas = notasRfa(cuadrar('2026', '2026-12-20', '2027-01-08'));
    expect(notas.length).toBeGreaterThan(0);
    expect(notas.join(' | ')).not.toMatch(/VENCIDA/);
  });

  it('ejercicio 2027: la nota NO puede afirmar la RFA 2026 como vigente', () => {
    const notas = notasRfa(cuadrar('2027', '2027-01-05', '2027-01-08'));
    expect(notas.length, 'el motor no citó la regla 2.9 en el ejercicio 2027').toBeGreaterThan(0);
    for (const n of notas) {
      expect(n, `afirma un fundamento vencido: ${n}`).toMatch(/VENCIDA el 2026-12-31/);
    }
  });

  it('ejercicio 2027 sin total de combustible: la nota de «no se evaluó» tampoco la da por vigente', () => {
    const r = cuadrarViaje({
      viajeId: 'v1', anticipo: 30_000, politica, estimulos: EST, hoy: '2027-01-08',
      facilidad15: true, anioEjercicio: '2027', gastos: [diesel('2027-01-05')],
    });
    const nota = r.diferencias.map((d) => d.nota ?? '').find((n) => n.includes('no se evaluó'));
    expect(nota).toMatch(/VENCIDA el 2026-12-31/);
  });

  it('el ejercicio 2027 sigue midiendo el 15% igual (el arreglo no cambia la aritmética)', () => {
    const r2026 = cuadrar('2026', '2026-12-20', '2027-01-08');
    const r2027 = cuadrar('2027', '2027-01-05', '2027-01-08');
    const tipo = (r: ReturnType<typeof cuadrar>) => r.diferencias.map((d) => d.tipo).sort();
    expect(tipo(r2027)).toEqual(tipo(r2026));
    expect(r2027.totalDeducible).toBe(r2026.totalDeducible);
  });
});
