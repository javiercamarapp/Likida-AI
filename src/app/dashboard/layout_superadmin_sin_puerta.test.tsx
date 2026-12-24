import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

// F16 (escaneo de seguridad, 2-dic-2026): el layout de /dashboard leía con el service-role la lista COMPLETA de flotas (id y nombre, hasta 1,000)
// para el pie v2 del superadmin y la mandaba como prop a componentes cliente, o sea, dentro del payload de la página. La puerta del segundo
// factor del superadmin (`exigirMfaSuperadmin`) corre en cada PÁGINA, nunca en el layout, y Mi perfil queda exenta a propósito: una sesión de
// superadmin en AAL1 (un enlace mágico phisheado) pedía /dashboard/mi-perfil y recibía el layout con el nombre y el uuid de cada cliente.
// Ahora el layout calcula el mismo veredicto (`veredictoMfaDeSesion`) ANTES de cualquier lectura privilegiada y, si no es `ok`, no lee ni manda
// ninguna flota. Para quien no es superadmin, o con la política apagada (el veredicto es `ok` sin tocar Supabase), todo queda idéntico.
const redirect = vi.fn((_: string) => { throw new Error('NEXT_REDIRECT'); });
vi.mock('next/navigation', () => ({
  redirect: (a: string) => redirect(a),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/dashboard/mi-perfil',
  useRouter: () => ({ push: () => {} }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({ auth: { signOut: async () => {} } }) }));
const leerSeleccionFlota = vi.fn(async (): Promise<string | null> => 't-1');
vi.mock('@/lib/auth/admin-context', () => ({ leerSeleccionFlota: () => leerSeleccionFlota() }));
vi.mock('@/app/api/dashboard/chat/tope', () => ({ topeDiaUsd: () => 0, gastoChatHoyUsd: async () => 0 }));
vi.mock('./pulso-producto', () => ({ PulsoProducto: () => null }));
vi.mock('./aviso-legal', () => ({ AvisoLegalPendiente: () => null }));
vi.mock('./aviso-plan-en-pausa', () => ({ AvisoPlanEnPausa: () => null }));
vi.mock('./recorridos', () => ({ onboardingDeLaSesion: () => null }));

const getSessionTenant = vi.fn();
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: (...a: unknown[]) => getSessionTenant(...a) }));
const perfilDeTenant = vi.fn(async (_t?: string | null) => null);
const agentesProximamenteDeTenant = vi.fn(async (_t?: string | null) => [] as string[]);
vi.mock('@/lib/auth/perfil_tenant', () => ({
  perfilDeTenant: (t?: string | null) => perfilDeTenant(t),
  agentesProximamenteDeTenant: (t?: string | null) => agentesProximamenteDeTenant(t),
}));
const veredictoMfaDeSesion = vi.fn(async (_s: { rol: string }): Promise<string> => 'ok');
vi.mock('@/lib/auth/superadmin-mfa', () => ({ veredictoMfaDeSesion: (s: { rol: string }) => veredictoMfaDeSesion(s) }));

// Las lecturas al service-role: cuenta cada `from('tenant')`, que es donde viven el nombre y el id de las flotas.
const lecturasATenant: string[] = [];
const tablasLeidas = new Set<string>();
const FLOTAS_EN_BASE = [{ id: 't-1', nombre: 'Flota Uno SA' }, { id: 't-2', nombre: 'Flota Dos SA' }];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      tablasLeidas.add(tabla);
      if (tabla === 'tenant') lecturasATenant.push(tabla);
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'eq', 'order']) b[m] = () => b;
      b.limit = async () => ({ data: FLOTAS_EN_BASE, error: null });
      b.maybeSingle = async () => ({ data: { nombre: 'Flota Uno SA' }, error: null });
      return b;
    },
  }),
}));

// El marco se sustituye por un espía de props: lo que el layout le pasa es justo lo que viaja al navegador.
let propsDelChrome: Record<string, unknown> = {};
vi.mock('./marco/marco-dashboard', () => ({
  default: (p: Record<string, unknown> & { children?: React.ReactNode }) => { propsDelChrome = p; return <div data-ui="v2">{p.children}</div>; },
}));

const { default: DashboardLayout } = await import('./layout');
const pintar = async () => renderToStaticMarkup(await DashboardLayout({ children: <p>pagina</p> }));

const superadmin = { userId: 'u-sa', tenantId: null, rol: 'superadmin', nombre: 'Javier', operadorId: null, avatarUrl: null };
const dueno = { userId: 'u1', factorInscrito: false, tenantId: 't-1', rol: 'flota_admin', nombre: 'Ana', operadorId: null, avatarUrl: null };

beforeEach(() => {
  vi.clearAllMocks();
  lecturasATenant.length = 0;
  tablasLeidas.clear();
  propsDelChrome = {};
  leerSeleccionFlota.mockResolvedValue('t-1');
  veredictoMfaDeSesion.mockResolvedValue('ok');
  getSessionTenant.mockResolvedValue(superadmin);
});

