import { beforeEach, describe, expect, it, vi } from 'vitest';

// F4 (escaneo de seguridad, 2-dic-2026): consentir en /mcp/autorizar emite un token MCP de hasta 60 días (8 h de acceso y refresco que rota)
// con el alcance del rol, DINERO incluido para dueño y contador. Es la misma clase de credencial que una llave de API, y la llave de API
// pide el segundo factor reciente (`llave_api`); la pantalla de consentimiento y su server action solo miraban la cookie. Con
// `LIKIDA_TOTP_ESCALONADO=obligatorio` una cookie AAL1 robada se convertía así en acceso persistente al dinero de la flota.
class ErrorDeRedirect extends Error {
  constructor(public destino: string) { super(`REDIRECT:${destino}`); }
}
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new ErrorDeRedirect(d); } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

type Sesion = { userId: string; tenantId: string | null; rol: string; nombre: string | null; operadorId: string | null; avatarUrl: string | null };
const getSessionTenant = vi.fn(async (): Promise<Sesion | null> => null);
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: () => getSessionTenant(), SIN_ROL: 'sin_rol' }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilRestringido: async () => false }));

const emitirCodigo = vi.fn(async (..._a: unknown[]) => ({ ok: true as const, codigo: 'cod-emitido' }));
vi.mock('@/lib/mcp/oauth', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  leerCliente: async () => ({ ok: true, cliente: { clientId: 'c1', nombre: 'Claude', redirectUris: ['https://claude.ai/api/mcp/callback'], estado: 'aprobado' } }),
  emitirCodigo: (...a: unknown[]) => emitirCodigo(...a),
}));
const anotarBitacora = vi.fn(async (..._a: unknown[]) => {});
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: (...a: unknown[]) => anotarBitacora(...a) }));
vi.mock('@/lib/env', async (orig) => ({ ...(await orig<Record<string, unknown>>()), appUrl: () => 'https://app.likida.ai' }));
const supabaseServer = vi.fn();
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: () => supabaseServer() }));
vi.mock('@/lib/seguridad/eventos', () => ({ registrarEventoSeguridad: async () => {} }));

const { default: Pagina } = await import('./page');

const haceSeg = (ms: number) => Math.floor((Date.now() - ms) / 1000);
const factorDeHaceUnMes = { id: 'f1', status: 'verified', created_at: new Date(Date.now() - 30 * 86_400_000).toISOString() };
// Cuenta las consultas al segundo factor (factores y AAL). `supabaseServer` NO sirve para contarlas: el traductor de la propia página
// (`getT`) también lo abre para leer el idioma preferido.
const consultasAuth = vi.fn();
function clienteAuth(factores: unknown[], nivel: 'aal1' | 'aal2', metodos: Array<{ method: string; timestamp: number }>) {
  return { auth: {
    getUser: async () => ({ data: { user: null } }),
    mfa: {
      listFactors: async () => { consultasAuth('factores'); return { data: { totp: factores }, error: null }; },
      getAuthenticatorAssuranceLevel: async () => { consultasAuth('aal'); return { data: { currentLevel: nivel, currentAuthenticationMethods: metodos }, error: null }; },
    },
  } };
}
const entroConElCorreo = { method: 'otp', timestamp: haceSeg(3 * 3_600_000) };
/** Entró con el enlace del correo hace 3 h y NO ha tecleado el código (AAL1): la cookie robada. */
const sbAal1 = clienteAuth([factorDeHaceUnMes], 'aal1', [entroConElCorreo]);
/** La misma sesión con el código tecleado hace 5 minutos. */
const sbAal2 = clienteAuth([factorDeHaceUnMes], 'aal2', [entroConElCorreo, { method: 'totp', timestamp: haceSeg(5 * 60_000) }]);
/** El atacante inscribió SU factor hace 4 minutos, dentro de la sesión robada, y tecleó su código hace 3: AAL2 fresco (F23). */
const sbFactorDelLadron = clienteAuth(
  [{ id: 'del-ladron', status: 'verified', created_at: new Date(Date.now() - 4 * 60_000).toISOString() }], 'aal2',
  [entroConElCorreo, { method: 'totp', timestamp: haceSeg(3 * 60_000) }],
);

const REDIRECT_URI = 'https://claude.ai/api/mcp/callback';
const CHALLENGE = 'a'.repeat(43);
const parametros = { client_id: 'c1', redirect_uri: REDIRECT_URI, response_type: 'code', state: 's1', code_challenge: CHALLENGE, code_challenge_method: 'S256' };
const dueno: Sesion = { userId: 'u1', tenantId: 'tenant-1', rol: 'flota_admin', nombre: 'Ana', operadorId: null, avatarUrl: null };

