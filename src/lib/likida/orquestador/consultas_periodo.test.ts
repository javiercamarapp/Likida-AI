/* eslint-disable @typescript-eslint/no-explicit-any -- el resultado de una herramienta es JSON libre que lee el modelo. */
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/saludo', () => ({ ahoraMs: () => Date.parse('2026-12-23T18:00:00Z') }));
const { makeExecutor } = await import('@/lib/llm/tool-executor');
const { conPermisos } = await import('./herramientas');
const { ponerFuentes } = await import('./fuentes');
const { crearFuentesEnMemoria, datosVacios } = await import('./fuentes.fixture');
const { elegirArchivos, reportesDe } = await import('./consultas_periodo');
const { esRutaDeReporte } = await import('./ruta_reporte');

const A = 'flota-a'; const B = 'flota-b';
const bit = (clave: string, p: Record<string, unknown> = {}) => ({
  grupo: 'enviada', extraordinaria: false, claveExterna: clave, operadorId: 'o1', operador: 'Ana Ruiz', tipo: 'foraneo', fecha: '2026-12-05', recibida: '2026-12-06',
  neto: 1000, moneda: 'MXN', retenidaMotivo: null, conceptos: [{ tipo: 'percepcion', descripcion: 'Sueldo', monto: 1200 }, { tipo: 'deduccion', descripcion: 'Anticipo', monto: 200 }], ...p,
});
const ID = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const arch = (n: number, desde: string, hasta: string, p = {}) => ({ id: ID(n), nombre: `a${n}.xlsx`, proveedor: 'IAVE', desde, hasta, medidoDesde: desde, medidoHasta: hasta, ...p });
const mundos = () => ({
  [A]: {
    datos: datosVacios(),
    bitacoras: [
      bit('1'), bit('2', { operadorId: 'o2', operador: 'Beto Ruiz', neto: 3000 }),
      bit('3', { fecha: '2026-11-30', recibida: '2026-12-01', neto: 500 }),
      bit('4', { fecha: '2026-11-20', recibida: '2026-11-20', grupo: 'no_enviada', retenidaMotivo: 'NO SE ENVÍA (histórico omitido): El neto es negativo.' }),
      bit('5', { grupo: 'negativo', neto: -80, retenidaMotivo: 'El neto es negativo.' }),
      bit('6', { neto: 10 }), bit('6-R1', { neto: 20 }),
    ] as any,
    peajes: {
      archivos: [arch(1, '2026-11-01', '2026-11-10', { medidoDesde: '2026-10-29' }), arch(2, '2026-11-11', '2026-11-20', { medidoDesde: '2026-11-07' })],
      lineas: [
        { archivoId: ID(1), fecha: '2026-10-29', caseta: 'TEPATITLAN', unidad: '101', monto: 100 },
        { archivoId: ID(1), fecha: '2026-11-05', caseta: 'SABINAS', unidad: '102', monto: 658.5 },
        { archivoId: ID(2), fecha: '2026-11-07', caseta: 'SABINAS', unidad: '101', monto: 50 },
        { archivoId: ID(2), fecha: '2026-11-15', caseta: 'JALOSTOTITLAN', unidad: '101', monto: 584 },
      ],
      revisiones: { [ID(1)]: { lineasConCandidato: 2, montoConCandidato: 758.5, porCategoria: [{ categoria: 'extemporaneo', n: 1, monto: 100 }, { categoria: 'clase_distinta', n: 1, monto: 658.5 }] } } as any,
    },
  },
  [B]: { datos: datosVacios() },
});
function armar(rol = 'flota_admin', tenantId = A) {
  const m = crearFuentesEnMemoria(mundos() as any); ponerFuentes(m.fuentes);
  const exec = conPermisos(rol, makeExecutor({ tenantId, rol, usuarioId: 'u', runId: 'r', conversationId: 'r' }));
  return { m, pedir: async (n: string, a: Record<string, unknown> = {}) => (await exec(n, a)).result as Record<string, any> };
}
afterEach(() => ponerFuentes(null));

