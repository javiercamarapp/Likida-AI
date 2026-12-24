import { beforeEach, describe, expect, it, vi } from 'vitest';

// La liga nombre del programa → cliente: todo con la flota de la sesión, un cliente ajeno no se liga, y un error de base nunca se lee como «no hay».
type R = { data: unknown; error: { message: string; code?: string } | null };
let llamadas: Array<{ tabla: string; op: string; eq: Record<string, unknown>; valores?: Record<string, unknown> }> = [];
let responder: (tabla: string, op: string) => R = () => ({ data: [], error: null });
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from(tabla: string) {
      const l = { tabla, op: 'select', eq: {} as Record<string, unknown>, valores: undefined as Record<string, unknown> | undefined };
      llamadas.push(l);
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'gte', 'lte', 'order', 'limit', 'maybeSingle']) b[m] = () => b;
      b.eq = (k: string, v: unknown) => { l.eq[k] = v; return b; };
      b.insert = (v: Record<string, unknown>) => { l.op = 'insert'; l.valores = v; return b; };
      b.delete = () => { l.op = 'delete'; return b; };
      b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => Promise.resolve(responder(tabla, l.op)).then(ok, ko);
      return b;
    },
  }),
}));
const { AliasSinMigrar, leerAlias, ligarAlias, nombresSinLigar, quitarAlias } = await import('./alias');
beforeEach(() => { llamadas = []; responder = () => ({ data: [], error: null }); });

describe('nombresSinLigar', () => {
  it('junta variantes del mismo texto, quita los ligados y ordena por servicios', () => {
    expect(nombresSinLigar(['Uno', ' UNO ', 'Dós', null, '', 'Tres'], new Set(['TRES']))).toEqual([{ texto: 'UNO', servicios: 2 }, { texto: 'DOS', servicios: 1 }]);
  });
});

describe('leer, ligar y quitar', () => {
  it('lee solo lo de la flota y dice qué falta por ligar', async () => {
    responder = (t) => ({ error: null, data: t === 'cliente' ? [{ id: 'c1', nombre: 'Cliente Uno' }] : t === 'vigia_cliente_alias' ? [{ id: 'a1', texto_normalizado: 'UNO', cliente_id: 'c1' }] : [{ cliente: 'Uno' }, { cliente: 'Dos' }] });
    expect(await leerAlias('t1', '2026-10-05', '2026-10-12')).toEqual({
      clientes: [{ id: 'c1', nombre: 'Cliente Uno' }], ligados: [{ id: 'a1', texto: 'UNO', cliente: 'Cliente Uno' }], sinLigar: [{ texto: 'DOS', servicios: 1 }],
    });
    expect(llamadas.every((l) => l.eq.tenant_id === 't1')).toBe(true);
  });
  it('un cliente que no es de la flota no se liga', async () => {
    responder = () => ({ data: null, error: null });
    expect(await ligarAlias('t1', 'u1', 'Uno', 'c-ajeno')).toBe('cliente_ajeno');
    expect(llamadas.some((l) => l.op === 'insert')).toBe(false);
  });
  it('liga normalizado, con autor; un nombre ya ligado no se pisa; vacío no se guarda', async () => {
    responder = (_t, op) => ({ data: op === 'select' ? { id: 'c1' } : null, error: null });
    expect(await ligarAlias('t1', 'u1', '  Cliénte   uno ', 'c1')).toBe('ligado');
    expect(llamadas.at(-1)!.valores).toEqual({ tenant_id: 't1', cliente_id: 'c1', campo: 'cliente', texto_normalizado: 'CLIENTE UNO', creado_por: 'u1' });
    responder = (_t, op) => (op === 'select' ? { data: { id: 'c1' }, error: null } : { data: null, error: { message: 'dup', code: '23505' } });
    expect(await ligarAlias('t1', 'u1', 'Uno', 'c1')).toBe('ya_ligado');
    expect(await ligarAlias('t1', 'u1', '   ', 'c1')).toBe('texto_vacio');
  });
  it('quitar exige la flota y dice si ya no estaba', async () => {
    responder = () => ({ data: [{ id: 'a1' }], error: null });
    expect(await quitarAlias('t1', 'a1')).toBe(true);
    expect(llamadas[0]).toMatchObject({ op: 'delete', eq: { tenant_id: 't1', id: 'a1' } });
    responder = () => ({ data: [], error: null });
    expect(await quitarAlias('t1', 'a1')).toBe(false);
  });
  it('sin la 1047 lo dice; otro error LANZA', async () => {
    responder = () => ({ data: null, error: { message: 'x', code: '42P01' } });
    await expect(leerAlias('t1', 'a', 'b')).rejects.toBeInstanceOf(AliasSinMigrar);
    responder = () => ({ data: null, error: { message: 'timeout' } });
    await expect(leerAlias('t1', 'a', 'b')).rejects.toThrow('timeout');
  });
});
