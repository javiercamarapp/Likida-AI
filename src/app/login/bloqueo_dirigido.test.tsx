// A37-S21-04: una IP que martilla el correo del dueño de una flota NO le quita
// el enlace mágico al dueño que lo pide desde otra IP.
import { beforeEach, describe, expect, it, vi } from 'vitest';

class ErrorDeRedirect extends Error {
  destino: string;
  constructor(destino: string) { super('NEXT_REDIRECT'); this.destino = destino; }
}
vi.mock('next/navigation', () => ({ redirect: (d: string) => { throw new ErrorDeRedirect(d); } }));
vi.mock('next/font/google', () => ({ Fraunces: () => ({ variable: '--f' }), Instrument_Sans: () => ({ variable: '--i' }) }));
const ctx = vi.hoisted(() => ({ ip: '10.0.0.1', contadores: new Map<string, number>(), galletas: new Map<string, string>(), verify: { error: null as unknown } }));
vi.mock('next/headers', () => ({ headers: async () => new Map([['x-forwarded-for', ctx.ip]]),
  cookies: async () => ({
    get: (n: string) => (ctx.galletas.has(n) ? { value: ctx.galletas.get(n)! } : undefined),
    set: (n: string, v: string) => { ctx.galletas.set(n, v); },
  }),
}));
// Un rateLimit que sí cuenta, como el real (por llave, ventana fija).
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (llave: string, max: number) => {
    const n = (ctx.contadores.get(llave) ?? 0) + 1;
    ctx.contadores.set(llave, n);
    return n <= max;
  },
  limiteAgotado: async (llave: string, max: number) => (ctx.contadores.get(llave) ?? 0) >= max,
}));
vi.mock('@/lib/auth/perfil_tenant', () => ({ exigirRutaDePerfil: vi.fn(async () => {}) }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/lib/auth/reenvio_enlace', () => ({ guardarCorreoParaReenvio: vi.fn(async () => undefined), reenviarEnlaceCaducado: vi.fn() }));
vi.mock('./respuesta_otp', async (orig) => ({ ...(await orig<typeof import('./respuesta_otp')>()), conPisoDeTiempo: (fn: () => Promise<unknown>) => fn() }));
const signInWithOtp = vi.fn(async (_a: unknown) => ({ error: null }));
const verifyOtp = vi.fn(async (_a: unknown) => ctx.verify);
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => ({ auth: { signInWithOtp, signInWithOAuth: vi.fn(), verifyOtp } }) }));

import Login from './page';

type Nodo = { props?: { children?: unknown; action?: unknown } };
function acciones(n: unknown, salida: Array<(fd: FormData) => Promise<void>> = []) {
  if (!n || typeof n !== 'object') return salida;
  const nodo = n as Nodo;
  if (typeof nodo.props?.action === 'function') salida.push(nodo.props.action as (fd: FormData) => Promise<void>);
  const h = nodo.props?.children;
  if (Array.isArray(h)) h.forEach((x) => acciones(x, salida)); else if (h) acciones(h, salida);
  return salida;
}
async function pedirEnlace(email: string): Promise<string> {
  const el = await Login({ searchParams: Promise.resolve({}) });
  const entrar = acciones(el).find((a) => a.name === 'entrarConEmail')!;
  const fd = new FormData(); fd.set('email', email); fd.set('next', '/dashboard');
  try { await entrar(fd); } catch (e) { return (e as ErrorDeRedirect).destino; }
  return 'sin-redirect';
}

async function teclearCodigo(email: string): Promise<string> {
  const el = await Login({ searchParams: Promise.resolve({ error: 'codigo' }) });
  const entrar = acciones(el).find((a) => a.name === 'entrarConCodigo')!;
  const fd = new FormData(); fd.set('email', email); fd.set('codigo', '123456'); fd.set('next', '/dashboard');
  try { await entrar(fd); } catch (e) { return (e as ErrorDeRedirect).destino; }
  return 'sin-redirect';
}
const llenarCupo = async (email: string) => { for (let i = 0; i < 35; i++) { ctx.ip = `10.2.0.${i}`; await pedirEnlace(email); } };

