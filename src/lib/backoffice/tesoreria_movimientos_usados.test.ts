// Un movimiento del banco respalda un solo gasto o pago: si no se pudo leer cuáles ya están usados, no se puede ofrecer ninguno.
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Resp = { data: Array<{ tesoreria_mov_id: string }> | null; error: { code?: string; message: string } | null; count?: number };
const respuestas: Record<string, Resp> = {};
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      const q = { select: () => q, not: () => q, order: () => q, range: () => Promise.resolve(respuestas[tabla]) };
      return q;
    },
  }),
}));

import { movimientosUsados } from './tesoreria';

const con = (...ids: string[]): Resp => ({ data: ids.map((id) => ({ tesoreria_mov_id: id })), error: null, count: ids.length });

describe('movimientosUsados', () => {
  beforeEach(() => { respuestas.bo_gasto = con('m-1'); respuestas.bo_pago_vendedor = con('m-2'); });

  it('junta los de gastos y los de pagos', async () => {
    expect([...await movimientosUsados()].sort()).toEqual(['m-1', 'm-2']);
  });

  it('si una de las dos no se pudo leer, lanza: no devuelve la mitad como si fuera todo', async () => {
    respuestas.bo_pago_vendedor = { data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } };
    await expect(movimientosUsados()).rejects.toThrow(/bo_pago_vendedor/);
  });

  it('una tabla que aún no existe no tiene movimientos usados', async () => {
    respuestas.bo_pago_vendedor = { data: null, error: { code: '42P01', message: 'relation "bo_pago_vendedor" does not exist' } };
    expect([...await movimientosUsados()]).toEqual(['m-1']);
  });
});
