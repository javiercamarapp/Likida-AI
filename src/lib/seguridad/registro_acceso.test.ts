import { beforeEach, describe, expect, it, vi } from 'vitest';

const registrar = vi.fn(async (_ev: Record<string, unknown>) => {});
vi.mock('./eventos', () => ({ registrarEventoSeguridad: (ev: Record<string, unknown>) => registrar(ev) }));
let cabeceras: Headers | Error = new Headers({ 'x-real-ip': '203.0.113.5', 'user-agent': 'curl/8' });
vi.mock('next/headers', () => ({ headers: async () => { if (cabeceras instanceof Error) throw cabeceras; return cabeceras; } }));

const after = vi.fn();
vi.mock('next/server', () => ({ after: (p: unknown) => after(p) }));

const SAL = 'sal-de-prueba-0123456789';
const mod = await import('./registro_acceso');

beforeEach(() => {
  registrar.mockClear();
  cabeceras = new Headers({ 'x-real-ip': '203.0.113.5', 'user-agent': 'curl/8' });
  process.env.SEGURIDAD_SAL_RED = SAL;
});

describe('esExporteDeDinero', () => {
  it('reconoce los exportes de dinero y no los demás', () => {
    for (const p of ['/api/export/liquidaciones', '/api/export/poliza', '/api/export/facturas-proveedor', '/api/export/liquidaciones-externas', '/api/export/decisiones-diferencias',
      '/api/export/bitacora-conciliada', '/api/export/peajes-reclamacion', '/api/export/liquidaciones/'])
      expect(mod.esExporteDeDinero(p), p).toBe(true);
    for (const p of ['/api/export/jornada', '/api/export/vigia-faqs', '/api/v1/viajes', '/api/export/liquidacionesX/x']) expect(mod.esExporteDeDinero(p), p).toBe(false);
  });

  // F47 (escaneo 2-dic-2026): el dinero que se lee por /api/v1 con la COOKIE es el mismo de /api/export y no dejaba huella. Son las rutas
  // de /api/v1 con área `dinero` (una prueba aparte lee las rutas y falla si una nueva no está aquí).
  it('F47: reconoce las lecturas de dinero de /api/v1 y no las demás rutas de v1', () => {
    const viaje = '11111111-2222-4333-8444-555555555555';
    for (const p of ['/api/v1/liquidaciones', '/api/v1/liquidaciones-externas', '/api/v1/liquidaciones-externas/exportacion', '/api/v1/liquidaciones-externas/acuses',
      '/api/v1/peajes/exportacion', '/api/v1/peajes/desgloses', '/api/v1/clientes', '/api/v1/estadias', `/api/v1/viajes/${viaje}/contribucion`, '/api/v1/liquidaciones/'])
      expect(mod.esExporteDeDinero(p), p).toBe(true);
    for (const p of ['/api/v1/viajes', `/api/v1/viajes/${viaje}`, `/api/v1/viajes/${viaje}/citas`, '/api/v1/liquidaciones-externas/acuses/confirmar',
      '/api/v1/liquidaciones-externas/desgloses', '/api/v1/liquidaciones-externas/contactos', `/api/v1/peajes/desgloses/${viaje}/anular`, '/api/v1/unidades',
      '/api/v1/operadores', '/api/v1/openapi', '/api/v1/liquidacionesX', '/api/v1/clientes/x', '/api/v2/liquidaciones'])
      expect(mod.esExporteDeDinero(p), p).toBe(false);
  });
});