beforeEach(() => { vi.stubEnv('CRON_SECRET', 'secreto-de-prueba-largo'); ctx.galletas.clear(); ctx.verify = { error: null }; verifyOtp.mockClear(); ctx.contadores.clear(); ctx.ip = '10.0.0.1'; signInWithOtp.mockClear(); });

describe('A37-S21-04 login: bloqueo dirigido', () => {
  it('una IP que gasta su cupo con el correo del dueño no impide que el dueño pida su enlace desde otra IP', async () => {
    for (let i = 0; i < 12; i++) await pedirEnlace('dueno@flota.test'); // el atacante: 10 pasan, 2 se rechazan
    signInWithOtp.mockClear();
    ctx.ip = '10.0.0.2'; // el dueño, otra IP
    const destino = await pedirEnlace('dueno@flota.test');
    expect(destino).not.toContain('error=1');
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it('el abuso desde MUCHAS IPs al mismo correo sí se corta (techo global por cuenta)', async () => {
    let enviados = 0;
    for (let i = 0; i < 40; i++) {
      ctx.ip = `10.1.0.${i}`;
      signInWithOtp.mockClear();
      await pedirEnlace('victima@flota.test');
      enviados += signInWithOtp.mock.calls.length;
    }
    expect(enviados).toBe(30);
  });
});

describe('F105: el cupo común lleno no deja fuera a quien ya había entrado en ese navegador', () => {
  it('con la cookie de un acceso real pasa; sin ella, con otro correo, o con la cookie del reenvío, no', async () => {
    ctx.ip = '10.9.0.1';
    expect(await teclearCodigo('dueno@flota.test')).toBe('/dashboard'); // acceso real: el servidor recuerda el navegador
    const recordado = new Map(ctx.galletas);
    expect(recordado.size).toBe(1);

    ctx.galletas.clear();
    await llenarCupo('dueno@flota.test');
    ctx.ip = '10.9.0.2';
    signInWithOtp.mockClear();
    expect(await pedirEnlace('dueno@flota.test')).toContain('error=1');

    const { firmarCorreoCookie } = await import('@/lib/auth/cookie_correo_firmada');
    const [nombre, valor] = [...recordado][0];
    ctx.galletas.set(nombre, firmarCorreoCookie('dueno@flota.test', 3600)!); // la que recibe cualquiera al teclear un correo
    expect(await pedirEnlace('dueno@flota.test')).toContain('error=1');
    expect(signInWithOtp).not.toHaveBeenCalled();

    ctx.galletas.set(nombre, valor);
    expect(await pedirEnlace('dueno@flota.test')).not.toContain('error=1');
    expect(signInWithOtp).toHaveBeenCalledTimes(1);

    await llenarCupo('otra@flota.test');
    ctx.ip = '10.9.0.3';
    expect(await pedirEnlace('otra@flota.test')).toContain('error=1');
  });
});

describe('F129: tope diario de códigos fallados por cuenta', () => {
  it('pasado el tope ya no se verifica ningún código, aunque roten las redes y las ventanas cortas; el enlace sigue saliendo', async () => {
    ctx.verify = { error: { code: 'otp_expired' } };
    for (let i = 0; i < 40; i++) {
      ctx.ip = `10.3.0.${i}`;
      for (const k of [...ctx.contadores.keys()]) if (k.startsWith('login:codigo-cuenta')) ctx.contadores.delete(k); // pasó la ventana de 5 min
      expect(await teclearCodigo('dueno@flota.test')).toContain('error=codigo');
    }
    expect(verifyOtp).toHaveBeenCalledTimes(20);
    ctx.ip = '10.3.1.1';
    expect(await pedirEnlace('dueno@flota.test')).not.toContain('error=1');
  });
  it('entrar bien no gasta ese tope', async () => {
    for (let i = 0; i < 25; i++) {
      ctx.ip = `10.4.0.${i}`;
      ctx.contadores.delete('login:codigo-cuenta:dueno@flota.test');
      expect(await teclearCodigo('dueno@flota.test')).toBe('/dashboard');
    }
  });
});