describe('DashboardLayout: superadmin sin pasar la puerta del segundo factor (F16)', () => {
  it.each(['retar', 'inscribir', 'no_verificable', 'factor_no_autorizado'])(
    'con el veredicto «%s» no lee ninguna flota ni manda nombres ni uuids al navegador',
    async (veredicto) => {
      veredictoMfaDeSesion.mockResolvedValue(veredicto);
      const html = await pintar();
      // Ninguna lectura al service-role sobre `tenant`: ni la lista completa ni el nombre de la flota elegida.
      expect(lecturasATenant).toHaveLength(0);
      // Lo que el layout le entrega al chrome (cliente) no trae lista ni nombre de organización.
      expect(propsDelChrome.flotas ?? null).toBeNull();
      expect(propsDelChrome.organizacion ?? null).toBeNull();
      const todo = JSON.stringify({ ...propsDelChrome, children: undefined }) + html;
      for (const filtrado of ['Flota Uno SA', 'Flota Dos SA', '"t-1"', '"t-2"']) expect(todo).not.toContain(filtrado);
      // La pantalla sigue pintando (Mi perfil está exenta a propósito: ahí se inscribe o se teclea el código).
      expect(html).toContain('<p>pagina</p>');
      expect(html).toContain('data-ui="v2"');
    },
  );

  it('tampoco consulta la flota elegida por cookie ni el perfil de ninguna flota', async () => {
    veredictoMfaDeSesion.mockResolvedValue('retar');
    await pintar();
    expect(leerSeleccionFlota).not.toHaveBeenCalled();
    expect(perfilDeTenant).toHaveBeenCalledWith(null);
    // «Próximamente» (1038) se lee con la MISMA flota de menú: sin puerta, ninguna.
    expect(agentesProximamenteDeTenant).toHaveBeenCalledWith(null);
  });

  it('si el veredicto no se puede calcular (Auth caído, cookies que lanzan), falla CERRADO: sin flotas, y la pantalla (Mi perfil) sigue pintando', async () => {
    veredictoMfaDeSesion.mockRejectedValue(new Error('supabaseUrl is required'));
    const html = await pintar();
    expect(lecturasATenant).toHaveLength(0);
    expect(propsDelChrome.flotas ?? null).toBeNull();
    expect(propsDelChrome.organizacion ?? null).toBeNull();
    expect(html).toContain('<p>pagina</p>');
  });

  it('el veredicto se calcula con la sesión real, antes de cualquier lectura', async () => {
    veredictoMfaDeSesion.mockResolvedValue('retar');
    await pintar();
    expect(veredictoMfaDeSesion).toHaveBeenCalledTimes(1);
    expect(veredictoMfaDeSesion).toHaveBeenCalledWith(expect.objectContaining({ rol: 'superadmin' }));
  });
});

describe('DashboardLayout: el superadmin que SÍ pasó la puerta, el dueño y la política apagada quedan idénticos', () => {
  it('superadmin con el veredicto «ok»: recibe la lista de flotas y el nombre de la elegida, como siempre', async () => {
    await pintar();
    expect(propsDelChrome.flotas).toEqual(FLOTAS_EN_BASE);
    expect(propsDelChrome.organizacion).toEqual({ id: 't-1', nombre: 'Flota Uno SA' });
    expect(lecturasATenant.length).toBeGreaterThanOrEqual(2);
    expect(leerSeleccionFlota).toHaveBeenCalled();
    expect(perfilDeTenant).toHaveBeenCalledWith('t-1');
    expect(agentesProximamenteDeTenant).toHaveBeenCalledWith('t-1');
  });

  it('el dueño de una flota nunca recibe la lista, solo el nombre de la suya, y no paga ni un veredicto del superadmin', async () => {
    getSessionTenant.mockResolvedValue(dueno);
    await pintar();
    expect(propsDelChrome.flotas).toBeUndefined();
    expect(propsDelChrome.organizacion).toEqual({ id: 't-1', nombre: 'Flota Uno SA' });
    expect(veredictoMfaDeSesion).not.toHaveBeenCalled();
  });

  it('un veredicto distinto de «ok» NO afecta al dueño (la puerta solo aplica al superadmin)', async () => {
    getSessionTenant.mockResolvedValue(dueno);
    // Aunque el veredicto fuera «retar», el layout solo corta la sesión de superadmin.
    veredictoMfaDeSesion.mockResolvedValue('retar');
    await pintar();
    expect(propsDelChrome.organizacion).toEqual({ id: 't-1', nombre: 'Flota Uno SA' });
  });

  // F127: Mi perfil está exenta para que tecleen su código, y el layout le mandaba los avisos de la flota a esa misma sesión.
  it('dueño o contador con factor inscrito y sin el código: el marco se pinta con su flota, pero sin avisos', async () => {
    getSessionTenant.mockResolvedValue(dueno);
    await pintar();
    expect([...tablasLeidas].filter((t) => t !== 'tenant').length, 'sin factor, los avisos se leen como siempre').toBeGreaterThan(0);
    for (const rol of ['flota_admin', 'contador']) {
      tablasLeidas.clear();
      getSessionTenant.mockResolvedValue({ ...dueno, rol, factorInscrito: true });
      const html = await pintar();
      expect([...tablasLeidas]).toEqual(['tenant']);
      expect(propsDelChrome.campana).toEqual({ n: null, href: null, items: [] });
      expect(propsDelChrome.organizacion).toEqual({ id: 't-1', nombre: 'Flota Uno SA' });
      expect(html).toContain('<p>pagina</p>');
    }
  });

  it('sin sesión rebota a /login, igual que antes (y no se calcula ningún veredicto)', async () => {
    getSessionTenant.mockResolvedValue(null);
    await expect(pintar()).rejects.toThrow('NEXT_REDIRECT');
    expect(redirect).toHaveBeenCalledWith('/login?next=%2Fdashboard');
    expect(veredictoMfaDeSesion).not.toHaveBeenCalled();
  });
});
