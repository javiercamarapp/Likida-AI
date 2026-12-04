import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { LiquidacionExterna } from './repo';
import type { EntregaWhatsApp } from './entrega';
import type { LectorDesglosesPuerto } from './desglose_puerto';
import type { ResultadoPull } from './pull_desglose';
import type { ResumenEntregasCorreo } from './entrega_correo';

// Fases de la pasada del cron (T-A1-19): (1) pull, (2) entregas por correo, (3) WhatsApp de siempre. Cada fase aislada.

const orden: string[] = [];
vi.mock('./repo', async (orig) => ({
  ...(await orig<typeof import('./repo')>()),
  transicionar: vi.fn(async () => true),
  registrarEvento: vi.fn(async () => undefined),
  leerPorId: vi.fn(async () => null),
  firmarPdfExterno: vi.fn(async () => 'https://firmada'),
}));
vi.mock('./trabajo', () => ({
  trabajoPendiente: vi.fn(async () => { orden.push('whatsapp'); return trabajo; }),
  avisosPendientes: vi.fn(async () => []),
  candidatasHuerfanaCorreo: vi.fn(async () => []),
  flotasConEnvioActivo: vi.fn(async () => []),
}));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
const logError = vi.fn();
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: (...a: unknown[]) => logError(...a) } }));

const { procesarLiquidacionesExternas, dependenciasPorOmision, LOTE_CORREO } = await import('./servicio');
const { LIMITE_POR_PASADA } = await import('./entrega_correo');

let trabajo: LiquidacionExterna[] = [];
const enviar = vi.fn(async (..._a: unknown[]) => ({ estado: 'en_cola' as const, via: 'sesion' as const }));
const entrega = { enviarConFallback: (...a: unknown[]) => enviar(...a) } as unknown as EntregaWhatsApp;
const lector = {} as LectorDesglosesPuerto;
const correoOk: ResumenEntregasCorreo = { reclamadas: 2, enviadas: 2, reintentar: 0, fallidas: 0, sinConfigurar: 0, fueraDeVentana: 0, apagada: 0, sinConfirmar: 0, errores: 0 };
const pullOk = (p: Partial<ResultadoPull> = {}): ResultadoPull => ({
  estado: 'ok', paginas: 1, leidas: 3, importadas: 2, excepciones: 1, resueltas: 0, marcadas: 0, marcasFallidas: 0, hayMas: false, cursor: null, ...p,
});
const base = {
  entrega, ahora: () => new Date('2026-09-08T12:00:00.000Z'), razonSocial: async () => 'Flota SA',
  firmarPdf: async () => 'https://firmada.example/x.pdf',
  avisarNoCoincide: vi.fn(async () => ({ destinatarios: [], aceptados: [] })),
  formato: async () => null, subirArchivo: async () => undefined,
  copiarAJefe: vi.fn(async () => ({ estado: 'sin_destinatarios' as const })),
};

beforeEach(() => { orden.length = 0; trabajo = []; enviar.mockClear(); logError.mockClear(); });

