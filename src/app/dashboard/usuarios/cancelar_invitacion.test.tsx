// Cancelar o renovar una invitación que nadie usó no pregunta por las integraciones de la flota: esa cuenta nunca vio sus secretos.
import { beforeEach, expect, it, vi } from 'vitest';
import type { ReactElement, ReactNode } from 'react';

const m = vi.hoisted(() => ({
  baja: vi.fn(), rol: vi.fn(), cerrar: vi.fn(async (..._a: unknown[]) => {}),
  acceso: new Map<string, { ultimoAcceso: string | null; dosPasos: boolean }>(),
}));
const INV = { id: 'inv-1', email: 'nuevo@sintetica.test', nombre: null, rol: 'flota_admin', creadaEn: '2026-12-20T00:00:00Z', revocada: false };
vi.mock('next/navigation', () => ({ redirect: () => { throw new Error('REDIRECT'); } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/env', () => ({ appUrl: () => 'https://app.sintetica.test' }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: async () => true }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('@/lib/auth/stepup', async (o) => ({ ...(await o<Record<string, unknown>>()), exigirStepUpAccion: async () => null }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({
  resolverTenantEfectivo: async () => ({ tenantId: 't1', rol: 'flota_admin', userId: 'u1', tenantNombre: 'Flota Sintética' }),
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ order: () => ({ order: async () => ({ data: [], error: null }) }) }) }) }) }),
}));
vi.mock('@/lib/perfil/acceso_equipo', () => ({ leerAccesoEquipo: async () => m.acceso }));
vi.mock('@/lib/auth/invitaciones', async (o) => ({
  ...(await o<Record<string, unknown>>()),
  leerInvitaciones: async () => [INV], cuentaPropia: async () => ({ id: 'u9', rol: 'flota_admin', activo: true }), invitacionViva: async () => INV,
  anotarInvitacion: async () => 'inv-1', cerrarInvitacion: (...a: unknown[]) => m.cerrar(...a), marcarAceptadas: async () => {},
}));
vi.mock('@/lib/auth/provisionar', () => ({ provisionarUsuario: vi.fn() }));
vi.mock('@/lib/auth/usuarios_escritura', () => ({
  cambiarRolUsuario: (...a: unknown[]) => m.rol(...a), desactivarUsuario: (...a: unknown[]) => m.baja(...a), reactivarUsuario: vi.fn(),
  reenviarAcceso: vi.fn(), cerrarSesionesUsuario: vi.fn(), enviarCorreoDeAcceso: async () => ({ enviado: true }),
}));
vi.mock('../../login/respuesta_otp', () => ({ conPisoDeTiempo: async <T,>(fn: () => Promise<T>) => fn() }));

const { default: UsuariosPage } = await import('./page');

type Accion = (previo: unknown, fd: FormData) => Promise<{ ok: boolean; error?: string }>;
function acciones(nodo: ReactNode): Record<string, Accion> | null {
  if (Array.isArray(nodo)) { for (const n of nodo) { const a = acciones(n); if (a) return a; } return null; }
  if (!nodo || typeof nodo !== 'object') return null;
  const p = (nodo as ReactElement<Record<string, unknown>>).props ?? {};
  return p.acciones ? (p.acciones as Record<string, Accion>) : acciones(p.children as ReactNode);
}
const correr = async (cual: string, campos: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(campos)) fd.set(k, v);
  return acciones(await UsuariosPage({ searchParams: Promise.resolve({}) }) as ReactNode)![cual](null, fd);
};
beforeEach(() => { vi.clearAllMocks(); m.acceso = new Map([['u9', { ultimoAcceso: null, dosPasos: false }]]); });

it('cancelar: la cuenta sin estrenar se da de baja como «nunca entró» y la invitación se cierra', async () => {
  expect((await correr('cancelarInvitacion', { id: 'inv-1' })).ok).toBe(true);
  expect(m.baja).toHaveBeenCalledWith('t1', 'u9', { id: 'u1' }, 'nunca_entro');
  expect(m.cerrar).toHaveBeenCalledWith('t1', 'inv-1', 'revocada');
});
it('cancelar sin poder leer Auth no lo afirma: la baja conserva su pregunta', async () => {
  m.acceso = new Map();
  await correr('cancelarInvitacion', { id: 'inv-1' });
  expect(m.baja).toHaveBeenCalledWith('t1', 'u9', { id: 'u1' }, undefined);
});
it('cancelar a quien ya entró no da de baja a nadie', async () => {
  m.acceso = new Map([['u9', { ultimoAcceso: '2026-12-21T00:00:00Z', dosPasos: false }]]);
  expect((await correr('cancelarInvitacion', { id: 'inv-1' })).ok).toBe(false);
  expect(m.baja).not.toHaveBeenCalled();
});
it('volver a invitar con otro rol tampoco pregunta por las integraciones', async () => {
  expect((await correr('invitar', { email: INV.email, nombre: 'Persona', rol: 'contador', telefono: '' })).ok).toBe(true);
  expect(m.rol).toHaveBeenCalledWith('t1', 'u9', 'contador', { id: 'u1' }, expect.anything(), 'nunca_entro');
});
