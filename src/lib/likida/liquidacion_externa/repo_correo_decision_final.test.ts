import { describe, it, expect, vi, beforeEach } from 'vitest';

// R4 (re-auditoría 2, 1-dic): una decisión «liberar» colgada (tomada, sigue retenida, más de 10 min) se puede retomar; «descartar» no.
type Op = [string, ...unknown[]];
const ops: Op[] = [];
function constructor() {
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'update', 'eq', 'or', 'is', 'not']) b[m] = (...a: unknown[]) => { ops.push([m, ...a]); return b; };
  b.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: [{ liquidacion_externa_id: 'x' }], error: null }).then(res);
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: constructor }) }));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => null }));

const r = await import('./repo_correo');
beforeEach(() => { ops.length = 0; });

describe('tomarDecisionFinal · decisión colgada', () => {
  const ahora = new Date('2026-12-01T12:00:00.000Z');
  it('liberar: toma la libre O retoma la «liberar» retenida con más de 10 minutos', async () => {
    expect(await r.tomarDecisionFinal('t', 'l', 'liberar', ahora)).toBe(true);
    const or = ops.find((o) => o[0] === 'or')?.[1] as string;
    expect(or).toContain('decision_final.is.null');
    expect(or).toContain('decision_final.eq.liberar');
    expect(or).toContain('retenida_motivo.not.is.null');
    expect(or).toContain('decision_final_en.lt.2026-12-01T11:50:00.000Z');
  });
  it('descartar: solo la libre (nunca retoma)', async () => {
    await r.tomarDecisionFinal('t', 'l', 'descartar', ahora);
    expect(ops.some((o) => o[0] === 'or')).toBe(false);
    expect(ops).toContainEqual(['is', 'decision_final', null]);
  });
});
