import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (q: unknown) => q }));

import { cruzarDecisiones, decidirDiferencia, decisionesDelPeriodo, leerDecisiones, PAGINA_DECISIONES } from './diferencia_decision';

// Las reglas de dinero (huella, qué admite descuento, permisos, concurrencia) viven en la base y se prueban en
// supabase/tests/1046_decision_por_diferencia.sql. Aquí: cómo se cruzan, cómo se resume y qué se hace con cada respuesta.
const H = (c: string) => c.repeat(64);
const dif = (indice: number, huella: string, monto: number, descuento = 'posible') => ({ indice, huella: H(huella), monto, tipo: 'sobre_politica', descuento });
const dec = (id: string, huella: string, accion: string, extra: object = {}) => ({
  id, huella: H(huella), accion, motivo: `m-${id}`, tipo: 'sobre_politica', monto: 120, nota: 'nota', previa: null, quien: 'Contadora', en: `2026-12-0${id}T10:00:00Z`, ...extra,
});

beforeEach(() => rpc.mockReset());

describe('cruzarDecisiones', () => {
  it('la última fila manda, una reversión deja pendiente y lo de otra huella queda como anterior sin contarse', () => {
    const r = cruzarDecisiones({
      decidible: true,
      diferencias: [dif(0, 'a', 120), dif(1, 'b', 0, 'sin_monto'), dif(2, 'c', 200.1), dif(3, 'd', -50, 'a_favor_operador')],
      decisiones: [dec('1', 'a', 'descuento'), dec('2', 'f', 'descuento'), dec('3', 'c', 'aprobar'), dec('4', 'c', 'revertir', { previa: '3' }), dec('5', 'b', 'aprobar')],
    });
    expect(r.diferencias.map((d) => d.estado)).toEqual(['descuento', 'aprobada', 'pendiente', 'pendiente']);
    expect(r.diferencias[2]).toMatchObject({ vigente: null, ultimaId: '4' });
    expect(r.diferencias[2].historial).toHaveLength(2);
    expect(r.anteriores.map((d) => d.id)).toEqual(['2']);
    // El negativo es a favor del operador: cuenta como pendiente y no resta.
    expect(r.resumen).toEqual({ pendiente: { n: 2, monto: 200.1 }, aprobada: { n: 1, monto: 0 }, descuento: { n: 1, monto: 120 } });
  });

  it('una forma desconocida lanza: nunca se pinta como «sin decisiones»', () => {
    for (const x of [null, {}, { decidible: true, diferencias: [] }, { decidible: true, diferencias: [dif(1, 'a', 1)], decisiones: [] },
      { decidible: true, diferencias: [dif(0, 'a', 1, 'inventado')], decisiones: [] }, { decidible: true, diferencias: [], decisiones: [dec('1', 'a', 'cobrar')] }]) {
      expect(() => cruzarDecisiones(x)).toThrow();
    }
  });

  it('sin la migración (la función no existe) la lectura lanza', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'Could not find the function', code: 'PGRST202' } });
    await expect(leerDecisiones('t-1', 'l-1')).rejects.toThrow('Could not find the function');
  });
});

describe('decidirDiferencia', () => {
  const p = { tenantId: 't-1', liquidacionId: 'l-1', huella: H('a'), accion: 'descuento', motivo: '  excedente  ', previa: null, actorId: 'u-1' };

  it('manda la flota, la huella y lo último que vio la pantalla, con el motivo recortado', async () => {
    rpc.mockResolvedValue({ data: { resultado: 'guardada', id: 'x' }, error: null });
    expect(await decidirDiferencia(p)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledWith('decidir_diferencia', {
      p_tenant: 't-1', p_liquidacion: 'l-1', p_huella: H('a'), p_accion: 'descuento', p_motivo: 'excedente', p_actor: 'u-1', p_previa: null,
    });
  });

  it('sin motivo o con datos inválidos no llega a la base', async () => {
    expect(await decidirDiferencia({ ...p, motivo: ' ' })).toEqual({ ok: false, motivo: 'sin_motivo' });
    for (const mal of [{ accion: 'pagar' }, { huella: 'x' }, { previa: "' or 1=1" }, { motivo: 'x'.repeat(501) }]) {
      expect(await decidirDiferencia({ ...p, ...mal })).toEqual({ ok: false, motivo: 'datos' });
    }
    expect(rpc).not.toHaveBeenCalled();
  });

  it('un rechazo de la base se devuelve; un error o una respuesta desconocida lanzan', async () => {
    rpc.mockResolvedValueOnce({ data: { resultado: 'ya_decidida' }, error: null });
    expect(await decidirDiferencia(p)).toEqual({ ok: false, motivo: 'ya_decidida' });
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'caída' } });
    await expect(decidirDiferencia(p)).rejects.toThrow('caída');
    rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(decidirDiferencia(p)).rejects.toThrow('desconocida');
  });
});

describe('decisionesDelPeriodo', () => {
  it('sigue el cursor hasta una página corta', async () => {
    const llena = Array.from({ length: PAGINA_DECISIONES }, (_, i) => ({ n: i + 1 }));
    rpc.mockResolvedValueOnce({ data: llena, error: null }).mockResolvedValueOnce({ data: [{ n: 900 }], error: null });
    expect(await decisionesDelPeriodo('t-1', 'a', 'b')).toHaveLength(PAGINA_DECISIONES + 1);
    expect(rpc.mock.calls[1][1]).toMatchObject({ p_tenant: 't-1', p_despues: PAGINA_DECISIONES });
  });

  it('una página que falla no deja un archivo corto', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await expect(decisionesDelPeriodo('t-1', 'a', 'b')).rejects.toThrow();
  });
});
