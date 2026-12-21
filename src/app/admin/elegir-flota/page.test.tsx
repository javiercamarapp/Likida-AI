import { beforeEach, expect, it, vi } from 'vitest';

// /admin/elegir-flota quedó fusionada en Flotas: la dirección se conserva y lleva a la lista con el destino de la visita, siempre después de
// la puerta y siempre por `destinoSeguro` (sin open-redirect). La acción de entrar se prueba en `flotas/entrar.test.ts`.
const d = vi.hoisted(() => ({ sup: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (ruta: string) => { throw new Error(`REDIRECT:${ruta}`); } }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: d.sup }));

import PaginaElegirFlota from './page';
const ir = (sp: Record<string, string>) => PaginaElegirFlota({ searchParams: Promise.resolve(sp) });

beforeEach(() => { vi.clearAllMocks(); d.sup.mockResolvedValue({ userId: 'u-1' }); });

it('un no-superadmin se detiene en la puerta, antes de cualquier destino', async () => {
  d.sup.mockImplementationOnce(() => { throw new Error('REDIRECT:/dashboard'); });
  await expect(ir({ next: '/admin/consumo' })).rejects.toThrow(/^REDIRECT:\/dashboard$/);
});
it('conserva el destino y el error de la visita', async () => {
  await expect(ir({ next: '/dashboard/viajes?a=1', error: 'firma' })).rejects.toThrow('REDIRECT:/admin/flotas?next=%2Fdashboard%2Fviajes%3Fa%3D1&error=firma');
});
it('un destino fuera del panel se cambia por /dashboard y un error inventado no pasa', async () => {
  await expect(ir({ next: 'https://evil.com', error: '<b>' })).rejects.toThrow(/^REDIRECT:\/admin\/flotas\?next=%2Fdashboard$/);
});
