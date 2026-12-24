import { describe, it, expect, vi, beforeEach } from 'vitest';

// C33 (auditoría 30-nov, R10-05): `/api/lead` solo tenía 10/min por IP. Con IPs rotativas `prospecto` crecía sin techo y el
// Cerebro de ventas se llenaba de leads falsos. Ahora hay un tope GLOBAL diario de ALTAS nuevas, con aviso al operador.
// F77 (24-dic-2026): lleno el cupo ya no se contesta 429 —quien lo llenara dejaba fuera a los visitantes reales—: el alta se guarda
// marcada `por_revisar` y se avisa al operador. Al prospecto que ya existe no se le toca, y contesta lo mismo (sin oráculo).
const llamadas: Array<{ op: string; payload?: Record<string, unknown> }> = [];
const respuestas: Array<{ data: unknown; error: { message: string } | null }> = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      Object.assign(b, {
        select: () => b, eq: () => b, limit: () => b, order: () => b,
        update: () => { llamadas.push({ op: 'update' }); return b; },
        insert: (p: Record<string, unknown>) => { llamadas.push({ op: 'insert', payload: p }); return b; },
        then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) =>
          Promise.resolve().then(() => respuestas.shift() ?? { data: [], error: null }).then(res, rej),
      });
      return b;
    },
  }),
}));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
const contadores = new Map<string, number>();
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (key: string, limit: number) => {
    const n = (contadores.get(key) ?? 0) + 1;
    contadores.set(key, n);
    return n <= limit;
  },
  limiteAgotado: async (key: string, limit: number) => (contadores.get(key) ?? 0) >= limit,
  bodyExcede: () => false,
  clientIp: () => '1.2.3.4',
}));
const alertar = vi.fn(async (..._a: unknown[]) => true);
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: (...a: unknown[]) => alertar(...a) }));

let motivoTurnstile = 'apagado';
vi.mock('@/lib/seguridad/turnstile', () => ({ verificarTurnstile: async () => ({ ok: true, modo: 'observar', motivo: motivoTurnstile }) }));

const { POST } = await import('./route');
const { TOPE_ALTAS_LEAD_DIA, LLAVE_TOPE_ALTAS } = await import('./tope');

const LEAD = { empresa: 'Transportes de Prueba', correo: 'a@prueba.test' };
const postear = (c: unknown) => POST(new Request('https://app.likida.ai/api/lead', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://likida.ai' }, body: JSON.stringify(c),
}));

beforeEach(() => { llamadas.length = 0; respuestas.length = 0; contadores.clear(); alertar.mockClear(); motivoTurnstile = 'apagado'; });

describe('tope global diario de altas en /api/lead (C33)', () => {
  it('pasado el tope, un alta NUEVA se guarda por revisar (200) y se avisa al operador', async () => {
    contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op)).toEqual(['insert']);
    expect(llamadas[0].payload).toMatchObject({ empresa: LEAD.empresa, por_revisar: 'sobre_cupo' });
    expect(String(llamadas[0].payload?.notas)).toContain('POR REVISAR');
    expect(alertar).toHaveBeenCalledWith('lead.tope_global', expect.any(Object));
  });

  it('pasado el tope, quien Turnstile comprobó entra como un alta normal', async () => {
    contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
    motivoTurnstile = 'verificado';
    expect((await postear(LEAD)).status).toBe(200);
    expect(llamadas[0].payload).not.toHaveProperty('por_revisar');
  });

  it('dentro del tope, el alta entra como siempre', async () => {
    respuestas.push({ data: [], error: null }, { data: null, error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.filter((l) => l.op === 'insert')).toHaveLength(1);
  });

  it('con el tope lleno, un prospecto que YA existe recibe LO MISMO que uno nuevo y no se le toca (sin oráculo, F20)', async () => {
    contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
    respuestas.push({ data: [{ id: 'p-1', estado: 'nuevo' }], error: null }, { data: null, error: null });
    const existente = await postear(LEAD);
    const nuevo = await postear({ empresa: 'Otra Empresa SA', correo: 'otra@prueba.test' });
    expect(existente.status).toBe(200);
    expect(nuevo.status).toBe(200);
    expect(await existente.json()).toEqual(await nuevo.json());
    expect(llamadas.map((l) => l.op)).toEqual(['insert', 'insert']);
  });

  it('dentro del tope, un envío repetido se guarda aparte y NO gasta el cupo', async () => {
    respuestas.push({ data: [{ id: 'p-1', estado: 'nuevo' }], error: null }, { data: null, error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op)).toEqual(['insert']);
    expect(contadores.get(LLAVE_TOPE_ALTAS) ?? 0).toBe(0);
  });

  it('el aviso al operador sale cuando se llega al tope, con el tope y la ventana (no con datos del visitante)', async () => {
    contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
    await postear(LEAD);
    expect(alertar).toHaveBeenCalledWith('lead.tope_global', { tope: TOPE_ALTAS_LEAD_DIA, ventana_h: 24, codigo: 'lead_tope_global' });
  });
});
