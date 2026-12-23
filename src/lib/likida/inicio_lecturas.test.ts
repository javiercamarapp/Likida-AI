import { beforeEach, describe, expect, it, vi } from 'vitest';

// Datos 100 % sintéticos.
const d = vi.hoisted(() => ({
  filtros: [] as Array<[string, string, unknown]>, tablas: [] as string[], rangos: [] as Array<[number, number]>,
  resultado: { data: [] as unknown[] | null, count: 0 as number | null, error: null as null | { message: string } },
}));
vi.mock('next/cache', () => ({ unstable_cache: (f: unknown) => f }));
vi.mock('@/lib/likida/presupuesto', async (original) => ({ ...(await original<object>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const q: Record<string, unknown> = {};
    let rango: [number, number] | null = null;
    q.from = (t: string) => { d.tablas.push(t); return q; };
    for (const m of ['select', 'order']) q[m] = () => q;
    for (const m of ['eq', 'is', 'in', 'gte', 'lte']) q[m] = (c: string, v: unknown) => { d.filtros.push([m, c, v]); return q; };
    q.not = (c: string, _op: string, v: unknown) => { d.filtros.push(['not', c, v]); return q; };
    q.range = (a: number, b: number) => { rango = [a, b]; d.rangos.push([a, b]); return q; };
    q.then = (ok: (x: unknown) => unknown) => Promise.resolve(rango && d.resultado.data ? { ...d.resultado, data: d.resultado.data.slice(rango[0], rango[1] + 1) } : d.resultado).then(ok);
    return q;
  },
}));

const { agruparSemanas, contarRetenidas, leerCasetasMes, leerSemanasLiquidadas, leerSerieLiquidada, leerViajesPorDia, lunesDe, numeroSemanaIso } = await import('./inicio_lecturas');
const HOY = '2026-12-21'; // lunes
const poner = (data: unknown[]) => { d.resultado = { data, count: data.length, error: null }; };

beforeEach(() => { d.filtros = []; d.tablas = []; d.rangos = []; poner([]); });

describe('semanas', () => {
  it('lunes y número de semana ISO, también en el cambio de año', () => {
    expect(lunesDe('2026-12-20')).toBe('2026-12-14');
    expect(numeroSemanaIso('2026-12-21')).toBe(52);
    expect(numeroSemanaIso('2027-01-01')).toBe(53);
    expect(numeroSemanaIso('2027-01-04')).toBe(1);
  });
  it('agrupa por el día de MÉXICO, suma solo MXN y dice cuántas van en otra moneda', () => {
    const f = (enviadaEn: string, total: number, moneda = 'MXN', estado = 'enviada') => ({ enviadaEn, total, moneda, estado });
    const s = agruparSemanas([
      f('2026-12-21T03:00:00Z', 100.1), // domingo 20 a las 21:00 en México: la semana pasada
      f('2026-12-16T18:00:00Z', 200.2, 'MXN', 'acusada'), f('2026-12-16T18:00:00Z', 50, 'USD'),
      f('2026-12-21T18:00:00Z', 7), f('2026-11-01T18:00:00Z', 999),
    ], HOY);
    expect(s.map((x) => x.semana)).toEqual([50, 51, 52]);
    expect(s[1]).toMatchObject({ monto: 300.3, enviadas: 3, acusadas: 1, otraMoneda: 1 });
    expect(s[2]).toMatchObject({ monto: 7, enviadas: 1 });
  });
});

