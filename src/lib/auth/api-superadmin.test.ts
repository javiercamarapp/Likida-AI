// AUDITORÍA 25, SEGURIDAD (ALTO, línea 166, REINCIDENTE). La puerta
// compartida de /api/admin/* — antes tres copias, una por familia de rutas,
// ninguna preguntaba por el segundo factor. Mismo patrón de mocks que
// guard.test.ts: `mfaSuperadminObligatorio` se deja REAL para que la palanca
// de env sea la que se prueba.
import { describe, it, expect, vi, beforeEach } from 'vitest';

type Sesion = { tenantId: string | null; rol: string; userId: string; nombre: string | null };
const getSessionTenant = vi.fn<() => Promise<Sesion | null>>();
vi.mock('./session', () => ({ getSessionTenant: () => getSessionTenant() }));

const veredictoMfa = vi.fn(async (): Promise<string> => 'ok');
vi.mock('./mfa', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  veredictoMfaSuperadmin: () => veredictoMfa(),
}));
const supabaseServer = vi.fn(async (): Promise<unknown> => ({}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: () => supabaseServer() }));
vi.mock('@/lib/seguridad/eventos', () => ({ registrarEventoSeguridad: async () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { sesionSuperadmin, rechazoMfaSuperadminApi } = await import('./api-superadmin');

const SUPER: Sesion = { userId: 'u-1', tenantId: null, rol: 'superadmin', nombre: 'Javier' };

describe('sesionSuperadmin (puerta compartida de /api/admin/*)', () => {
  beforeEach(() => {
    getSessionTenant.mockReset();
    veredictoMfa.mockReset();
    veredictoMfa.mockResolvedValue('ok');
    vi.unstubAllEnvs();
  });

  it('sin sesión: 401', async () => {
    getSessionTenant.mockResolvedValue(null);
    const r = await sesionSuperadmin();
    expect(r.sesion).toBeNull();
    expect(r.error?.status).toBe(401);
  });

  it('otro rol: 403', async () => {
    getSessionTenant.mockResolvedValue({ userId: 'u-2', tenantId: 't-1', rol: 'flota_admin', nombre: 'Ana' });
    const r = await sesionSuperadmin();
    expect(r.sesion).toBeNull();
    expect(r.error?.status).toBe(403);
  });

  it('superadmin, palanca APAGADA: entra sin preguntar por el factor', async () => {
    getSessionTenant.mockResolvedValue(SUPER);
    veredictoMfa.mockResolvedValue('inscribir');
    const r = await sesionSuperadmin();
    expect(r.error).toBeNull();
    expect(r.sesion).toEqual(SUPER);
    expect(veredictoMfa).not.toHaveBeenCalled();
  });

  it.each(['inscribir', 'retar', 'no_verificable'])(
    'superadmin, palanca puesta, veredicto %s: 403 — la cookie phishada sin factor NO entra',
    async (veredicto) => {
      vi.stubEnv('LIKIDA_SUPERADMIN_MFA', 'obligatorio');
      getSessionTenant.mockResolvedValue(SUPER);
      veredictoMfa.mockResolvedValue(veredicto);
      const r = await sesionSuperadmin();
      expect(r.sesion).toBeNull();
      expect(r.error?.status).toBe(403);
    });

  it('superadmin, palanca puesta, veredicto ok: entra', async () => {
    vi.stubEnv('LIKIDA_SUPERADMIN_MFA', 'obligatorio');
    getSessionTenant.mockResolvedValue(SUPER);
    veredictoMfa.mockResolvedValue('ok');
    const r = await sesionSuperadmin();
    expect(r.error).toBeNull();
    expect(r.sesion).toEqual(SUPER);
  });
});

// F51/F52/F55/F82/F83/F99/F117: el chat, su historial, los archivos y el alta conversada leen la sesión directo y no pedían el factor a
// dueño ni contador, aunque el panel sí.
describe('rechazoMfaSuperadminApi: también dueño y contador', () => {
  const auth = (totp: unknown[]) => ({ auth: { mfa: {
    listFactors: async () => ({ data: { totp }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', currentAuthenticationMethods: [] }, error: null }),
  } } });
  const factor = { id: 'f1', status: 'verified', created_at: '2026-01-01T00:00:00Z' };
  const deFlota = (rol: string, factorInscrito?: boolean) => ({ userId: 'u-9', tenantId: 't-1', rol, nombre: null, operadorId: null, avatarUrl: null, factorInscrito });

  beforeEach(() => { vi.unstubAllEnvs(); supabaseServer.mockReset(); });

  it.each(['flota_admin', 'contador'])('%s con factor y sin el código: 403 JSON con código y dónde verificar', async (rol) => {
    supabaseServer.mockResolvedValue(auth([factor]));
    const r = await rechazoMfaSuperadminApi(deFlota(rol, true));
    expect(r?.status).toBe(403);
    expect(await r!.json()).toMatchObject({ codigo: 'segundo_factor_requerido', verificar: '/dashboard/mi-perfil?exige=retar', error: expect.stringMatching(/segundo factor/) });
  });

  it('con la palanca «obligatorio», también a quien no lo ha inscrito', async () => {
    vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio');
    supabaseServer.mockResolvedValue(auth([]));
    expect(await (await rechazoMfaSuperadminApi(deFlota('contador', false)))!.json()).toMatchObject({ verificar: '/dashboard/mi-perfil?exige=inscribir' });
  });

  it('sin palanca y sin factor, o con un rol no alcanzado: pasa y no se consulta a Auth', async () => {
    expect(await rechazoMfaSuperadminApi(deFlota('flota_admin', false))).toBeNull();
    expect(await rechazoMfaSuperadminApi(deFlota('encargado', true))).toBeNull();
    expect(supabaseServer).not.toHaveBeenCalled();
  });

  it('Auth caído con factor inscrito: cierra', async () => {
    supabaseServer.mockRejectedValue(new Error('caído'));
    expect((await rechazoMfaSuperadminApi(deFlota('flota_admin', true)))?.status).toBe(403);
  });
});
