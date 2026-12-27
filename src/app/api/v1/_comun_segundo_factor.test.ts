import { beforeEach, describe, expect, it, vi } from 'vitest';

// F5 / F43 / F47 / F48 (escaneo de seguridad, 2-dic-2026): con `LIKIDA_TOTP_ESCALONADO=obligatorio` el panel exige el segundo factor
// a dueño y contador, pero /api/v1 por COOKIE se lo saltaba: una cookie AAL1 robada leía márgenes, liquidaciones y exportaciones, y
// escribía viajes, sin el código. El paso vive ahora en la puerta común por cookie (`resolverTenantApi`), que es la REAL en este
// archivo: así se prueba el camino completo `abrir()` → puerta → respuesta, y que la LLAVE de API (el TMS de la flota piloto empuja y
// jala con Bearer) no pasa nunca por ahí. Sin la palanca se le pide solo a quien ya inscribió su factor (F40).
const resolverLlave = vi.fn();
vi.mock('@/lib/auth/llave-api', async (orig) => ({ ...(await orig<Record<string, unknown>>()), resolverLlave: (...a: unknown[]) => resolverLlave(...a) }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ apiDenegadaPorPerfil: async () => false, MOTIVO_PERFIL_API: 'plan' }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) }));
type Sesion = { tenantId: string | null; rol: string; userId: string; nombre: string | null; factorInscrito?: boolean };
const getSessionTenant = vi.fn(async (): Promise<Sesion> => ({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1', nombre: 'Dueña' }));
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: () => getSessionTenant() }));
vi.mock('@/lib/auth/tenant-demo', () => ({ tenantDemo: () => 't-demo' }));
vi.mock('@/lib/auth/admin-context', () => ({ leerSeleccionFlota: async () => null }));
const supabaseServer = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: () => supabaseServer() }));
// El rechazo deja huella `step_up_rechazado` (best-effort); aquí solo se necesita que no toque una base.
vi.mock('@/lib/seguridad/eventos', () => ({ registrarEventoSeguridad: async () => {} }));
// `exporteExigeStepUp` se deja REAL (es lo que escoge el rótulo del rechazo); lo que escribe en la bitácora, no (y el exporte de dinero es un espía).
const registrarExporteDinero = vi.fn(async (_a: Record<string, unknown>) => {});
vi.mock('@/lib/seguridad/registro_acceso', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  registrarExporteDinero: (a: Record<string, unknown>) => registrarExporteDinero(a),
  registrarMfaFallido: async () => {}, registrarLlaveInvalida: async () => {}, registrarApiNegada: async () => {},
}));

const { reiniciarLimites } = await import('@/lib/ratelimit');
const { abrir } = await import('./_comun');

const haceSeg = (ms: number) => Math.floor((Date.now() - ms) / 1000);
const factorDeHaceUnMes = { id: 'f1', status: 'verified', created_at: new Date(Date.now() - 30 * 86_400_000).toISOString() };
/** Sesión que entró con el enlace del correo hace 3 h y NO ha tecleado el código (AAL1). */
const sbAal1 = {
  auth: { mfa: {
    listFactors: async () => ({ data: { totp: [factorDeHaceUnMes] }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', currentAuthenticationMethods: [{ method: 'otp', timestamp: haceSeg(3 * 3_600_000) }] }, error: null }),
  } },
};
/** La misma sesión, con el código tecleado hace 5 minutos (AAL2 vigente). */
const sbAal2 = {
  auth: { mfa: {
    listFactors: async () => ({ data: { totp: [factorDeHaceUnMes] }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', currentAuthenticationMethods: [
      { method: 'otp', timestamp: haceSeg(3 * 3_600_000) }, { method: 'totp', timestamp: haceSeg(5 * 60_000) },
    ] }, error: null }),
  } },
};

let n = 0;
/** Una petición del panel (cookie; `same-origin` como la manda el navegador desde nuestra pantalla). */
const delPanel = (ruta: string, metodo = 'GET') =>
  new Request(`https://app.likida.ai${ruta}`, { method: metodo, headers: { 'x-forwarded-for': `10.88.${++n}.1`, 'sec-fetch-site': 'same-origin' } });
