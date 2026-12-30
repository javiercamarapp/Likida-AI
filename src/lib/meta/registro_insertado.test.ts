import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOGO_PLANTILLAS, cuerpoCreacionMeta } from './plantillas_catalogo';

const repo = vi.hoisted(() => ({
  lineas: [] as Array<Record<string, unknown>>,
  abrirToken: vi.fn(() => 'token-guardado-de-la-linea'),
  altaLinea: vi.fn(), renovarTokenLinea: vi.fn(), cambiarEstadoLinea: vi.fn(), hacerLineaPrincipal: vi.fn(), invalidarCacheLineas: vi.fn(),
}));
const registro = vi.hoisted(() => ({ warn: vi.fn(), error: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: registro }));
vi.mock('./linea_repo', () => ({
  ...repo,
  lineaPorPhoneNumberId: async (id: string) => repo.lineas.find((l) => l.phoneNumberId === id) ?? null,
  lineasDeTenant: async (t: string) => repo.lineas.filter((l) => l.tenantId === t),
}));
import { activarLinea, conectarNumero, pinDeNumero, prepararLinea, volverANumeroDeLikida } from './registro_insertado';
import { META_APP_ID } from './registro_insertado_publico';

const SECRETO = 'secreto-de-la-app-no-se-imprime';
const TOKEN = 'token-del-cliente-no-se-imprime';
const CODE = 'codigo-de-un-solo-uso';
const linea = (x: Record<string, unknown> = {}) => ({
  id: 'L1', tenantId: 'T1', phoneNumberId: '111111111', wabaId: '99999999', estado: 'pendiente', principal: false, verificadaEn: null, ...x,
}) as never;
const plantilla = (p: (typeof CATALOGO_PLANTILLAS)[number], status = 'APPROVED') => ({ ...(cuerpoCreacionMeta(p, { headerHandle: 'h' }) as object), status });

type Mundo = { plantillas: unknown[]; app?: string; numeros?: Array<Record<string, unknown>>; tel?: Record<string, unknown>; registrar?: { status: number; body: unknown }; suscribir?: unknown };
/** Un Meta de mentira que recuerda lo que se le pidió. */
function meta(m: Mundo) {
  const pedidos: Array<{ ruta: string; metodo: string; cuerpo: string }> = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    const ruta = url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '');
    const metodo = init?.method ?? 'GET';
    pedidos.push({ ruta, metodo, cuerpo: typeof init?.body === 'string' ? init.body : '' });
    const j = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (ruta.startsWith('oauth/access_token')) return j({ access_token: TOKEN });
    if (ruta.startsWith('debug_token')) return j({ data: { app_id: m.app ?? META_APP_ID, is_valid: true, granular_scopes: [{ scope: 'whatsapp_business_management', target_ids: ['99999999'] }] } });
    if (ruta.includes('/phone_numbers')) return j({ data: m.numeros ?? [{ id: '111111111', display_phone_number: '+52 999 000 0000', verified_name: 'Flota' }] });
    if (ruta.endsWith('/subscribed_apps')) return j(m.suscribir ?? { success: true });
    if (ruta.endsWith('/register')) return j(m.registrar?.body ?? { success: true }, m.registrar?.status ?? 200);
    if (ruta.includes('/message_templates')) {
      if (metodo === 'GET') return j({ data: m.plantillas });
      m.plantillas.push({ ...JSON.parse(init!.body as string), status: 'PENDING' });
      return j({ id: '1' });
    }
    if (ruta.includes('/uploads')) return j({ id: 'upload:1' });
    if (ruta.startsWith('upload:')) return j({ h: 'manija' });
    return j(m.tel ?? { is_on_biz_app: false, platform_type: 'NOT_APPLICABLE' });
  });
  return { f, pedidos };
}