// Desde F5/F32/F38 esta lista ya NO decide si se pide el paso (la puerta común lo pide a TODA petición por cookie de dueño o contador:
// ver tenant-api.test.ts); solo decide el rótulo del rechazo: «exporte de dinero» aquí, `acceso_api` para lo demás.
describe('exporteExigeStepUp (rótulo «de dinero» del segundo factor, separado de la bitácora; R7-A2 + F38)', () => {
  it.each([
    'https://x/api/export/liquidaciones', 'https://x/api/export/poliza?formato=sap_b1', 'https://x/api/export/peajes-reclamacion',
    'https://x/api/export/pdf/11111111-1111-4111-8111-111111111111', 'https://x/api/export/convenios?tipo=completo',
    'https://x/api/export/convenios?tipo=%20completo%20',
    // F38: el CFDI timbrado lleva flete, IVA y retención.
    'https://x/api/export/carta-porte-xml?viaje=11111111-1111-4111-8111-111111111111&timbrado=1',
    'https://x/api/export/carta-porte-xml/?timbrado=1',
    // F47: las lecturas de dinero de /api/v1 (cookie) se rotulan igual que sus gemelas de /api/export.
    'https://x/api/v1/liquidaciones?limite=200', 'https://x/api/v1/liquidaciones-externas/exportacion?desde=2026-01-01',
    'https://x/api/v1/peajes/exportacion?desglose=d-1', 'https://x/api/v1/viajes/11111111-1111-4111-8111-111111111111/contribucion',
  ])('de dinero: %s', (u) => expect(mod.exporteExigeStepUp(u)).toBe(true));
  it.each([
    'https://x/api/export/jornada', 'https://x/api/export/vigia-faqs', 'https://x/api/export/carta-porte-xml',
    'https://x/api/export/carta-porte-xml?viaje=1', 'https://x/api/export/carta-porte-xml?viaje=1&regenerar=1',
    'https://x/api/export/carta-porte-xml?timbrado=0', 'https://x/api/export/carta-porte-xml?timbrado=true',
    'https://x/api/export/convenios', 'https://x/api/export/convenios?tipo=instrucciones', 'https://x/api/export/convenios?tipo=texto',
    'https://x/api/export/convenios?tipo=plantilla', 'https://x/api/export/pdf', 'https://x/api/export/pdf/a/b', 'no es una url',
    'https://x/api/v1/viajes?limite=200', 'https://x/api/v1/unidades', 'https://x/api/v1/liquidaciones-externas/acuses/confirmar',
  ])('no es de dinero (la puerta lo pide igual, como acceso_api): %s', (u) => expect(mod.exporteExigeStepUp(u)).toBe(false));
  it('la bitácora NO se amplió: el PDF y los convenios siguen sin registrarse como exporte de dinero', () => {
    expect(mod.esExporteDeDinero('/api/export/pdf/abc')).toBe(false);
    expect(mod.esExporteDeDinero('/api/export/convenios')).toBe(false);
  });
});

describe('registrarExporteDinero', () => {
  it('registra un exporte de dinero con actor, flota, ruta y red; severidad info', async () => {
    await mod.registrarExporteDinero({ url: 'https://app.likida.ai/api/export/poliza?formato=sap_b1&tenant=zzz', tenantId: 't1', rol: 'contador', userId: 'u1' });
    expect(registrar).toHaveBeenCalledTimes(1);
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'export', tipo: 'exporte_dinero', severidad: 'info', tenantId: 't1', actor: 'u1' });
    expect(ev.detalle).toEqual({ ruta: '/api/export/poliza', rol: 'contador' }); // sin query: no se guardan los parámetros pedidos
    expect((ev.red as { ipHash: string }).ipHash).toMatch(/^[0-9a-f]{32}$/);
  });
  it('un exporte que no es de dinero no registra nada', async () => {
    await mod.registrarExporteDinero({ url: 'https://x/api/export/jornada', tenantId: 't1', rol: 'dueno', userId: 'u1' });
    expect(registrar).not.toHaveBeenCalled();
  });
  it('F38: el XML de carta porte TIMBRADO sí deja huella (sin query); el borrador no', async () => {
    await mod.registrarExporteDinero({ url: 'https://app.likida.ai/api/export/carta-porte-xml?viaje=v-1&timbrado=1&tenant=zzz', tenantId: 't1', rol: 'contador', userId: 'u1' });
    expect(registrar).toHaveBeenCalledTimes(1);
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'export', tipo: 'exporte_dinero', severidad: 'info', tenantId: 't1', actor: 'u1' });
    expect(ev.detalle).toEqual({ ruta: '/api/export/carta-porte-xml', rol: 'contador' });
    registrar.mockClear();
    await mod.registrarExporteDinero({ url: 'https://app.likida.ai/api/export/carta-porte-xml?viaje=v-1', tenantId: 't1', rol: 'contador', userId: 'u1' });
    await mod.registrarExporteDinero({ url: 'https://app.likida.ai/api/export/carta-porte-xml?viaje=v-1&regenerar=1', tenantId: 't1', rol: 'contador', userId: 'u1' });
    expect(registrar).not.toHaveBeenCalled();
  });
  it('F47: la lectura de dinero por /api/v1 con la cookie deja la misma huella (sin query); otra ruta de v1 no', async () => {
    await mod.registrarExporteDinero({ url: 'https://app.likida.ai/api/v1/liquidaciones?limite=200&tenant=zzz', tenantId: 't1', rol: 'flota_admin', userId: 'u1' });
    expect(registrar).toHaveBeenCalledTimes(1);
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'export', tipo: 'exporte_dinero', severidad: 'info', tenantId: 't1', actor: 'u1' });
    expect(ev.detalle).toEqual({ ruta: '/api/v1/liquidaciones', rol: 'flota_admin' });
    registrar.mockClear();
    await mod.registrarExporteDinero({ url: 'https://app.likida.ai/api/v1/viajes?limite=200', tenantId: 't1', rol: 'flota_admin', userId: 'u1' });
    expect(registrar).not.toHaveBeenCalled();
  });
  it('F47: una ESCRITURA por cookie a la misma ruta (POST /api/v1/liquidaciones-externas) no es un exporte y no se anota; la lectura sí', async () => {
    const base = { url: 'https://app.likida.ai/api/v1/liquidaciones-externas', tenantId: 't1', rol: 'flota_admin', userId: 'u1' };
    await mod.registrarExporteDinero({ ...base, metodo: 'POST' });
    await mod.registrarExporteDinero({ ...base, metodo: 'delete' });
    expect(registrar).not.toHaveBeenCalled();
    await mod.registrarExporteDinero({ ...base, metodo: 'GET' });
    await mod.registrarExporteDinero({ ...base, metodo: 'head' });
    await mod.registrarExporteDinero(base); // sin verbo (los exportes de /api/export, todos GET): como siempre
    expect(registrar).toHaveBeenCalledTimes(3);
  });
  it('sin cabeceras (fuera de una petición) igual registra, sin red, y no lanza', async () => {
    cabeceras = new Error('fuera de request');
    await expect(mod.registrarExporteDinero({ url: 'https://x/api/export/poliza', tenantId: 't1', rol: 'dueno', userId: 'u1' })).resolves.toBeUndefined();
    expect(registrar.mock.calls[0][0].red).toBeUndefined();
  });
});

