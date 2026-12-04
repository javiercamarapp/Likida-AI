import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 25, ALTO REINCIDENTE — un fallo SOLO-DE-CLIENTE (el layout raíz
// truena después de hidratar) no dejaba rastro en ninguna parte: la réplica a
// Sentry está tras SENTRY_DSN, que en el bundle de cliente es undefined
// (no es NEXT_PUBLIC_*), y onRequestError nunca se entera (no hubo petición
// al servidor). Esta ruta es el destino de `reportarAlServidor` (logger.ts):
// el POST desde el cliente que sí deja una línea en el servidor, con o sin
// Sentry configurado.
// ═══════════════════════════════════════════════════════════════════════════

let permitido = true;
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async () => permitido,
  clientIp: () => '203.0.113.5',
  bodyExcede: (req: Request, max: number) => {
    const cl = req.headers.get('content-length');
    return cl !== null && Number(cl) > max;
  },
}));

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger }));

const { POST } = await import('./route');

function peticion(cuerpo: unknown, headers: Record<string, string> = {}): Request {
  const crudo = typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo);
  return new Request('https://app.likida.ai/api/client-error', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: crudo,
  });
}

beforeEach(() => {
  permitido = true;
  logger.info.mockClear(); logger.warn.mockClear(); logger.error.mockClear();
});

