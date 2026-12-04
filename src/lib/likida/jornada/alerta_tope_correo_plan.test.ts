import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// F39 (escaneo de seguridad del 2-dic-2026), hermano que faltaba (R4): el aviso de tope de jornada por CORREO al encargado sale por cuenta de una
// flota. Con el plan de esa flota pausado, cancelado o ilegible no debe salir nada, igual que el WhatsApp del mismo aviso. Aquí corren el
// `enviarCorreo` REAL (con el veredicto real del plan) y el puerto real; solo la red y la base se simulan. Todo sintético.
vi.unmock('@/lib/saas/salidas_flota');

type R = { data: unknown; error: { message: string } | null };
let plan: R = { data: [{ estado: 'pausada' }], error: null };
let flotasLeidas: string[] = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      for (const m of ['select', 'order', 'limit']) b[m] = () => b;
      b.eq = (columna: string, valor: string) => { if (columna === 'tenant_id') flotasLeidas.push(valor); return b; };
      b.then = (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(plan).then(res, rej);
      return b;
    },
  }),
}));
const avisos = vi.fn();
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: (...a: unknown[]) => avisos(...a), error: vi.fn() } }));

const { puertosAlertaReales } = await import('./alerta_tope_datos');
const { correrAlertasTope } = await import('./alerta_tope');
const { olvidarCacheSalidas } = await import('@/lib/saas/salidas_flota');
type Puertos = import('./alerta_tope').PuertosAlerta;

const TENANT = '11111111-1111-4111-8111-111111111111';
const CORREO = { asunto: 'Aviso sintetico', avance: 'a', titulo: 't', parrafos: ['p'], porQueLoRecibes: 'x' };
const AHORA = new Date('2026-10-02T18:00:00Z');
let llamadasAResend: number;

beforeEach(() => {
  olvidarCacheSalidas();
  avisos.mockClear();
  flotasLeidas = [];
  llamadasAResend = 0;
  vi.stubEnv('RESEND_API_KEY', 'llave-sintetica');
  vi.stubEnv('RESEND_EMAIL_DOMAIN', 'mail.likida.ai');
  vi.stubGlobal('fetch', vi.fn(async () => { llamadasAResend += 1; return new Response(JSON.stringify({ id: 're_sintetico' }), { status: 200 }); }));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const FRENOS = [
  ['pausada', { data: [{ estado: 'pausada' }], error: null }, 'plan_en_pausa'],
  ['cancelada', { data: [{ estado: 'cancelada' }], error: null }, 'plan_cancelada'],
  ['ilegible', { data: null, error: { message: 'caída' } }, 'plan_ilegible'],
] as const;

/** El motor real con el puerto de correo REAL; el resto son dobles. Una jornada de 10 h (nivel «aviso») y solo el canal de correo. */
function puertos(): Puertos {
  const config = { tenantId: TENANT, topeHoras: null, umbralAvisoPct: 80, umbralCriticoPct: 95, canalEncargado: 'correo' as const, canalOperador: 'ninguno' as const, correoEncargado: 'encargado@flota-sintetica.test' };
  return {
    candidatas: async () => ({ filas: [{ tenantId: TENANT, jornadaId: 'j1', operadorId: 'o1', dia: '2026-10-02', config }], hayMas: false }),
    asientos: async () => [{ id: 'a1', tipo: 'inicio_jornada', momento: new Date(AHORA.getTime() - 10 * 3_600_000).toISOString(), procedencia: 'declarado_operador', origenRef: null, waMessageId: null, viajeId: null, registradoPorEmail: null, nota: null, corrigeA: null, anuladoEn: null, anuladoPorEmail: null, anuladoMotivo: null }],
    politica: async () => null,
    datosDelOperador: async () => ({ nombre: 'Operador Sintetico', telefono: null, terminalId: null }),
    encargados: async () => [],
    reclamar: vi.fn(async () => ({ id: 'r1', token: 'tk' })),
    marcarEnviada: vi.fn(async () => true),
    cerrar: vi.fn(async () => true),
    liberar: vi.fn(async () => true),
    enviarWa: vi.fn(async () => ({ ok: true, reintentable: false })),
    enviarCorreo: puertosAlertaReales.enviarCorreo,
    appUrl: () => 'https://app.test',
  };
}

describe('F39 · el correo del aviso de tope de jornada aplica el plan de la flota', () => {
  it.each(FRENOS)('plan %s: el puerto real no llama al proveedor, no lo cuenta como enviado, es «vuelve más tarde» y queda en la bitácora', async (_n, p, detalle) => {
    plan = p;
    const r = await puertosAlertaReales.enviarCorreo('encargado@flota-sintetica.test', CORREO, TENANT);
    expect(r).toEqual({ ok: false, reintentable: true, motivo: `el plan de la flota frenó el correo (${detalle})` });
    expect(llamadasAResend).toBe(0);
    expect(flotasLeidas).toEqual([TENANT]);
    expect(avisos).toHaveBeenCalledWith('jornada.alerta_correo_frenado_por_plan', { tenant: TENANT, motivo: detalle });
  });

  it('plan activo: sale como siempre, una vez', async () => {
    plan = { data: [{ estado: 'activa' }], error: null };
    expect(await puertosAlertaReales.enviarCorreo('encargado@flota-sintetica.test', CORREO, TENANT)).toEqual({ ok: true, reintentable: false });
    expect(llamadasAResend).toBe(1);
  });

  it.each(FRENOS)('la corrida con el plan %s no revienta: nada sale, el nivel no se consume (se suelta el reclamo) y se anota', async (_n, p, detalle) => {
    plan = p;
    const puertosDeLaCorrida = puertos();
    const r = await correrAlertasTope(puertosDeLaCorrida, { ahora: AHORA });
    expect(llamadasAResend).toBe(0);
    expect(flotasLeidas).toEqual([TENANT]); // el motor dice por cuenta de QUÉ flota sale
    expect(r.alertas.aviso).toBe(0);
    expect(puertosDeLaCorrida.liberar).toHaveBeenCalledTimes(1);
    expect(puertosDeLaCorrida.cerrar).not.toHaveBeenCalled();
    expect(puertosDeLaCorrida.marcarEnviada).not.toHaveBeenCalled();
    expect(r.fallos).toEqual([`jornada j1 (aviso): el plan de la flota frenó el correo (${detalle}) (se reintenta en la siguiente corrida)`]);
  });

  it('la corrida con el plan activo manda UN correo y cierra «enviada»', async () => {
    plan = { data: [{ estado: 'activa' }], error: null };
    const puertosDeLaCorrida = puertos();
    const r = await correrAlertasTope(puertosDeLaCorrida, { ahora: AHORA });
    expect(llamadasAResend).toBe(1);
    expect(r.alertas.aviso).toBe(1);
    expect(puertosDeLaCorrida.cerrar).toHaveBeenCalledWith(expect.objectContaining({ estado: 'enviada' }));
  });
});