/** Una petición del TMS: llave Bearer, sin cookie ni cabeceras de navegador. */
const delTms = (ruta: string, metodo = 'POST') =>
  new Request(`https://app.likida.ai${ruta}`, { method: metodo, headers: { 'x-forwarded-for': `10.99.${++n}.1`, authorization: 'Bearer lk_live_tms' } });

function conPalanca() { vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio'); }

beforeEach(() => {
  reiniciarLimites();
  vi.unstubAllEnvs();
  resolverLlave.mockReset();
  supabaseServer.mockReset();
  registrarExporteDinero.mockClear();
  getSessionTenant.mockClear();
  getSessionTenant.mockResolvedValue({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1', nombre: 'Dueña' });
});

describe('/api/v1 por COOKIE con el segundo factor escalonado encendido (F5, F43, F47, F48)', () => {
  // Una por familia del hallazgo: lecturas de dinero (F5/F47), lecturas de operación (F43/F48) y una escritura.
  it.each([
    ['GET', '/api/v1/liquidaciones', 'dinero'],
    ['GET', '/api/v1/liquidaciones-externas/exportacion', 'dinero'],
    ['GET', '/api/v1/liquidaciones-externas/acuses', 'dinero'],
    ['GET', '/api/v1/viajes', 'operacion'],
    ['GET', '/api/v1/clientes', 'dinero'],
    ['GET', '/api/v1/estadias', 'dinero'],
    ['GET', '/api/v1/peajes/exportacion', 'dinero'],
    ['POST', '/api/v1/viajes', 'operacion'],
  ] as const)('cookie de dueño sin el código (AAL1): %s %s → 403 sin_permiso y NO entrega nada', async (metodo, ruta, area) => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    const r = await abrir(delPanel(ruta, metodo), area);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.respuesta.status).toBe(403);
    const cuerpo = await r.respuesta.json();
    expect(cuerpo.error.codigo).toBe('sin_permiso');
    expect(cuerpo.error.mensaje).toMatch(/segundo factor/);
  });

  it('lo mismo con la cookie de un contador (el otro rol que el escalonado alcanza)', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    getSessionTenant.mockResolvedValue({ tenantId: 't-1', rol: 'contador', userId: 'u-3', nombre: 'Contadora' });
    const r = await abrir(delPanel('/api/v1/liquidaciones'), 'dinero');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.respuesta.status).toBe(403);
  });

  it('el camino legítimo: con el código tecleado hace 5 minutos y el factor inscrito antes de la sesión, abre', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal2);
    for (const [metodo, ruta, area] of [['GET', '/api/v1/viajes', 'operacion'], ['GET', '/api/v1/liquidaciones', 'dinero'], ['POST', '/api/v1/viajes', 'operacion']] as const) {
      const r = await abrir(delPanel(ruta, metodo), area);
      expect(r.ok, `${metodo} ${ruta}`).toBe(true);
      if (r.ok) expect(r).toMatchObject({ tenantId: 't-1', rol: 'flota_admin' });
    }
  });

  it('F23 en esta puerta: el ladrón de la cookie que inscribe SU factor dentro de la sesión no abre /api/v1 ni con AAL2 fresco', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue({
      auth: { mfa: {
        listFactors: async () => ({ data: { totp: [{ id: 'del-ladron', status: 'verified', created_at: new Date(Date.now() - 4 * 60_000).toISOString() }] }, error: null }),
        getAuthenticatorAssuranceLevel: sbAal2.auth.mfa.getAuthenticatorAssuranceLevel,
      } },
    });
    const r = await abrir(delPanel('/api/v1/liquidaciones'), 'dinero');
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.respuesta.status).toBe(403);
    expect((await r.respuesta.json()).error.mensaje).toMatch(/inscribió durante esta misma sesión/);
  });

  it('si Supabase Auth no contesta, la puerta falla CERRADA (403), no abre', async () => {
    conPalanca();
    supabaseServer.mockRejectedValue(new Error('auth caído'));
    const r = await abrir(delPanel('/api/v1/viajes'), 'operacion');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.respuesta.status).toBe(403);
  });

  it('el encargado no está alcanzado por el escalonado: sigue igual y ni se le pregunta a Auth', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    getSessionTenant.mockResolvedValue({ tenantId: 't-1', rol: 'encargado', userId: 'u-2', nombre: 'Encargado' });
    const r = await abrir(delPanel('/api/v1/viajes'), 'operacion');
    expect(r.ok).toBe(true);
    expect(supabaseServer).not.toHaveBeenCalled();
  });
});