describe('registrarLoginFallido', () => {
  it('el actor es una huella de la cuenta, nunca el correo', async () => {
    await mod.registrarLoginFallido({ motivo: 'limite_cuenta', email: 'Juan.Perez@Empresa.com' });
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'auth', tipo: 'login_fallido', severidad: 'media', detalle: { motivo: 'limite_cuenta' } });
    expect(ev.actor).toMatch(/^cuenta:[0-9a-f]{12}$/);
    expect(JSON.stringify(ev)).not.toMatch(/juan|perez|empresa/i);
    expect((ev.red as { ua: string }).ua).toBe('curl/8');
  });
  it('sin correo no hay actor', async () => {
    await mod.registrarLoginFallido({ motivo: 'enlace_caducado' });
    expect(registrar.mock.calls[0][0].actor).toBeNull();
  });
});

describe('registrarLlaveInvalida', () => {
  it('toma la red de la petición y registra la ruta sin query ni la llave', async () => {
    const req = new Request('https://app.likida.ai/api/v1/viajes?x=1', { headers: { 'x-real-ip': '198.51.100.9', 'user-agent': 'tms/1', authorization: 'Bearer lk_secreta' } });
    await mod.registrarLlaveInvalida(req, 'Llave inválida');
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'api_v1', tipo: 'llave_invalida', severidad: 'media', detalle: { ruta: '/api/v1/viajes', motivo: 'Llave inválida' } });
    expect((ev.red as { ua: string }).ua).toBe('tms/1');
    expect(JSON.stringify(ev)).not.toContain('lk_secreta');
  });
});

describe('registrarApiNegada', () => {
  it('severidad info, con flota, ruta y causa', async () => {
    await mod.registrarApiNegada({ tenantId: 't1', pathname: '/api/v1/viajes', causa: 'perfil' });
    expect(registrar.mock.calls[0][0]).toMatchObject({ origen: 'api_v1', tipo: 'api_negada', severidad: 'info', tenantId: 't1', detalle: { ruta: '/api/v1/viajes', causa: 'perfil' } });
  });
});

