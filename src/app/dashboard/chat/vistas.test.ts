import { describe, expect, it } from 'vitest';
import { resto as es } from '@/lib/i18n/es/resto';
import { resto as en } from '@/lib/i18n/en/resto';
import { perfiles } from './perfiles';
import { catalogoCincoAgentes } from './respuestas';
import { barrasDe, vistaDe } from './vistas';

const de = (d: Record<string, string>) => (k: string) => d[k] ?? k;

describe('ilustración de cada pregunta', () => {
  it('sale de lo que se pregunta, en español y en inglés', () => {
    expect(vistaDe('¿Cuántos litros de diésel llevo?').render).toBe('diesel');
    expect(vistaDe('How many liters of fuel?').render).toBe('diesel');
    expect(vistaDe('¿Cuánto gasté en casetas?').render).toBe('caseta');
    expect(vistaDe('Apaga el agente de cobranza')).toEqual({ render: 'llave', forma: 'estado' });
    expect(vistaDe('algo sin tema conocido').render).toBe('grafica');
  });

  it('las preguntas de Bitácoras, Peajes y Agentes también coinciden, y las de un mismo tema no repiten ilustración', () => {
    const por = (d: Record<string, string>) => catalogoCincoAgentes(de(d) as never).map((t) => t.preguntas.map(vistaDe));
    expect(por(en)).toEqual(por(es));
    for (const tema of por(es)) expect(new Set(tema.map((v) => v.render)).size).toBe(tema.length);
  });

  it.each([['es', es], ['en', en]] as const)('%s: cada pregunta sugerida del catálogo tiene la misma ilustración que en español', (_n, d) => {
    for (const modo of ['cliente', 'superadmin'] as const) {
      const base = perfiles(de(es) as never)[modo].temas.flatMap((t) => t.preguntas).map(vistaDe);
      const otro = perfiles(de(d) as never)[modo].temas.flatMap((t) => t.preguntas);
      expect(otro.map((q) => [q, vistaDe(q)])).toEqual(otro.map((q, i) => [q, base[i]]));
    }
  });
});

describe('barras de una tabla', () => {
  it('compara pesos contra el mayor y deja fuera el total', () => {
    expect(barrasDe([['Diésel', '$8,000.00'], ['Casetas', '$2,000.00'], ['Otros', '$0'], ['Total', '$10,000.00']])).toEqual([100, 25, 0, null]);
  });
  it('no compara medidas distintas, conteos, negativos ni dos renglones', () => {
    expect(barrasDe([['Monto', '$8,000.00'], ['Viajes', '4'], ['IVA', '$100.00']])).toBeNull();
    expect(barrasDe([['Viajes', '4'], ['Litros', '900'], ['Casetas', '7']])).toBeNull();
    expect(barrasDe([['A', '$5'], ['B', '-$3'], ['C', '$1']])).toBeNull();
    expect(barrasDe([['A', '$5'], ['B', '$3']])).toBeNull();
  });
});
