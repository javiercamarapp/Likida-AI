import { describe, it, expect } from 'vitest';
import { cuadrarViaje, cubetaDe } from './engine';
import { filasDeducibilidad } from '../liquidacion/deducibilidad';
import type { Gasto } from '@/types/likida';

// ═══════════════════════════════════════════════════════════════════════════
// A67-FIS-01 (auditoría 67, ALTO) — MEJOR EVIDENCIA, AFIRMACIÓN MÁS TIBIA.
//
// `permiso_cre_no_verificable` se acumula DENTRO de `if (g.xmlVerificado)`
// (`cuadre/engine.ts:1375` → `:1399`), y `combustibleFiscal` se deriva de
// `g.claveProdServ`, que sólo existe con el XML. Así que de los dos CFDI de
// diésel posibles:
//
//   - CON XML verificado  → se avisa, y el renglón sale `condicionado`.
//   - CON CFDI pero SIN XML → NO se avisa, y como `cubetaDe` sólo exige
//     `cfdiUuid` (`engine.ts:555`), el renglón sale LISO EN VERDE.
//
// El camino de PEOR calidad de dato produce la afirmación MÁS confiada. Es el
// mismo defecto estructural que A57-FIS-02 por la rama que aquel no cubrió.
//
// La prueba ya existente de la ronda 8 («un diésel SIN XML verificado (solo
// ticket) no trae la nota») usa un gasto SIN `cfdiUuid`: ése cae en
// `por_confirmar` y no afirma nada, así que es correcta y se conserva. El caso
// de abajo —CFDI real, XML todavía no descargado— no estaba cubierto.
// ═══════════════════════════════════════════════════════════════════════════

const politica = [{ concepto: 'diesel' }];

const cuadre = (gastos: Gasto[]) => cuadrarViaje({
  viajeId: 'v-a67-fis-01', anticipo: 5800, politica,
  hidrocarburos: { claves: ['15101505', '15101514', '15101515'], unidad: 'LTR', vigenteDesde: '2026-04-24' },
  estimulos: { peajeFactor: 0.5, viaticosTopeFiscalDiarioMxn: 750, efectivoTopeMxn: 2000, clavesDieselIeps: ['15101505'] },
  gastos,
});

/** Diésel de $5,800 con CFDI timbrado y vigente, cuyo XML aún no se descargó. */
const dieselConCfdiSinXml = (): Gasto => ({
  id: 'g-sin-xml', concepto: 'diesel', monto: 5800, fecha: '2026-07-15',
  cfdiUuid: 'uuid-sin-xml', rfcReceptor: 'REC010101AA1', formaPago: '03',
});

describe('A67-FIS-01 · un CFDI de combustible sin XML no puede afirmarse deducible en verde liso', () => {
  it('el monto SÍ entra a deducible (tiene CFDI): es el supuesto del hallazgo, no el defecto', () => {
    const g = dieselConCfdiSinXml();
    const liq = cuadre([g]);
    expect(liq.totalDeducible).toBe(5800);
    expect(cubetaDe(g, liq.diferencias.filter((d) => d.gastoId === g.id))).toBe('deducible');
  });

  it('trae la nota de permiso CRE: el requisito de LISR 27-III no se verificó, y con menos dato que nunca', () => {
    const liq = cuadre([dieselConCfdiSinXml()]);
    const nota = liq.diferencias.find((d) => d.tipo === 'permiso_cre_no_verificable');
    expect(nota, 'un CFDI de combustible sin XML sale sin una sola nota sobre el permiso CRE').toBeDefined();
    expect(nota!.nota).toMatch(/permiso CRE/i);
  });

  it('el renglón «Deducible para ISR» sale CONDICIONADO con su pie, no liso en verde', () => {
    const liq = cuadre([dieselConCfdiSinXml()]);
    const fila = filasDeducibilidad(liq)!.find((f) => f.label.startsWith('Deducible para ISR'))!;
    expect(fila.tono, 'el camino de peor evidencia afirma en verde liso').toBe('condicionado');
    expect(fila.pie).toMatch(/permiso CRE vigente/i);
  });

  it('la nota no baja la cubeta: el monto sigue entero en deducible (criterio de la ronda 8/9)', () => {
    const liq = cuadre([dieselConCfdiSinXml()]);
    expect(liq.totalDeducible).toBe(5800);
    // El estatus ya era `revisar` ANTES de este arreglo, por
    // `complemento_no_verificable` (el motor pide reenviar el XML), no por la
    // nota del permiso. Se fija aquí para que quede escrito que el arreglo NO
    // movió el estatus: `permiso_cre_no_verificable` sigue fuera de REVISAR.
    expect(liq.estatus).toBe('revisar');
    expect(liq.diferencias.some((d) => d.tipo === 'complemento_no_verificable')).toBe(true);
  });
});
