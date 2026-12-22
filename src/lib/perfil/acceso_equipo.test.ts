import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ get: vi.fn(), warn: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ auth: { admin: { getUserById: (id: string) => m.get(id) } } }) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: m.warn } }));

const { leerAccesoEquipo } = await import('./acceso_equipo');
const usuario = (o: object) => ({ data: { user: { ...o } }, error: null });

beforeEach(() => { vi.clearAllMocks(); });

describe('leerAccesoEquipo', () => {
  it('dos pasos solo cuenta un TOTP VERIFICADO; nunca haber entrado es un dato, no una falla', async () => {
    m.get.mockImplementation(async (id: string) => ({
      a: usuario({ last_sign_in_at: '2026-12-01T10:00:00Z', factors: [{ factor_type: 'totp', status: 'verified' }] }),
      b: usuario({ factors: [{ factor_type: 'totp', status: 'unverified' }] }),
      c: usuario({}),
    }[id]));
    const r = await leerAccesoEquipo(['a', 'b', 'c']);
    expect(r.get('a')).toEqual({ ultimoAcceso: '2026-12-01T10:00:00Z', dosPasos: true });
    expect(r.get('b')).toEqual({ ultimoAcceso: null, dosPasos: false });
    expect(r.get('c')).toEqual({ ultimoAcceso: null, dosPasos: false });
    expect(m.warn).not.toHaveBeenCalled();
  });

  it('un error o un reventón de Auth deja a esa persona FUERA del mapa (la pantalla dice «sin dato»), sin tumbar a las demás', async () => {
    m.get.mockImplementation(async (id: string) => {
      if (id === 'x') return { data: { user: null }, error: { message: 'caído' } };
      if (id === 'y') throw new Error('red');
      return usuario({ last_sign_in_at: null });
    });
    const r = await leerAccesoEquipo(['x', 'y', 'z', 'z']);
    expect([...r.keys()]).toEqual(['z']);
    expect(m.get).toHaveBeenCalledTimes(3);
    expect(m.warn).toHaveBeenCalledOnce();
  });
});