describe('consultar_bitacoras', () => {
  it('un mes trae SOLO ese mes, y una corregida cuenta una vez', async () => {
    const r = await armar().pedir('consultar_bitacoras', { desde: '2026-12-01', hasta: '2026-12-31' });
    expect(r).toMatchObject({ bitacoras: 4, netoMxn: 3940, detenidas: 1 });
    expect(r.porEstado.map((e: any) => [e.estado, e.bitacoras])).toEqual([['Enviada', 3], ['Detenida: neto negativo', 1]]);
    expect(r.reportes).toBeUndefined(); // el CSV corta por recepción: no se ofrece con otra fecha
  });
  it('«recibimos» usa la fecha de recepción y ofrece el CSV de esa misma ventana', async () => {
    const r = await armar().pedir('consultar_bitacoras', { desde: '2026-12-01', hasta: '2026-12-31', base: 'recepcion' });
    expect(r.bitacoras).toBe(5);
    expect(r.reportes).toEqual([{ etiqueta: expect.stringContaining('2026-12-01'), ruta: '/api/export/liquidaciones-externas?desde=2026-12-01&hasta=2026-12-31' }]);
  });
  it('las detenidas dicen quién y por qué, sin las anteriores al arranque', async () => {
    const r = await armar().pedir('consultar_bitacoras', { enfoque: 'detenidas' });
    expect(r).toMatchObject({ detenidas: 1, porMotivo: [{ motivo: 'El neto es negativo.', bitacoras: 1 }], lista: [{ operador: 'Ana Ruiz', netoMxn: -80 }] });
  });
  it('un operador: único se resuelve, ambiguo pregunta e inexistente no da cifras', async () => {
    const { pedir } = armar();
    expect(await pedir('consultar_bitacoras', { operador: 'beto' })).toMatchObject({ operador: 'Beto Ruiz', bitacoras: 1, netoMxn: 3000 });
    expect((await pedir('consultar_bitacoras', { operador: 'ruiz' })).error).toBe('operador_ambiguo');
    const no = await pedir('consultar_bitacoras', { operador: 'Zutano' });
    expect(no.error).toBe('operador_no_encontrado'); expect(no.bitacoras).toBeUndefined();
  });
  it('una ventana vacía y una fecha imposible no se convierten en cifras de otra fecha', async () => {
    const { pedir } = armar();
    expect(await pedir('consultar_bitacoras', { desde: '2027-01-01' })).toMatchObject({ bitacoras: 0, nota: expect.stringContaining('No hay bitácoras') });
    for (const a of [{ desde: '2026-02-30' }, { desde: 'diciembre' }]) expect((await pedir('consultar_bitacoras', a)).error).toBe('fecha_invalida');
    expect((await pedir('consultar_bitacoras', { desde: '2026-12-31', hasta: '2026-12-01' })).error).toBe('rango_al_reves');
  });
});

describe('consultar_peajes', () => {
  it('un periodo facturado completo da la cifra del archivo, con sus cruces tardíos', async () => {
    const r = await armar().pedir('consultar_peajes', { desde: '2026-11-01', hasta: '2026-11-10' });
    expect(r).toMatchObject({ cobros: 2, totalMxn: 758.5, criterio: expect.stringContaining('periodo facturado') });
    expect(r.casetasConMasGasto[0]).toEqual({ caseta: 'SABINAS', cobros: 1, montoMxn: 658.5 });
    expect(r.reportes).toHaveLength(1);
  });
  it('una ventana que corta un archivo usa la fecha del cruce, también la de los archivos vecinos', async () => {
    const r = await armar().pedir('consultar_peajes', { desde: '2026-11-05', hasta: '2026-11-08' });
    expect(r).toMatchObject({ cobros: 2, totalMxn: 708.5, criterio: 'por la fecha de cada cruce' });
  });
  it('sin fechas usa el último archivo; la unidad se compara exacta y la caseta por nombre', async () => {
    const { pedir } = armar();
    expect(await pedir('consultar_peajes')).toMatchObject({ archivos: ['2026-11-11 a 2026-11-20'], cobros: 2 });
    expect((await pedir('consultar_peajes', { desde: '2026-11-01', hasta: '2026-11-20', unidad: '10' })).cobros).toBe(0);
    expect(await pedir('consultar_peajes', { desde: '2026-11-01', hasta: '2026-11-20', caseta: 'sabinas' })).toMatchObject({ cobros: 2, totalMxn: 708.5 });
  });
  it('por revisar dice cuántos y por qué motivo', async () => {
    const r = await armar().pedir('consultar_peajes', { enfoque: 'por_revisar', desde: '2026-11-01', hasta: '2026-11-10' });
    expect(r).toMatchObject({ cobrosPorRevisar: 2, montoPorRevisarMxn: 758.5 }); expect(r.porMotivo).toHaveLength(2);
  });
  it('fuera de lo recibido dice que no hay archivo, y un rango enorme se acota', () => {
    const muchos = Array.from({ length: 9 }, (_, i) => arch(i, `2026-0${i + 1}-01`, `2026-0${i + 1}-10`));
    expect(elegirArchivos(muchos, { desde: '2026-01-01', hasta: '2026-12-31' }).archivos).toHaveLength(9);
    expect(elegirArchivos(muchos, { desde: '2027-01-01', hasta: null }).archivos).toEqual([]);
  });
});

describe('fronteras', () => {
  it('el encargado (sin dinero) no las ve y no se toca la fuente; otra flota no recibe nada de esta', async () => {
    const e = armar('encargado');
    for (const h of ['consultar_bitacoras', 'consultar_peajes']) expect((await e.pedir(h)).error).toBe('sin_permiso');
    expect(e.m.llamadas).toEqual([]);
    const b = armar('flota_admin', B);
    for (const h of ['consultar_bitacoras', 'consultar_peajes']) expect((await b.pedir(h)).disponible).toBe(false);
  });
  it('solo una ruta de export conocida se vuelve enlace', () => {
    for (const r of ['https://malo.example/x', '/api/export/liquidaciones-externas?desde=2026-12-01&hasta=2026-12-31&tenant=otro', '/api/export/pdf?id=1', 'javascript:alert(1)']) expect(esRutaDeReporte(r), r).toBe(false);
    expect(reportesDe([{ reportes: [{ etiqueta: 'x', ruta: '//malo' }] }, null, 'x'])).toEqual([]);
  });
});
