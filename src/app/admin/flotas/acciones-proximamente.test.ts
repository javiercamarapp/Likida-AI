import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({ sup: vi.fn(), fijar: vi.fn(), revalidar: vi.fn() }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: d.sup }));
vi.mock('next/cache', () => ({ revalidatePath: d.revalidar }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ fijarAgenteProximamente: d.fijar }));

import { accionAgenteProximamente as real } from './acciones-proximamente';

const accion = real as unknown as (previo: unknown, fd: FormData) => Promise<{ ok?: string; error?: string }>;
const T = '10000000-0000-4000-8000-00000000000a';
const fd = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.set(k, v); return f; };

beforeEach(() => { vi.clearAllMocks(); d.sup.mockResolvedValue({ userId: 'u-1' }); d.fijar.mockResolvedValue(true); });

describe('accionAgenteProximamente', () => {
  it('sin superadmin no toca nada', async () => {
    d.sup.mockRejectedValue(new Error('REDIRECT'));
    await expect(accion(null, fd({ tenantId: T, agente: 'peajes', operacion: 'poner' }))).rejects.toThrow('REDIRECT');
    expect(d.fijar).not.toHaveBeenCalled();
  });
  it('rechaza flota, agente u operación que no existen', async () => {
    for (const c of [{ tenantId: 'x', agente: 'peajes', operacion: 'poner' }, { tenantId: T, agente: 'otro', operacion: 'poner' }, { tenantId: T, agente: 'peajes', operacion: 'borrar' }]) {
      expect((await accion(null, fd(c))).error).toBeTruthy();
    }
    expect(d.fijar).not.toHaveBeenCalled();
  });
  it('pone y quita con el actor de la sesión, y repinta el panel de la flota', async () => {
    expect((await accion(null, fd({ tenantId: T, agente: 'peajes', operacion: 'poner' }))).ok).toMatch(/Conciliación de peajes.*Próximamente/);
    expect(d.fijar).toHaveBeenLastCalledWith(T, 'peajes', true, 'u-1');
    expect((await accion(null, fd({ tenantId: T, agente: 'peajes', operacion: 'quitar' }))).ok).toMatch(/disponible/);
    expect(d.fijar).toHaveBeenLastCalledWith(T, 'peajes', false, 'u-1');
    expect(d.revalidar).toHaveBeenCalledWith('/dashboard', 'layout');
  });
  it('sin cambios lo dice; un fallo de la base no enseña su texto crudo', async () => {
    d.fijar.mockResolvedValueOnce(false);
    expect((await accion(null, fd({ tenantId: T, agente: 'peajes', operacion: 'poner' }))).ok).toMatch(/Sin cambios/);
    d.fijar.mockRejectedValueOnce(new Error('ECONNREFUSED 10.0.0.1'));
    const r = await accion(null, fd({ tenantId: T, agente: 'peajes', operacion: 'poner' }));
    expect(r.error).toBeTruthy();
    expect(r.error).not.toContain('ECONNREFUSED');
  });
});