describe('POST /api/client-error — el rastro de un fallo solo-de-cliente', () => {
  it('un error de cliente deja una línea de log de SERVIDOR con el mismo evento', async () => {
    const r = await POST(peticion({ level: 'error', msg: 'app.global_error', meta: { digest: 'abc123' } }));
    expect(r.status).toBe(200);
    expect(logger.error).toHaveBeenCalledWith('client.app.global_error', expect.objectContaining({
      digest: 'abc123', origen: 'cliente',
    }));
  });

  // AUDITORÍA 30-nov (C28, H16-07): el `meta` lo controla el navegador y
  // `tenant`/`tenantId`/`codigo`/`code`/`status` entran al fingerprint de
  // Sentry: cada valor nuevo abría un issue y una notificación. Esas llaves se
  // conservan para el log con prefijo `cliente_` y ya no agrupan.
  it('las llaves que agrupan en Sentry llegan renombradas: un cliente no fabrica issues nuevos', async () => {
    await POST(peticion({ level: 'error', msg: 'app.global_error', meta: { tenant: 't-1', tenantId: 't-2', codigo: 'c-9', code: 'x', status: 503, digest: 'd' } }));
    const meta = logger.error.mock.calls.at(-1)![1] as Record<string, unknown>;
    for (const k of ['tenant', 'tenantId', 'codigo', 'code', 'status']) expect(meta).not.toHaveProperty(k);
    expect(meta).toMatchObject({ cliente_tenant: 't-1', cliente_codigo: 'c-9', cliente_status: 503, digest: 'd', origen: 'cliente' });
  });

  it('level=warn se registra en logger.warn, no en error', async () => {
    await POST(peticion({ level: 'warn', msg: 'panel.boundary', meta: {} }));
    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('un level fuera de {warn,error} cae a error (fail closed: no se pierde el aviso)', async () => {
    await POST(peticion({ level: 'quien-sabe', msg: 'x', meta: {} }));
    expect(logger.error).toHaveBeenCalledOnce();
  });

  it('meta que no es un objeto plano se descarta, no revienta la ruta', async () => {
    const r = await POST(peticion({ level: 'error', msg: 'admin.boundary', meta: ['no', 'es', 'objeto'] }));
    expect(r.status).toBe(200);
    expect(logger.error).toHaveBeenCalledWith('client.admin.boundary', expect.objectContaining({ origen: 'cliente' }));
  });

  it('msg con saltos de línea se sanea: el nombre del evento no se contamina', async () => {
    await POST(peticion({ level: 'error', msg: 'app.x\nInyectado: cosa', meta: {} }));
    const [evento] = logger.error.mock.calls[0] as [string, unknown];
    expect(evento).not.toContain('\n');
    expect(evento).toBe('client.evento_no_reconocido');
  });

  it('sin msg: cae a un evento genérico, no truena', async () => {
    const r = await POST(peticion({ level: 'error', meta: {} }));
    expect(r.status).toBe(200);
    expect(logger.error).toHaveBeenCalledWith('client.sin_evento', expect.anything());
  });

  it('JSON inválido: 400, sin loguear nada', async () => {
    const r = await POST(peticion('esto no es json'));
    expect(r.status).toBe(400);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('rate limit excedido: 429, sin loguear nada', async () => {
    permitido = false;
    const r = await POST(peticion({ level: 'error', msg: 'x' }));
    expect(r.status).toBe(429);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('un cuerpo gigante (content-length de más) se corta con 413, no se parsea', async () => {
    const r = await POST(peticion({ level: 'error', msg: 'x' }, { 'content-length': String(10 * 1024) }));
    expect(r.status).toBe(413);
    expect(logger.error).not.toHaveBeenCalled();
  });
});

describe('A37-S08-05 — el contenido controlado por el cliente está acotado', () => {
  it('no registra la IP del visitante', async () => {
    await POST(peticion({ level: 'error', msg: 'app.x', meta: { digest: 'd' } }));
    const [, meta] = logger.error.mock.calls[0] as [string, Record<string, unknown>];
    expect(JSON.stringify(meta)).not.toContain('203.0.113.5');
    expect(meta).not.toHaveProperty('ip');
  });

  it('un nombre de evento con forma arbitraria cae a un nombre fijo (cardinalidad acotada)', async () => {
    await POST(peticion({ level: 'error', msg: 'Error: usuario 12345 falló en /ruta?x=1', meta: {} }));
    expect(logger.error).toHaveBeenCalledWith('client.evento_no_reconocido', expect.anything());
  });

  it('meta: máx. 16 claves, valores escalares acotados y sin anidar', async () => {
    const meta: Record<string, unknown> = { anidado: { a: 1 }, lista: [1], largo: 'x'.repeat(1500) };
    for (let i = 0; i < 40; i++) meta[`k${i}`] = i;
    await POST(peticion({ level: 'error', msg: 'app.y', meta }));
    const [, enviado] = logger.error.mock.calls[0] as [string, Record<string, unknown>];
    const claves = Object.keys(enviado).filter((k) => k !== 'origen');
    expect(claves.length).toBeLessThanOrEqual(16);
    expect(enviado).not.toHaveProperty('anidado');
    expect(enviado).not.toHaveProperty('lista');
    expect(String(enviado.largo).length).toBeLessThanOrEqual(200);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F21 (escaneo Claude Security, 2-dic-2026) — el nombre de evento es un CONJUNTO CERRADO.
// La guarda A37-S08-05 solo exigía una FORMA (identificador con puntos): un cliente anónimo seguía
// pudiendo fabricar un evento —y con él un issue y una notificación de Sentry— por cada nombre distinto.
// ═══════════════════════════════════════════════════════════════════════════
describe('F21 — un cliente no decide cuántos eventos distintos ve el servidor', () => {
  it('50 nombres distintos con forma de identificador válida producen UN solo evento (sin la lista cerrada, 50)', async () => {
    for (let i = 0; i < 50; i++) {
      await POST(peticion({ level: 'error', msg: `atacante.evento_${i}.fase${i}`, meta: { digest: 'd' } }));
    }
    const eventos = new Set(logger.error.mock.calls.map((c) => c[0] as string));
    expect(eventos).toEqual(new Set(['client.evento_no_reconocido']));
  });

  it('también con level=warn: el nombre fijo, no el del cliente', async () => {
    await POST(peticion({ level: 'warn', msg: 'otro.nombre.valido', meta: {} }));
    expect(logger.warn).toHaveBeenCalledWith('client.evento_no_reconocido', expect.anything());
  });

  it.each(['app.global_error', 'admin.boundary', 'panel.boundary', 'panel.agentes.boundary'])(
    'el nombre legítimo %s pasa tal cual (el camino de los error boundaries no cambia)',
    async (nombre) => {
      const r = await POST(peticion({ level: 'error', msg: nombre, meta: { digest: 'abc', err: 'TypeError' } }));
      expect(r.status).toBe(200);
      expect(logger.error).toHaveBeenCalledWith(`client.${nombre}`, expect.objectContaining({ digest: 'abc', origen: 'cliente' }));
    },
  );

  it('un nombre legítimo con espacios alrededor se sanea y sigue siendo ese nombre', async () => {
    await POST(peticion({ level: 'error', msg: '  panel.boundary \n', meta: {} }));
    expect(logger.error).toHaveBeenCalledWith('client.panel.boundary', expect.anything());
  });

  it('imitar el prefijo, cambiar mayúsculas o añadir un segmento no sirve: cae al nombre fijo', async () => {
    for (const msg of ['client.panel.boundary', 'PANEL.BOUNDARY', 'panel.boundary.extra', 'panel', '__proto__', 'constructor']) {
      logger.error.mockClear();
      await POST(peticion({ level: 'error', msg, meta: {} }));
      expect(logger.error).toHaveBeenCalledWith('client.evento_no_reconocido', expect.anything());
    }
  });

  it('un msg que no es cadena se trata como «sin evento», no revienta', async () => {
    for (const msg of [42, { a: 1 }, ['panel.boundary'], null, true]) {
      logger.error.mockClear();
      const r = await POST(peticion({ level: 'error', msg, meta: {} }));
      expect(r.status).toBe(200);
      expect(logger.error).toHaveBeenCalledWith('client.sin_evento', expect.anything());
    }
  });
});
