import { describe, it, expect, vi, beforeEach } from 'vitest';

// C33 (auditoría 30-nov, R10-05): `/api/lead` solo tenía 10/min por IP. Con IPs rotativas `prospecto` crecía sin techo y el
// Cerebro de ventas se llenaba de leads falsos. Ahora hay un tope GLOBAL diario de ALTAS nuevas, con aviso al operador; un
// prospecto que ya existe se sigue actualizando (no es un alta).
const llamadas: Array<{ op: string }> = [];
const respuestas: Array<{ data: unknown; error: { message: string } | null }> = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: () => {
      const b: Record<string, unknown> = {};
      Object.assign(b, {
        select: () => b, eq: () => b, limit: () => b, order: () => b,
        update: () => { llamadas.push({ op: 'update' }); return b; },
        insert: () => { llamadas.push({ op: 'insert' }); return b; },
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
  bodyExcede: () => false,
  clientIp: () => '1.2.3.4',
}));
const alertar = vi.fn(async (..._a: unknown[]) => true);
vi.mock('@/lib/observability/alerta', () => ({ alertarOperador: (...a: unknown[]) => alertar(...a) }));

const { POST } = await import('./route');
const { TOPE_ALTAS_LEAD_DIA, LLAVE_TOPE_ALTAS } = await import('./tope');

const LEAD = { empresa: 'Transportes de Prueba', correo: 'a@prueba.test' };
const postear = (c: unknown) => POST(new Request('https://app.likida.ai/api/lead', {
  method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://likida.ai' }, body: JSON.stringify(c),
}));

beforeEach(() => { llamadas.length = 0; respuestas.length = 0; contadores.clear(); alertar.mockClear(); });

describe('tope global diario de altas en /api/lead (C33)', () => {
  it('pasado el tope, un alta NUEVA no se inserta: 429 con Retry-After y aviso al operador', async () => {
    contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
    respuestas.push({ data: [], error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(429);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(llamadas.filter((l) => l.op === 'insert')).toHaveLength(0);
    expect(alertar).toHaveBeenCalledWith('lead.tope_global', expect.any(Object));
  });

  it('dentro del tope, el alta entra como siempre', async () => {
    respuestas.push({ data: [], error: null }, { data: null, error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.filter((l) => l.op === 'insert')).toHaveLength(1);
  });

  it('un prospecto que YA existe se actualiza aunque el tope de altas esté lleno', async () => {
    contadores.set(LLAVE_TOPE_ALTAS, TOPE_ALTAS_LEAD_DIA);
    respuestas.push({ data: [{ id: 'p-1', estado: 'nuevo' }], error: null }, { data: null, error: null });
    const r = await postear(LEAD);
    expect(r.status).toBe(200);
    expect(llamadas.map((l) => l.op)).toEqual(['update']);
  });
});
