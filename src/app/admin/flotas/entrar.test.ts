import { beforeEach, expect, it, vi } from 'vitest';

// «Entrar como esta flota» (antes en /admin/elegir-flota). Lo que se vigila: un tenant no verificado NUNCA se firma en la cookie, el destino
// siempre pasa por `destinoSeguro`, cada entrada queda en la bitácora con el actor real y cada acción vuelve a pedir superadmin.
const d = vi.hoisted(() => ({ sup: vi.fn(), guardar: vi.fn(), limpiar: vi.fn(), anotar: vi.fn(), fila: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (ruta: string) => { throw new Error(`REDIRECT:${ruta}`); } }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: d.sup }));
vi.mock('@/lib/auth/tenant-demo', () => ({ tenantDemo: () => 'demo-tenant-id' }));
vi.mock('@/lib/auth/admin-context', async (importar) => ({
  ...(await importar<typeof import('@/lib/auth/admin-context')>()),
  guardarSeleccionFlota: d.guardar, limpiarSeleccionFlota: d.limpiar, anotarSeleccionEnBitacora: d.anotar,
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: d.fila }) }) }) }) }));

import { entrarComoFlota, salirDeFlota } from './acciones';
const fd = (campos: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(campos)) f.set(k, v); return f; };

beforeEach(() => {
  vi.clearAllMocks();
  d.sup.mockResolvedValue({ userId: 'u-1' });
  d.guardar.mockResolvedValue(true);
  d.fila.mockResolvedValue({ data: { id: 't-1' }, error: null });
});

it('una flota real se verifica en la base ANTES de firmar la cookie y queda en la bitácora con el actor real', async () => {
  await expect(entrarComoFlota(fd({ flota: 't-1', next: '/admin/flotas' }))).rejects.toThrow(/^REDIRECT:\/admin\/flotas\?tenant=t-1$/);
  expect(d.guardar).toHaveBeenCalledWith('t-1');
  expect(d.anotar).toHaveBeenCalledWith('u-1', 't-1', false);
});
it('un id que NO resuelve, o que no se pudo leer, nunca se firma', async () => {
  d.fila.mockResolvedValueOnce({ data: null, error: null });
  await expect(entrarComoFlota(fd({ flota: 'inventado', next: '/admin/flotas' }))).rejects.toThrow(/^REDIRECT:\/admin\/flotas\?next=.*&error=flota$/);
  d.fila.mockResolvedValueOnce({ data: { id: 't-1' }, error: { message: 'caída' } });
  await expect(entrarComoFlota(fd({ flota: 't-1' }))).rejects.toThrow(/error=flota$/);
  expect(d.guardar).not.toHaveBeenCalled();
});
it('la demo no se verifica contra la base: usa tenantDemo() directo', async () => {
  await expect(entrarComoFlota(fd({ flota: 'demo', next: '/admin' }))).rejects.toThrow(/^REDIRECT:\/admin\?vista=demo$/);
  expect(d.guardar).toHaveBeenCalledWith('demo-tenant-id');
  expect(d.anotar).toHaveBeenCalledWith('u-1', 'demo-tenant-id', true);
});
it('si la cookie no se puede firmar se dice con ?error=firma y no se anota una entrada que no hubo', async () => {
  d.guardar.mockResolvedValue(false);
  await expect(entrarComoFlota(fd({ flota: 't-1', next: '/admin' }))).rejects.toThrow(/error=firma/);
  expect(d.anotar).not.toHaveBeenCalled();
});
it('un `next` fuera del panel se sustituye por /dashboard', async () => {
  await expect(entrarComoFlota(fd({ flota: 't-1', next: 'https://evil.com' }))).rejects.toThrow(/^REDIRECT:\/dashboard\?tenant=t-1&rol=flota_admin$/);
});
it('las dos acciones vuelven a pedir superadmin', async () => {
  d.sup.mockImplementation(() => { throw new Error('REDIRECT:/dashboard'); });
  await expect(entrarComoFlota(fd({ flota: 't-1' }))).rejects.toThrow('REDIRECT:/dashboard');
  await expect(salirDeFlota()).rejects.toThrow('REDIRECT:/dashboard');
  expect(d.guardar).not.toHaveBeenCalled();
  expect(d.limpiar).not.toHaveBeenCalled();
});
it('salir de la flota limpia la cookie y vuelve a Flotas', async () => {
  await expect(salirDeFlota()).rejects.toThrow('REDIRECT:/admin/flotas');
  expect(d.limpiar).toHaveBeenCalled();
});