type Pantalla = (p: { searchParams: Promise<Record<string, string>> }) => Promise<unknown>;
const abrirPantalla = () => (Pagina as unknown as Pantalla)({ searchParams: Promise.resolve(parametros) });

/** El `action` del <form> de consentimiento dentro del árbol que devuelve la página (el server action, que es una función normal aquí). */
function accionDelForm(nodo: unknown): ((f: FormData) => Promise<void>) | null {
  if (Array.isArray(nodo)) {
    for (const n of nodo) { const r = accionDelForm(n); if (r) return r; }
    return null;
  }
  if (nodo && typeof nodo === 'object' && 'props' in nodo) {
    const el = nodo as { type?: unknown; props: { children?: unknown; action?: unknown } };
    if (el.type === 'form' && typeof el.props.action === 'function') return el.props.action as (f: FormData) => Promise<void>;
    return accionDelForm(el.props.children);
  }
  return null;
}

function formulario(decision: string, extra: Record<string, string> = {}): FormData {
  const fd = new FormData();
  fd.set('decision', decision);
  fd.set('client_id', 'c1');
  fd.set('redirect_uri', REDIRECT_URI);
  fd.set('state', 's1');
  fd.set('code_challenge', CHALLENGE);
  // El dueño ve dinero: la confirmación reforzada exige teclear el dominio de destino.
  fd.set('confirmacion', 'claude.ai');
  for (const [k, v] of Object.entries(extra)) fd.set(k, v);
  return fd;
}

async function destinoDeRedirect(f: () => Promise<unknown>): Promise<string> {
  try { await f(); } catch (e) {
    if (e instanceof ErrorDeRedirect) return e.destino;
    throw e;
  }
  throw new Error('se esperaba un redirect');
}

beforeEach(() => {
  vi.unstubAllEnvs();
  getSessionTenant.mockReset();
  getSessionTenant.mockResolvedValue(dueno);
  emitirCodigo.mockClear();
  anotarBitacora.mockClear();
  supabaseServer.mockReset();
  consultasAuth.mockClear();
});

function conPalanca() { vi.stubEnv('LIKIDA_TOTP_ESCALONADO', 'obligatorio'); }

describe('/mcp/autorizar: la pantalla con el segundo factor escalonado encendido (F4)', () => {
  it('cookie de dueño sin el código (AAL1): NO ofrece el consentimiento y dice qué falta', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    const el = await abrirPantalla();
    const texto = JSON.stringify(el);
    expect(texto).toContain('Conectar un asistente externo (MCP) con tu cuenta exige tu segundo factor');
    expect(texto).toContain('Escribe el código de tu app');
    // Sin formulario, sin botones, sin los datos del flujo en hidden inputs.
    expect(accionDelForm(el)).toBeNull();
    expect(texto).not.toContain('"name":"decision"');
    expect(texto).not.toContain('"name":"code_challenge"');
  });

  it('lo mismo con un contador', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    getSessionTenant.mockResolvedValue({ ...dueno, rol: 'contador' });
    expect(accionDelForm(await abrirPantalla())).toBeNull();
  });

  it('el camino legítimo: con el código tecleado hace 5 minutos y el factor inscrito antes de la sesión, ofrece el consentimiento', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal2);
    const el = await abrirPantalla();
    expect(typeof accionDelForm(el)).toBe('function');
    expect(JSON.stringify(el)).toContain('"name":"decision"');
  });

  it('F23 en esta pantalla: un factor inscrito DENTRO de la sesión (el ladrón de la cookie) tampoco abre el consentimiento, ni con AAL2 fresco', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbFactorDelLadron);
    const el = await abrirPantalla();
    expect(accionDelForm(el)).toBeNull();
    expect(JSON.stringify(el)).toContain('inscribió durante esta misma sesión');
  });

  it('si Supabase Auth no contesta, falla CERRADO: no ofrece el consentimiento', async () => {
    conPalanca();
    supabaseServer.mockRejectedValue(new Error('auth caído'));
    const el = await abrirPantalla();
    expect(accionDelForm(el)).toBeNull();
    expect(JSON.stringify(el)).toContain('No pude comprobarlo ahora');
  });

  it('el encargado no está alcanzado por el escalonado: sigue viendo el consentimiento y no se consulta a Auth', async () => {
    conPalanca();
    supabaseServer.mockResolvedValue(sbAal1);
    getSessionTenant.mockResolvedValue({ ...dueno, rol: 'encargado' });
    expect(typeof accionDelForm(await abrirPantalla())).toBe('function');
    expect(consultasAuth).not.toHaveBeenCalled();
  });
});

