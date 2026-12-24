import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { UltimaPosicion } from '@/lib/likida/comercial';
import { CONFIG_CONDUCTOR_DEFAULT } from '@/lib/likida/conductor/config';
import { tieneSenal } from '@/lib/likida/orquestador/enganche_gps';
import { datosVacios, viajeTablero } from '@/lib/likida/orquestador/fuentes.fixture';
import { armarTableroViajes, posicionesDeGps } from '@/lib/likida/orquestador/tablero_viajes';

// Datos 100 % sintéticos.
const d = vi.hoisted(() => ({ posiciones: vi.fn(), filtros: [] as Array<[string, unknown, unknown?]>, resultado: { data: [] as unknown[], error: null as null | { message: string } } }));
vi.mock('@/lib/likida/comercial', () => ({ getUltimasPosiciones: (...a: unknown[]) => d.posiciones(...a) }));
vi.mock('@/lib/likida/presupuesto', async (orig) => ({ ...((await orig()) as object), acotada: (q: unknown) => q }));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => {
    const q: Record<string, unknown> = {};
    for (const m of ['from', 'select', 'order', 'limit']) q[m] = () => q;
    q.eq = (c: string, v: unknown) => { d.filtros.push(['eq', c, v]); return q; };
    q.not = (c: string, op: unknown, v: unknown) => { d.filtros.push(['not', c, `${op} ${v}`]); return q; };
    q.then = (r: (x: unknown) => unknown) => Promise.resolve(d.resultado).then(r);
    return q;
  },
}));

const { armarMapaInicio, avanceEnLinea, haceTexto, leerMapaInicio, senalDeUnidades } = await import('./inicio-mapa-datos');

const AHORA = Date.parse('2026-12-21T18:00:00Z');
const pos = (unidadId: string, minutosAtras: number, extra: Partial<UltimaPosicion> = {}): UltimaPosicion => ({
  unidadId, numeroEconomico: `U-${unidadId}`, placas: null, estadoUnidad: 'en_ruta', lat: 19.4, lng: -99.1, velocidadKmh: null,
  medidaEn: new Date(AHORA - minutosAtras * 60_000).toISOString(), proveedor: 'gps', ...extra,
});
const viaje = (id: string, unidadId: string, origen: string | null = 'Monterrey', destino: string | null = 'Ciudad de México') => ({ id, folio: `V-${id}`, unidadId, origen, destino });

beforeEach(() => { d.posiciones.mockReset(); d.filtros = []; d.resultado = { data: [], error: null }; });

describe('armarMapaInicio', () => {
  it('un camión por unidad con viaje abierto y posición medida de las últimas 24 h, con su antigüedad', () => {
    const r = armarMapaInicio([viaje('1', 'a'), viaje('2', 'b'), viaje('3', 'c')], [pos('a', 12), pos('b', 25 * 60)], AHORA);
    expect(r.camiones).toEqual([{ id: 'a', etiqueta: 'U-a', lat: 19.4, lng: -99.1, detalle: 'V-1 · hace 12 min' }]);
  });
  it('la línea une origen → posición → destino solo si las dos ciudades están en el catálogo', () => {
    const r = armarMapaInicio([viaje('1', 'a'), viaje('2', 'b', 'Rancho Desconocido', null)], [pos('a', 5), pos('b', 5)], AHORA);
    expect(r.camiones).toHaveLength(2);
    expect(r.rutas).toHaveLength(1);
    expect(r.rutas[0].puntos[1]).toEqual([-99.1, 19.4]);
  });
  it('una unidad con dos viajes abiertos se dibuja una vez; sin posición no hay camión', () => {
    const r = armarMapaInicio([viaje('1', 'a'), viaje('2', 'a')], [pos('a', 1)], AHORA);
    expect(r.camiones).toHaveLength(1);
    expect(armarMapaInicio([viaje('1', 'a')], [], AHORA).camiones).toEqual([]);
  });
  it('avance en línea recta: solo con las dos ciudades conocidas; mismo origen y destino = sin dato', () => {
    const r = armarMapaInicio([viaje('1', 'a'), viaje('2', 'b', 'Rancho Desconocido', null)], [pos('a', 5), pos('b', 5)], AHORA);
    expect(Object.keys(r.avance)).toEqual(['1']);
    expect(r.avance['1']).toBeGreaterThan(95); // la posición de prueba está en la Ciudad de México
    const A = { lat: 20, lng: -100 }, B = { lat: 22, lng: -100 };
    expect(avanceEnLinea(A, { lat: 21, lng: -100 }, B)).toBe(50);
    expect(avanceEnLinea(A, A, B)).toBe(0);
    expect(avanceEnLinea(A, B, A)).toBeNull();
  });
  it('haceTexto', () => {
    expect(haceTexto(0)).toBe('hace menos de 1 min');
    expect(haceTexto(150)).toBe('hace 2 h');
  });
});