beforeEach(() => {
  vi.stubEnv('WHATSAPP_APP_SECRET', SECRETO);
  vi.stubEnv('LIKIDA_COFRE_LLAVE', 'x'.repeat(40));
  vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '777777777');
  vi.stubEnv('WHATSAPP_ACCESS_TOKEN', '');
  repo.lineas = [];
  repo.altaLinea.mockImplementation(async (a: Record<string, unknown>) => { repo.lineas.push(linea({ ...a })); });
  repo.renovarTokenLinea.mockResolvedValue(true);
  repo.cambiarEstadoLinea.mockResolvedValue(true);
  repo.hacerLineaPrincipal.mockResolvedValue(true);
});
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); });

describe('conectarNumero', () => {
  it('guarda la línea, suscribe, registra con PIN y crea las 49 plantillas en la cuenta del cliente', async () => {
    const m = meta({ plantillas: [] });
    const r = await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: '111111111' }, m.f);
    expect(r).toMatchObject({ ok: true, plantillas: { total: CATALOGO_PLANTILLAS.length, enRevision: CATALOGO_PLANTILLAS.length, faltan: 0 } });
    expect(repo.altaLinea).toHaveBeenCalledWith(expect.objectContaining({ tenantId: 'T1', phoneNumberId: '111111111', wabaId: '99999999', token: TOKEN }));
    const reg = m.pedidos.find((p) => p.ruta.endsWith('/register'));
    expect(JSON.parse(reg!.cuerpo)).toEqual({ messaging_product: 'whatsapp', pin: pinDeNumero('111111111') });
    expect(repo.cambiarEstadoLinea).not.toHaveBeenCalled(); // conectar no la pone en uso
  });

  it('ni el secreto, ni el código, ni el token salen en un registro o en el resultado, aunque Meta falle', async () => {
    const f = vi.fn(async (u: string) => new Response(JSON.stringify({ error: { code: 100, message: `${u} ${TOKEN}` } }), { status: 400 }));
    const r = await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: null }, f);
    expect(r).toEqual({ ok: false, codigo: 'codigo_invalido' });
    const dicho = JSON.stringify([r, registro.warn.mock.calls, registro.error.mock.calls]);
    for (const s of [SECRETO, CODE, TOKEN]) expect(dicho).not.toContain(s);
    expect(registro.warn).toHaveBeenCalled();
  });

  it('un número que el permiso no incluye no se conecta', async () => {
    const m = meta({ plantillas: [] });
    expect(await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: '222222222' }, m.f)).toEqual({ ok: false, codigo: 'elige_numero' });
    expect(repo.altaLinea).not.toHaveBeenCalled();
  });

  it('un token emitido para otra app se rechaza', async () => {
    const m = meta({ plantillas: [], app: '1' });
    expect(await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: '111111111' }, m.f)).toEqual({ ok: false, codigo: 'permiso_incompleto' });
  });

  it('sin pista del navegador: con un número sigue; con dos pide elegir', async () => {
    expect((await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: null }, meta({ plantillas: [] }).f)).ok).toBe(true);
    const dos = meta({ plantillas: [], numeros: [{ id: '111111111' }, { id: '222222222' }] });
    expect(await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: null }, dos.f)).toEqual({ ok: false, codigo: 'elige_numero' });
  });

  it('el número de otra flota y el de Likida no se pueden tomar', async () => {
    repo.lineas = [linea({ tenantId: 'T2' })];
    expect(await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: '111111111' }, meta({ plantillas: [] }).f)).toEqual({ ok: false, codigo: 'numero_de_otra_flota' });
    const propio = meta({ plantillas: [], numeros: [{ id: '777777777' }] });
    expect(await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: '777777777' }, propio.f)).toEqual({ ok: false, codigo: 'numero_de_likida' });
    expect(repo.renovarTokenLinea).not.toHaveBeenCalled();
  });

  it('reconectar un número propio renueva el permiso, no da de alta otra línea', async () => {
    repo.lineas = [linea({ estado: 'token_vencido' })];
    expect((await conectarNumero({ tenantId: 'T1', code: CODE, phoneNumberId: '111111111' }, meta({ plantillas: [] }).f)).ok).toBe(true);
    expect(repo.renovarTokenLinea).toHaveBeenCalledTimes(1);
    expect(repo.altaLinea).not.toHaveBeenCalled();
  });
});

