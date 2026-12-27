import { beforeEach, describe, expect, it, vi } from 'vitest';

// `entregasDeVarias`: las entregas de una página de liquidaciones en una consulta por tanda (antes, una por fila). Datos sintéticos.
// Lo que se fija: mismo orden y misma flota que `entregasDe`, nada recortado a 1,000 filas y un fallo que LANZA (nunca «sin entregas»).

type Fila = Record<string, unknown>;
const TOPE_SERVIDOR = 1000;
const tabla: Fila[] = [];
const consultas: Array<{ ids: string[]; tenant: unknown }> = [];
let error: { message: string; code?: string } | null = null;

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const eq: Array<[string, unknown]> = [];
      const orden: string[] = [];
      let ids: string[] | null = null;
      let rango: [number, number] = [0, TOPE_SERVIDOR - 1];
      let contar = false;
      const b = {
        select: (_c: string, o?: { count?: string }) => { contar = o?.count === 'exact'; return b; },
        eq: (c: string, v: unknown) => { eq.push([c, v]); return b; },
        in: (_c: string, v: string[]) => { ids = v; return b; },
        order: (c: string) => { orden.push(c); return b; },
        limit: (n: number) => { rango = [0, n - 1]; return b; },
        range: (x: number, y: number) => { rango = [x, y]; return b; },
        then: (ok: (v: unknown) => unknown, mal: (e: unknown) => unknown) => {
          if (ids) consultas.push({ ids, tenant: eq.find(([c]) => c === 'tenant_id')?.[1] });
          if (error) return Promise.resolve({ data: null, error, count: null }).then(ok, mal);
          const todas = tabla
            .filter((f) => eq.every(([c, v]) => f[c] === v) && (!ids || ids.includes(f.liquidacion_externa_id as string)))
            .sort((p, q) => { for (const c of orden) { if (p[c]! < q[c]!) return -1; if (p[c]! > q[c]!) return 1; } return 0; });
          const data = todas.slice(rango[0], Math.min(rango[1] + 1, rango[0] + TOPE_SERVIDOR));
          return Promise.resolve({ data, error: null, count: contar ? todas.length : null }).then(ok, mal);
        },
      };
      return b;
    },
  }),
}));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { entregasDe, entregasDeVarias } = await import('./repo_correo');

const T = 'tenant-sintetico-1';
const fila = (n: number, liq: string, extra: Fila = {}): Fila => ({
  id: `e-${String(n).padStart(5, '0')}`, tenant_id: T, liquidacion_externa_id: liq, generacion: 1, rol: 'rh', correo: 'a.rh@ejemplo.test',
  estado: 'enviada', intentos: 0, proximo_intento_en: '2026-11-30T21:00:00Z', claim_token: null, claim_expira_en: null, resend_id: null,
  ultimo_error: null, disparo: 'auto', xlsx_ruta: null, xlsx_sha256: null, enviada_en: null, entregada_en: null, rebotada_en: null,
  created_at: '2026-11-30T21:00:00Z', ...extra,
});

beforeEach(() => { tabla.length = 0; consultas.length = 0; error = null; });

describe('entregasDeVarias', () => {
  it('trae lo mismo y en el mismo orden que `entregasDe` por fila, en una sola consulta', async () => {
    tabla.push(fila(4, 'l-1', { generacion: 2 }), fila(3, 'l-1', { rol: 'operador', correo: 'z@ejemplo.test' }), fila(2, 'l-2'),
      fila(1, 'l-1', { rol: 'coordinador' }), fila(5, 'l-1', { rol: 'operador', correo: 'b@ejemplo.test' }));
    const varias = await entregasDeVarias(T, ['l-1', 'l-2', 'l-1']);
    expect(consultas).toEqual([{ ids: ['l-1', 'l-2'], tenant: T }]);
    for (const id of ['l-1', 'l-2']) {
      const una = await entregasDe(T, id);
      expect(una.ok && una.valor).toEqual(varias.get(id));
    }
    expect(varias.get('l-1')).toHaveLength(4);
  });

  it('no trae entregas de otra flota y una liquidación sin entregas queda con lista vacía, no ausente', async () => {
    tabla.push(fila(1, 'l-1', { tenant_id: 'otra-flota' }));
    const varias = await entregasDeVarias(T, ['l-1']);
    expect([...varias]).toEqual([['l-1', []]]);
  });

  it('más de 1,000 entregas llegan completas y más de 100 ids van por tandas', async () => {
    for (let i = 0; i < 1500; i += 1) tabla.push(fila(i, `l-${i % 2}`));
    const varias = await entregasDeVarias(T, ['l-0', 'l-1']);
    expect([varias.get('l-0')?.length, varias.get('l-1')?.length]).toEqual([750, 750]);
    consultas.length = 0;
    await entregasDeVarias(T, Array.from({ length: 230 }, (_, i) => `x-${i}`));
    expect(consultas.map((c) => c.ids.length)).toEqual([100, 100, 30]);
  });

  it('sin ids no consulta', async () => {
    expect((await entregasDeVarias(T, [])).size).toBe(0);
    expect(consultas).toEqual([]);
  });

  it.each([{ message: 'caída' }, { message: 'relation does not exist', code: '42P01' }])('un fallo lanza, también si falta la tabla: %o', async (e) => {
    error = e;
    await expect(entregasDeVarias(T, ['l-1'])).rejects.toThrow();
  });
});
