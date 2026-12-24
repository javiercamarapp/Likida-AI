import { beforeEach, describe, expect, it, vi } from 'vitest';

// Jornada se retiró como pantalla (rediseño, 21-dic-2026): solo redirige a Operadores, y nunca antes de comprobar la sesión.
const m = vi.hoisted(() => ({ rol: 'flota_admin', resolver: vi.fn(), operadorDe: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (a: string) => { throw new Error(`redirect:${a}`); } }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: (...a: unknown[]) => m.resolver(...a) }));

vi.mock('@/lib/likida/jornada/repo', () => ({ operadorDeJornada: (...a: unknown[]) => m.operadorDe(...a) }));

import PaginaJornada from './page';
import { inicioDe } from '@/lib/auth/visibilidad';

const ir = (sp: Record<string, string> = {}) => PaginaJornada({ searchParams: Promise.resolve(sp) });

const OP = '00000000-0000-4000-8000-0000000000a1';
const JD = '00000000-0000-4000-8000-0000000000d1';

beforeEach(() => { m.operadorDe.mockReset().mockResolvedValue(null); m.resolver.mockReset().mockImplementation(async () => ({ tenantId: 't1', rol: m.rol, userId: 'u1' })); });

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
  it('con el operador en el enlace va a su ficha, sección Jornada', async () => {
    m.rol = 'encargado';
    await expect(ir({ operador: OP })).rejects.toThrow(`redirect:/dashboard/operadores/${OP}#jornada`);
    await expect(ir({ operador: OP, tenant: 't-2' })).rejects.toThrow(`redirect:/dashboard/operadores/${OP}?tenant=t-2#jornada`);
  });
  it('con la jornada en el enlace abre ESE día, y el operador lo dice la base por flota', async () => {
    m.rol = 'encargado';
    m.operadorDe.mockResolvedValue({ operadorId: OP, dia: '2026-12-10' });
    await expect(ir({ abrir: JD })).rejects.toThrow(`redirect:/dashboard/operadores/${OP}?jh=2026-12-10&abrir=${JD}#jornada`);
    expect(m.operadorDe).toHaveBeenCalledWith('t1', JD);
  });
  it('un id ajeno, ilegible o mal formado cae en Operadores; y el rol se comprueba antes de leer nada', async () => {
    m.rol = 'encargado';
    await expect(ir({ abrir: JD })).rejects.toThrow(/^redirect:\/dashboard\/operadores$/);
    m.operadorDe.mockClear();
    await expect(ir({ abrir: '../x', operador: '//malo.test' })).rejects.toThrow(/^redirect:\/dashboard\/operadores$/);
    m.rol = 'contador';
    await expect(ir({ abrir: JD, operador: OP })).rejects.toThrow(`redirect:${inicioDe('contador')}`);
    expect(m.operadorDe).not.toHaveBeenCalled();
  });
  it('sin sesión manda la puerta, no la redirección', async () => {
    m.resolver.mockRejectedValue(new Error('redirect:/login'));
    await expect(ir()).rejects.toThrow('redirect:/login');
  });
});
