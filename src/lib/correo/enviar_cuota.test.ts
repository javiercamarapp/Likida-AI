import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
import { enviarCorreo, reinicioDeCuota } from './enviar';

const correo = { asunto: 'a', avance: 'b', titulo: 'c', parrafos: ['d'], porQueLoRecibes: 'e' };
const responder = (status: number, cuerpo: unknown) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(cuerpo), { status })));

describe('el 429 de Resend: por cuota o por ritmo', () => {
  beforeEach(() => { vi.stubEnv('RESEND_API_KEY', 'llave-de-prueba'); vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.ejemplo.test'); });
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

  it.each(['daily_quota_exceeded', 'monthly_quota_exceeded'])('%s es cuota', async (name) => {
    responder(429, { statusCode: 429, name, message: 'x' });
    expect(await enviarCorreo('a@ejemplo.test', correo)).toMatchObject({ ok: false, motivo: 'rechazado', status: 429, cuota: true });
  });
  it('rate_limit_exceeded, o un cuerpo ilegible, no', async () => {
    responder(429, { statusCode: 429, name: 'rate_limit_exceeded', message: 'x' });
    expect(await enviarCorreo('a@ejemplo.test', correo)).not.toHaveProperty('cuota');
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 429 })));
    expect(await enviarCorreo('a@ejemplo.test', correo)).not.toHaveProperty('cuota');
  });
  it('vuelve a las 00:05 UTC del día siguiente, también en fin de año', () => {
    expect(reinicioDeCuota(new Date('2026-12-31T23:59:00Z')).toISOString()).toBe('2027-01-01T00:05:00.000Z');
    expect(reinicioDeCuota(new Date('2026-12-31T00:00:00Z')).toISOString()).toBe('2027-01-01T00:05:00.000Z');
  });
});
