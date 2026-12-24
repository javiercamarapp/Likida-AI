// ═══════════════════════════════════════════════════════════════════════════
// COBERTURA (ronda 16): tenant-api.ts estaba a 28% — el resolver del ?tenant=
// de las APIs (la puerta que evita escribir en la flota equivocada).
// ═══════════════════════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';

const respuestas = new Map<string, { data: unknown; error: { message: string } | null }>();

function builder(tabla: string) {
  const b: Record<string, unknown> = {};
  const self = () => b;
  for (const m of ['select', 'eq']) b[m] = self;
  b.maybeSingle = async () => respuestas.get(tabla) ?? { data: null, error: null };
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (t: string) => builder(t) }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
type Sesion = { tenantId: string | null; rol: string; userId: string; factorInscrito?: boolean; nombre: string | null };
const getSessionTenant = vi.fn(async (): Promise<Sesion> => ({
  tenantId: 't-sesion', rol: 'superadmin', userId: 'u-1', nombre: 'Javier',
}));
vi.mock('./session', () => ({ getSessionTenant }));
vi.mock('./tenant-demo', () => ({ tenantDemo: () => 't-demo' }));
const leerSeleccionFlota = vi.fn(async (): Promise<string | null> => null);
vi.mock('./admin-context', () => ({ leerSeleccionFlota: () => leerSeleccionFlota() }));

// AUDITORÍA 25, SEGURIDAD (ALTO, línea 166, REINCIDENTE): el mismo veredicto
// de SEG-3 que gatea /admin — `mfaSuperadminObligatorio` se deja REAL para
// que la palanca de env sea la que se prueba, igual que en guard.test.ts.
const veredictoMfa = vi.fn(async (): Promise<string> => 'ok');
vi.mock('./mfa', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  veredictoMfaSuperadmin: () => veredictoMfa(),
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({}) }));

const registrarExporteDinero = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/lib/seguridad/registro_acceso', async (original) => ({ ...(await original<Record<string, unknown>>()), registrarExporteDinero: (...a: unknown[]) => registrarExporteDinero(...a), registrarMfaFallido: vi.fn() }));

const { resolverTenantApi, resolverTenantPedido } = await import('./tenant-api');

beforeEach(() => {
  respuestas.clear();
  getSessionTenant.mockClear();
  veredictoMfa.mockClear();
  leerSeleccionFlota.mockReset();
  leerSeleccionFlota.mockResolvedValue(null);
  veredictoMfa.mockResolvedValue('ok');
  vi.unstubAllEnvs();
});

describe('resolverTenantApi — registra quién descarga dinero (CT-SEG-11)', () => {
  it('una descarga autorizada se anota con url, flota, rol y usuario', async () => {
    registrarExporteDinero.mockClear();
    const r = await resolverTenantApi('https://x/api/export/poliza?formato=sap_b1');
    expect(r.ok).toBe(true);
    expect(registrarExporteDinero).toHaveBeenCalledWith({ url: 'https://x/api/export/poliza?formato=sap_b1', tenantId: 't-sesion', rol: 'superadmin', userId: 'u-1' });
  });
  it('F47: el verbo de la petición viaja a la huella (para no anotar como exporte una escritura); sin verbo, el mismo objeto de siempre', async () => {
    registrarExporteDinero.mockClear();
    await resolverTenantApi('https://x/api/v1/liquidaciones?limite=5', 'GET');
    expect(registrarExporteDinero).toHaveBeenCalledWith({ url: 'https://x/api/v1/liquidaciones?limite=5', tenantId: 't-sesion', rol: 'superadmin', userId: 'u-1', metodo: 'GET' });
    registrarExporteDinero.mockClear();
    await resolverTenantApi('https://x/api/v1/liquidaciones-externas', 'POST');
    expect(registrarExporteDinero).toHaveBeenCalledWith(expect.objectContaining({ metodo: 'POST' }));
  });
  it('una puerta que NIEGA no anota el exporte (no hubo descarga autorizada)', async () => {
    registrarExporteDinero.mockClear();
    getSessionTenant.mockResolvedValueOnce(null as never);
    const r = await resolverTenantApi('https://x/api/export/poliza');
    expect(r.ok).toBe(false);
    expect(registrarExporteDinero).not.toHaveBeenCalled();
  });
});