describe('señal GPS: el Inicio y Viajes en vivo coinciden', () => {
  // Alrededor de cada umbral, un día entero, hora futura e ilegible, y un pin de WhatsApp (no es GPS).
  const casos: Array<[string, UltimaPosicion | null]> = [
    ['a', pos('a', 0)], ['b', pos('b', 30)], ['c', pos('c', 31)], ['d', pos('d', 360)], ['e', pos('e', 361)], ['f', pos('f', 15 * 60)], ['g', pos('g', 48 * 60)],
    ['h', pos('h', -10)], ['i', pos('i', 0, { medidaEn: 'ilegible' })], ['j', pos('j', 2, { proveedor: 'whatsapp' })], ['k', null],
  ];
  const posiciones = casos.flatMap(([, p]) => (p ? [p] : []));
  const viajes = casos.map(([u]) => viaje(u, u));
  const tablero = armarTableroViajes({
    datos: { ...datosVacios(), viajes: casos.map(([u]) => ({ ...viajeTablero(u), unidadId: u })) }, config: CONFIG_CONDUCTOR_DEFAULT,
    posiciones: posicionesDeGps(posiciones), ahora: new Date(AHORA),
  });
  const enVivo = Object.fromEntries(tablero.filas.map((f) => [f.viajeId, f.posicion?.frescura ?? null]));
  const r = senalDeUnidades(viajes, posiciones, AHORA);

  it('cada unidad tiene el mismo nivel en las dos pantallas', () => {
    expect(tablero.filas).toHaveLength(casos.length);
    for (const [u] of casos) expect(r.senal[u]?.frescura ?? null, u).toBe(enVivo[u]);
  });
  it('una posición de 15 h es obsoleta y no cuenta como «con señal»; el conteo es el de Viajes en vivo', () => {
    expect(r.senal.f.frescura).toBe('obsoleta');
    expect(r.conSenal).toBe(4);
    expect(tablero.filas.filter((f) => tieneSenal(f.posicion?.frescura))).toHaveLength(r.conSenal);
  });
});

describe('leerMapaInicio', () => {
  it('filtra por la flota y por viajes abiertos CON unidad, en la base', async () => {
    d.resultado = { data: [{ id: '1', folio: 'V-1', unidad_id: 'a', origen: null, destino: null }], error: null };
    d.posiciones.mockResolvedValue([pos('a', 3)]);
    const r = await leerMapaInicio('t-1', AHORA);
    expect(d.filtros).toEqual(expect.arrayContaining([['eq', 'tenant_id', 't-1'], ['eq', 'estatus', 'abierto'], ['not', 'unidad_id', 'is null']]));
    expect(d.posiciones).toHaveBeenCalledWith('t-1');
    expect(r).toMatchObject({ estado: 'ok', conUnidad: 1, conSenal: 1 });
  });
  it('falla cerrado: base caída o posiciones caídas = error, nunca «nadie en ruta»', async () => {
    d.resultado = { data: [], error: { message: 'caída' } };
    expect(await leerMapaInicio('t-1', AHORA)).toEqual({ estado: 'error' });
    d.resultado = { data: [{ id: '1', folio: null, unidad_id: 'a', origen: null, destino: null }], error: null };
    d.posiciones.mockRejectedValue(new Error('rpc'));
    expect(await leerMapaInicio('t-1', AHORA)).toEqual({ estado: 'error' });
  });
  it('sin tenant no consulta', async () => {
    expect(await leerMapaInicio('', AHORA)).toEqual({ estado: 'error' });
    expect(d.filtros).toEqual([]);
  });
  it('sin viajes abiertos no pide posiciones', async () => {
    expect(await leerMapaInicio('t-1', AHORA)).toEqual({ estado: 'ok', camiones: [], rutas: [], conUnidad: 0, avance: {}, senal: {}, conSenal: 0 });
    expect(d.posiciones).not.toHaveBeenCalled();
  });
});
