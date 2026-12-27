// F105: el callback recuerda el navegador solo cuando el acceso fue real, y nunca estorba el acceso.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({ canje: vi.fn(), galletas: new Map<string, string>(), sinCookies: false }));
vi.mock('next/headers', () => ({
  headers: async () => new Map(),
  cookies: async () => {
    if (m.sinCookies) throw new Error('sin cookies');
    return { get: (n: string) => (m.galletas.has(n) ? { value: m.galletas.get(n)! } : undefined), set: (n: string, v: string) => { m.galletas.set(n, v); } };
  },
}));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({ auth: { exchangeCodeForSession: m.canje } }) }));
vi.mock('@/lib/auth/session', () => ({ getSessionTenant: async () => null }));
vi.mock('@/lib/auth/reenvio_enlace', () => ({ reenviarEnlaceCaducado: async () => 'no' }));
vi.mock('@/lib/seguridad/registro_acceso', () => ({ registrarLoginFallido: async () => {} }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const { GET } = await import('./route');
const { esNavegadorConocido } = await import('@/lib/auth/navegador_conocido');
const abrir = () => GET(new NextRequest('https://app.sintetica.test/auth/callback?code=abc&next=/dashboard'));

beforeEach(() => { vi.stubEnv('CRON_SECRET', 'secreto-de-prueba-largo'); m.galletas.clear(); m.sinCookies = false; m.canje.mockReset(); });

describe('callback', () => {
  it('con sesión real recuerda el correo que confirmó Auth, y solo ese', async () => {
    m.canje.mockResolvedValue({ data: { user: { email: 'Ana@Sintetica.test' } }, error: null });
    expect((await abrir()).headers.get('location')).toBe('https://app.sintetica.test/dashboard');
    expect(await esNavegadorConocido('ana@sintetica.test')).toBe(true);
    expect(await esNavegadorConocido('otra@sintetica.test')).toBe(false);
  });
  it('sin sesión no recuerda nada', async () => {
    m.canje.mockResolvedValue({ data: { user: null }, error: { message: 'x', status: 400 } });
    expect((await abrir()).headers.get('location')).toContain('/login?error=');
    expect(m.galletas.size).toBe(0);
  });
  it('si no se puede guardar, se entra igual', async () => {
    m.sinCookies = true;
    m.canje.mockResolvedValue({ data: { user: { email: 'ana@sintetica.test' } }, error: null });
    expect((await abrir()).headers.get('location')).toBe('https://app.sintetica.test/dashboard');
  });
});