describe('resolverTenantApi — la puerta del ?tenant= de las APIs', () => {
  it('sin ?tenant= usa el tenant de la sesión', async () => {
    const r = await resolverTenantApi('https://x/api?otro=1');
    expect(r).toEqual({ ok: true, tenantId: 't-sesion', rol: 'superadmin' });
  });

  it('superadmin con ?tenant= válido resuelve al pedido', async () => {
    respuestas.set('tenant', { data: { id: 't-otra' }, error: null });
    const r = await resolverTenantApi('https://x/api?tenant=t-otra');
    expect(r.ok && r.tenantId).toBe('t-otra');
  });

  it('?tenant= que no existe cae silencioso a la sesión (un enlace viejo no debe fallar)', async () => {
    respuestas.set('tenant', { data: null, error: null });
    const r = await resolverTenantApi('https://x/api?tenant=no-existe');
    expect(r.ok && r.tenantId).toBe('t-sesion');
  });

  it('AUDITORÍA 13: bache de red (error) NO cae a la sesión — falla con 503', async () => {
    respuestas.set('tenant', { data: null, error: { message: 'fetch failed' } });
    const r = await resolverTenantApi('https://x/api?tenant=t-otra');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(503);
  });

  it('sin sesión → 401', async () => {
    getSessionTenant.mockResolvedValueOnce(null as unknown as Sesion);
    const r = await resolverTenantApi('https://x/api');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(401);
  });

  it('resolverTenantPedido: sin pedido devuelve la sesión tal cual', async () => {
    expect(await resolverTenantPedido({ from: () => builder('tenant') } as never, 't-sesion', undefined)).toBe('t-sesion');
  });
});

describe('resolverTenantApi — A37-S24-03: la flota elegida por cookie manda sobre la demo', () => {
  const superSinFlota = (): Sesion => ({ tenantId: null, rol: 'superadmin', userId: 'u-1', nombre: 'Javier' });

  it('superadmin sin tenant propio y SIN ?tenant= usa la flota de la cookie, no la demo', async () => {
    getSessionTenant.mockResolvedValueOnce(superSinFlota());
    leerSeleccionFlota.mockResolvedValue('t-elegida');
    const r = await resolverTenantApi('https://x/api/export/poliza');
    expect(r).toEqual({ ok: true, tenantId: 't-elegida', rol: 'superadmin' });
  });

  it('sin cookie sigue cayendo a la demo (comportamiento previo)', async () => {
    getSessionTenant.mockResolvedValueOnce(superSinFlota());
    const r = await resolverTenantApi('https://x/api/export/poliza');
    expect(r.ok && r.tenantId).toBe('t-demo');
  });

  it('un ?tenant= válido sigue mandando sobre la cookie', async () => {
    getSessionTenant.mockResolvedValueOnce(superSinFlota());
    leerSeleccionFlota.mockResolvedValue('t-elegida');
    respuestas.set('tenant', { data: { id: 't-otra' }, error: null });
    const r = await resolverTenantApi('https://x/api?tenant=t-otra');
    expect(r.ok && r.tenantId).toBe('t-otra');
  });

  it('si la cookie no se puede leer (fuera de petición) cae a la demo en vez de lanzar', async () => {
    getSessionTenant.mockResolvedValueOnce(superSinFlota());
    leerSeleccionFlota.mockRejectedValue(new Error('cookies() fuera de petición'));
    const r = await resolverTenantApi('https://x/api/export/poliza');
    expect(r.ok && r.tenantId).toBe('t-demo');
  });

  it('un usuario NO superadmin jamás usa la cookie de selección', async () => {
    getSessionTenant.mockResolvedValueOnce({ tenantId: null, rol: 'contador', userId: 'u-2', factorInscrito: false, nombre: null });
    leerSeleccionFlota.mockResolvedValue('t-elegida');
    const r = await resolverTenantApi('https://x/api/export/poliza');
    expect(r.ok).toBe(false);
    expect(leerSeleccionFlota).not.toHaveBeenCalled();
  });
});

