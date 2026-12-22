import { describe, it, expect, vi } from 'vitest';
import { crearDbFalsa, type DbFalsa, type Fila } from './db_falsa.test.util';

let db: DbFalsa;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const D = await import('./datos');

const T = 'tenant-1';
const linea = (indice: number, x: Fila = {}): Fila => ({
  id: `l-${indice}-${String(x.tenant_id ?? T)}`, tenant_id: T, desglose_id: 'd1', indice, fecha: '2026-08-05', hora: '10:20:30', caseta: 'Palmillas', tag: 'IMDM1',
  monto: 188, clase: 5, unidad_archivo: 'T-1', unidad_id: null, estatus: 'cuadra', diferencia: null, viaje_id: null, detalle: null, ...x,
});

describe('cobrosDeArchivo: una página de los cobros del archivo', () => {
  it('filtra por estatus, liga unidad y folio, y nunca trae renglones de otra flota', async () => {
    db = crearDbFalsa({
      desglose_peaje_linea: [
        linea(0, { viaje_id: 'v1', unidad_id: 'u1' }), linea(1, { estatus: 'no_cuadra', diferencia: 12, detalle: { motivo: 'monto_distinto' } }),
        linea(2, { estatus: 'sin_contraparte' }), linea(3, { tenant_id: 'tenant-2', estatus: 'no_cuadra' }), linea(4, { desglose_id: 'd2', estatus: 'no_cuadra' }),
      ],
      unidad: [{ id: 'u1', tenant_id: T, numero_economico: '101' }], viaje: [{ id: 'v1', tenant_id: T, folio: 'V-9' }],
    });
    const sin = await D.cobrosDeArchivo(T, 'd1', { filtro: 'sin_conciliar' });
    expect(sin.filas.map((f) => f.indice)).toEqual([1, 2]);
    expect(sin.filas[0]).toMatchObject({ diferencia: 12, motivo: 'monto_distinto', tieneViaje: false, hora: '10:20' });
    const si = await D.cobrosDeArchivo(T, 'd1', { filtro: 'conciliados' });
    expect(si.filas).toEqual([expect.objectContaining({ indice: 0, unidadEconomico: '101', viajeFolio: 'V-9', tieneViaje: true })]);
    expect((await D.cobrosDeArchivo(T, 'd1', { filtro: 'todos' })).total).toBe(3);
    for (const l of db.llamadas) expect(l.filtros).toContainEqual(['tenant_id', 'eq', T]);
  });

  it('pagina de 50 en 50 con el total real, y una página inexistente vuelve a la primera', async () => {
    db = crearDbFalsa({ desglose_peaje_linea: Array.from({ length: 120 }, (_, i) => linea(i)) });
    const p3 = await D.cobrosDeArchivo(T, 'd1', { filtro: 'todos', pagina: 3 });
    expect([p3.total, p3.paginas, p3.filas.length, p3.filas[0].indice]).toEqual([120, 3, 20, 100]);
    expect(await D.cobrosDeArchivo(T, 'd1', { filtro: 'todos', pagina: 9 })).toMatchObject({ pagina: 1, total: 120 });
  });

  it('en reclamación: solo los renglones ya reclamados (más de una tanda), y ninguno si no hay', async () => {
    db = crearDbFalsa({ desglose_peaje_linea: Array.from({ length: 400 }, (_, i) => linea(i)) });
    const r = await D.cobrosDeArchivo(T, 'd1', { filtro: 'reclamacion', reclamados: Array.from({ length: 260 }, (_, i) => i), pagina: 2 });
    expect([r.total, r.paginas, r.filas[0].indice]).toEqual([260, 6, 50]);
    expect(await D.cobrosDeArchivo(T, 'd1', { filtro: 'reclamacion', reclamados: [] })).toMatchObject({ total: 0, filas: [] });
  });

  it('la búsqueda mira caseta, TAG y unidad, y no puede inyectar filtros', async () => {
    db = crearDbFalsa({ desglose_peaje_linea: [linea(0), linea(1, { caseta: 'Apaseo' }), linea(2, { unidad_archivo: 'APA-2' })] });
    expect((await D.cobrosDeArchivo(T, 'd1', { filtro: 'todos', busqueda: 'apa' })).filas.map((f) => f.indice)).toEqual([1, 2]);
    expect(D.limpiarBusquedaCobros('x%,tenant_id.eq.otro)')).toBe('x tenant_id eq otro');
  });

  it('un error de la base se lanza: jamás «no hay cobros»', async () => {
    db = crearDbFalsa({});
    db.fallar('desglose_peaje_linea.select', 'caída');
    await expect(D.cobrosDeArchivo(T, 'd1', { filtro: 'todos' })).rejects.toThrow(/caída/);
    await expect(D.cobrosDeArchivo(T, 'd1', { filtro: 'reclamacion', reclamados: [1] })).rejects.toThrow();
  });
});

describe('montosPorDia: la gráfica suma lo mismo que filtra la tabla', () => {
  it('suma por día con el filtro y la búsqueda, rellena con 0 los días sin cobros y nunca cruza flotas', async () => {
    db = crearDbFalsa({ desglose_peaje_linea: [
      linea(0, { fecha: '2026-08-05', monto: 100.1 }), linea(1, { fecha: '2026-08-05', monto: 0.2 }), linea(2, { fecha: '2026-08-07', monto: 50, estatus: 'no_cuadra' }),
      linea(3, { fecha: '2026-08-08', monto: 999, tenant_id: 'tenant-2' }), linea(4, { fecha: null, monto: 7 }),
    ] });
    expect(await D.montosPorDia(T, 'd1', { filtro: 'todos' })).toEqual([{ fecha: '2026-08-05', monto: 100.3 }, { fecha: '2026-08-06', monto: 0 }, { fecha: '2026-08-07', monto: 50 }]);
    expect(await D.montosPorDia(T, 'd1', { filtro: 'sin_conciliar' })).toEqual([{ fecha: '2026-08-07', monto: 50 }]);
    expect(await D.montosPorDia(T, 'd1', { filtro: 'todos', busqueda: 'no existe' })).toEqual([]);
    expect(await D.montosPorDia(T, 'd1', { filtro: 'reclamacion', reclamados: [2] })).toEqual([{ fecha: '2026-08-07', monto: 50 }]);
    for (const l of db.llamadas) expect(l.filtros).toContainEqual(['tenant_id', 'eq', T]);
  });

  it('solo los últimos 14 días, con todas las páginas de la base, y un error se lanza', async () => {
    db = crearDbFalsa({ desglose_peaje_linea: [linea(9999, { fecha: '2026-05-01', monto: 5000 }), ...Array.from({ length: 1500 }, (_, i) => linea(i, { fecha: `2026-08-${String(1 + (i % 20)).padStart(2, '0')}`, monto: 1 }))] });
    const r = await D.montosPorDia(T, 'd1', { filtro: 'todos' });
    expect([r.length, r[0].fecha, r[13].fecha, r.reduce((s, x) => s + x.monto, 0)]).toEqual([14, '2026-08-07', '2026-08-20', 14 * 75]);
    db.fallar('desglose_peaje_linea.select', 'caída');
    await expect(D.montosPorDia(T, 'd1', { filtro: 'todos' })).rejects.toThrow(/caída/);
  });
});
