import { beforeEach, describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// C37 / R07-07 (re-auditoría 1-dic-2026): autorizar un pago a vendedor pasa por la RPC `bo_autorizar_pago_vendedor` (mig. 1027),
// que serializa por vendedor con `for update`. La carrera misma se prueba contra Postgres real en
// supabase/tests/1027_c37_autorizar_pago_vendedor.sql; aquí, que el código respete lo que la base decide. Datos sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

const rpc = vi.fn();
const from = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc, from }) }));
vi.mock('@/lib/saas/transferencia', () => ({ listarFacturasSaas: vi.fn(), TECHO_FACTURAS_SAAS: 2000 }));

const { autorizarPago } = await import('./pago-vendedor');

beforeEach(() => { rpc.mockReset(); from.mockReset(); });

describe('autorizarPago con la RPC de la 1027', () => {
  it('manda el monto en centavos y devuelve lo que la base autorizó', async () => {
    rpc.mockResolvedValue({ data: { resultado: 'ok', saldo_cent: 100_000, monto_cent: 15_000 }, error: null });
    await expect(autorizarPago('p1', 150, 'actor-1')).resolves.toEqual({ montoCent: 15_000 });
    expect(rpc).toHaveBeenCalledWith('bo_autorizar_pago_vendedor', { p_pago: 'p1', p_monto_cent: 15_000, p_actor: 'actor-1' });
    expect(from).not.toHaveBeenCalled();
  });

  it('el saldo ya descontado por otra autorización se dice con la clave del diccionario', async () => {
    rpc.mockResolvedValue({ data: { resultado: 'monto_excede_saldo', saldo_cent: 20_000, monto_cent: 80_000 }, error: null });
    await expect(autorizarPago('p2', null, 'actor-2')).rejects.toMatchObject({ clave: 'vend_pago.err_excede_saldo', vars: { monto: '200.00' } });
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_monto_cent: null });
  });

  it('ya autorizado, inexistente y sin CFDI', async () => {
    rpc.mockResolvedValueOnce({ data: { resultado: 'ya_autorizado' }, error: null });
    await expect(autorizarPago('p1', null, 'a')).rejects.toMatchObject({ clave: 'vend_pago.err_ya_autorizado' });
    rpc.mockResolvedValueOnce({ data: { resultado: 'no_existe' }, error: null });
    await expect(autorizarPago('px', null, 'a')).rejects.toMatchObject({ clave: 'vend_pago.err_no_existe' });
    rpc.mockResolvedValueOnce({ data: { resultado: 'cfdi_honorarios', saldo_cent: 5_000 }, error: null });
    await expect(autorizarPago('p3', null, 'a')).rejects.toMatchObject({ clave: 'vend_pago.err_sin_cfdi' });
  });

  it('un error de la base no se disfraza de validación', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '40001', message: 'could not serialize' } });
    await expect(autorizarPago('p1', null, 'a')).rejects.toThrow(/autorizarPago: could not serialize/);
  });

  it('sin la 1027 aplicada sigue por el camino anterior (lee el pago de la tabla)', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.bo_autorizar_pago_vendedor in the schema cache' } });
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: null, error: null }) };
    from.mockReturnValue(q);
    await expect(autorizarPago('p1', null, 'a')).rejects.toMatchObject({ clave: 'vend_pago.err_no_existe' });
    expect(from).toHaveBeenCalledWith('bo_pago_vendedor');
  });
});
