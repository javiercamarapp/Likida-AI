import { beforeEach, expect, it, vi } from 'vitest';

// Stub 308 de /admin/usuarios/nuevo: la puerta de superadmin va antes, la redirección es permanente y conserva la flota elegida.
const dobles = vi.hoisted(() => ({ requireSuperadmin: vi.fn(), permanente: vi.fn((destino: string): never => { throw new Error(`NEXT_REDIRECT:${destino}`); }) }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: dobles.requireSuperadmin }));
vi.mock('next/navigation', () => ({ permanentRedirect: dobles.permanente, redirect: vi.fn() }));

import Pagina from './page';

beforeEach(() => { vi.clearAllMocks(); dobles.requireSuperadmin.mockResolvedValue({ rol: 'superadmin', tenantId: null, nombre: 'Prueba' }); });

it('lleva a Equipo con la flota preseleccionada', async () => {
  await expect(Pagina({ searchParams: Promise.resolve({ flota: 't-1' }) })).rejects.toThrow('NEXT_REDIRECT:/admin/equipo?flota=t-1');
  expect(dobles.permanente).toHaveBeenCalledTimes(1);
});

it('sin sesión no redirige', async () => {
  dobles.requireSuperadmin.mockRejectedValue(new Error('NEXT_REDIRECT:/login'));
  await expect(Pagina({ searchParams: Promise.resolve({}) })).rejects.toThrow('NEXT_REDIRECT:/login');
  expect(dobles.permanente).not.toHaveBeenCalled();
});
