import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 24, TC-N1 / WA-1 / OP-P7 (CRÍTICO) — EL TECHO DIARIO DE IA ES POR
// FLOTA, y el error de tope se reconoce aunque venga envuelto.
//
// Antes: UNA env global ($5.00) para todas las flotas; con 500 viajes/día el
// tope caía a media mañana y subirlo arrastraba a todas. Aquí se fija:
//   · `tenant.config.presupuestoLlmUsdDia` gana a la env;
//   · sin llave, el techo se DERIVA del plan (viajes/día × costo por viaje),
//     acotado entre el piso y `LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD`;
//   · sin plan, el piso de siempre; base caída → piso y se dice;
//   · un límite explícito del llamador (runner) no se toca;
//   · el primer `tope_tenant` del día por flota avisa al operador, UNA vez;
//   · `esErrorDePresupuesto` atraviesa el envoltorio.
// ═══════════════════════════════════════════════════════════════════════════

const rpc = vi.hoisted(() => vi.fn());
const tablas = vi.hoisted(() => new Map<string, { data: unknown; error: { message: string } | null }>());
const alertar = vi.hoisted(() => vi.fn(async () => true));
const loggerError = vi.hoisted(() => vi.fn());
const loggerInfo = vi.hoisted(() => vi.fn());

function consulta(tabla: string) {
  const responder = async () => tablas.get(tabla) ?? { data: null, error: null };
  const b: Record<string, unknown> = {};
  Object.assign(b, {
    select: () => b, eq: () => b, in: () => b,
    maybeSingle: () => responder(),
  });
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ rpc, from: (t: string) => consulta(t) }) }));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (query: unknown) => query }));
vi.mock('@/lib/logger', () => ({ logger: { info: loggerInfo, warn: vi.fn(), error: loggerError } }));
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: alertar }));

const {
  createLlmBudget, reserveLlmBudget, LlmBudgetExceededError, esErrorDePresupuesto,
  topeDerivadoDelPlan, topeDiarioDelTenant, olvidarTopesDeTenant, LLAVE_PRESUPUESTO_LLM_TENANT,
} = await import('./budget');
const { COSTO_ESTIMADO_USD } = await import('./models');

const RUN = '00000000-0000-4000-8000-0000000000a1';
const reservaEnviada = () => rpc.mock.calls.find((c) => c[0] === 'reservar_presupuesto_llm')?.[1] as
  | { p_tope_tenant_usd: number; p_reserva_interactivo_usd: number }
  | undefined;

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: 'ok', error: null });
  tablas.clear();
  alertar.mockClear();
  loggerError.mockClear();
  loggerInfo.mockClear();
  olvidarTopesDeTenant();
  vi.unstubAllEnvs();
});

