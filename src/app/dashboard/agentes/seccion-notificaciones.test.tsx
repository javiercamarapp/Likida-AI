// F70: los nombres y correos de las cuentas de la flota no viajan al navegador de quien no decide los avisos.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';

const m = vi.hoisted(() => ({ sesion: { rol: 'flota_admin', tenantId: 't-1', userId: 'u-1' }, usuarios: vi.fn() }));
vi.mock('./agentes.css', () => ({}));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => m.sesion }));
vi.mock('@/lib/auth/tenant-atado', () => ({ resolverTenantAtadoOLanza: async () => m.sesion }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({}) }));
vi.mock('@/lib/correo/enviar', () => ({ correoConfigurado: () => true, enviarCorreo: vi.fn() }));
vi.mock('@/lib/likida/agentes/notificaciones', async (i) => ({
  ...(await i<typeof import('@/lib/likida/agentes/notificaciones')>()),
  leerConfigNotificaciones: async () => ({ ok: { eventos: [], roles: ['flota_admin'] } }),
  usuariosAvisables: (...a: unknown[]) => m.usuarios(...a),
}));
const { SeccionNotificaciones } = await import('./seccion-notificaciones');
const { FormaNotificaciones } = await import('./notificaciones-forma');

function datosDeForma(n: ReactNode): Record<string, unknown> | null {
  if (Array.isArray(n)) { for (const x of n) { const d = datosDeForma(x); if (d) return d; } return null; }
  if (!n || typeof n !== 'object') return null;
  const el = n as ReactElement<{ datos?: Record<string, unknown>; children?: ReactNode }>;
  return el.type === FormaNotificaciones ? el.props.datos! : datosDeForma(el.props?.children);
}
beforeEach(() => {
  m.usuarios.mockReset();
  m.usuarios.mockResolvedValue([
    { id: 'u-1', nombre: 'Ana', email: 'ana@sintetica.test', rol: 'flota_admin' },
    { id: 'u-2', nombre: 'Beto', email: null, rol: 'contador' },
    { id: 'u-3', nombre: 'Caro', email: 'caro@sintetica.test', rol: 'contador' },
  ]);
});

describe('SeccionNotificaciones', () => {
  it.each(['contador', 'encargado', 'captura_cp', 'comprobantes', 'monitoreo'])('%s no ve la sección ni se leen las cuentas', async (rol) => {
    m.sesion = { rol, tenantId: 't-1', userId: 'u-9' };
    expect(await SeccionNotificaciones({ tenantId: 't-1', sp: {}, agenteId: 'carta_porte' })).toBeNull();
    expect(m.usuarios).not.toHaveBeenCalled();
  });
  it('el dueño la ve, y al cliente solo le llegan conteos por rol, no la lista', async () => {
    m.sesion = { rol: 'flota_admin', tenantId: 't-1', userId: 'u-1' };
    const datos = datosDeForma(await SeccionNotificaciones({ tenantId: 't-1', sp: {}, agenteId: 'carta_porte' }))!;
    expect(datos.porRol).toEqual({ flota_admin: { total: 1, sinCorreo: 0 }, contador: { total: 2, sinCorreo: 1 } });
    expect(datos).not.toHaveProperty('usuarios');
  });
});
