import { describe, expect, it, vi } from 'vitest';

// C39 / H20-04 (auditoría 30-nov): «Mis reglas» corre dentro del cron global `escalar`. Sin calcular si la flota USA reglas, un fallo
// de ese latido abría una escalación de «falla de agente» en flotas sin ninguna regla (en la piloto, abierta 13 días). Ahora `usa.reglas`
// sale de `regla_vigilancia` (reglas activas de la flota). Doble encadenable: cada tabla contesta con las filas que se le pidan.
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const filasPorTabla: Record<string, unknown[]> = {};
const filtros: Array<[string, string, unknown]> = [];
function cadena(tabla: string): unknown {
  const p: unknown = new Proxy(function () { /* encadenable */ }, {
    get: (_t, k) => {
      if (k === 'then') return (ok: (v: unknown) => unknown) => Promise.resolve({ data: filasPorTabla[tabla] ?? [], error: null, count: 0 }).then(ok);
      if (k === 'eq') return (c: string, v: unknown) => { filtros.push([tabla, c, v]); return p; };
      return () => p;
    },
    apply: () => p,
  });
  return p;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (t: string) => cadena(t), rpc: () => cadena('rpc'), storage: { from: () => cadena('storage') } }) }));

const { crearFuentesReales } = await import('./fuentes_reales');

describe('salud de agentes: ¿la flota usa «Mis reglas»?', () => {
  it('sin reglas activas, usa.reglas es false (el latido global de escalar no es falla de la flota)', async () => {
    filasPorTabla.regla_vigilancia = [];
    const s = await crearFuentesReales().salud('t1', new Date('2026-11-30T12:00:00Z'));
    expect(s.usa?.reglas).toBe(false);
    expect(filtros).toContainEqual(['regla_vigilancia', 'tenant_id', 't1']);
    expect(filtros).toContainEqual(['regla_vigilancia', 'estado', 'activa']);
  });

  it('con una regla activa, usa.reglas es true', async () => {
    filasPorTabla.regla_vigilancia = [{ id: 'r1' }];
    const s = await crearFuentesReales().salud('t1', new Date('2026-11-30T12:00:00Z'));
    expect(s.usa?.reglas).toBe(true);
  });
});