describe('resolverTenantApi — SEG-3 también gatea /api (auditoría 25, línea 166)', () => {
  it('palanca APAGADA: entra igual que siempre y ni se pregunta por el factor', async () => {
    veredictoMfa.mockResolvedValue('inscribir');
    const r = await resolverTenantApi('https://x/api?otro=1');
    expect(r).toEqual({ ok: true, tenantId: 't-sesion', rol: 'superadmin' });
    expect(veredictoMfa).not.toHaveBeenCalled();
  });

  it.each(['inscribir', 'retar', 'no_verificable'])(
    'palanca puesta y veredicto %s: 403, sin resolver la flota pedida',
    async (veredicto) => {
      vi.stubEnv('LIKIDA_SUPERADMIN_MFA', 'obligatorio');
      veredictoMfa.mockResolvedValue(veredicto);
      const r = await resolverTenantApi('https://x/api?tenant=t-otra');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.status).toBe(403);
    });

  it('palanca puesta y veredicto ok: resuelve normal', async () => {
    vi.stubEnv('LIKIDA_SUPERADMIN_MFA', 'obligatorio');
    veredictoMfa.mockResolvedValue('ok');
    const r = await resolverTenantApi('https://x/api?otro=1');
    expect(r).toEqual({ ok: true, tenantId: 't-sesion', rol: 'superadmin' });
  });

  it('un rol que NO es superadmin nunca pasa por esta exigencia', async () => {
    vi.stubEnv('LIKIDA_SUPERADMIN_MFA', 'obligatorio');
    getSessionTenant.mockResolvedValueOnce({ tenantId: 't-1', rol: 'flota_admin', userId: 'u-2', factorInscrito: false, nombre: 'Ana' });
    veredictoMfa.mockResolvedValue('inscribir');
    const r = await resolverTenantApi('https://x/api');
    expect(r).toEqual({ ok: true, tenantId: 't-1', rol: 'flota_admin' });
    expect(veredictoMfa).not.toHaveBeenCalled();
  });
});

describe('resolverTenantApi — el rol nomina (0949) no tiene ninguna API de sesión', () => {
  const URLS = [
    'https://x/api/export/liquidaciones', 'https://x/api/export/liquidaciones-externas?tenant=t-otra', 'https://x/api/export/pdf/abc',
    'https://x/api/export/poliza', 'https://x/api/v1/liquidaciones', 'https://x/api/v1/viajes', 'https://x/api/dashboard/chat',
    'https://x/api/dashboard/conversaciones', 'https://x/api/dashboard/evento',
  ];

  it('responde 403 en TODAS (export, v1 por cookie, dashboard), sin siquiera consultar la flota pedida', async () => {
    getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'nomina', userId: 'u-n', factorInscrito: false, nombre: 'RH' });
    respuestas.set('tenant', { data: { id: 't-otra' }, error: null });
    for (const url of URLS) {
      const r = await resolverTenantApi(url);
      expect(r.ok, url).toBe(false);
      if (!r.ok) expect(r.status, url).toBe(403);
    }
  });

  it('un rol de agente solo pasa a las descargas de SU agente, con la flota de su sesión', async () => {
    getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'finanzas', userId: 'u-f', factorInscrito: false, nombre: 'Peajes' });
    expect(await resolverTenantApi('https://x/api/export/peajes-reclamacion?tenant=t-otra')).toEqual({ ok: true, tenantId: 't-sesion', rol: 'finanzas' });
    for (const url of [...URLS, 'https://x/api/export/carta-porte-docs']) {
      const r = await resolverTenantApi(url);
      expect(r.ok, url).toBe(false);
    }
  });

  it('los demás roles de oficina siguen resolviendo igual', async () => {
    for (const rol of ['flota_admin', 'contador', 'encargado']) {
      getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol, userId: 'u-1', factorInscrito: false, nombre: 'X' });
      const r = await resolverTenantApi('https://x/api/export/liquidaciones');
      expect(r).toEqual({ ok: true, tenantId: 't-sesion', rol });
    }
  });
});

