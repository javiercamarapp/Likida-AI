import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { codigoDeAcuse, guardarRespaldoEnvio, reclamarRespaldoEnvio } from './respaldo_envio';

const R = { wamid: 'w.1', tenantId: 't-1', contexto: 'prueba', telefono: '525512345678', via: 'texto' as const, plantilla: { nombre: 'p_v1' }, referencia: null };
beforeEach(() => { rpc.mockReset(); });

describe('respaldo de envío (1042)', () => {
  it('guardar devuelve el error de Meta si el acuse ya había llegado, y null si no', async () => {
    rpc.mockResolvedValueOnce({ data: 'terminal:131047 x', error: null });
    expect(await guardarRespaldoEnvio(R)).toBe('terminal:131047 x');
    rpc.mockResolvedValueOnce({ data: null, error: null });
    expect(await guardarRespaldoEnvio(R)).toBeNull();
  });
  it('un fallo de la base no lanza: el envío ya salió', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await guardarRespaldoEnvio(R)).toBeNull();
    rpc.mockRejectedValueOnce(new Error('x'));
    expect(await guardarRespaldoEnvio(R)).toBeNull();
    rpc.mockRejectedValueOnce(new Error('x'));
    expect(await reclamarRespaldoEnvio('w.1')).toBeNull();
  });
  it('reclamar traduce la fila; sin fila, null', async () => {
    rpc.mockResolvedValueOnce({ data: [{ wamid: 'w.1', tenant_id: 't-1', contexto: 'c', telefono: '52', via: 'botones', plantilla: { nombre: 'p' }, referencia: null }], error: null });
    expect(await reclamarRespaldoEnvio('w.1')).toMatchObject({ wamid: 'w.1', tenantId: 't-1', via: 'botones' });
    rpc.mockResolvedValueOnce({ data: [], error: null });
    expect(await reclamarRespaldoEnvio('w.1')).toBeNull();
  });
  it('lee el código de Meta del texto del acuse', () => {
    expect(codigoDeAcuse('terminal:131047 Re-engagement message')).toBe(131047);
    expect(codigoDeAcuse('sin código')).toBeNull();
    expect(codigoDeAcuse(null)).toBeNull();
  });
});