describe('procesarLiquidacionesExternas: fases de pull y correo', () => {
  it('orden: pull, luego correo, luego WhatsApp; el resumen trae los contadores `pull` y `correo`', async () => {
    const r = await procesarLiquidacionesExternas({
      ...base,
      lectoresPull: async () => [{ tenantId: 't-1', lector }, { tenantId: 't-2', lector }],
      pullDeFlota: vi.fn(async (t: string) => { orden.push(`pull:${t}`); return pullOk(); }),
      entregasCorreo: vi.fn(async () => { orden.push('correo'); return correoOk; }),
    }, 10);
    expect(orden).toEqual(['pull:t-1', 'pull:t-2', 'correo', 'whatsapp']);
    expect(r.pull).toEqual({ flotas: 2, leidas: 6, importadas: 4, excepciones: 2, errores: 0 });
    expect(r.correo).toEqual(correoOk);
  });

  it('C02 (auditoría 30-nov-2026): la fase de correo recibe el reloj de la corrida (`venceEn`) para no enviar lo que no alcance a anotar', async () => {
    const entregasCorreo = vi.fn(async (_limite: number, _vence?: number) => correoOk);
    const vence = Date.now() + 30_000;
    await procesarLiquidacionesExternas({ ...base, entregasCorreo }, 10, vence);
    expect(entregasCorreo).toHaveBeenCalledWith(expect.any(Number), vence);
  });

  it('una fase de pull que lanza NO tumba el correo ni WhatsApp, y queda contada como error sin datos personales', async () => {
    const entregasCorreo = vi.fn(async () => correoOk);
    const r = await procesarLiquidacionesExternas({
      ...base,
      lectoresPull: async () => [{ tenantId: 't-1', lector }, { tenantId: 't-2', lector }],
      pullDeFlota: vi.fn(async (t: string) => { if (t === 't-1') throw new Error('operador@ejemplo.test'); return pullOk(); }),
      entregasCorreo,
    }, 10);
    expect(entregasCorreo).toHaveBeenCalledTimes(1);
    expect(orden).toContain('whatsapp');
    expect(r.pull).toMatchObject({ flotas: 2, importadas: 2, errores: 1, error: 'Error' });
    expect(JSON.stringify(r)).not.toContain('@');
  });

  it('el pull con estado `error` de una flota cuenta como error; `no_disponible` no', async () => {
    const r = await procesarLiquidacionesExternas({
      ...base,
      lectoresPull: async () => [{ tenantId: 't-1', lector }, { tenantId: 't-2', lector }],
      pullDeFlota: vi.fn(async (t: string) => (t === 't-1' ? pullOk({ estado: 'error', error: 'TmsNoDisponible: x' }) : pullOk({ estado: 'no_disponible', leidas: 0, importadas: 0, excepciones: 0 }))),
      entregasCorreo: async () => correoOk,
    }, 10);
    expect(r.pull).toMatchObject({ errores: 1, error: 'TmsNoDisponible: x' });
  });

  it('A37-A1-liquidaciones-06: una flota con el pull ATASCADO queda identificada en el resumen (sin ella, el resumen no cambia)', async () => {
    const r = await procesarLiquidacionesExternas({
      ...base,
      lectoresPull: async () => [{ tenantId: 't-1', lector }, { tenantId: 't-2', lector }],
      pullDeFlota: vi.fn(async (t: string) => (t === 't-1' ? pullOk({ estado: 'error', error: 'TmsCredenciales: x', atascado: true }) : pullOk({ estado: 'error', error: 'TmsLimite: y' }))),
      entregasCorreo: async () => correoOk,
    }, 10);
    expect(r.pull).toMatchObject({ errores: 2, flotasAtascadas: ['t-1'] });
    expect(logError).toHaveBeenCalledWith('liqext.pull_atascado', expect.objectContaining({ tenantId: 't-1' }));
  });

  it('si no se pueden obtener los lectores, es error de pull y lo demás sigue', async () => {
    const r = await procesarLiquidacionesExternas({
      ...base, lectoresPull: async () => { throw new Error('base caída'); }, entregasCorreo: async () => correoOk,
    }, 10);
    expect(r.pull).toMatchObject({ flotas: 0, errores: 1 });
    expect(r.correo).toEqual(correoOk);
    expect(orden).toContain('whatsapp');
  });

  it('una fase de correo que lanza NO tumba WhatsApp y deja `errores: 1` para que el cron diga parcial', async () => {
    trabajo = [];
    const r = await procesarLiquidacionesExternas({
      ...base, entregasCorreo: async () => { throw new Error('resend caído'); },
    }, 10);
    expect(r.correo).toMatchObject({ errores: 1, enviadas: 0 });
    expect(orden).toEqual(['whatsapp']);
    expect(logError).toHaveBeenCalled();
  });

  it('el resumen de correo conserva `sinConfigurar` (el cron lo trata como parcial)', async () => {
    const r = await procesarLiquidacionesExternas({
      ...base, entregasCorreo: async () => ({ ...correoOk, sinConfigurar: 3 }),
    }, 10);
    expect(r.correo?.sinConfigurar).toBe(3);
  });

  it('el lote de correo se acota a LIMITE_POR_PASADA (25) aunque el lote de WhatsApp sea de 50', async () => {
    const entregasCorreo = vi.fn(async (_l: number) => correoOk);
    await procesarLiquidacionesExternas({ ...base, entregasCorreo }, 50);
    expect(entregasCorreo).toHaveBeenCalledWith(LOTE_CORREO, undefined);
    expect(LOTE_CORREO).toBe(LIMITE_POR_PASADA);
    expect(LOTE_CORREO).toBeLessThanOrEqual(25);
  });

  it('sin las fases en deps, el resumen queda como siempre (sin `pull` ni `correo`)', async () => {
    const r = await procesarLiquidacionesExternas(base, 10);
    expect(r).not.toHaveProperty('pull');
    expect(r).not.toHaveProperty('correo');
  });

  it('por omisión: las fases están cableadas y el pull sin conector no lee a nadie', async () => {
    expect(dependenciasPorOmision.entregasCorreo).toBeTypeOf('function');
    expect(await dependenciasPorOmision.lectoresPull()).toEqual([]);
  });
});