// F9 (CT-SEG-05): TOTP escalonado en exportes de dinero. Apagado por omisión (D8).
describe('resolverTenantApi: segundo factor escalonado en exportes de dinero', () => {
  const sbSinFactor = { auth: { mfa: {
    listFactors: async () => ({ data: { totp: [] }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }),
  } } };
  it('apagado: dueño sin factor descarga como siempre', async () => {
    getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'flota_admin', userId: 'u-1', factorInscrito: false, nombre: 'X' });
    const r = await resolverTenantApi('https://x/api/export/liquidaciones');
    expect(r.ok).toBe(true);
  });
  it('encendido: dueño sin factor recibe 403 en dinero (rótulo de exportes de dinero) y, desde F32, también en lo que no es dinero (jornada)', async () => {
    vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio');
    const srv = await import('@/lib/supabase/server');
    vi.spyOn(srv, 'supabaseServer').mockResolvedValue(sbSinFactor as never);
    try {
      getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'flota_admin', userId: 'u-1', factorInscrito: false, nombre: 'X' });
      const r = await resolverTenantApi('https://x/api/export/liquidaciones');
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.status).toBe(403); expect(r.motivo).toMatch(/exportes de dinero/); }
      // F32: la jornada trae nombres, números de empleado y correos: el panel ya la guardaba tras el segundo factor y esta ruta no.
      const j = await resolverTenantApi('https://x/api/export/jornada');
      expect(j.ok).toBe(false);
      if (!j.ok) { expect(j.status).toBe(403); expect(j.motivo).toMatch(/segundo factor/); expect(j.motivo).not.toMatch(/exportes de dinero/); }
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });
});

// R7-A2: el PDF de liquidación y las tarifas de convenios también piden el segundo factor (la bitácora conserva su lista).
describe('resolverTenantApi: segundo factor en PDF de liquidación y convenios completos (R7-A2)', () => {
  const sbSinFactor = { auth: { mfa: {
    listFactors: async () => ({ data: { totp: [] }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }),
  } } };
  const PDF = 'https://x/api/export/pdf/11111111-1111-4111-8111-111111111111';
  async function conPalanca<T>(f: () => Promise<T>): Promise<T> {
    vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio');
    const srv = await import('@/lib/supabase/server');
    vi.spyOn(srv, 'supabaseServer').mockResolvedValue(sbSinFactor as never);
    getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'contador', userId: 'u-1', factorInscrito: false, nombre: 'X' });
    try { return await f(); } finally { vi.unstubAllEnvs(); vi.restoreAllMocks(); }
  }
  it.each([PDF, 'https://x/api/export/convenios?tipo=completo'])('encendido y sin factor: 403 en %s', async (u) => {
    const r = await conPalanca(() => resolverTenantApi(u));
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.status).toBe(403); expect(r.motivo).toMatch(/segundo factor/); }
  });
  // F5/F32: antes estas rutas «seguían abiertas» con la palanca encendida; el panel que las enlaza ya exigía el código, ellas no.
  // Siguen sin el rótulo de dinero (no lo son), pero la puerta común pide el mismo paso.
  it.each([
    'https://x/api/export/convenios', 'https://x/api/export/convenios?tipo=instrucciones', 'https://x/api/export/convenios?tipo=texto',
    'https://x/api/export/convenios?tipo=plantilla', 'https://x/api/export/jornada',
  ])('encendido y sin factor: %s ya NO sigue abierta (acceso_api)', async (u) => {
    const r = await conPalanca(() => resolverTenantApi(u));
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.status).toBe(403); expect(r.motivo).toMatch(/segundo factor/); expect(r.motivo).not.toMatch(/exportes de dinero/); }
  });
  it('apagado (por omisión) el PDF se descarga como siempre', async () => {
    getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'contador', userId: 'u-1', factorInscrito: false, nombre: 'X' });
    expect((await resolverTenantApi(PDF)).ok).toBe(true);
  });
});

