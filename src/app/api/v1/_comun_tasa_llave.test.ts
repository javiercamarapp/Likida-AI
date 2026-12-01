import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// C33 (auditoría 30-nov, R10-01/R10-04): `abrir()` cobraba `v1:ip` (60/min, falla CERRADO) a TODA petición, también a la de una
// llave válida, así que el TMS de una flota quedaba en 60/min por IP y se le negaba todo si Upstash parpadeaba; y el 429 no decía
// cuándo reintentar. Ahora una llave válida se cobra POR LLAVE, degradando al límite local si Redis falla, y el 429 trae Retry-After.
const resolverLlave = vi.fn();
vi.mock('@/lib/auth/llave-api', async (orig) => ({ ...(await orig<Record<string, unknown>>()), resolverLlave: (...a: unknown[]) => resolverLlave(...a) }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ apiDenegadaPorPerfil: async () => false, MOTIVO_PERFIL_API: 'plan' }));
vi.mock('@/lib/auth/tenant-api', () => ({ resolverTenantApi: vi.fn(async () => ({ ok: true, tenantId: 't1', rol: 'flota_admin' })) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/seguridad/registro_acceso', () => ({ registrarLlaveInvalida: async () => {}, registrarApiNegada: async () => {}, registrarRateLimit: async () => {} }));

const { reiniciarLimites } = await import('@/lib/ratelimit');
const { abrir, TASA_ANONIMA, TASA_POR_LLAVE, TASA_IP_LLAVE_FALLIDA } = await import('./_comun');

const URL_DESGLOSES = 'https://app.likida.ai/api/v1/liquidaciones-externas/desgloses';
const conLlave = (ip: string) => new Request(URL_DESGLOSES, { method: 'POST', headers: { 'x-forwarded-for': ip, authorization: 'Bearer lk_live_tms' } });
const sinLlave = (ip: string) => new Request('https://app.likida.ai/api/v1/viajes', { headers: { 'x-forwarded-for': ip } });

beforeEach(() => {
  reiniciarLimites();
  resolverLlave.mockReset();
  resolverLlave.mockResolvedValue({ ok: true, tenantId: 't1', area: 'administracion', llaveId: 'k-tms' });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('tasa de /v1 con llave (C33)', () => {
  it(`una llave válida desde UNA IP pasa de ${TASA_ANONIMA}/min sin 429 (antes la cortaba el tope anónimo por IP)`, async () => {
    for (let i = 0; i <= TASA_ANONIMA; i++) {
      const r = await abrir(conLlave('203.0.113.50'), 'administracion');
      expect(r.ok, `petición ${i + 1}`).toBe(true);
    }
  });

  it(`la llave se acota por sí misma: ${TASA_POR_LLAVE}/min aunque cambie de IP`, async () => {
    let ultimo: Awaited<ReturnType<typeof abrir>> | null = null;
    for (let i = 0; i <= TASA_POR_LLAVE; i++) ultimo = await abrir(conLlave(`198.51.${i % 250}.${Math.floor(i / 250) + 1}`), 'administracion');
    expect(ultimo && ultimo.ok).toBe(false);
    if (ultimo && !ultimo.ok) expect(ultimo.respuesta.status).toBe(429);
  });

  it('dos llaves no comparten cubeta', async () => {
    for (let i = 0; i < TASA_POR_LLAVE; i++) await abrir(conLlave(`192.0.2.${(i % 200) + 1}`), 'administracion');
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't1', area: 'administracion', llaveId: 'k-otra' });
    expect((await abrir(conLlave('192.0.2.201'), 'administracion')).ok).toBe(true);
  });

  it('con Redis configurado pero caído, una llave válida NO recibe 429: degrada al límite local', async () => {
    vi.stubEnv('UPSTASH_REDIS_REST_URL', 'https://redis.invalido');
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', 'x');
    vi.stubEnv('RATELIMIT_REDIS_FALLA_CERRADO', '');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('red caída'); }));
    const r = await abrir(conLlave('203.0.113.60'), 'administracion');
    expect(r.ok).toBe(true);
  });

  it('el 429 trae Retry-After en segundos', async () => {
    for (let i = 0; i < TASA_ANONIMA; i++) await abrir(sinLlave('203.0.113.70'), 'operacion');
    const r = await abrir(sinLlave('203.0.113.70'), 'operacion');
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.respuesta.status).toBe(429);
      const ra = Number(r.respuesta.headers.get('retry-after'));
      expect(Number.isInteger(ra) && ra > 0 && ra <= 60).toBe(true);
    }
  });
});

describe('N8 · un Bearer inventado no sube el tope por IP (re-auditoría 1-dic-2026)', () => {
  it(`tras ${TASA_IP_LLAVE_FALLIDA} llaves inválidas, la IP recibe 429 SIN consultar la base`, async () => {
    resolverLlave.mockResolvedValue({ ok: false, status: 401, motivo: 'Llave inválida.' });
    for (let i = 0; i < TASA_IP_LLAVE_FALLIDA; i++) {
      const r = await abrir(conLlave('203.0.113.80'), 'administracion');
      expect(!r.ok && r.respuesta.status).toBe(401);
    }
    const consultas = resolverLlave.mock.calls.length;
    const r = await abrir(conLlave('203.0.113.80'), 'administracion');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.respuesta.status).toBe(429);
    expect(resolverLlave.mock.calls.length).toBe(consultas);
  });

  it('las llaves válidas no se cobran en esa cubeta y otra IP no se ve afectada', async () => {
    for (let i = 0; i < TASA_IP_LLAVE_FALLIDA + 5; i++) expect((await abrir(conLlave('203.0.113.81'), 'administracion')).ok).toBe(true);
    resolverLlave.mockResolvedValue({ ok: false, status: 401, motivo: 'Llave inválida.' });
    for (let i = 0; i < TASA_IP_LLAVE_FALLIDA; i++) await abrir(conLlave('203.0.113.82'), 'administracion');
    resolverLlave.mockResolvedValue({ ok: true, tenantId: 't1', area: 'administracion', llaveId: 'k-tms' });
    expect((await abrir(conLlave('203.0.113.83'), 'administracion')).ok).toBe(true);
  });

  it('un 503 de infraestructura no cuenta como llave fallida', async () => {
    resolverLlave.mockResolvedValue({ ok: false, status: 503, motivo: 'Sin base.' });
    for (let i = 0; i < TASA_IP_LLAVE_FALLIDA + 2; i++) {
      const r = await abrir(conLlave('203.0.113.84'), 'administracion');
      expect(!r.ok && r.respuesta.status).toBe(503);
    }
  });
});