describe('lecturas: por flota, completas y con falla = null', () => {
  it('liquidado: solo enviadas o acusadas de la flota', async () => {
    poner([{ total: '10.50', moneda: 'MXN', enviada_en: '2026-12-15T18:00:00Z', estado: 'acusada' }]);
    const s = await leerSemanasLiquidadas('t-1', HOY);
    expect(s?.[1]).toMatchObject({ monto: 10.5, enviadas: 1, acusadas: 1 });
    expect(d.filtros).toEqual(expect.arrayContaining([['eq', 'tenant_id', 't-1'], ['in', 'estado', ['enviada', 'acusada']]]));
  });
  it('serie de la gráfica: junta por día de México, solo pesos, desde el año anterior; una falla es null', async () => {
    poner([
      { total: '10.50', moneda: 'MXN', enviada_en: '2026-12-15T18:00:00Z', estado: 'acusada' },
      { total: '5', moneda: 'MXN', enviada_en: '2026-12-16T03:00:00Z', estado: 'enviada' },
      { total: '9', moneda: 'USD', enviada_en: '2026-12-15T19:00:00Z', estado: 'enviada' },
    ]);
    expect(await leerSerieLiquidada('t-1', HOY)).toEqual([{ dia: '2026-12-15', monto: 15.5, enviadas: 3, acusadas: 1, otraMoneda: 1 }]);
    expect(d.filtros).toEqual(expect.arrayContaining([['eq', 'tenant_id', 't-1'], ['gte', 'enviada_en', expect.stringContaining('2025-')]]));
    d.resultado = { data: null, count: null, error: { message: 'caída' } };
    expect(await leerSerieLiquidada('t-1', HOY)).toBeNull();
  });
  it('casetas del mes: usa la clasificación de Peajes, sin archivos anulados y pasa de 1,000 renglones', async () => {
    poner([
      ...Array.from({ length: 1500 }, (_, i) => ({ id: `c${i}`, monto: 100, estatus: 'cuadra', detalle: null, gps_veredicto: null, gps_detalle: null })),
      { id: 'x', monto: 80, estatus: 'cuadra', detalle: null, gps_veredicto: 'no_coincide', gps_detalle: null },
      { id: 'y', monto: 20.5, estatus: 'sin_contraparte', detalle: null, gps_veredicto: null, gps_detalle: null },
    ]);
    const c = await leerCasetasMes('t-1', HOY);
    expect(c).toMatchObject({ desde: '2026-12-01', cruces: 1502, conciliadas: 1500, montoSinConciliar: 100.5 });
    expect((c?.sinRespaldo ?? 0) + (c?.porVerificar ?? 0)).toBe(2);
    expect(d.rangos.length).toBeGreaterThan(1);
    expect(d.filtros).toEqual(expect.arrayContaining([['eq', 'tenant_id', 't-1'], ['is', 'desglose_peaje.anulado_en', null], ['gte', 'fecha', '2026-12-01'], ['lte', 'fecha', HOY]]));
  });
  it('viajes por día: 14 días seguidos, con 0 medido donde no hubo', async () => {
    poner([{ fecha_inicio: '2026-12-08' }, { fecha_inicio: '2026-12-21' }, { fecha_inicio: '2026-12-21' }]);
    const s = await leerViajesPorDia('t-1', HOY);
    expect(s).toHaveLength(14);
    expect(s?.[0]).toEqual({ dia: '2026-12-08', valor: 1 });
    expect(s?.[1].valor).toBe(0);
    expect(s?.[13]).toEqual({ dia: HOY, valor: 2 });
    expect(d.filtros).toContainEqual(['eq', 'tenant_id', 't-1']);
  });
  it('retenidas: cuenta solo las de la flota con motivo', async () => {
    d.resultado = { data: null, count: 5, error: null };
    expect(await contarRetenidas('t-1')).toBe(5);
    expect(d.filtros).toEqual([['eq', 'tenant_id', 't-1'], ['not', 'retenida_motivo', null], ['not', 'retenida_motivo', 'NO SE ENVÍA (histórico omitido): %']]);
  });
  it('base caída = null, nunca 0; sin flota no consulta', async () => {
    d.resultado = { data: null, count: null, error: { message: 'caída' } };
    expect(await leerSemanasLiquidadas('t-1', HOY)).toBeNull();
    expect(await leerCasetasMes('t-1', HOY)).toBeNull();
    expect(await leerViajesPorDia('t-1', HOY)).toBeNull();
    expect(await contarRetenidas('t-1')).toBeNull();
    d.tablas = [];
    expect(await leerCasetasMes('', HOY)).toBeNull();
    expect(d.tablas).toEqual([]);
  });
});