describe('registrarCambioRol', () => {
  it('subir a dueño es severidad ALTA (escalada de privilegio); lo demás, media', async () => {
    await mod.registrarCambioRol({ tenantId: 't1', actorId: 'u1', usuarioId: 'u2', de: 'contador', a: 'flota_admin' });
    await mod.registrarCambioRol({ tenantId: 't1', actorId: 'u1', usuarioId: 'u2', de: 'flota_admin', a: 'contador' });
    expect(registrar.mock.calls[0][0]).toMatchObject({ origen: 'auth', tipo: 'cambio_rol', severidad: 'alta', actor: 'u1', detalle: { usuario: 'u2', de: 'contador', a: 'flota_admin' } });
    expect(registrar.mock.calls[1][0]).toMatchObject({ severidad: 'media' });
  });
});

describe('after() de Next', () => {
  it('ata el registro a after() para que no se congele tras la respuesta', async () => {
    after.mockClear();
    await mod.registrarLoginFallido({ motivo: 'x' });
    expect(after).toHaveBeenCalledTimes(1);
    expect(after.mock.calls[0][0]).toBeInstanceOf(Promise);
  });
  it('fuera de una petición after() lanza y el registro sigue sin error', async () => {
    after.mockImplementationOnce(() => { throw new Error('fuera de request'); });
    await expect(mod.registrarLoginFallido({ motivo: 'x' })).resolves.toBeUndefined();
    expect(registrar).toHaveBeenCalled();
  });
});

describe('nunca lanza', () => {
  it('si registrar revienta, el vigilado sigue', async () => {
    registrar.mockRejectedValueOnce(new Error('boom'));
    await expect(mod.registrarLoginFallido({ motivo: 'x' })).resolves.toBeUndefined();
  });
});

describe('CT-SEG-11 F2: rate limit, firma de correo, página negada y segundo factor', () => {
  it('registrarRateLimit guarda solo la categoría de la llave (info, origen ratelimit)', async () => {
    await mod.registrarRateLimit('lead');
    expect(registrar.mock.calls[0][0]).toMatchObject({ origen: 'ratelimit', tipo: 'rate_limit', severidad: 'info', detalle: { categoria: 'lead' } });
  });

  it('registrarFirmaCorreoInvalida guarda el motivo corto y la red; jamás la firma ni el cuerpo', async () => {
    const req = new Request('https://app.likida.ai/api/correo/entrante', {
      method: 'POST', body: '{"secreto":"x"}',
      headers: { 'svix-signature': 'v1,FIRMA-SECRETA', 'x-real-ip': '203.0.113.9', 'user-agent': 'scanner/1' },
    });
    await mod.registrarFirmaCorreoInvalida(req, 'firma_invalida');
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'correo_webhook', tipo: 'firma_invalida', severidad: 'media', detalle: { motivo: 'firma_invalida' } });
    expect(JSON.stringify(ev)).not.toMatch(/FIRMA-SECRETA|secreto/);
    expect((ev.red as { ipHash: string }).ipHash).toMatch(/^[0-9a-f]{32}$/);
  });

  it('registrarPaginaNegada guarda la ruta SIN query, el rol y la causa (info)', async () => {
    await mod.registrarPaginaNegada({ ruta: '/dashboard/clientes?tenant=zzz', rol: 'encargado', causa: 'rol', tenantId: 't1', userId: 'u1' });
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'auth', tipo: 'pagina_negada', severidad: 'info', tenantId: 't1', actor: 'u1' });
    expect(ev.detalle).toEqual({ ruta: '/dashboard/clientes', rol: 'encargado', causa: 'rol' });
  });

  it('registrarMfaFallido guarda el veredicto, el destino sin query y la vía (media)', async () => {
    await mod.registrarMfaFallido({ veredicto: 'sin_factor', destino: '/admin?x=1', via: 'pagina', userId: 'u1' });
    const ev = registrar.mock.calls[0][0];
    expect(ev).toMatchObject({ origen: 'auth', tipo: 'mfa_fallido', severidad: 'media', actor: 'u1' });
    expect(ev.detalle).toEqual({ veredicto: 'sin_factor', destino: '/admin', via: 'pagina' });
  });

  it('ninguna lanza fuera de una petición (sin cabeceras)', async () => {
    cabeceras = new Error('fuera de request');
    await expect(mod.registrarRateLimit('mcp')).resolves.toBeUndefined();
    await expect(mod.registrarPaginaNegada({ ruta: '/x', rol: 'r', causa: 'perfil' })).resolves.toBeUndefined();
    await expect(mod.registrarMfaFallido({ veredicto: 'no_verificable', destino: '/admin', via: 'api' })).resolves.toBeUndefined();
  });
});
