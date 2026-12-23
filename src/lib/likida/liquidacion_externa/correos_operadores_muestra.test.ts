import { describe, expect, it, vi } from 'vitest';
import { aplicarCorreosDeMuestra, correoDeMuestra, type OperadorConCorreo } from './correos_operadores_muestra';
import type { DesgloseBitacora } from './desglose_contrato';

// `EmailOperador` de la fuente (23-dic-2026). Datos sintéticos. Lo que se cuida: que nadie reciba la nómina de otro.

const OPS: OperadorConCorreo[] = [
  { id: 'a', numeroEmpleado: '1001', correo: null }, { id: 'b', numeroEmpleado: '1002', correo: 'dos@ejemplo.test' }, { id: 'c', numeroEmpleado: '1003', correo: null },
];
const correr = async (filas: Array<{ n: string; e?: unknown }>, o: { rebotados?: string[]; simular?: boolean; indices?: number[]; previas?: unknown[] } = {}) => {
  const guardar = vi.fn(async (_t: string, _id: string, _c: string) => {});
  const r = await aplicarCorreosDeMuestra('t', { bitacoras: [...(o.previas ?? []), ...filas.map((f) => ({ EmailOperador: f.e }))] },
    { desgloses: filas.map((f) => ({ operador: { numeroEmpleado: f.n } }) as unknown as DesgloseBitacora), indices: o.indices ?? filas.map((_, i) => i) },
    { simular: o.simular ?? false }, {
      porNumero: async (_t, ns) => OPS.filter((x) => ns.includes(x.numeroEmpleado)), porCorreo: async (_t, cs) => OPS.filter((x) => x.correo && cs.includes(x.correo)),
      rebotados: async (_t, cs) => cs.filter((c) => (o.rebotados ?? []).includes(c)), guardar,
    });
  return { guardar: guardar.mock.calls.map((c) => [c[1], c[2]]), avisos: [...r.avisos].map(([i, a]) => [i, a.codigo]), guardados: r.guardados };
};

describe('correoDeMuestra', () => {
  it('distingue lo que no vino de lo que no sirve', () => {
    expect([undefined, null, '', '  '].map(correoDeMuestra)).toEqual([null, null, null, null]);
    expect(correoDeMuestra(' Uno@Ejemplo.TEST ')).toBe('uno@ejemplo.test');
    for (const malo of ['sin correo', 'a@b', 'a@x.test;b@x.test', 'a@x.test, b@x.test', 'Ana <a@x.test>', 5, {}, `${'a'.repeat(250)}@x.test`]) expect(correoDeMuestra(malo)).toBe(false);
  });
});

describe('aplicarCorreosDeMuestra', () => {
  it('guarda el nuevo, no repite el que ya está y sin correo no toca nada', async () => {
    expect(await correr([{ n: '1001', e: 'Uno@ejemplo.test' }, { n: '1002', e: 'dos@ejemplo.test' }, { n: '1003', e: null }]))
      .toEqual({ guardar: [['a', 'uno@ejemplo.test']], avisos: [], guardados: 1 });
  });
  it('un correo distinto al guardado lo reemplaza: manda la fuente', async () => {
    expect((await correr([{ n: '1002', e: 'nuevo@ejemplo.test' }])).guardar).toEqual([['b', 'nuevo@ejemplo.test']]);
  });
  it('el correo de otro operador no se guarda, ni dos operadores con el mismo en el lote', async () => {
    expect(await correr([{ n: '1001', e: 'dos@ejemplo.test' }])).toMatchObject({ guardar: [], avisos: [[0, 'correo_repetido']] });
    expect(await correr([{ n: '1001', e: 'x@ejemplo.test' }, { n: '1003', e: 'x@ejemplo.test' }])).toMatchObject({ guardar: [], avisos: [[0, 'correo_repetido'], [1, 'correo_repetido']] });
  });
  it('un operador con dos correos distintos en el lote no se adivina; con el mismo se guarda una vez', async () => {
    expect((await correr([{ n: '1001', e: 'x@ejemplo.test' }, { n: '1001', e: 'y@ejemplo.test' }])).guardar).toEqual([]);
    expect((await correr([{ n: '1001', e: 'x@ejemplo.test' }, { n: '1001', e: 'x@ejemplo.test' }])).guardar).toEqual([['a', 'x@ejemplo.test']]);
  });
  it('uno que ya rebotó no vuelve a entrar y uno ilegible se avisa', async () => {
    expect(await correr([{ n: '1001', e: 'malo@ejemplo.test' }, { n: '1003', e: 'no tiene' }], { rebotados: ['malo@ejemplo.test'] }))
      .toMatchObject({ guardar: [], avisos: [[1, 'correo_descartado'], [0, 'correo_rebotado']] });
  });
  it('en simulación no escribe, y usa la posición original aunque haya revisiones en medio', async () => {
    expect(await correr([{ n: '1001', e: 'uno@ejemplo.test' }], { simular: true })).toMatchObject({ guardar: [], guardados: 1 });
    expect((await correr([{ n: '1001', e: 'uno@ejemplo.test' }], { previas: [{ EmailOperador: 'ajeno@ejemplo.test' }], indices: [1] })).guardar).toEqual([['a', 'uno@ejemplo.test']]);
  });
  it('un número sin ficha no truena', async () => {
    expect(await correr([{ n: '9999', e: 'z@ejemplo.test' }])).toEqual({ guardar: [], avisos: [], guardados: 0 });
  });
});