describe('la huella de «quién leyó dinero» por /api/v1 con la cookie (F47)', () => {
  it('la lectura de dinero por cookie llega a la bitácora con su verbo: GET (la escritura a la misma ruta lleva POST y no se anota como exporte)', async () => {
    supabaseServer.mockResolvedValue(sbAal2);
    expect((await abrir(delPanel('/api/v1/liquidaciones-externas', 'GET'), 'dinero')).ok).toBe(true);
    expect(registrarExporteDinero).toHaveBeenLastCalledWith(expect.objectContaining({
      url: 'https://app.likida.ai/api/v1/liquidaciones-externas', tenantId: 't-1', rol: 'flota_admin', userId: 'u-1', metodo: 'GET',
    }));
    registrarExporteDinero.mockClear();
    expect((await abrir(delPanel('/api/v1/liquidaciones-externas', 'POST'), 'administracion')).ok).toBe(true);
    expect(registrarExporteDinero).toHaveBeenLastCalledWith(expect.objectContaining({ metodo: 'POST' }));
  });

  it('la llave de API no deja esta huella (nunca pasa por la puerta de cookie): el pull del cron no cambia', async () => {
    conPalanca();
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'dinero', llaveId: 'k-din' });
    expect((await abrir(delTms('/api/v1/liquidaciones', 'GET'), 'dinero')).ok).toBe(true);
    expect(registrarExporteDinero).not.toHaveBeenCalled();
  });
});

describe('LA LLAVE DE API NO CAMBIA (el TMS de la flota piloto empuja y jala con Bearer)', () => {
  it('con la palanca ENCENDIDA, la llave de administración abre el POST de desgloses sin sesión ni consulta a Auth', async () => {
    conPalanca();
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'administracion', llaveId: 'k-adm' });
    const r = await abrir(delTms('/api/v1/liquidaciones-externas/desgloses'), 'administracion');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r).toMatchObject({ tenantId: 't-1', rol: 'llave:administracion', llaveId: 'k-adm' });
    expect(supabaseServer).not.toHaveBeenCalled();
    expect(getSessionTenant).not.toHaveBeenCalled();
  });

  it('con la palanca ENCENDIDA, la llave de solo ingesta sigue abriendo el POST de desgloses', async () => {
    conPalanca();
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'ingesta_liquidaciones', llaveId: 'k-ing' });
    const r = await abrir(delTms('/api/v1/liquidaciones-externas/desgloses'), 'administracion');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rol).toBe('llave:ingesta_liquidaciones');
    expect(supabaseServer).not.toHaveBeenCalled();
  });

  it('con la palanca ENCENDIDA, una llave de dinero lee /api/v1/liquidaciones y una de operación lee /api/v1/viajes (el pull del cron y los tableros)', async () => {
    conPalanca();
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'dinero', llaveId: 'k-din' });
    expect((await abrir(delTms('/api/v1/liquidaciones', 'GET'), 'dinero')).ok).toBe(true);
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'operacion', llaveId: 'k-op' });
    expect((await abrir(delTms('/api/v1/viajes', 'GET'), 'operacion')).ok).toBe(true);
    expect(supabaseServer).not.toHaveBeenCalled();
  });

  it('la llave manda sobre la cookie: un navegador con sesión de dueño SIN el código que además manda una llave se evalúa como llave', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'operacion', llaveId: 'k-op' });
    const peticion = new Request('https://app.likida.ai/api/v1/viajes', { headers: { 'x-forwarded-for': `10.77.${++n}.1`, authorization: 'Bearer lk_live_x' } });
    const r = await abrir(peticion, 'operacion');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.rol).toBe('llave:operacion');
    expect(getSessionTenant).not.toHaveBeenCalled();
  });

  it('una llave sigue topada por su área: la de operación no abre dinero (eso no lo toca el segundo factor)', async () => {
    conPalanca();
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'operacion', llaveId: 'k-op' });
    const r = await abrir(delTms('/api/v1/liquidaciones', 'GET'), 'dinero');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.respuesta.status).toBe(403);
  });
});