describe('el techo diario que llega a la RPC sale de la FLOTA, no de una env global', () => {
  it('tenant.config.presupuestoLlmUsdDia gana a la env: la RPC recibe el de la flota', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 40 } }, error: null });
    const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBe(40);
    // La reserva interactiva se recalcula sobre el techo REAL (0.4 × 40).
    expect(reservaEnviada()?.p_reserva_interactivo_usd).toBeCloseTo(16, 6);
    expect(budget.origenTope).toBe('tenant');
  });

  it('sin llave, el techo se deriva del plan: viajes/día × costo por viaje, dentro de [piso, techo]', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD', '60');
    tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
    // AUDITORÍA 25 (REND-A4): con la constante corregida ($0.18, medida —antes
    // $0.05, banda de diseño) 15,000 viajes/mes YA PASA el techo por defecto de
    // $60/día (ver la prueba de abajo). Aquí se usa un plan más chico para
    // seguir probando el camino sin acotar: derivado > piso y < techo.
    tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 8_000 } }, error: null });
    const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    const esperado = (8_000 / 30) * COSTO_ESTIMADO_USD.viajeCompleto;
    expect(esperado).toBeGreaterThan(5);
    expect(esperado).toBeLessThan(60);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBeCloseTo(esperado, 4);
    expect(budget.origenTope).toBe('plan');
  });

  // AUDITORÍA 25, ALTO (REND-A4): éste es el escenario exacto de la auditoría
  // — una flota de 15,000 viajes/mes. Con el $0.05 declarado (falso) el
  // derivado daba ~$27/día y CABÍA cómodo bajo el techo de $60, dando una
  // falsa sensación de holgura. Con el costo MEDIDO ($0.18/liquidación) el
  // derivado real es ~$92/día: pasa el techo, y `topeDerivadoDelPlan` lo
  // acota ahí — a la vista, no en silencio. Subir el techo por defecto es una
  // decisión de producto (cuánto puede gastar una flota grande por día) que
  // esta auditoría no toca; lo que sí corrige es que el número del que ese
  // techo se deriva ya no mienta.
  it('REND-A4: una flota de 15,000 viajes/mes con el costo medido pasa el techo por defecto, y queda acotada ahí', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD', '60');
    tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
    tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 15_000 } }, error: null });
    const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    const derivadoReal = (15_000 / 30) * COSTO_ESTIMADO_USD.viajeCompleto;
    expect(derivadoReal).toBeGreaterThan(60); // el punto de esta prueba
    expect(reservaEnviada()?.p_tope_tenant_usd).toBeCloseTo(60, 6);
    expect(budget.origenTope).toBe('plan');
  });

  it('el derivado se acota: un plan chico no baja del piso y uno enorme no pasa del techo', () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD', '60');
    expect(topeDerivadoDelPlan(100)).toBe(5);          // 3.3 viajes/día ≈ $0.18 → piso
    expect(topeDerivadoDelPlan(1_000_000)).toBe(60);   // → techo
    expect(topeDerivadoDelPlan(0)).toBe(5);
    expect(topeDerivadoDelPlan(Number.NaN)).toBe(5);
  });

  // RE-AUDITORÍA 25, FASE 3 (CAP-1, MEDIO): el techo por defecto (sin la env
  // MAX fijada) ya no es el $60 puesto a mano que la auditoría 25 midió y no
  // subió — se deriva de `COSTO_ESTIMADO_USD.viajeCompleto` con margen. Una
  // flota de 15,000 viajes/mes (~500/día, el volumen objetivo de
  // la documentación interna) YA NO se acota en el freno por defecto.
  it('CAP-1: sin env MAX fijada, una flota de 15,000 viajes/mes no se acota en el techo por defecto', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
    tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 15_000 } }, error: null });
    const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    const derivadoReal = (15_000 / 30) * COSTO_ESTIMADO_USD.viajeCompleto;
    expect(derivadoReal).toBeGreaterThan(60); // el $60 viejo ya no alcanza
    expect(reservaEnviada()?.p_tope_tenant_usd).toBeCloseTo(derivadoReal, 4);
    expect(budget.origenTope).toBe('plan');
  });

  it('sin llave y sin suscripción (o plan cuyo embed no vino) queda el piso de siempre', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '7');
    tablas.set('tenant', { data: { config: null }, error: null });
    tablas.set('suscripcion', { data: null, error: null });
    const budget = createLlmBudget('g3m', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBe(7);
    expect(budget.origenTope).toBe('piso');
    olvidarTopesDeTenant();
    rpc.mockClear();
    tablas.set('suscripcion', { data: { plan: null }, error: null });
    const b2 = createLlmBudget('g3m', RUN, 'interactivo');
    await reserveLlmBudget(b2, 0.05);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBe(7);
  });

  // AUDITORÍA OLA 1, #17: el plan 'empresa' se inserta con limite_viajes_mes NULL
  // (0052) y ese NULL caía al piso de $5/día — ~27 viajes de IA al día para una
  // flota de 250 camiones. Ilimitado no es «sin dato».
  describe('plan sin límite de viajes (empresa): el techo es el de escala, no el piso', () => {
    it('limite_viajes_mes NULL deriva el techo por defecto y se rotula "plan"', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      tablas.set('tenant', { data: { config: null }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
      await reserveLlmBudget(budget, 0.05);
      const techoEscala = Number((500 * COSTO_ESTIMADO_USD.viajeCompleto * 1.5).toFixed(2));
      expect(techoEscala).toBeGreaterThan(100);
      expect(reservaEnviada()?.p_tope_tenant_usd).toBeCloseTo(techoEscala, 4);
      expect(budget.origenTope).toBe('plan');
      // y entra con holgura a los ~5,000 viajes/mes de una flota de 250 camiones
      expect(techoEscala).toBeGreaterThan((5_000 / 30) * COSTO_ESTIMADO_USD.viajeCompleto);
    });

    // C20 (auditoría 30-nov-2026): la DEMO tenía una suscripción sembrada al plan ilimitado y recibía el techo de escala.
    it('C20: una cuenta DEMO (nombre «DEMO …») NO hereda el techo de su suscripción: queda en el piso', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      tablas.set('tenant', { data: { config: null, nombre: 'DEMO GENERAL', plan: 'demo' }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
      await reserveLlmBudget(budget, 0.05);
      expect(reservaEnviada()?.p_tope_tenant_usd).toBe(5);
      expect(budget.origenTope).toBe('piso');
    });

    // N2 (re-auditoría 1-dic-2026): la flota real en prueba tiene `tenant.plan = 'demo'` y una suscripción viva: hereda su techo.
    it('N2: una flota real con plan demo (nombre sin «DEMO ») sí hereda el techo de su suscripción', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      tablas.set('tenant', { data: { config: null, nombre: 'Flota Piloto', plan: 'demo' }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      const budget = createLlmBudget('flota-piloto', RUN, 'interactivo');
      await reserveLlmBudget(budget, 0.05);
      expect(budget.origenTope).toBe('plan');
      expect(reservaEnviada()?.p_tope_tenant_usd).toBeGreaterThan(5);
    });

    it('C20: la llave declarada de una cuenta DEMO sí cuenta (es una decisión explícita desde /admin/techo-ia)', async () => {
      tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 12 }, nombre: 'DEMO GENERAL' }, error: null });
      const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
      await reserveLlmBudget(budget, 0.05);
      expect(reservaEnviada()?.p_tope_tenant_usd).toBe(12);
    });

    it('el plan puede venir como arreglo de uno (embed de PostgREST)', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      tablas.set('tenant', { data: { config: null }, error: null });
      tablas.set('suscripcion', { data: { plan: [{ limite_viajes_mes: null }] }, error: null });
      const r = await topeDiarioDelTenant('emp-arreglo');
      expect(r.origen).toBe('plan');
      expect(r.topeUsd).toBeGreaterThan(100);
    });

    it('respeta LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD si se fijó', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD', '80');
      tablas.set('tenant', { data: { config: null }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      expect((await topeDiarioDelTenant('emp-max')).topeUsd).toBe(80);
    });

    it('nunca queda por debajo del piso aunque el MAX sea menor', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '50');
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD', '10');
      tablas.set('tenant', { data: { config: null }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      expect((await topeDiarioDelTenant('emp-piso')).topeUsd).toBe(50);
    });

    it('la llave declarada de la flota sigue ganando al plan ilimitado', async () => {
      tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 250 } }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      const r = await topeDiarioDelTenant('emp-llave');
      expect(r).toEqual({ topeUsd: 250, origen: 'tenant' });
    });

    it('un plan con límite 0 o inválido NO es ilimitado: sigue en el piso', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      tablas.set('tenant', { data: { config: null }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 0 } }, error: null });
      expect(await topeDiarioDelTenant('emp-cero')).toEqual({ topeUsd: 5, origen: 'piso' });
    });

    it('con el techo de escala, el reparto por propósito deja a ocr_lote y fondo más que el piso', async () => {
      vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
      tablas.set('tenant', { data: { config: null }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: null } }, error: null });
      const budget = createLlmBudget('emp-lote', RUN, 'ocr_lote');
      await reserveLlmBudget(budget, 0.05);
      // la reserva del camino interactivo (0.4 × techo) ya no es $2 sino ~$55
      expect(reservaEnviada()!.p_reserva_interactivo_usd).toBeGreaterThan(40);
    });
  });

  it('una llave inválida (texto, cero, negativo) no cuenta: cae al plan/piso, no a NaN', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    for (const malo of ['40', 0, -3, null]) {
      olvidarTopesDeTenant();
      rpc.mockClear();
      tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: malo } }, error: null });
      const budget = createLlmBudget('flota-x', RUN, 'interactivo');
      await reserveLlmBudget(budget, 0.05);
      expect(reservaEnviada()?.p_tope_tenant_usd, String(malo)).toBe(5);
    }
  });

  it('base caída al leer el techo: se aplica el PISO y se dice (fallar cerrado es gastar menos)', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    tablas.set('tenant', { data: null, error: { message: 'connection refused' } });
    const budget = createLlmBudget('flota-caida', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBe(5);
    expect(loggerError).toHaveBeenCalledWith('presupuesto_llm.tope_tenant_ilegible', expect.objectContaining({ tenantId: 'flota-caida' }));
  });

  it('un límite EXPLÍCITO más estricto que el de la flota (el runner) manda', async () => {
    tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 40 } }, error: null });
    const budget = createLlmBudget('flota-runner', RUN, 'fondo', { maxTenantDailyUsd: 2 });
    await reserveLlmBudget(budget, 0.05);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBe(2);
    expect(budget.origenTope).toBe('explicito');
  });

  // A37-S60-06: un agente de fondo con presupuesto_dia_usd mayor que el techo de la flota
  // dejaba sumar gasto tenant-wide por encima de ese techo. El explícito no sube el techo.
  it('A37-S60-06: un límite EXPLÍCITO mayor que el techo de la flota NO lo sube: gana el de la flota', async () => {
    tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 3 } }, error: null });
    const budget = createLlmBudget('flota-runner-alto', RUN, 'fondo', { maxTenantDailyUsd: 50 });
    await reserveLlmBudget(budget, 0.05);
    expect(reservaEnviada()?.p_tope_tenant_usd).toBe(3);
    expect(budget.origenTope).toBe('tenant');
    expect(budget.maxTenantDailyUsd).toBe(3);
  });

  // AUDITORÍA 28, REN-A1 (mecánico): `topeDerivadoDelPlan` acota con
  // `Math.max(derivado, piso)`, así que un plan chico puede "derivarse" y aun
  // así devolver EXACTAMENTE el piso. Antes el rótulo decía 'plan' de
  // cualquier forma; ahora dice la verdad de dónde salió el número.
  it('REN-A1: un plan chico (demo 50, flota base 500) cuyo derivado NO supera el piso se rotula "piso", no "plan"', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    for (const limiteViajesMes of [50, 500]) {
      olvidarTopesDeTenant();
      rpc.mockClear();
      tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
      tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: limiteViajesMes } }, error: null });
      const budget = createLlmBudget('flota-chica', RUN, 'interactivo');
      await reserveLlmBudget(budget, 0.05);
      expect(reservaEnviada()?.p_tope_tenant_usd, String(limiteViajesMes)).toBe(5);
      expect(budget.origenTope, String(limiteViajesMes)).toBe('piso');
    }
  });

  it('REN-A1: cuando el derivado SÍ supera el piso, sigue siendo "plan" (no se movió el caso sano)', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_MAX_USD', '60');
    tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
    tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 8_000 } }, error: null });
    const budget = createLlmBudget('flota-grande', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    expect(budget.origenTope).toBe('plan');
  });

  it('REN-A1: cuando el piso gana, se registra UNA vez (al llenar la caché, no por reserva)', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
    tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 500 } }, error: null });
    const budget = createLlmBudget('flota-base', RUN, 'interactivo');
    await reserveLlmBudget(budget, 0.05);
    await reserveLlmBudget(budget, 0.05);   // segunda reserva: mismo budget, caché sigue viva
    expect(loggerInfo).toHaveBeenCalledTimes(1);
    expect(loggerInfo).toHaveBeenCalledWith('presupuesto_llm.tope_plan_bajo_piso', expect.objectContaining({
      tenantId: 'flota-base', limiteViajesMes: 500, pisoUsd: 5,
    }));
  });

  it('REN-A1: la alerta presupuesto_ia.tope_tenant reporta origenTope "piso" para el plan que no lo superó', async () => {
    vi.stubEnv('LIKIDA_LLM_TENANT_DAILY_BUDGET_USD', '5');
    tablas.set('tenant', { data: { config: { politica: [{ concepto: 'diesel' }] } }, error: null });
    tablas.set('suscripcion', { data: { plan: { limite_viajes_mes: 500 } }, error: null });
    rpc.mockResolvedValue({ data: 'tope_tenant', error: null });
    const budget = createLlmBudget('flota-alerta', RUN, 'interactivo');
    await expect(reserveLlmBudget(budget, 0.05)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(alertar).toHaveBeenCalledWith('presupuesto_ia.tope_tenant', expect.objectContaining({ origenTope: 'piso' }));
  });

  it('el techo se lee UNA vez por flota y se cachea: dos budgets, una lectura', async () => {
    tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 40 } }, error: null });
    const a = await topeDiarioDelTenant('flota-cache');
    tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 99 } }, error: null });
    const b = await topeDiarioDelTenant('flota-cache');
    expect(a).toEqual({ topeUsd: 40, origen: 'tenant' });
    expect(b).toEqual(a);
    olvidarTopesDeTenant();
    expect(await topeDiarioDelTenant('flota-cache')).toEqual({ topeUsd: 99, origen: 'tenant' });
  });
});

