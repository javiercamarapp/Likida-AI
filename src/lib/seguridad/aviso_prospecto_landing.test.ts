import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// F10 / F55 (escaneo 2-dic-2026) — el aviso al operador por un prospecto de la calculadora pública se agrupa por ventana.
//
// Aquí NO se doblan ni el límite de tasa ni `alertarOperador`: se usan los REALES (memoria, sin Redis) y solo se dobla el envío
// del correo. Lo que se mide es lo que importa: cuántos correos SALEN de verdad cuando llegan muchos prospectos.
// ═══════════════════════════════════════════════════════════════════════════

const enviarCorreo = vi.fn();
vi.mock('@/lib/correo/enviar', () => ({
  enviarCorreo: (...a: unknown[]) => enviarCorreo(...a),
  correoConfigurado: () => true,
}));
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger, redactarTexto: (s: string) => s }));

type Correo = { asunto: string; titulo: string; tono: string; datos: Array<[string, string]>; parrafos: string[] };

/** Módulos frescos por prueba: el piso de la alerta y los contadores viven en la memoria del módulo. */
async function cargar() {
  vi.resetModules();
  const aviso = await import('./aviso_prospecto_landing');
  const cupos = await import('./cupos_formularios_publicos');
  const alerta = await import('@/lib/observability/alerta');
  return { ...aviso, ...cupos, PISO_ALERTA_MS: alerta.PISO_ALERTA_MS };
}

const correos = (): Correo[] => enviarCorreo.mock.calls.map((c) => c[1] as Correo);
const dato = (c: Correo, llave: string) => c.datos.find(([k]) => k === llave)?.[1];

const CIFRAS = { unidades: 35, litros: 10_000, casetas: 116_000 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T15:00:00.000Z'));
  vi.stubEnv('ALERTA_EMAIL', 'javier@likida.ai');
  vi.stubEnv('ALERTA_WA', '');
  vi.stubEnv('UPSTASH_REDIS_REST_URL', '');
  vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', '');
  enviarCorreo.mockReset().mockResolvedValue({ ok: true, id: 'correo-1' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('la ventana de los avisos', () => {
  it('es el piso de `alertarOperador`: si uno cambia, el otro tiene que cambiar con él', async () => {
    const { VENTANA_AVISOS_LANDING_MS, PISO_ALERTA_MS } = await cargar();
    expect(VENTANA_AVISOS_LANDING_MS).toBe(PISO_ALERTA_MS);
  });
});

describe('escalonDeAviso — la mayor potencia de dos que no pasa del conteo', () => {
  it.each([
    [1, 1], [2, 2], [3, 2], [4, 4], [7, 4], [8, 8], [63, 32], [64, 64], [200, 128], [2.9, 2],
    [0, 1], [-5, 1], [Number.NaN, 1], [Number.POSITIVE_INFINITY, 1],
  ])('n=%s → escalón %s', async (n, esperado) => {
    const { escalonDeAviso } = await cargar();
    expect(escalonDeAviso(n)).toBe(esperado);
  });
});

describe('avisarProspectoLanding — con la alerta y el límite reales', () => {
  it('un prospecto → UN correo, informativo (no «Falló»), con el conteo y sin identificadores', async () => {
    const { avisarProspectoLanding } = await cargar();
    expect(await avisarProspectoLanding(CIFRAS)).toBe(true);

    const [c] = correos();
    expect(correos()).toHaveLength(1);
    expect(c.asunto).toContain('calculadora');
    expect(c.asunto).not.toContain('Falló');
    expect(c.tono).toBe('neutral');
    expect(dato(c, 'nuevosEnLaVentana')).toBe('1');
    expect(dato(c, 'unidades')).toBe('35');
    expect(c.datos.map(([k]) => k)).not.toContain('prospectoId');
    expect(JSON.stringify(c.datos)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  });

  it('el primero y el segundo prospecto de la hora tienen cada uno su correo (al ritmo normal no se pierde nada)', async () => {
    const { avisarProspectoLanding } = await cargar();
    await avisarProspectoLanding(CIFRAS);
    await avisarProspectoLanding(CIFRAS);
    expect(correos().map((c) => dato(c, 'nuevosEnLaVentana'))).toEqual(['1', '2']);
  });

  it('200 prospectos en la misma hora (el cupo diario entero): salen 8 correos, no 200, con el conteo creciente', async () => {
    const { avisarProspectoLanding } = await cargar();
    for (let i = 0; i < 200; i++) await avisarProspectoLanding(CIFRAS);

    expect(correos()).toHaveLength(8);
    expect(correos().map((c) => dato(c, 'nuevosEnLaVentana'))).toEqual(['1', '2', '4', '8', '16', '32', '64', '128']);
  });

  it('pasada la ventana (una hora) el siguiente prospecto vuelve a avisar, con el conteo reiniciado', async () => {
    const { avisarProspectoLanding, PISO_ALERTA_MS } = await cargar();
    for (let i = 0; i < 10; i++) await avisarProspectoLanding(CIFRAS);
    const antes = correos().length;

    vi.setSystemTime(new Date(Date.now() + PISO_ALERTA_MS + 1_000));
    await avisarProspectoLanding(CIFRAS);

    expect(correos()).toHaveLength(antes + 1);
    expect(dato(correos()[antes], 'nuevosEnLaVentana')).toBe('1');
  });

  it('una cifra ausente se dice «sin dato», jamás 0', async () => {
    const { avisarProspectoLanding } = await cargar();
    await avisarProspectoLanding({ unidades: null, litros: null, casetas: null });
    const [c] = correos();
    expect(dato(c, 'unidades')).toBe('sin dato');
    expect(dato(c, 'litrosMes')).toBe('sin dato');
    expect(dato(c, 'casetasMes')).toBe('sin dato');
  });

  it('nunca lanza aunque el correo no salga: devuelve false', async () => {
    enviarCorreo.mockResolvedValue({ ok: false, motivo: 'proveedor_caido' });
    const { avisarProspectoLanding } = await cargar();
    await expect(avisarProspectoLanding(CIFRAS)).resolves.toBe(false);
  });
});

describe('avisarTopeGlobalLanding', () => {
  it('pedido 50 veces (una por cada visitante rechazado) sale UN correo por hora', async () => {
    const { avisarTopeGlobalLanding, TOPE_ALTAS_CALCULADORA_DIA } = await cargar();
    for (let i = 0; i < 50; i++) await avisarTopeGlobalLanding(TOPE_ALTAS_CALCULADORA_DIA);
    expect(correos()).toHaveLength(1);
    expect(dato(correos()[0], 'tope')).toBe(String(TOPE_ALTAS_CALCULADORA_DIA));
  });
});