// F5 / F43 / F47 / F48 / F32 / F38 (escaneo 2-dic-2026): el paso del segundo factor se pedía solo a una lista de rutas de /api/export. Lo demás
// que entra por esta puerta con la COOKIE —/api/v1 (dinero y escrituras), la jornada, el XML timbrado— quedaba con la cookie sola mientras el
// panel exigía el código. Ahora la puerta lo pide a toda petición por cookie de dueño o contador, y solo cambia el rótulo del rechazo.
describe('resolverTenantApi: el segundo factor cubre TODA la puerta por cookie (F5, F43, F47, F48, F32, F38)', () => {
  const haceSeg = (ms: number) => Math.floor((Date.now() - ms) / 1000);
  const sbAal1 = { auth: { mfa: {
    listFactors: async () => ({ data: { totp: [{ id: 'f1', status: 'verified', created_at: new Date(Date.now() - 30 * 86_400_000).toISOString() }] }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', currentAuthenticationMethods: [{ method: 'otp', timestamp: haceSeg(3 * 3_600_000) }] }, error: null }),
  } } };
  const sbAal2Vigente = { auth: { mfa: {
    listFactors: async () => ({ data: { totp: [{ id: 'f1', status: 'verified', created_at: new Date(Date.now() - 30 * 86_400_000).toISOString() }] }, error: null }),
    getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', currentAuthenticationMethods: [
      { method: 'otp', timestamp: haceSeg(3 * 3_600_000) }, { method: 'totp', timestamp: haceSeg(5 * 60_000) },
    ] }, error: null }),
  } } };

  // Una por familia del hallazgo: /api/v1 de dinero (F5/F43/F47/F48), /api/v1 de operación y escrituras, jornada (F32), XML timbrado (F38) y el resto de /api/export.
  const URLS_COOKIE = [
    'https://x/api/v1/viajes?limite=200', 'https://x/api/v1/viajes/v-1/contribucion', 'https://x/api/v1/peajes/exportacion?desglose=d-1',
    'https://x/api/v1/liquidaciones', 'https://x/api/v1/liquidaciones-externas/exportacion', 'https://x/api/v1/liquidaciones-externas/acuses',
    'https://x/api/v1/clientes', 'https://x/api/v1/estadias',
    'https://x/api/export/jornada?desde=2025-01-01&hasta=2025-12-31', 'https://x/api/export/carta-porte-xml?viaje=v-1&timbrado=1',
    'https://x/api/export/carta-porte-xml?viaje=v-1&regenerar=1', 'https://x/api/export/carta-porte-docs', 'https://x/api/export/vigia-faqs',
  ];

  async function conSesion<T>(rol: string, sb: unknown, f: () => Promise<T>, palanca = true): Promise<T> {
    if (palanca) vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio');
    const srv = await import('@/lib/supabase/server');
    const espia = vi.spyOn(srv, 'supabaseServer').mockResolvedValue(sb as never);
    getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol, userId: 'u-1', factorInscrito: false, nombre: 'X' });
    try { return await f(); } finally { vi.unstubAllEnvs(); espia.mockRestore(); vi.restoreAllMocks(); }
  }

  it.each(URLS_COOKIE)('encendido, cookie AAL1 de dueño: 403 en %s', async (u) => {
    const r = await conSesion('flota_admin', sbAal1, () => resolverTenantApi(u));
    expect(r.ok).toBe(false);
    if (!r.ok) { expect(r.status).toBe(403); expect(r.motivo).toMatch(/segundo factor/); }
  });

  it('lo mismo con la cookie de un contador', async () => {
    for (const u of ['https://x/api/v1/liquidaciones', 'https://x/api/v1/viajes']) {
      const r = await conSesion('contador', sbAal1, () => resolverTenantApi(u));
      expect(r.ok, u).toBe(false);
    }
  });

  it('el XML timbrado (F38) se rechaza con el rótulo de dinero; el resto de lo que no es dinero, con el de acceso por API', async () => {
    const t = await conSesion('contador', sbAal1, () => resolverTenantApi('https://x/api/export/carta-porte-xml?viaje=v-1&timbrado=1'));
    expect(!t.ok && t.motivo).toMatch(/exportes de dinero/);
    const v = await conSesion('flota_admin', sbAal1, () => resolverTenantApi('https://x/api/v1/viajes'));
    expect(!v.ok && v.motivo).toMatch(/API del panel o descargar archivos/);
  });

  it.each(URLS_COOKIE)('el camino legítimo: con AAL2 vigente y factor anterior a la sesión, %s abre', async (u) => {
    const r = await conSesion('flota_admin', sbAal2Vigente, () => resolverTenantApi(u));
    expect(r).toEqual({ ok: true, tenantId: 't-sesion', rol: 'flota_admin' });
  });

  it('F23 dentro de la puerta: un factor inscrito DENTRO de la sesión (la cookie robada) no abre ni con AAL2 fresco', async () => {
    const sbLadron = { auth: { mfa: {
      listFactors: async () => ({ data: { totp: [{ id: 'del-ladron', status: 'verified', created_at: new Date(Date.now() - 4 * 60_000).toISOString() }] }, error: null }),
      getAuthenticatorAssuranceLevel: sbAal2Vigente.auth.mfa.getAuthenticatorAssuranceLevel,
    } } };
    const r = await conSesion('flota_admin', sbLadron, () => resolverTenantApi('https://x/api/v1/liquidaciones'));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/inscribió durante esta misma sesión/);
  });

  it('APAGADO (por omisión) todo queda idéntico y ni siquiera se le pregunta a Supabase Auth', async () => {
    const srv = await import('@/lib/supabase/server');
    const espia = vi.spyOn(srv, 'supabaseServer').mockResolvedValue(sbAal1 as never);
    try {
      getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'flota_admin', userId: 'u-1', factorInscrito: false, nombre: 'X' });
      for (const u of URLS_COOKIE) expect(await resolverTenantApi(u), u).toEqual({ ok: true, tenantId: 't-sesion', rol: 'flota_admin' });
      expect(espia).not.toHaveBeenCalled();
    } finally { espia.mockRestore(); vi.restoreAllMocks(); }
  });

  it('encendido, los roles que el escalonado NO alcanza siguen igual y sin consultar a Auth (encargado; superadmin con su propia puerta)', async () => {
    const srv = await import('@/lib/supabase/server');
    vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio');
    const espia = vi.spyOn(srv, 'supabaseServer').mockResolvedValue(sbAal1 as never);
    try {
      getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'encargado', userId: 'u-2', factorInscrito: false, nombre: 'E' });
      expect(await resolverTenantApi('https://x/api/v1/viajes')).toEqual({ ok: true, tenantId: 't-sesion', rol: 'encargado' });
      getSessionTenant.mockResolvedValue({ tenantId: 't-sesion', rol: 'superadmin', userId: 'u-1', nombre: 'Javier' });
      expect((await resolverTenantApi('https://x/api/v1/viajes')).ok).toBe(true);
      expect(espia).not.toHaveBeenCalled();
    } finally { vi.unstubAllEnvs(); espia.mockRestore(); vi.restoreAllMocks(); }
  });
});
