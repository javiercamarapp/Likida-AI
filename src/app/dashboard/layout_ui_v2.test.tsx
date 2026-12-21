import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// La puerta del panel monta UN solo marco (el del prototipo, 21-dic-2026) para toda flota: `tenant_ui` (v1/v2) ya no decide el dibujo.
// Lo único falso es la sesión y la base.

const redirect = vi.fn((_: string) => { throw new Error('NEXT_REDIRECT'); });
vi.mock('next/navigation', () => ({
  redirect: (a: string) => redirect(a),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/dashboard',
  useRouter: () => ({ push: () => {} }),
}));
let galletas: Record<string, string> = {};
vi.mock('next/headers', () => ({ cookies: async () => ({ get: (n: string) => (n in galletas ? { value: galletas[n] } : undefined) }) }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({ auth: { signOut: async () => {} } }) }));
vi.mock('@/lib/auth/admin-context', () => ({ leerSeleccionFlota: async () => null }));
vi.mock('@/app/api/dashboard/chat/tope', () => ({ topeDiaUsd: () => 0, gastoChatHoyUsd: async () => 0 }));
vi.mock('./pulso-producto', () => ({ PulsoProducto: () => null }));
vi.mock('./aviso-legal', () => ({ AvisoLegalPendiente: () => null }));
vi.mock('./aviso-plan-en-pausa', () => ({ AvisoPlanEnPausa: () => null }));

const getSessionTenant = vi.fn();
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: (...a: unknown[]) => getSessionTenant(...a) }));
const perfilDeTenant = vi.fn();
const agentesProximamenteDeTenant = vi.fn();
vi.mock('@/lib/auth/perfil_tenant', () => ({
  perfilDeTenant: (...a: unknown[]) => perfilDeTenant(...a),
  agentesProximamenteDeTenant: (...a: unknown[]) => agentesProximamenteDeTenant(...a),
}));
const versionUi = vi.fn();
vi.mock('@/lib/auth/version_ui', () => ({ versionUi: (...a: unknown[]) => versionUi(...a) }));

const { default: DashboardLayout } = await import('./layout');

const pintar = async () => renderToStaticMarkup(await DashboardLayout({ children: <p>pagina</p> }));

beforeEach(() => {
  vi.clearAllMocks();
  galletas = {};
  getSessionTenant.mockResolvedValue({ userId: 'u1', tenantId: 't1', rol: 'flota_admin', nombre: 'Ana', operadorId: null, avatarUrl: null });
  perfilDeTenant.mockResolvedValue('cinco_agentes');
  agentesProximamenteDeTenant.mockResolvedValue([]);
});

describe('DashboardLayout: un solo marco', () => {
  it('pinta el marco del prototipo con el contenido, sin el marco viejo y sin preguntar la versión de interfaz', async () => {
    const html = await pintar();
    expect(html).toContain('sk-app');
    expect(html).toContain('<p>pagina</p>');
    expect(html).not.toContain('sb-aside');
    expect(html).not.toContain('rv-riel');
    expect(versionUi).not.toHaveBeenCalled();
  });

  it('el perfil y los «Próximamente» se piden para la flota de la sesión', async () => {
    await pintar();
    expect(perfilDeTenant).toHaveBeenCalledWith('t1');
    expect(agentesProximamenteDeTenant).toHaveBeenCalledWith('t1');
  });

  it('las pantallas que aún usan piezas ui-v2 van dentro de [data-ui="v2"]; el Inicio (/dashboard) ya no', async () => {
    const html = await pintar();
    // usePathname = /dashboard en esta prueba: la página va fuera de la envoltura legada.
    expect(html).not.toMatch(/data-ui="v2"[^>]*>\s*<p>pagina<\/p>/);
  });

  it('sin sesión rebota a /login (como siempre)', async () => {
    getSessionTenant.mockResolvedValue(null);
    await expect(pintar()).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenCalledWith('/login?next=%2Fdashboard');
  });

  it('la cookie de Puesta en marcha nunca se pinta tal cual (solo «listos/total» pasa el filtro)', async () => {
    galletas = { likida_pem_t1: '<script>x</script>' };
    expect(await pintar()).not.toContain('<script>x');
  });
});