describe('prepararLinea', () => {
  it('si el número sigue en la app del teléfono no se registra otra vez', async () => {
    const m = meta({ plantillas: CATALOGO_PLANTILLAS.map((p) => plantilla(p)), tel: { is_on_biz_app: true, platform_type: 'CLOUD_API' } });
    expect(await prepararLinea(linea(), m.f)).toMatchObject({ ok: true, plantillas: { listas: CATALOGO_PLANTILLAS.length } });
    expect(m.pedidos.some((p) => p.ruta.endsWith('/register') || p.ruta.includes('smb_app_data'))).toBe(false);
    expect(m.pedidos.some((p) => p.ruta.includes('message_templates') && p.metodo === 'POST')).toBe(false);
  });
  it('solo crea las que faltan', async () => {
    const m = meta({ plantillas: CATALOGO_PLANTILLAS.slice(2).map((p) => plantilla(p)) });
    await prepararLinea(linea(), m.f);
    expect(m.pedidos.filter((p) => p.ruta.includes('message_templates') && p.metodo === 'POST')).toHaveLength(2);
  });
  it('dice cuál paso falló: webhook, dos pasos u otro rechazo', async () => {
    expect(await prepararLinea(linea(), meta({ plantillas: [], suscribir: { success: false } }).f)).toMatchObject({ codigo: 'webhook' });
    expect(await prepararLinea(linea(), meta({ plantillas: [], registrar: { status: 400, body: { error: { code: 133005 } } } }).f)).toMatchObject({ codigo: 'doble_verificacion' });
    expect(await prepararLinea(linea(), meta({ plantillas: [], registrar: { status: 400, body: { error: { code: 1 } } } }).f)).toMatchObject({ codigo: 'registro' });
  });
  it('sin red no lanza', async () => {
    expect(await prepararLinea(linea(), async () => { throw new Error('caída'); })).toMatchObject({ ok: false, codigo: 'meta_no_responde' });
  });
});

describe('activarLinea', () => {
  const todas = (s?: string) => CATALOGO_PLANTILLAS.map((p) => plantilla(p, s));
  it('con plantillas en revisión no se activa', async () => {
    repo.lineas = [linea()];
    expect(await activarLinea('T1', 'L1', meta({ plantillas: [...todas().slice(1), plantilla(CATALOGO_PLANTILLAS[0], 'PENDING')] }).f)).toMatchObject({ codigo: 'plantillas_en_revision' });
    expect(repo.cambiarEstadoLinea).not.toHaveBeenCalled();
  });
  it('la primera queda principal; con otra principal en uso no le quita el lugar', async () => {
    repo.lineas = [linea()];
    expect((await activarLinea('T1', 'L1', meta({ plantillas: todas() }).f)).ok).toBe(true);
    expect(repo.hacerLineaPrincipal).toHaveBeenCalledWith('L1');
    repo.hacerLineaPrincipal.mockClear();
    repo.lineas = [linea(), linea({ id: 'L2', estado: 'activa', principal: true })];
    expect((await activarLinea('T1', 'L1', meta({ plantillas: todas() }).f)).ok).toBe(true);
    expect(repo.hacerLineaPrincipal).not.toHaveBeenCalled();
  });
  it('si no pudo quedar principal vuelve a pendiente, no se queda a medias', async () => {
    repo.lineas = [linea()];
    repo.hacerLineaPrincipal.mockResolvedValue(false);
    expect(await activarLinea('T1', 'L1', meta({ plantillas: todas() }).f)).toMatchObject({ codigo: 'guardar' });
    expect(repo.cambiarEstadoLinea).toHaveBeenLastCalledWith('L1', 'pendiente', null, ['activa']);
  });
  it('la línea de otra flota no existe para ésta', async () => {
    repo.lineas = [linea({ tenantId: 'T2' })];
    expect(await activarLinea('T1', 'L1', meta({ plantillas: todas() }).f)).toEqual({ ok: false, codigo: 'no_encontrada' });
    expect(await volverANumeroDeLikida('T1', 'L1')).toBe(false);
    expect(repo.cambiarEstadoLinea).not.toHaveBeenCalled();
  });
});
