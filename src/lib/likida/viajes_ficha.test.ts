import { beforeEach, describe, expect, it, vi } from 'vitest';

type Res = { data?: unknown; error: { message: string } | null; count?: number | null };
const d = vi.hoisted(() => ({ res: {} as Record<string, unknown>, tenants: [] as unknown[] }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: (tabla: string) => {
    const r = () => Promise.resolve((d.res[tabla] ?? { data: [], error: null, count: 0 }) as Res);
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'in', 'order', 'limit']) q[m] = () => q;
    q.eq = (c: string, v: unknown) => { if (c === 'tenant_id') d.tenants.push([tabla, v]); return q; };
    q.then = (ok: (x: Res) => unknown, mal: (e: unknown) => unknown) => r().then(ok, mal);
    return q;
  } }),
}));
vi.mock('./presupuesto', () => ({ acotada: (p: unknown) => p }));

import { flotaConTms, getClientesDeViajes, getFichaViaje } from './viajes_ficha';

beforeEach(() => { d.res = {}; d.tenants = []; });
const caida = { data: null, error: { message: 'caída' }, count: null };

describe('getClientesDeViajes', () => {
  it('da el nombre por viaje y deja fuera el viaje sin cliente; todo filtrado por la flota', async () => {
    d.res = { viaje: { data: [{ id: 'v1', cliente_id: 'c1' }, { id: 'v2', cliente_id: null }], error: null }, cliente: { data: [{ id: 'c1', nombre: ' Cliente A ' }], error: null } };
    expect(await getClientesDeViajes('t-1', ['v1', 'v2'])).toEqual(new Map([['v1', 'Cliente A']]));
    expect(d.tenants).toEqual([['viaje', 't-1'], ['cliente', 't-1']]);
  });
  it('sin viajes no consulta; una lectura caída es null', async () => {
    expect(await getClientesDeViajes('t-1', [])).toEqual(new Map());
    expect(d.tenants).toEqual([]);
    d.res = { viaje: caida };
    expect(await getClientesDeViajes('t-1', ['v1'])).toBeNull();
  });
});

describe('getFichaViaje', () => {
  it('trae la Carta Porte y las casetas ligadas', async () => {
    d.res = { cp_documento: { data: [{ id: 'cp1', estado: 'timbrado' }], error: null }, peaje_cruce_viaje: { error: null, count: 3 } };
    expect(await getFichaViaje('t-1', 'v1')).toEqual({ cartaPorte: { id: 'cp1', estado: 'timbrado' }, casetas: 3 });
    expect((d.tenants as Array<[string, string]>).every(([, t]) => t === 't-1')).toBe(true);
  });
  it('«no hay» y «no se pudo leer» son respuestas distintas, y una parte caída no apaga la otra', async () => {
    d.res = { cp_documento: { data: [], error: null }, peaje_cruce_viaje: caida };
    expect(await getFichaViaje('t-1', 'v1')).toEqual({ cartaPorte: 'ninguno', casetas: null });
  });
});

describe('flotaConTms', () => {
  it('true con sincronización o empuje, false sin ninguno, null si no se pudo saber', async () => {
    d.res = { tms_sincronizacion: { data: [{ recurso: 'x' }], error: null, count: 1 } };
    expect(await flotaConTms('t-1')).toBe(true);
    d.res = {};
    expect(await flotaConTms('t-1')).toBe(false);
    d.res = { tms_sincronizacion: caida, liquidacion_externa: caida };
    expect(await flotaConTms('t-1')).toBeNull();
  });
});
