import { beforeEach, describe, expect, it, vi } from 'vitest';

// Jornada se retiró como pantalla (rediseño, 21-dic-2026): solo redirige a Operadores, y nunca antes de comprobar la sesión.
const m = vi.hoisted(() => ({ rol: 'flota_admin', resolver: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (a: string) => { throw new Error(`redirect:${a}`); } }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: (...a: unknown[]) => m.resolver(...a) }));

import PaginaJornada from './page';
import { inicioDe } from '@/lib/auth/visibilidad';

const ir = (sp: Record<string, string> = {}) => PaginaJornada({ searchParams: Promise.resolve(sp) });

beforeEach(() => { m.resolver.mockReset().mockImplementation(async () => ({ tenantId: 't1', rol: m.rol, userId: 'u1' })); });

describe('/dashboard/jornada redirige', () => {
  it('a Operadores, conservando la flota y la previsualización', async () => {
    m.rol = 'superadmin';
    await expect(ir({ tenant: 't-2', rol: 'encargado' })).rejects.toThrow('redirect:/dashboard/operadores?tenant=t-2&rol=encargado');
    expect(m.resolver).toHaveBeenCalledWith('/dashboard/jornada', { tenant: 't-2', rol: 'encargado' });
  });
  it('un rol que no ve Operadores va a su inicio, sin rebotar dos veces', async () => {
    m.rol = 'contador';
    await expect(ir()).rejects.toThrow(`redirect:${inicioDe('contador')}`);
    expect(inicioDe('contador')).not.toBe('/dashboard/operadores');
  });
  it('sin sesión manda la puerta, no la redirección', async () => {
    m.resolver.mockRejectedValue(new Error('redirect:/login'));
    await expect(ir()).rejects.toThrow('redirect:/login');
  });
});
