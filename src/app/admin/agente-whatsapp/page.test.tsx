import { beforeEach, expect, it, vi } from 'vitest';

// Stub 308 de /admin/agente-whatsapp: puerta de superadmin primero, redirección permanente a Soporte (conversaciones) con la consulta conservada.
const dobles = vi.hoisted(() => ({ requireSuperadmin: vi.fn(), permanente: vi.fn((destino: string): never => { throw new Error(`NEXT_REDIRECT:${destino}`); }) }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: dobles.requireSuperadmin }));
vi.mock('next/navigation', () => ({ permanentRedirect: dobles.permanente, redirect: vi.fn() }));

import Pagina from './page';

beforeEach(() => { vi.clearAllMocks(); dobles.requireSuperadmin.mockResolvedValue({ rol: 'superadmin', tenantId: null, nombre: 'Prueba' }); });

it('redirige de forma permanente y conserva la consulta', async () => {
  await expect(Pagina({ searchParams: Promise.resolve({ tenant: 't-1' }) })).rejects.toThrow('NEXT_REDIRECT:/admin/soporte?conversaciones=1&tenant=t-1');
  expect(dobles.permanente).toHaveBeenCalledTimes(1);
});

it('sin sesión no redirige', async () => {
  dobles.requireSuperadmin.mockRejectedValue(new Error('NEXT_REDIRECT:/login'));
  await expect(Pagina({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_REDIRECT:/login');
  expect(dobles.permanente).not.toHaveBeenCalled();
});
