// F144: los asistentes hospedados canjean desde una IP que comparten muchas flotas. Las peticiones inválidas de uno no pueden quitarle el
// cupo a los demás; las conexiones buenas solo tienen el tope alto contra inundaciones y el suyo propio.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { canjear, refrescar } = vi.hoisted(() => ({ canjear: vi.fn(), refrescar: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/seguridad/eventos', () => ({ registrarEventoSeguridad: vi.fn(async () => {}) }));
vi.mock('@/lib/mcp/oauth', async (orig) => ({ ...(await orig<Record<string, unknown>>()), canjearCodigo: canjear, refrescarTokens: refrescar }));
import { reiniciarLimites } from '@/lib/ratelimit';
import { POST } from './route';

const pet = (campos: Record<string, string>) => POST(new Request('https://app.likida.ai/api/mcp/oauth/token', {
  method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '203.0.113.9' }, body: new URLSearchParams(campos),
}));
const REFRESCO = { grant_type: 'refresh_token', client_id: 'c1', refresh_token: 'r' };
const BUENO = { ok: true, tokens: { acceso: 'a', refresco: 'b', expiraEnSegundos: 60, scope: 'lectura' } };
const MALO = { ok: false, error: 'no_valido', detalle: 'no vale' };

beforeEach(() => { reiniciarLimites(); canjear.mockReset(); refrescar.mockReset(); });

describe('/api/mcp/oauth/token — límites', () => {
  it('30 inválidas y la siguiente es 429 con Retry-After; una buena de la misma IP sigue pasando', async () => {
    refrescar.mockResolvedValue(MALO);
    for (let i = 0; i < 30; i++) expect((await pet(REFRESCO)).status).toBe(400);
    const frenada = await pet(REFRESCO);
    expect(frenada.status).toBe(429);
    expect(frenada.headers.get('Retry-After')).toBe('60');
    refrescar.mockResolvedValue(BUENO);
    const buena = await pet(REFRESCO);
    expect(buena.status).toBe(200);
    expect(buena.headers.get('Cache-Control')).toBe('no-store');
    expect(await buena.json()).toMatchObject({ access_token: 'a', refresh_token: 'b' });
  });

  it('40 conexiones buenas en un minuto desde la misma IP pasan todas (antes la 31 recibía 429)', async () => {
    refrescar.mockResolvedValue(BUENO);
    for (let i = 0; i < 40; i++) expect((await pet(REFRESCO)).status).toBe(200);
  });

  it('las malformadas también las paga el cubo de fallidas', async () => {
    for (let i = 0; i < 30; i++) expect((await pet({ grant_type: 'otro', client_id: 'c1' })).status).toBe(400);
    expect((await pet({})).status).toBe(429);
  });

  it('hay un tope por IP para inundaciones', async () => {
    refrescar.mockResolvedValue(BUENO);
    for (let i = 0; i < 600; i++) await pet(REFRESCO);
    expect((await pet(REFRESCO)).status).toBe(429);
    expect(refrescar).toHaveBeenCalledTimes(600);
  });

  it('el tope por conexión es 429, no «invalid_grant» (que obligaría a reconectar); la base caída es 503', async () => {
    refrescar.mockResolvedValue({ ok: false, error: 'limite', detalle: 'Demasiadas renovaciones.' });
    expect((await pet(REFRESCO)).status).toBe(429);
    canjear.mockResolvedValue({ ok: false, error: 'no_disponible', detalle: 'x' });
    expect((await pet({ grant_type: 'authorization_code', client_id: 'c1', code: 'c', redirect_uri: 'u', code_verifier: 'v' })).status).toBe(503);
  });
});
