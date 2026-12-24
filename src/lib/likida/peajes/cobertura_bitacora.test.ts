import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crearDbFalsa, type DbFalsa, type Fila } from './db_falsa.test.util';
import { clasificadorDeBitacoras, resumirCobertura } from './cobertura_bitacora';

let db: DbFalsa;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const { contrasteConBitacoras, listarAtipicosDeDesglose } = await import('./repo');

const T = 't-1';
const D = 'd-1';
const b = (operadorId: string, unidad: string | null, desde: string, hasta: string) => ({ operadorId, unidad, desde, hasta });

describe('clasificadorDeBitacoras (puro)', () => {
  const c = clasificadorDeBitacoras([
    b('o1', 'ECO-101', '2026-03-01', '2026-03-05'), b('o1', 'ECO-101', '2026-03-01', '2026-03-05'), // la misma, recibida dos veces
    b('o2', 'ECO-101', '2026-03-05', '2026-03-08'), b('o3', null, '2026-03-01', '2026-03-31'),
  ]);
  it('una, varias o ninguna, con los dos extremos del periodo incluidos', () => {
    expect(c('ECO-101', '2026-03-01')).toBe('una');
    expect(c('ECO-101', '2026-03-05')).toBe('varias');
    expect(c('ECO-101', '2026-03-09')).toBe('ninguna');
    expect(c('ECO-202', '2026-03-02')).toBe('ninguna');
  });
  it('sin unidad identificable o sin fecha no se afirma nada', () => {
    expect(c(null, '2026-03-02')).toBeNull();
    expect(c('ECO-101', null)).toBeNull();
    expect(resumirCobertura([{ unidad: 'ECO-101', fecha: '2026-03-01' }, { unidad: null, fecha: '2026-03-01' }], c)).toEqual({ una: 1, varias: 0, ninguna: 0, sinUnidad: 1 });
  });
});

describe('contrasteConBitacoras', () => {
  const linea = (i: number, unidad: string | null, fecha: string, tenant = T): Fila => ({ id: `l${i}`, tenant_id: tenant, desglose_id: D, indice: i, unidad_archivo: unidad, fecha });
  const externa = (id: string, tenant: string, unidad: string, desde: string, hasta: string): Fila => ({ id, tenant_id: tenant, operador_id: id, periodo_desde: desde, periodo_hasta: hasta, fuera_de_totales: null, liquidacion_desglose: { unidad } });
  beforeEach(() => {
    db = crearDbFalsa({
      viaje: [], desglose_peaje_linea: [linea(0, 'ECO-101', '2026-03-02'), linea(1, 'ECO-101', '2026-03-09'), linea(2, 'ECO-202', '2026-03-02')],
      liquidacion_externa: [externa('b1', T, 'ECO-101', '2026-03-01', '2026-03-05'), externa('b2', 't-2', 'ECO-202', '2026-03-01', '2026-03-05')],
    });
  });
  it('cuenta contra las bitácoras de la MISMA flota y solo lee', async () => {
    const r = await contrasteConBitacoras(T, D);
    if (r.estado !== 'ok') throw new Error(r.estado);
    expect(r.resumen).toEqual({ una: 1, varias: 0, ninguna: 2, sinUnidad: 0 });
    expect(r.clasificar('ECO-101', '2026-03-02')).toBe('una');
    expect(db.llamadas.every((l) => l.op === 'select' && l.filtros.some(([c, , v]) => c === 'tenant_id' && v === T))).toBe(true);
  });
  it('una bitácora corregida cuenta una vez (la última versión) y una descartada no cuenta', async () => {
    const v = (id: string, n: number, hasta: string, decision: string | null = null): Fila => ({
      ...externa(id, T, 'ECO-101', '2026-03-01', hasta), liquidacion_desglose: { unidad: 'ECO-101', bitacora: 'B-1', terminal: null, correccion_n: n, decision_final: decision },
    });
    db.tablas.liquidacion_externa = [v('b1', 0, '2026-03-09'), v('b2', 1, '2026-03-05')];
    const r = await contrasteConBitacoras(T, D);
    if (r.estado !== 'ok') throw new Error(r.estado);
    expect(r.clasificar('ECO-101', '2026-03-02')).toBe('una');
    expect(r.clasificar('ECO-101', '2026-03-09')).toBe('ninguna');
    db.tablas.liquidacion_externa = [v('b1', 0, '2026-03-09', 'descartar')];
    expect(await contrasteConBitacoras(T, D)).toEqual({ estado: 'sin_bitacoras' });
    db.tablas.liquidacion_externa = [{ ...v('b1', 0, '2026-03-09'), fuera_de_totales: 'cancelada' }];
    expect(await contrasteConBitacoras(T, D)).toEqual({ estado: 'sin_bitacoras' });
  });
  it('con viajes en la flota no se usa; sin bitácoras en esas fechas tampoco', async () => {
    db.tablas.viaje.push({ id: 'v1', tenant_id: T });
    expect(await contrasteConBitacoras(T, D)).toEqual({ estado: 'hay_viajes' });
    db.tablas.viaje.length = 0;
    db.tablas.liquidacion_externa.length = 0;
    expect(await contrasteConBitacoras(T, D)).toEqual({ estado: 'sin_bitacoras' });
  });
  it('un error se lanza: no se lee como «ninguna bitácora»', async () => {
    db.fallar('liquidacion_externa.select', 'timeout');
    await expect(contrasteConBitacoras(T, D)).rejects.toThrow();
  });
});

describe('B7: listarAtipicosDeDesglose', () => {
  it('trae los del archivo y la flota, primero lo que nadie ha revisado', async () => {
    const h = (id: string, estado: string, monto: number, o: Fila = {}): Fila => ({ id, tenant_id: T, desglose_id: D, regla: 'repeticion_caseta', unidad_archivo: 'ECO-101', monto, estado, detalle: { quePaso: 'Pasó cuatro veces.', nCruces: 4, aviso: { estado: 'sin_destinatario' } }, nota: null, revisado_en: null, creado_en: id, ...o });
    db = crearDbFalsa({ peaje_atipico: [h('a', 'justificado', 900, { nota: 'Ruta corta' }), h('b', 'nuevo', 100), h('c', 'avisado', 300), h('x', 'nuevo', 1, { tenant_id: 't-2' }), h('y', 'nuevo', 1, { desglose_id: 'd-2' })] });
    const r = await listarAtipicosDeDesglose(T, D);
    expect(r.map((x) => x.id)).toEqual(['c', 'b', 'a']);
    expect(r[1]).toMatchObject({ quePaso: 'Pasó cuatro veces.', nCruces: 4, avisoEstado: 'sin_destinatario', estado: 'nuevo' });
  });
});
