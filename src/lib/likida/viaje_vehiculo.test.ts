import { beforeEach, describe, expect, it, vi } from 'vitest';

type Res = { data?: unknown; error: { message: string } | null; count?: number | null };
const d = vi.hoisted(() => ({ res: {} as Record<string, unknown>, filtros: [] as unknown[] }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: (tabla: string) => {
    const r = () => Promise.resolve(d.res[tabla] as Res);
    const q: Record<string, unknown> = { select: () => q, maybeSingle: () => r() };
    q.eq = (c: string, v: unknown) => { d.filtros.push([tabla, c, v]); return q; };
    q.then = (ok: (x: Res) => unknown, mal: (e: unknown) => unknown) => r().then(ok, mal);
    return q;
  } }),
}));
vi.mock('./presupuesto', () => ({ acotada: (p: unknown) => p }));

import { getVehiculoDeViaje } from './viaje_vehiculo';

const caida = { data: null, error: { message: 'caída' }, count: null };
beforeEach(() => { d.res = {}; d.filtros = []; });

describe('getVehiculoDeViaje', () => {
  it('trae la configuración y si hay mercancía, las dos lecturas filtradas por la flota', async () => {
    d.res = { viaje: { data: { unidad: { config_vehicular: ' C2 ' } }, error: null }, viaje_mercancia: { error: null, count: 2 } };
    expect(await getVehiculoDeViaje('t-1', 'v-1')).toEqual({ configVehicular: 'C2', mercancia: true });
    expect(d.filtros).toEqual(expect.arrayContaining([['viaje', 'tenant_id', 't-1'], ['viaje', 'id', 'v-1'], ['viaje_mercancia', 'tenant_id', 't-1'], ['viaje_mercancia', 'viaje_id', 'v-1']]));
  });
  it('sin mercancía es `false`; no poder leerla es `null`, y una lectura caída no apaga la otra', async () => {
    d.res = { viaje: caida, viaje_mercancia: { error: null, count: 0 } };
    expect(await getVehiculoDeViaje('t-1', 'v-1')).toEqual({ configVehicular: null, mercancia: false });
    d.res = { viaje: { data: { unidad: null }, error: null }, viaje_mercancia: caida };
    expect(await getVehiculoDeViaje('t-1', 'v-1')).toEqual({ configVehicular: null, mercancia: null });
  });
});