describe('/mcp/autorizar: el server action con el segundo factor escalonado encendido (F4)', () => {
  it('EL ATAQUE: un POST a mano al server action con la cookie AAL1 NO emite el código ni deja bitácora', async () => {
    // El server action sale del árbol de la página con la sesión buena (palanca apagada) y se invoca después con la palanca encendida:
    // es el POST que arma el atacante sin pasar por la pantalla.
    supabaseServer.mockResolvedValue(sbAal2);
    const autorizar = accionDelForm(await abrirPantalla())!;
    supabaseServer.mockResolvedValue(sbAal1);
    conPalanca();
    const destino = await destinoDeRedirect(() => autorizar(formulario('autorizar')));
    expect(destino.startsWith('/mcp/autorizar?')).toBe(true);
    // Vuelve a la pantalla (que explica qué falta), conservando el flujo; no al cliente OAuth y sin código.
    const q = new URL(destino, 'https://x.invalid').searchParams;
    expect(q.get('client_id')).toBe('c1');
    expect(q.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(q.get('code')).toBeNull();
    expect(emitirCodigo).not.toHaveBeenCalled();
    expect(anotarBitacora).not.toHaveBeenCalled();
  });

  it('el mismo POST con el código tecleado hace 5 minutos SÍ emite el código, anota la bitácora y vuelve al cliente', async () => {
    supabaseServer.mockResolvedValue(sbAal2);
    const autorizar = accionDelForm(await abrirPantalla())!;
    conPalanca();
    const destino = await destinoDeRedirect(() => autorizar(formulario('autorizar')));
    const u = new URL(destino);
    expect(`${u.origin}${u.pathname}`).toBe(REDIRECT_URI);
    expect(u.searchParams.get('code')).toBe('cod-emitido');
    expect(u.searchParams.get('state')).toBe('s1');
    expect(emitirCodigo).toHaveBeenCalledTimes(1);
    expect(emitirCodigo).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', tenantId: 'tenant-1', rol: 'flota_admin' }));
    expect(anotarBitacora).toHaveBeenCalledTimes(1);
  });

  it('negarse no cuesta nada: «No autorizar» vuelve al cliente con access_denied aun sin el segundo factor', async () => {
    supabaseServer.mockResolvedValue(sbAal2);
    const autorizar = accionDelForm(await abrirPantalla())!;
    supabaseServer.mockResolvedValue(sbAal1);
    conPalanca();
    const destino = await destinoDeRedirect(() => autorizar(formulario('denegar')));
    expect(new URL(destino).searchParams.get('error')).toBe('access_denied');
    expect(emitirCodigo).not.toHaveBeenCalled();
  });

  it('un factor inscrito dentro de la sesión (la cookie robada) tampoco emite el código por el POST a mano', async () => {
    supabaseServer.mockResolvedValue(sbAal2);
    const autorizar = accionDelForm(await abrirPantalla())!;
    conPalanca();
    supabaseServer.mockResolvedValue(sbFactorDelLadron);
    const destino = await destinoDeRedirect(() => autorizar(formulario('autorizar')));
    expect(destino.startsWith('/mcp/autorizar?')).toBe(true);
    expect(emitirCodigo).not.toHaveBeenCalled();
  });
});

// F40 (escaneo 24-dic-2026): antes, sin la palanca, a quien ya había inscrito su factor no se le pedía nunca. Ahora se le pide; a quien no lo
// tiene no se le cambia nada.
describe('sin la palanca: el consentimiento respeta el factor que la persona ya inscribió', () => {
  const sbSinFactor = clienteAuth([], 'aal1', [entroConElCorreo]);

  it('sin factor inscrito todo sigue igual: ve el consentimiento y el server action emite el código', async () => {
    supabaseServer.mockResolvedValue(sbSinFactor);
    const autorizar = accionDelForm(await abrirPantalla())!;
    const destino = await destinoDeRedirect(() => autorizar(formulario('autorizar')));
    expect(new URL(destino).searchParams.get('code')).toBe('cod-emitido');
    expect(emitirCodigo).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, 'recomendado'])('con factor inscrito y sin el código (palanca: %s): ni la pantalla ni el POST a mano', async (valor) => {
    if (valor) vi.stubEnv('LIKIDA_TOTP_ESCALONADO', valor);
    supabaseServer.mockResolvedValue(sbAal1);
    expect(accionDelForm(await abrirPantalla())).toBeNull();
    supabaseServer.mockResolvedValue(sbAal2);
    const autorizar = accionDelForm(await abrirPantalla())!;
    supabaseServer.mockResolvedValue(sbAal1);
    const destino = await destinoDeRedirect(() => autorizar(formulario('autorizar')));
    expect(destino.startsWith('/mcp/autorizar?')).toBe(true);
    expect(emitirCodigo).not.toHaveBeenCalled();
  });
});
