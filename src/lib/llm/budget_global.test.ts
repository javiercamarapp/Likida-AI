import { describe, it, expect, vi, beforeEach } from 'vitest';

// C20 (auditoría 30-nov-2026, R04-10): no había techo GLOBAL de gasto de IA; el máximo crecía con N flotas × su techo. Con
// `LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD` fijada, la reserva compara el gasto de HOY de toda la plataforma (`resumen_costo_ia`) contra
// ese techo y falla cerrado. Sin la variable no cambia nada (ni una consulta de más).

const rpc = vi.hoisted(() => vi.fn());
const loggerError = vi.hoisted(() => vi.fn());
const loggerWarn = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc }) }));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: loggerWarn, error: loggerError } }));

const { createLlmBudget, reserveLlmBudget, LlmBudgetExceededError, olvidarTopesDeTenant, topeGlobalDiarioUsd } = await import('./budget');

const RUN = '00000000-0000-4000-8000-0000000000b1';
let gastoHoy = 0;
const llamadas = (fn: string) => rpc.mock.calls.filter((c) => c[0] === fn);

beforeEach(() => {
  vi.unstubAllEnvs();
  olvidarTopesDeTenant();
  loggerError.mockClear();
  loggerWarn.mockClear();
  gastoHoy = 0;
  rpc.mockReset().mockImplementation(async (fn: string) => (fn === 'resumen_costo_ia'
    ? { data: { totales: { n: 1, costoUsd: gastoHoy, tokensIn: 0, tokensOut: 0 } }, error: null }
    : { data: 'ok', error: null }));
});

describe('techo global diario de IA', () => {
  it('sin la variable no hay techo global ni consulta de más', async () => {
    expect(topeGlobalDiarioUsd()).toBeNull();
    await reserveLlmBudget(createLlmBudget('flota-1', RUN, 'interactivo'), 0.05);
    expect(llamadas('resumen_costo_ia')).toHaveLength(0);
    expect(llamadas('reservar_presupuesto_llm')).toHaveLength(1);
  });

  it('una variable inválida (texto, cero, negativa) no fija techo', () => {
    for (const v of ['abc', '0', '-3']) {
      vi.stubEnv('LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD', v);
      expect(topeGlobalDiarioUsd()).toBeNull();
    }
  });

  it('por debajo del techo reserva normal, y lee el gasto desde el inicio del día en México', async () => {
    vi.stubEnv('LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD', '100');
    gastoHoy = 40;
    await reserveLlmBudget(createLlmBudget('flota-1', RUN, 'interactivo'), 0.05);
    expect(llamadas('reservar_presupuesto_llm')).toHaveLength(1);
    const args = llamadas('resumen_costo_ia')[0][1] as { p_desde: string };
    expect(Number.isFinite(Date.parse(args.p_desde))).toBe(true);
  });

  it('al tocar el techo global falla cerrado con scope global y NO reserva', async () => {
    vi.stubEnv('LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD', '100');
    gastoHoy = 99.99;
    const e = await reserveLlmBudget(createLlmBudget('flota-1', RUN, 'interactivo'), 0.05).catch((x) => x);
    expect(e).toBeInstanceOf(LlmBudgetExceededError);
    expect(e.scope).toBe('global');
    expect(e.limitUsd).toBe(100);
    expect(llamadas('reservar_presupuesto_llm')).toHaveLength(0);
    expect(loggerError).toHaveBeenCalledWith('presupuesto_llm.tope_global', expect.objectContaining({ topeUsd: 100 }));
  });

  it('al pasar el 80 % avisa (warn) sin frenar', async () => {
    vi.stubEnv('LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD', '100');
    gastoHoy = 85;
    await reserveLlmBudget(createLlmBudget('flota-1', RUN, 'interactivo'), 0.05);
    expect(llamadas('reservar_presupuesto_llm')).toHaveLength(1);
    expect(loggerWarn).toHaveBeenCalledWith('presupuesto_llm.tope_global_80', expect.objectContaining({ topeUsd: 100 }));
  });

  it('el gasto global se cachea: dos reservas seguidas, una lectura', async () => {
    vi.stubEnv('LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD', '100');
    const b = createLlmBudget('flota-1', RUN, 'interactivo');
    await reserveLlmBudget(b, 0.05);
    await reserveLlmBudget(b, 0.05);
    expect(llamadas('resumen_costo_ia')).toHaveLength(1);
  });

  it('si no se puede leer el gasto global, falla cerrado (gastar menos, no más)', async () => {
    vi.stubEnv('LIKIDA_LLM_GLOBAL_DAILY_BUDGET_USD', '100');
    rpc.mockImplementation(async (fn: string) => (fn === 'resumen_costo_ia' ? { data: null, error: { message: 'caída' } } : { data: 'ok', error: null }));
    const e = await reserveLlmBudget(createLlmBudget('flota-1', RUN, 'interactivo'), 0.05).catch((x) => x);
    expect(e).toBeInstanceOf(LlmBudgetExceededError);
    expect(e.scope).toBe('global');
    expect(llamadas('reservar_presupuesto_llm')).toHaveLength(0);
  });
});
