import { describe, it, expect, vi, beforeEach } from 'vitest';

// F26 (escaneo de seguridad del 2-dic-2026): el plazo de CADA petición por el transporte por omisión (`httpsPublico`) no puede pasarse del
// vencimiento que la pasada le dio a la flota. Antes era siempre de 15 s: un TMS que contestaba despacio dejaba su petición en vuelo mucho
// después de que el presupuesto de la flota (o de la fase) se hubiera acabado. Todo sintético; `httpsPublico` está simulado, no sale a la red.

const plazos: number[] = [];
vi.mock('@/lib/http/https_publico', () => ({
  httpsPublico: vi.fn(async (_p: unknown, timeoutMs: number) => {
    plazos.push(timeoutMs);
    return { estado: 200, cuerpo: JSON.stringify({ token: 'tok' }), encabezados: {} };
  }),
}));

const { SesionTms } = await import('./sesion');

const BASE = 'https://tms.ejemplo.test';
const LOGIN = { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' };
const CRED = { usuario: 'usuario-sintetico', clave: 'clave-sintetica' };
const T0 = 1_000_000;

beforeEach(() => { plazos.length = 0; });

describe('SesionTms: plazo de cada petición por el transporte por omisión', () => {
  it('sin presupuesto, el de siempre: 15 s', async () => {
    const ses = new SesionTms({ base: BASE, login: LOGIN, credenciales: CRED, reloj: { ahora: () => T0 } });
    await ses.peticion({ ruta: '/api/viajes' });
    expect(plazos).toEqual([15_000, 15_000]); // login + petición
  });

  it('con presupuesto de sobra, el de siempre (el vencimiento no lo ESTIRA)', async () => {
    const ses = new SesionTms({ base: BASE, login: LOGIN, credenciales: CRED, reloj: { ahora: () => T0 } });
    ses.acotarTiempo(T0 + 120_000);
    await ses.peticion({ ruta: '/api/viajes' });
    expect(plazos).toEqual([15_000, 15_000]);
  });

  it('con menos presupuesto que 15 s, la petición no puede pasarse de lo que queda', async () => {
    const ses = new SesionTms({ base: BASE, login: LOGIN, credenciales: CRED, reloj: { ahora: () => T0 } });
    ses.acotarTiempo(T0 + 4_000);
    await ses.peticion({ ruta: '/api/viajes' });
    expect(plazos).toEqual([4_000, 4_000]);
  });

  it('cuando queda menos de 1 s se le da 1 s (un plazo de 0 ms no deja ni conectar)', async () => {
    const ses = new SesionTms({ base: BASE, login: LOGIN, credenciales: CRED, reloj: { ahora: () => T0 } });
    ses.acotarTiempo(T0 + 300);
    await ses.peticion({ ruta: '/api/viajes' });
    expect(plazos).toEqual([1_000, 1_000]);
  });

  it('el plazo se recalcula en CADA petición con el reloj de ese momento', async () => {
    let t = T0;
    const ses = new SesionTms({ base: BASE, login: LOGIN, credenciales: CRED, reloj: { ahora: () => t } });
    ses.acotarTiempo(T0 + 10_000);
    await ses.peticion({ ruta: '/api/viajes' }); // login y petición a t = T0: quedan 10 s
    t = T0 + 7_000;
    await ses.peticion({ ruta: '/api/viajes' }); // solo la petición (el token ya está): quedan 3 s
    expect(plazos).toEqual([10_000, 10_000, 3_000]);
  });
});