describe('el primer tope_tenant del día avisa al operador — una vez por flota', () => {
  it('tope_tenant → LlmBudgetExceededError(tenant) con el techo de la flota, y una alerta', async () => {
    tablas.set('tenant', { data: { config: { [LLAVE_PRESUPUESTO_LLM_TENANT]: 40 } }, error: null });
    rpc.mockResolvedValue({ data: 'tope_tenant', error: null });
    const budget = createLlmBudget('flota-demo', RUN, 'interactivo');
    await expect(reserveLlmBudget(budget, 0.05)).rejects.toMatchObject({ scope: 'tenant', limitUsd: 40 });
    expect(alertar).toHaveBeenCalledTimes(1);
    expect(alertar).toHaveBeenCalledWith('presupuesto_ia.tope_tenant', expect.objectContaining({ tenantId: 'flota-demo', topeUsd: 40, origenTope: 'tenant' }));

    // Los cientos de rebotes que siguen al primero NO vuelven a avisar.
    await expect(reserveLlmBudget(budget, 0.05)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    await expect(reserveLlmBudget(createLlmBudget('flota-demo', RUN, 'interactivo'), 0.05)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(alertar).toHaveBeenCalledTimes(1);
  });

  it('otra flota que toca su tope el mismo día SÍ avisa: el piso es por tenant', async () => {
    rpc.mockResolvedValue({ data: 'tope_tenant', error: null });
    await expect(reserveLlmBudget(createLlmBudget('flota-a', RUN, 'interactivo'), 0.05)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    await expect(reserveLlmBudget(createLlmBudget('flota-b', RUN, 'interactivo'), 0.05)).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(alertar.mock.calls.map((c) => (c as unknown[])[1])).toEqual([
      expect.objectContaining({ tenantId: 'flota-a' }),
      expect.objectContaining({ tenantId: 'flota-b' }),
    ]);
  });

  it('una alerta que truena no tapa el error de presupuesto', async () => {
    rpc.mockResolvedValue({ data: 'tope_tenant', error: null });
    alertar.mockRejectedValueOnce(new Error('SMTP caído'));
    await expect(reserveLlmBudget(createLlmBudget('flota-c', RUN, 'interactivo'), 0.05)).rejects.toBeInstanceOf(LlmBudgetExceededError);
  });
});

describe('esErrorDePresupuesto — reconoce el tope aunque venga envuelto', () => {
  it('desnudo, envuelto en cause, y envuelto dos veces', () => {
    const tope = new LlmBudgetExceededError('tenant', 0.056, 5);
    expect(esErrorDePresupuesto(tope)).toBe(true);
    const envuelto = Object.assign(new Error(tope.message), { cause: tope });
    expect(esErrorDePresupuesto(envuelto)).toBe(true);
    const dosVeces = Object.assign(new Error('agent.fail'), { cause: envuelto });
    expect(esErrorDePresupuesto(dosVeces)).toBe(true);
  });

  it('por NOMBRE cuando la clase viene de otra copia del módulo', () => {
    const ajeno = Object.assign(new Error('presupuesto de IA del día agotado'), { name: 'LlmBudgetExceededError' });
    expect(esErrorDePresupuesto({ cause: ajeno })).toBe(true);
  });

  it('un TypeError, un 503 o un cause circular NO son presupuesto', () => {
    expect(esErrorDePresupuesto(new TypeError('x is undefined'))).toBe(false);
    expect(esErrorDePresupuesto(Object.assign(new Error('503'), { status: 503 }))).toBe(false);
    const circular: { cause?: unknown } = {};
    circular.cause = circular;
    expect(esErrorDePresupuesto(circular)).toBe(false);
    expect(esErrorDePresupuesto(null)).toBe(false);
    expect(esErrorDePresupuesto('presupuesto')).toBe(false);
  });
});