describe('A37-S09-02: reloj de la pasada', () => {
  it('con el reloj agotado desde el inicio no se pide el pull ni el correo, y se avisa cortadoPorReloj', async () => {
    const pullDeFlota = vi.fn(async () => pullOk());
    const entregasCorreo = vi.fn(async () => correoOk);
    const r = await procesarLiquidacionesExternas({
      ...base, lectoresPull: async () => [{ tenantId: 't-1', lector }], pullDeFlota, entregasCorreo,
    }, 10, Date.now() - 1);
    expect(pullDeFlota).not.toHaveBeenCalled();
    expect(entregasCorreo).not.toHaveBeenCalled();
    expect(r.cortadoPorReloj).toBe(true);
  });
  it('le pasa el techo al pull de cada flota', async () => {
    const pullDeFlota = vi.fn(async (_t: string, _l: unknown, o?: { venceEn?: number }) => { orden.push(`pull:vence=${o?.venceEn !== undefined}`); return pullOk(); });
    await procesarLiquidacionesExternas({
      ...base, lectoresPull: async () => [{ tenantId: 't-1', lector }], pullDeFlota, entregasCorreo: async () => correoOk,
    }, 10, Date.now() + 60_000);
    expect(orden).toContain('pull:vence=true');
  });
  it('un pull que se CUELGA no deja sin correr las entregas de WhatsApp (techo propio de 20 s)', async () => {
    vi.useFakeTimers();
    try {
      trabajo = [];
      const p = procesarLiquidacionesExternas({
        ...base, lectoresPull: async () => [{ tenantId: 't-1', lector }],
        pullDeFlota: () => new Promise<ResultadoPull>(() => {}), entregasCorreo: async () => correoOk,
      }, 10, Date.now() + 40_000);
      await vi.advanceTimersByTimeAsync(21_000);
      const r = await p;
      expect(orden).toContain('whatsapp');
      expect(r.pull?.cortadasPorReloj).toBe(1);
      expect(r.cortadoPorReloj).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('el pull corta las flotas restantes cuando el reloj se agota a la mitad', async () => {
    const venceEn = Date.now() + 60_000;
    let llamadas = 0;
    const pullDeFlota = vi.fn(async () => { llamadas++; if (llamadas === 1) vi.setSystemTime(venceEn + 1); return pullOk(); });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const r = await procesarLiquidacionesExternas({
        ...base,
        lectoresPull: async () => [{ tenantId: 't-1', lector }, { tenantId: 't-2', lector }, { tenantId: 't-3', lector }],
        pullDeFlota, entregasCorreo: async () => correoOk,
      }, 10, venceEn);
      expect(pullDeFlota).toHaveBeenCalledTimes(1);
      expect(r.pull?.cortadasPorReloj).toBe(2);
      expect(r.cortadoPorReloj).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F26 (escaneo de seguridad del 2-dic-2026): un TMS lento no puede quedarse con toda la fase de pull.
//
// La fase recorre las flotas en serie bajo un presupuesto compartido (20 s). Cada flota recibía el MISMO techo (el de la fase) y su
// lector no sabía de él: una flota cuyo endpoint se arrastra (o es hostil) se gastaba el presupuesto entero y, como el orden es fijo, las
// que seguían en la fila se quedaban sin turno en TODAS las pasadas. Ahora cada flota recibe la parte justa de lo que QUEDA del reloj
// entre ella y las que siguen, y se la fija a su lector (`acotarTiempo`) para que reintentos, esperas y páginas se detengan ahí.
// ═══════════════════════════════════════════════════════════════════════════
describe('F26: el reloj del pull se reparte entre las flotas', () => {
  const T0 = Date.parse('2026-12-03T12:00:00.000Z');
  const conRelojFijo = async (f: () => Promise<void>) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try { vi.setSystemTime(T0); await f(); } finally { vi.useRealTimers(); }
  };
  const tres = [{ tenantId: 't-1', lector }, { tenantId: 't-2', lector }, { tenantId: 't-3', lector }];

  it('cada flota recibe SU parte de lo que queda del reloj (1/3, 1/2, todo lo que queda), no el techo entero de la fase', async () => {
    await conRelojFijo(async () => {
      const vencimientos: number[] = [];
      const pullDeFlota = vi.fn(async (_t: string, _l: unknown, o?: { venceEn?: number }) => { vencimientos.push((o?.venceEn ?? 0) - T0); return pullOk(); });
      await procesarLiquidacionesExternas({ ...base, lectoresPull: async () => tres, pullDeFlota, entregasCorreo: async () => correoOk }, 10, T0 + 120_000);
      // El techo de la fase es min(reloj de la corrida, 20 s) = 20 s. Con el tiempo detenido: 20/3, 20/2 y 20/1.
      expect(vencimientos).toEqual([6_666, 10_000, 20_000]);
    });
  });

  it('con UNA sola flota el pull tiene todo el reloj de la fase, como antes (el camino real de hoy no cambia)', async () => {
    await conRelojFijo(async () => {
      const vencimientos: number[] = [];
      const pullDeFlota = vi.fn(async (_t: string, _l: unknown, o?: { venceEn?: number }) => { vencimientos.push((o?.venceEn ?? 0) - T0); return pullOk(); });
      await procesarLiquidacionesExternas({ ...base, lectoresPull: async () => [tres[0]], pullDeFlota, entregasCorreo: async () => correoOk }, 10, T0 + 120_000);
      expect(vencimientos).toEqual([20_000]);
    });
  });

  it('una flota que se gasta SU parte completa no deja sin turno a las que siguen (antes se quedaban en `cortadasPorReloj`)', async () => {
    await conRelojFijo(async () => {
      const pullDeFlota = vi.fn(async (t: string, _l: unknown, o?: { venceEn?: number }) => {
        orden.push(`pull:${t}`);
        if (t !== 't-1') return pullOk();
        vi.setSystemTime(o!.venceEn!); // el TMS de t-1 se arrastra hasta el último milisegundo que se le concedió
        return pullOk({ estado: 'error', error: 'TmsNoDisponible: se agotó el tiempo' });
      });
      const r = await procesarLiquidacionesExternas({ ...base, lectoresPull: async () => tres, pullDeFlota, entregasCorreo: async () => correoOk }, 10, T0 + 120_000);
      expect(orden.filter((x) => x.startsWith('pull:'))).toEqual(['pull:t-1', 'pull:t-2', 'pull:t-3']);
      expect(r.pull).toMatchObject({ flotas: 3, errores: 1 });
      expect(r.pull?.cortadasPorReloj).toBeUndefined();
      expect(r.cortadoPorReloj).toBeUndefined();
    });
  });

  it('antes de cada pull, la flota le dice a su lector hasta cuándo puede trabajar: el MISMO instante que recibe el pull', async () => {
    await conRelojFijo(async () => {
      const acotar1 = vi.fn((v: number) => { orden.push(`acotar:t-1:${v - T0}`); });
      const acotar2 = vi.fn((v: number) => { orden.push(`acotar:t-2:${v - T0}`); });
      const pullDeFlota = vi.fn(async (t: string, _l: unknown, o?: { venceEn?: number }) => { orden.push(`pull:${t}:${(o?.venceEn ?? 0) - T0}`); return pullOk(); });
      await procesarLiquidacionesExternas({
        ...base,
        lectoresPull: async () => [{ tenantId: 't-1', lector, acotarTiempo: acotar1 }, { tenantId: 't-2', lector, acotarTiempo: acotar2 }],
        pullDeFlota, entregasCorreo: async () => correoOk,
      }, 10, T0 + 120_000);
      expect(orden.filter((x) => /^(acotar|pull)/.test(x))).toEqual(['acotar:t-1:10000', 'pull:t-1:10000', 'acotar:t-2:20000', 'pull:t-2:20000']);
      expect(acotar1).toHaveBeenCalledTimes(1);
    });
  });

  it('un lector sin `acotarTiempo` (dobles de prueba, otros orígenes) se lee como siempre', async () => {
    const pullDeFlota = vi.fn(async () => pullOk());
    const r = await procesarLiquidacionesExternas({
      ...base, lectoresPull: async () => [{ tenantId: 't-1', lector }], pullDeFlota, entregasCorreo: async () => correoOk,
    }, 10, Date.now() + 60_000);
    expect(pullDeFlota).toHaveBeenCalledTimes(1);
    expect(r.pull).toMatchObject({ flotas: 1, errores: 0 });
  });

  it('si `acotarTiempo` lanza, esa flota cuenta como error y las demás siguen (la fase no se cae)', async () => {
    const pullDeFlota = vi.fn(async (t: string) => { orden.push(`pull:${t}`); return pullOk(); });
    const r = await procesarLiquidacionesExternas({
      ...base,
      lectoresPull: async () => [{ tenantId: 't-1', lector, acotarTiempo: () => { throw new Error('operador@ejemplo.test'); } }, { tenantId: 't-2', lector }],
      pullDeFlota, entregasCorreo: async () => correoOk,
    }, 10, Date.now() + 60_000);
    expect(orden.filter((x) => x.startsWith('pull:'))).toEqual(['pull:t-2']);
    expect(r.pull).toMatchObject({ flotas: 2, errores: 1, error: 'Error' });
    expect(JSON.stringify(r)).not.toContain('@');
  });
});
