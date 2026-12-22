import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({ filas: [] as unknown[], error: null as { message: string } | null, filtros: [] as unknown[][] }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({ from: (tabla: string) => {
    d.filtros.push(['from', tabla]);
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'order']) q[m] = (...a: unknown[]) => { d.filtros.push([m, ...a]); return q; };
    q.range = (a: number, b: number) => Promise.resolve(d.error ? { data: null, error: d.error } : { data: d.filas.slice(a, b + 1), error: null, count: d.filas.length });
    return q;
  } }),
}));
vi.mock('../presupuesto', () => ({ acotada: (p: unknown) => p }));

import { agruparEmpujes, leerRegistroWebhook } from './registro_webhook';

const ev = (created_at: string, retenida = false) => ({ created_at, retenida });
const AHORA = Date.parse('2026-12-18T20:00:00Z');
beforeEach(() => { d.filas = []; d.error = null; d.filtros = []; });

describe('agruparEmpujes', () => {
  it('junta lo que llegó pegado, separa lo que llegó horas después y cuenta las retenidas; lo más nuevo primero', () => {
    const r = agruparEmpujes([ev('2026-12-18T20:00:05Z'), ev('2026-12-18T14:00:00Z'), ev('2026-12-18T14:03:00Z', true), ev('2026-12-18T14:12:00Z')]);
    expect(r).toEqual([{ en: '2026-12-18T20:00:05Z', bitacoras: 1, retenidas: 0 }, { en: '2026-12-18T14:12:00Z', bitacoras: 3, retenidas: 1 }]);
  });
  it('sin eventos o con fechas ilegibles no inventa un empuje', () => {
    expect(agruparEmpujes([])).toEqual([]);
    expect(agruparEmpujes([ev('no es fecha')])).toEqual([]);
  });
});

describe('leerRegistroWebhook', () => {
  it('lee solo los eventos `recibida` de ESTA flota, sin tope de mil filas', async () => {
    d.filas = Array.from({ length: 1_500 }, (_, i) => ({ id: i, created_at: '2026-12-18T14:00:00Z', detalle: { retenida: i < 2 } }));
    const r = await leerRegistroWebhook('t-1', AHORA);
    expect(r).toEqual({ bitacoras: 1_500, empujes: [{ en: '2026-12-18T14:00:00Z', bitacoras: 1_500, retenidas: 2 }] });
    expect(d.filtros).toContainEqual(['eq', 'tenant_id', 't-1']);
    expect(d.filtros).toContainEqual(['eq', 'tipo', 'recibida']);
  });
  it('una lectura caída es null, no un registro vacío', async () => {
    d.error = { message: 'caída' };
    expect(await leerRegistroWebhook('t-1', AHORA)).toBeNull();
  });
});