// F40 (escaneo 24-dic-2026): estas dos pruebas afirmaban que, sin la palanca, a quien ya tiene factor no se le pide. Ese era el hallazgo.
describe('sin la palanca «obligatorio»: se respeta el factor que la persona ya inscribió', () => {
  const casos = [
    ['GET', '/api/v1/viajes', 'operacion'], ['GET', '/api/v1/liquidaciones', 'dinero'], ['GET', '/api/v1/liquidaciones-externas/exportacion', 'dinero'],
    ['GET', '/api/v1/clientes', 'dinero'], ['POST', '/api/v1/viajes', 'operacion'],
  ] as const;

  it('a quien NO tiene factor no se le cambia nada, y ni se consulta a Supabase Auth', async () => {
    getSessionTenant.mockResolvedValue({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1', nombre: 'Dueña', factorInscrito: false });
    for (const [metodo, ruta, area] of casos) {
      expect((await abrir(delPanel(ruta, metodo), area)).ok, `${metodo} ${ruta}`).toBe(true);
    }
    expect(supabaseServer).not.toHaveBeenCalled();
  });

  it.each([undefined, 'recomendado'])('con factor inscrito (palanca: %s): sin el código 403 con motivo y dónde verificar; con el código abre', async (valor) => {
    if (valor) vi.stubEnv('LIKIDA_TOTP_ESCALONADO', valor);
    getSessionTenant.mockResolvedValue({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-1', nombre: 'Dueña', factorInscrito: true });
    for (const [metodo, ruta, area] of casos) {
      supabaseServer.mockResolvedValue(sbAal1);
      const r = await abrir(delPanel(ruta, metodo), area);
      expect(r.ok, `${metodo} ${ruta}`).toBe(false);
      if (r.ok) continue;
      expect(r.respuesta.status).toBe(403);
      expect((await r.respuesta.json()).error).toMatchObject({
        codigo: 'sin_permiso', motivo: 'segundo_factor_requerido', verificar: expect.stringMatching(/^\/dashboard\/mi-perfil/),
      });
      supabaseServer.mockResolvedValue(sbAal2);
      expect((await abrir(delPanel(ruta, metodo), area)).ok, `${metodo} ${ruta}`).toBe(true);
    }
  });

  it('la llave de API se comporta igual apagada que encendida', async () => {
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't-1', area: 'administracion', llaveId: 'k-adm' });
    const r = await abrir(delTms('/api/v1/liquidaciones-externas/desgloses'), 'administracion');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r).toMatchObject({ tenantId: 't-1', rol: 'llave:administracion', llaveId: 'k-adm' });
  });
});

// F139: el «ver como» de solo lectura también vale para la API por cookie.
describe('/api/v1 por cookie de superadmin con «ver como» de solo lectura', () => {
  const soporte = { tenantId: 't-1', rol: 'superadmin', userId: 'u-s', nombre: 'Soporte' };

  it('lee, pero no escribe, en la flota de un cliente; en la demo escribe', async () => {
    vi.stubEnv('LIKIDA_VER_COMO_SOLO_LECTURA', 'activo');
    getSessionTenant.mockResolvedValue(soporte);
    expect((await abrir(delPanel('/api/v1/viajes'), 'operacion')).ok).toBe(true);
    const r = await abrir(delPanel('/api/v1/viajes', 'POST'), 'operacion');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.respuesta.status).toBe(403);
      expect((await r.respuesta.json()).error.mensaje).toMatch(/solo lectura/);
    }
    getSessionTenant.mockResolvedValue({ ...soporte, tenantId: 't-demo' });
    expect((await abrir(delPanel('/api/v1/viajes', 'POST'), 'operacion')).ok).toBe(true);
  });

  it('sin la palanca el soporte sigue escribiendo', async () => {
    getSessionTenant.mockResolvedValue(soporte);
    expect((await abrir(delPanel('/api/v1/viajes', 'POST'), 'operacion')).ok).toBe(true);
  });
});
