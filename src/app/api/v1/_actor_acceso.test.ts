import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// QUIÉN FIRMA UNA ESCRITURA HECHA POR /v1 (escaneo 2-dic-2026, F22 / F63).
//
// `bitacora_auditoria.actor_id` es un uuid que apunta a `app_user` (mig. 0053). Lo que se fija es la FORMA de la firma, porque de ella
// depende que la fila de auditoría se escriba: una llave no tiene `app_user`, así que va en `actor_email`; una persona va con su id.
// ═══════════════════════════════════════════════════════════════════════════

const sesion = vi.fn(async (): Promise<{ userId: string } | null> => ({ userId: 'b0b0b0b0-1111-4222-8333-444444444444' }));
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: () => sesion() }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => { throw new Error('sin base en pruebas'); } }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { actorDeAcceso, PREFIJO_FIRMA_LLAVE } = await import('./_actor_acceso');
const { filaBitacora } = await import('@/lib/likida/bitacora_escritura');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

beforeEach(() => { sesion.mockClear(); });

describe('actorDeAcceso', () => {
  it('una llave firma con `llave-api:` + los 8 primeros caracteres del id, sin `actor_id`', async () => {
    const a = await actorDeAcceso({ rol: 'llave:administracion', llaveId: 'a1b2c3d4-e5f6-4789-8abc-def012345678' });
    expect(a).toEqual({ email: 'llave-api:a1b2c3d4' });
    expect(a.email?.startsWith(PREFIJO_FIRMA_LLAVE)).toBe(true);
  });

  it('cada área de llave firma igual (la firma identifica a la llave, no su área)', async () => {
    for (const area of ['operacion', 'dinero', 'administracion', 'ingesta_liquidaciones']) {
      expect(await actorDeAcceso({ rol: `llave:${area}`, llaveId: 'deadbeef-0000-4000-8000-000000000000' })).toEqual({ email: 'llave-api:deadbeef' });
    }
  });

  it('una llave NUNCA consulta la cookie: la llave manda sobre la sesión del navegador', async () => {
    await actorDeAcceso({ rol: 'llave:administracion', llaveId: 'a1b2c3d4-e5f6-4789-8abc-def012345678' });
    await actorDeAcceso({ rol: 'llave:administracion' }); // sin id (no debería pasar): tampoco cae a la cookie
    expect(sesion).not.toHaveBeenCalled();
  });

  it('un rol de llave sin id de llave firma «sin-id»: no cae a la cookie ni inventa un id', async () => {
    expect(await actorDeAcceso({ rol: 'llave:administracion' })).toEqual({ email: 'llave-api:sin-id' });
  });

  it('con sesión del panel firma la persona por su id (uuid), sin correo', async () => {
    expect(await actorDeAcceso({ rol: 'flota_admin' })).toEqual({ id: 'b0b0b0b0-1111-4222-8333-444444444444' });
    expect(sesion).toHaveBeenCalledTimes(1);
  });

  it('sin sesión legible (null o falla) devuelve firma vacía: la escritura sigue, la fila queda sin actor y no con un id inventado', async () => {
    sesion.mockResolvedValueOnce(null);
    expect(await actorDeAcceso({ rol: 'flota_admin' })).toEqual({});
    sesion.mockRejectedValueOnce(new Error('sin cookies'));
    expect(await actorDeAcceso({ rol: 'flota_admin' })).toEqual({});
  });

  it('la firma de cualquier camino produce una fila que la base acepta: `actor_id` nulo o uuid, nunca un texto como `llave:llave:administracion`', async () => {
    const caminos = [
      await actorDeAcceso({ rol: 'llave:administracion', llaveId: 'a1b2c3d4-e5f6-4789-8abc-def012345678' }),
      await actorDeAcceso({ rol: 'llave:administracion' }),
      await actorDeAcceso({ rol: 'flota_admin' }),
    ];
    sesion.mockResolvedValueOnce(null);
    caminos.push(await actorDeAcceso({ rol: 'superadmin' }));
    for (const actor of caminos) {
      const fila = filaBitacora({ tenantId: 't-1', actor, accion: 'x.y', entidad: 'tenant', entidadId: 't-1' });
      expect(fila.actor_id === null || UUID.test(fila.actor_id), JSON.stringify(actor)).toBe(true);
    }
  });
});
