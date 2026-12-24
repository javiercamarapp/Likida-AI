import { beforeEach, describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// T-TMS-12 — el sincronizador. Todo sintético: unidades, Icident, folios, montos y fechas inventados. Ninguna
// prueba duerme de verdad (el reloj es inyectado) y NINGUNA llama a la red: el origen es una función `Http`.
// La base se simula en memoria en las pruebas del núcleo; las dependencias REALES (puertas y consultas) se
// prueban aparte, con los módulos de los agentes sustituidos.
// ═══════════════════════════════════════════════════════════════════════════

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const alertarOperador = vi.fn(async (..._a: unknown[]) => true);
vi.mock('@/lib/observability/alerta', () => ({
  alertarOperador: (...a: unknown[]) => alertarOperador(...a),
  contadorDeFallos: (umbral: number) => {
    let seguidos = 0;
    return {
      get seguidos() { return seguidos; },
      fallo(): boolean { seguidos += 1; return seguidos >= umbral; },
      exito(): void { seguidos = 0; },
    };
  },
}));
vi.mock('../../presupuesto', async (orig) => ({ ...(await orig<Record<string, unknown>>()), acotada: (q: unknown) => q }));

const leerCredencial = vi.fn();
const marcarProbada = vi.fn(async (..._a: unknown[]) => undefined);
vi.mock('../credenciales', () => ({ leerCredencial: (...a: unknown[]) => leerCredencial(...a), marcarProbada: (...a: unknown[]) => marcarProbada(...a) }));

const importarViajes = vi.fn();
vi.mock('../../importar_viajes', async (orig) => ({ ...(await orig<Record<string, unknown>>()), importarViajes: (...a: unknown[]) => importarViajes(...a) }));
const buscarPorClave = vi.fn();
vi.mock('../../liquidacion_externa/repo', async (orig) => ({ ...(await orig<Record<string, unknown>>()), buscarPorClave: (...a: unknown[]) => buscarPorClave(...a) }));
const abrirExcepcion = vi.fn(async (..._a: unknown[]) => ({ id: 1, nueva: true }));
vi.mock('../../liquidacion_externa/repo_correo', async (orig) => ({ ...(await orig<Record<string, unknown>>()), abrirExcepcion: (...a: unknown[]) => abrirExcepcion(...a) }));
const recibirLiquidacionExterna = vi.fn();
const canalDeEntrega = vi.fn(async (..._a: unknown[]) => 'whatsapp');
vi.mock('../../liquidacion_externa/servicio', () => ({
  recibirLiquidacionExterna: (...a: unknown[]) => recibirLiquidacionExterna(...a),
  dependenciasPorOmision: { canalDeEntrega: (...a: unknown[]) => canalDeEntrega(...a) },
}));
const recibirArchivoPeaje = vi.fn();
vi.mock('../../peajes/ingesta', () => ({ recibirArchivoPeaje: (...a: unknown[]) => recibirArchivoPeaje(...a) }));
const asentarPosicionesTms = vi.fn();
vi.mock('./posiciones', async (orig) => ({ ...(await orig<Record<string, unknown>>()), asentarPosicionesTms: (...a: unknown[]) => asentarPosicionesTms(...a) }));

// Una "base" mínima encadenable para las consultas reales (select/eq/is/not/in/maybeSingle/upsert).
interface Fila { [k: string]: unknown }
const tablas: Record<string, Fila[]> = {};
const upserts: Array<{ tabla: string; filas: unknown; opciones: unknown }> = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      const filtros: Array<(f: Fila) => boolean> = [];
      let modoUpsert: unknown;
      const q: Record<string, unknown> = {
        select: () => q,
        eq: (c: string, v: unknown) => { filtros.push((f) => f[c] === v); return q; },
        is: (c: string, v: unknown) => { filtros.push((f) => (v === null ? f[c] === null || f[c] === undefined : f[c] === v)); return q; },
        not: (c: string, op: string, v: unknown) => { filtros.push((f) => !(op === 'is' && v === null ? f[c] === null || f[c] === undefined : f[c] === v)); return q; },
        in: (c: string, vs: unknown[]) => { filtros.push((f) => vs.includes(f[c])); return q; },
        maybeSingle: () => { modoUpsert = 'single'; return q; },
        upsert: (filas: unknown, opciones: unknown) => { upserts.push({ tabla, filas, opciones }); modoUpsert = 'upsert'; return q; },
        then: (res: (x: unknown) => unknown, rej: (e: unknown) => unknown) => {
          if (modoUpsert === 'upsert') return Promise.resolve({ data: null, error: null }).then(res, rej);
          const filas = (tablas[tabla] ?? []).filter((f) => filtros.every((p) => p(f)));
          return Promise.resolve({ data: modoUpsert === 'single' ? (filas[0] ?? null) : filas, error: null }).then(res, rej);
        },
      };
      return q;
    },
  }),
}));

import { parsearArchivoDesglose } from '../../intake/desglose_peaje';
import { MENSAJE_CANAL_CORREO_SIN_WHATSAPP } from '../../liquidacion_externa/canal_correo';
import type { Http } from '../tipos';
import { generarDatos } from './falso/datos';
import { MAPEO_LIQUIDACIONES_SUPUESTO, type LiquidacionTms } from './liquidaciones';
import { MAPEO_PEAJES_SUPUESTO, type FilaPeajeTms } from './peajes';
import { MAPEO_POSICIONES_SUPUESTO } from './posiciones';
import { MAPEO_VIAJES_SUPUESTO, type FilaViajeTms } from './viajes';
import {
  CAPACIDAD_QUE_EJECUTA, depsReales, entregasReales, sincronizarTms,
  type DepsSincronizacion, type EstadoSync, type FlotaTms, type RecursoSincronizable, type ResultadoEntrega,
} from './sincronizar';

const T0 = Date.parse('2026-10-15T12:00:00.000Z');
const TENANT = 'flota-sintetica-1';
const VALORES = { base_url: 'https://tms.ejemplo.test', usuario: 'usuario-sintetico', clave: 'clave-sintetica' };
const MAPEOS = {
  liquidaciones: MAPEO_LIQUIDACIONES_SUPUESTO, peajes: MAPEO_PEAJES_SUPUESTO, viajes: MAPEO_VIAJES_SUPUESTO, posiciones: MAPEO_POSICIONES_SUPUESTO,
};
const flotaCompleta = (): FlotaTms => ({ tenantId: TENANT, valores: { ...VALORES }, mapeos: { ...MAPEOS } });

// ── Datos sintéticos del origen ─────────────────────────────────────────────

type Cruda = Record<string, unknown>;
interface Origen { viajes: Cruda[]; peajes: Cruda[]; posiciones: Cruda[]; nomina: Cruda[]; operadores: Cruda[]; conceptos: Cruda[] }

const dia = (n: number): string => `2026-10-${String(1 + (n % 14)).padStart(2, '0')} 08:${String(n % 60).padStart(2, '0')}:09`;

function origenSintetico(c: { viajes?: number; peajes?: number; posiciones?: number; liquidaciones?: number } = {}): Origen {
  const nViajes = c.viajes ?? 10; const nPeajes = c.peajes ?? 15; const nPos = c.posiciones ?? 100; const nLiq = c.liquidaciones ?? 20;
  const viajes = Array.from({ length: nViajes }, (_, i) => ({
    Icident: `IC-${String(i + 1).padStart(4, '0')}`, unidad: `UNI-${100 + (i % 5)}`, 'Fecha Salida': dia(i), 'Fecha Llegada': `2026-10-15 09:${String(i % 60).padStart(2, '0')}:00`,
    origen: 'Patio Sintético', destino: 'Destino Sintético', estatus: 'Activo',
  }));
  const peajes = Array.from({ length: nPeajes }, (_, i) => ({
    TAG: `TAG-${String(i + 1).padStart(4, '0')}`, Unidad: `UNI-${100 + (i % 5)}`, Caseta: `Caseta Sintética ${1 + (i % 3)}`, Clase: 'T3', Importe: '189.50', Fecha: dia(i + 20), Icident: viajes[i % Math.max(1, nViajes)]?.Icident,
  }));
  const posiciones = Array.from({ length: nPos }, (_, i) => ({
    Icident: viajes[i % Math.max(1, nViajes)]?.Icident, unidad: `UNI-${100 + (i % 5)}`, latitud: 19.4 + (i % 100) / 1000, longitud: -99.1 - (i % 100) / 1000,
    fecha: `2026-10-15 ${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`, velocidad: 60, rumbo: 90,
  }));
  const datos = generarDatos({ semilla: 7, n: nLiq });
  const nomina: Cruda[] = []; const operadores: Cruda[] = []; const ids = new Map<string, number>();
  const conceptoId = (nombre: string): number => { if (!ids.has(nombre)) ids.set(nombre, ids.size + 1); return ids.get(nombre) as number; };
  let id = 1;
  datos.liquidaciones.forEach((l, i) => {
    const op = 100 + i;
    operadores.push({ ID: op, NumeroEmpleado: `E-${String(op).padStart(4, '0')}` });
    const comunes = { Poliza: `P${l.bitacora}`, Bitacora: l.bitacora, OperadorID: op, FechaInicio: `${l.de.slice(0, 10)} 00:00:00`, FechaFin: `${l.a.slice(0, 10)} 23:59:59` };
    for (const r of l.percepciones) nomina.push({ ID: id++, ...comunes, ConceptoID: conceptoId(r.concepto), Cargo: r.valor, Abono: 0 });
    for (const r of l.deducciones) nomina.push({ ID: id++, ...comunes, ConceptoID: conceptoId(r.concepto), Cargo: 0, Abono: r.valor });
  });
  const conceptos = [...ids].map(([descripcion, ID]) => ({ ID, Clave: `C${String(ID).padStart(3, '0')}`, Descripcion: descripcion, Oculto: 'no' }));
  return { viajes, peajes, posiciones, nomina, operadores, conceptos };
}

interface OpcionesOrigen { tam?: number; avanzarMs?: number; loginMalo?: boolean; fallaPeajes?: boolean; primerTokenVencido?: boolean }

/** Un origen `Http` que cuenta lo que le piden. Con `avanzarMs` mueve el reloj de la prueba por cada petición de datos. */
function crearOrigen(datos: Origen, reloj: { t: number }, op: OpcionesOrigen = {}) {
  const rutas = new Map<string, number>(); let logins = 0; let datosPedidos = 0; let primeraRespondida = false;
  const http: Http = async (pet) => {
    const u = new URL(pet.url);
    if (u.pathname === '/api/login') {
      logins += 1;
      if (op.loginMalo) return { estado: 401, encabezados: {}, cuerpo: '{"error":"no"}' };
      return { estado: 200, encabezados: {}, cuerpo: JSON.stringify({ token: `tok-${logins}` }) };
    }
    datosPedidos += 1; rutas.set(u.pathname, (rutas.get(u.pathname) ?? 0) + 1);
    if (op.avanzarMs) reloj.t += op.avanzarMs;
    if (op.primerTokenVencido && !primeraRespondida) { primeraRespondida = true; return { estado: 401, encabezados: {}, cuerpo: '{}' }; }
    if (op.fallaPeajes && u.pathname === '/api/peajes') return { estado: 503, encabezados: {}, cuerpo: '{}' };
    const tabla = ({
      '/api/viajes': datos.viajes, '/api/peajes': datos.peajes, '/api/posiciones': datos.posiciones,
      '/api/nomina-bitacora': datos.nomina, '/api/operadores': datos.operadores, '/api/conceptos-nomina': datos.conceptos,
    } as Record<string, Cruda[]>)[u.pathname];
    if (!tabla) return { estado: 404, encabezados: {}, cuerpo: '{}' };
    const tam = op.tam ?? Number(u.searchParams.get('tam') ?? 100);
    const pagina = Number(u.searchParams.get('pagina') ?? 1);
    return { estado: 200, encabezados: {}, cuerpo: JSON.stringify({ data: { items: tabla.slice((pagina - 1) * tam, pagina * tam) } }) };
  };
  return { http, rutas, get logins() { return logins; }, get datosPedidos() { return datosPedidos; } };
}

// ── Dependencias en memoria ─────────────────────────────────────────────────

interface Mundo {
  deps: DepsSincronizacion;
  reloj: { t: number };
  estados: Map<string, EstadoSync>;
  huellas: Map<string, string>;
  viajesEntregados: string[];
  liquidacionesEntregadas: string[];
  peajesEntregados: string[];
  posicionesVistas: Set<string>;
  degradaciones: string[];
  fallaEntregaViajes: { activa: boolean };
}

function crearMundo(flotas: () => FlotaTms[], origen: ReturnType<typeof crearOrigen>, reloj: { t: number }): Mundo {
  const estados = new Map<string, EstadoSync>(); const huellas = new Map<string, string>();
  const m: Mundo = {
    reloj, estados, huellas, viajesEntregados: [], liquidacionesEntregadas: [], peajesEntregados: [], posicionesVistas: new Set(), degradaciones: [],
    fallaEntregaViajes: { activa: false },
    deps: undefined as unknown as DepsSincronizacion,
  };
  const k = (t: string, r: string, c?: string) => `${t}|${r}${c === undefined ? '' : `|${c}`}`;
  const ok = (hechas: string[]): ResultadoEntrega => ({ hechas, pendientes: 0 });
  m.deps = {
    ahora: () => reloj.t,
    http: origen.http,
    dormir: async () => undefined,
    // Igual que la lista real: una flota con la credencial degradada ya no se lista.
    listarFlotas: async () => flotas().filter((f) => !m.degradaciones.includes(f.tenantId)),
    leerEstado: async (t, r) => estados.get(k(t, r)) ?? null,
    guardarEstado: async (t, r, e) => { estados.set(k(t, r), JSON.parse(JSON.stringify(e))); },
    huellasPrevias: async (t, r, claves) => new Map(claves.filter((c) => huellas.has(k(t, r, c))).map((c) => [c, huellas.get(k(t, r, c)) as string])),
    guardarHuellas: async (t, r, filas) => { for (const f of filas) huellas.set(k(t, r, f.clave), f.huella); },
    degradar: async (t) => { m.degradaciones.push(t); },
    entregas: {
      viajes: async (_t, filas) => {
        if (m.fallaEntregaViajes.activa) throw new Error('la base no contestó');
        m.viajesEntregados.push(...filas.map((f) => f.folio));
        return ok(filas.map((f) => f.folio));
      },
      liquidaciones: async (_t, items) => { m.liquidacionesEntregadas.push(...items.map((i) => i.clave)); return ok(items.map((i) => i.clave)); },
      peajes: async (_t, filas) => { m.peajesEntregados.push(...filas.map((f) => f.clave)); return ok(filas.map((f) => f.clave)); },
      posiciones: async (_t, lectura) => {
        let nuevas = 0;
        for (const p of lectura.filas) { const c = `${p.deviceId}|${p.medidaEn}`; if (!m.posicionesVistas.has(c)) { m.posicionesVistas.add(c); nuevas += 1; } }
        return { guardadas: nuevas };
      },
    },
  };
  return m;
}

const nuevoReloj = () => ({ t: T0 });
const rec = (r: Awaited<ReturnType<typeof sincronizarTms>>, recurso: RecursoSincronizable, i = 0) => {
  const x = r.flotas[i].recursos.find((y) => y.recurso === recurso);
  if (!x) throw new Error(`falta ${recurso}`);
  return x;
};

beforeEach(() => {
  alertarOperador.mockClear(); leerCredencial.mockReset(); marcarProbada.mockClear();
  importarViajes.mockReset(); abrirExcepcion.mockClear(); buscarPorClave.mockReset(); recibirLiquidacionExterna.mockReset(); recibirArchivoPeaje.mockReset(); asentarPosicionesTms.mockReset();
  for (const k of Object.keys(tablas)) delete tablas[k];
  upserts.length = 0;
});

describe('la capacidad que ejecuta', () => {
  it('este módulo ejecuta `leer_viajes` y lo hace solo para tms_api_lectura', () => {
    expect(CAPACIDAD_QUE_EJECUTA).toBe('leer_viajes');
  });
});

describe('una corrida completa contra el origen sintético', () => {
  it('lee 20 liquidaciones, 15 peajes, 10 viajes y 100 posiciones y los entrega: conteos exactos', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    const r = await sincronizarTms(m.deps);

    expect(r.flotas).toHaveLength(1);
    expect(r.filasPorRecurso).toEqual({ liquidaciones: 20, peajes: 15, viajes: 10, posiciones: 100 });
    expect(rec(r, 'liquidaciones')).toMatchObject({ estado: 'ok', leidas: 20, nuevas: 20, omitidas: 0, entregadas: 20 });
    expect(rec(r, 'viajes')).toMatchObject({ estado: 'ok', leidas: 10, nuevas: 10, entregadas: 10 });
    expect(rec(r, 'peajes')).toMatchObject({ estado: 'ok', leidas: 15, nuevas: 15, entregadas: 15 });
    expect(rec(r, 'posiciones')).toMatchObject({ estado: 'ok', leidas: 100, nuevas: 100 });
    expect(m.liquidacionesEntregadas).toHaveLength(20);
    expect(m.viajesEntregados).toHaveLength(10);
    expect(m.peajesEntregados).toHaveLength(15);
    expect(m.posicionesVistas.size).toBe(100);
    expect(r.conError).toBe(0);
    expect(r.parciales).toBe(0);
    expect(r.peticiones).toBeGreaterThan(0);
  });

  it('deja el avance guardado: `desde` se mueve al `hasta` (menos el solape) y no queda cursor ni error', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    await sincronizarTms(m.deps);
    const e = m.estados.get(`${TENANT}|viajes`) as EstadoSync;
    expect(e.cursor).toBeNull();
    expect(e.ultimoError).toBeNull();
    expect(e.ultimaOkEn).toBe(new Date(T0).toISOString());
    expect(Date.parse(e.desde as string)).toBe(T0 - 3_600_000);
    expect(e.filasLeidas).toBe(10);
  });

  it('una segunda corrida sobre el mismo origen no vuelve a entregar nada: 0 nuevas', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    await sincronizarTms(m.deps);
    const r2 = await sincronizarTms(m.deps);
    expect(rec(r2, 'liquidaciones')).toMatchObject({ leidas: 20, nuevas: 0, omitidas: 20, entregadas: 0 });
    expect(rec(r2, 'viajes')).toMatchObject({ leidas: 10, nuevas: 0, omitidas: 10 });
    expect(rec(r2, 'peajes')).toMatchObject({ leidas: 15, nuevas: 0, omitidas: 15 });
    expect(rec(r2, 'posiciones')).toMatchObject({ leidas: 100, nuevas: 0 });
    expect(m.viajesEntregados).toHaveLength(10);
    expect(m.liquidacionesEntregadas).toHaveLength(20);
    expect(m.peajesEntregados).toHaveLength(15);
  });

  it('una fila corregida en el origen (misma clave, otra huella) se entrega otra vez como `actualizada`', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico();
    const m = crearMundo(() => [flotaCompleta()], crearOrigen(datos, reloj), reloj);
    await sincronizarTms(m.deps);
    datos.peajes[0] = { ...datos.peajes[0], Importe: '210.00' };
    const r2 = await sincronizarTms(m.deps);
    expect(rec(r2, 'peajes')).toMatchObject({ nuevas: 1, omitidas: 14, entregadas: 1 });
  });
});

describe('opt-in por flota', () => {
  it('sin ninguna flota configurada el sincronizador no llama a nadie', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const m = crearMundo(() => [], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(r.flotas).toEqual([]);
    expect(o.logins + o.datosPedidos).toBe(0);
    expect(m.estados.size).toBe(0);
  });

  it('un recurso sin mapeo activo no se sincroniza ni se pide al origen', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [solo], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(r.flotas[0].recursos.map((x) => [x.recurso, x.estado])).toEqual([
      ['liquidaciones', 'sin_mapeo'], ['peajes', 'sin_mapeo'], ['viajes', 'ok'], ['posiciones', 'sin_mapeo'],
    ]);
    expect([...o.rutas.keys()]).toEqual(['/api/viajes']);
  });

  it('un mapeo inválido es un error del recurso, dicho con frase, y no abre ninguna petición de datos', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const roto: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: { recurso: 'viajes' } } };
    const m = crearMundo(() => [roto], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(rec(r, 'viajes').estado).toBe('error');
    expect(rec(r, 'viajes').error).toMatch(/mapeo de viajes no es válido/);
    expect(o.datosPedidos).toBe(0);
  });

  it('una dirección que no es https no se llama', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const mala: FlotaTms = { tenantId: TENANT, valores: { ...VALORES, base_url: 'http://tms.ejemplo.test' }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [mala], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(rec(r, 'viajes')).toMatchObject({ estado: 'error', error: expect.stringMatching(/https/) });
    expect(o.logins + o.datosPedidos).toBe(0);
  });
});

describe('aislamiento entre recursos', () => {
  it('si peajes falla (503), las liquidaciones, los viajes y las posiciones se sincronizan igual', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj, { fallaPeajes: true });
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(rec(r, 'peajes').estado).toBe('error');
    expect(rec(r, 'peajes').error).toBeTruthy();
    expect(rec(r, 'liquidaciones')).toMatchObject({ estado: 'ok', entregadas: 20 });
    expect(rec(r, 'viajes')).toMatchObject({ estado: 'ok', entregadas: 10 });
    expect(rec(r, 'posiciones')).toMatchObject({ estado: 'ok', leidas: 100 });
    // El avance de peajes NO se movió; el de los demás sí.
    expect((m.estados.get(`${TENANT}|peajes`) as EstadoSync).ultimoError).toBeTruthy();
    expect((m.estados.get(`${TENANT}|peajes`) as EstadoSync).desde).toBe(new Date(T0 - 2 * 86_400_000).toISOString());
    expect((m.estados.get(`${TENANT}|viajes`) as EstadoSync).ultimoError).toBeNull();
    expect(r.conError).toBe(1);
  });

  it('si la entrega falla (la base no contesta) no se guardan huellas ni se avanza, y la corrida siguiente lo reintenta completo', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [solo], o, reloj);
    m.fallaEntregaViajes.activa = true;
    const r1 = await sincronizarTms(m.deps);
    expect(rec(r1, 'viajes')).toMatchObject({ estado: 'error', error: 'la base no contestó' });
    expect(m.huellas.size).toBe(0);
    expect((m.estados.get(`${TENANT}|viajes`) as EstadoSync).desde).toBe(new Date(T0 - 2 * 86_400_000).toISOString());
    m.fallaEntregaViajes.activa = false;
    const r2 = await sincronizarTms(m.deps);
    expect(rec(r2, 'viajes')).toMatchObject({ estado: 'ok', nuevas: 10, entregadas: 10 });
    expect(m.viajesEntregados).toHaveLength(10);
  });
});

describe('credencial rechazada: una sola alarma', () => {
  it('con el login rechazado, tres corridas seguidas dan UNA alarma y después no se vuelve a llamar al origen', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj, { loginMalo: true });
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    const r1 = await sincronizarTms(m.deps);
    const loginsTrasLaPrimera = o.logins;
    expect(r1.alarmas).toBe(1);
    expect(r1.flotas[0].credencialRechazada).toBe(true);
    // La flota se detiene entera: ni siquiera se intentan los recursos restantes.
    expect(o.datosPedidos).toBe(0);
    const r2 = await sincronizarTms(m.deps);
    const r3 = await sincronizarTms(m.deps);
    expect(m.degradaciones).toEqual([TENANT]);
    expect(r2.flotas).toEqual([]);
    expect(r3.flotas).toEqual([]);
    expect(o.logins).toBe(loginsTrasLaPrimera);
    expect(r1.alarmas + r2.alarmas + r3.alarmas).toBe(1);
  });

  it('la frase de la alarma no lleva la contraseña ni el usuario', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj, { loginMalo: true });
    const frases: string[] = [];
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    const degradar = m.deps.degradar;
    m.deps.degradar = async (t, d) => { frases.push(d); await degradar(t, d); };
    await sincronizarTms(m.deps);
    expect(frases).toHaveLength(1);
    expect(frases[0]).not.toContain(VALORES.clave);
    expect(frases[0]).not.toContain(VALORES.usuario);
  });
});

describe('presupuesto de la corrida y reanudación', () => {
  it('con el reloj agotado no se abre otro recurso (`sin_turno`) y la corrida siguiente los hace todos', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj, { avanzarMs: 10_000 });
    const m = crearMundo(() => [flotaCompleta()], o, reloj);
    const r1 = await sincronizarTms(m.deps, { venceEn: T0 + 25_000 });
    expect(r1.sinTurno).toBeGreaterThan(0);
    expect(r1.flotas[0].recursos.some((x) => x.estado === 'sin_turno')).toBe(true);
    expect(m.viajesEntregados.length + m.peajesEntregados.length + m.posicionesVistas.size).toBeLessThan(125);

    // La siguiente corrida, sin presupuesto apretado, termina todo lo que faltó.
    const o2 = crearOrigen(origenSintetico(), reloj);
    m.deps.http = o2.http;
    const r2 = await sincronizarTms(m.deps);
    expect(r2.sinTurno).toBe(0);
    expect(m.viajesEntregados).toHaveLength(10);
    expect(m.liquidacionesEntregadas).toHaveLength(20);
    expect(m.peajesEntregados).toHaveLength(15);
    expect(m.posicionesVistas.size).toBe(100);
  });

  it('una lectura cortada por el reloj guarda dónde seguir, NO mueve el `desde`, y la siguiente continúa sin repetir ni perder filas', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 10 });
    const o = crearOrigen(datos, reloj, { tam: 4, avanzarMs: 10_000 });
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [solo], o, reloj);

    const r1 = await sincronizarTms(m.deps, { venceEn: T0 + 15_000 });
    expect(rec(r1, 'viajes')).toMatchObject({ estado: 'parcial', backlog: true, leidas: 8, entregadas: 8 });
    const e1 = m.estados.get(`${TENANT}|viajes`) as EstadoSync;
    expect(e1.cursor).toMatchObject({ reanudar: { tipo: 'pagina', pagina: 3 } });
    expect(e1.desde).toBe(new Date(T0 - 2 * 86_400_000).toISOString());

    const r2 = await sincronizarTms(m.deps);
    expect(rec(r2, 'viajes')).toMatchObject({ estado: 'ok', leidas: 2, entregadas: 2 });
    expect(new Set(m.viajesEntregados).size).toBe(10);
    expect(m.viajesEntregados).toHaveLength(10);
    const e2 = m.estados.get(`${TENANT}|viajes`) as EstadoSync;
    expect(e2.cursor).toBeNull();
  });
});

describe('reparto del reloj entre flotas', () => {
  it('una flota cuyo servidor nunca termina gasta su parte, no la de las demás', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 5 });
    const buena = crearOrigen(datos, reloj, { avanzarMs: 100 });
    const fin = T0 + 100_000; const pedidas: string[] = []; const intentos: string[] = [];
    // El servidor de la primera entrega siempre otra página con filas nuevas, despacio.
    const http: Http = async (pet) => {
      if (!pet.url.startsWith('https://lenta.')) return buena.http(pet);
      if (new URL(pet.url).pathname === '/api/login') return { estado: 200, encabezados: {}, cuerpo: JSON.stringify({ token: 't' }) };
      reloj.t += 9_000; pedidas.push(pet.url);
      return { estado: 200, encabezados: {}, cuerpo: JSON.stringify({ data: { items: [{ ...datos.viajes[0], Icident: `X-${pedidas.length}` }] } }) };
    };
    const una = (tenantId: string, base_url: string): FlotaTms => ({ tenantId, valores: { ...VALORES, base_url }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } });
    const m = crearMundo(() => [una('t-lenta', 'https://lenta.ejemplo.test'), una('t-buena', VALORES.base_url)], buena, reloj);
    m.deps.http = http;
    m.deps.marcarIntento = async (t) => { intentos.push(t); };
    const r = await sincronizarTms(m.deps, { venceEn: fin });
    expect(rec(r, 'viajes', 0)).toMatchObject({ estado: 'parcial', backlog: true });
    expect(rec(r, 'viajes', 1)).toMatchObject({ estado: 'ok', entregadas: 5 });
    expect(reloj.t).toBeLessThan(T0 + 65_000);
    expect(intentos).toEqual(['t-lenta', 't-buena']);
  });

  it('las posiciones reciben el reloj de su flota, y si no se guardaron no se adelanta el punto de reanudación', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico({ posiciones: 40 }), reloj, { tam: 10, avanzarMs: 10_000 });
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { posiciones: MAPEO_POSICIONES_SUPUESTO } };
    const m = crearMundo(() => [solo], o, reloj);
    const vistos: Array<number | undefined> = [];
    m.deps.entregas.posiciones = async (_t, _l, venceEn) => { vistos.push(venceEn); return { guardadas: 0, error: 'quedaron posiciones por guardar' }; };
    const r = await sincronizarTms(m.deps, { venceEn: T0 + 30_000 });
    expect(vistos).toEqual([T0 + 30_000]);
    expect(rec(r, 'posiciones').estado).not.toBe('ok');
    expect((m.estados.get(`${TENANT}|posiciones`) as EstadoSync).cursor).toBeNull();
  });
});

describe('métricas', () => {
  it('cuenta las peticiones al origen y las sesiones renovadas tras un 401', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj, { primerTokenVencido: true });
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [solo], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(r.renovados401).toBe(1);
    expect(r.flotas[0].renovados401).toBe(1);
    expect(r.peticiones).toBe(o.logins + o.datosPedidos);
    expect(o.logins).toBe(2);
    expect(rec(r, 'viajes').estado).toBe('ok');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// LAS DEPENDENCIAS REALES (con los módulos de los agentes sustituidos)
// ═══════════════════════════════════════════════════════════════════════════

const viaje = (folio: string): FilaViajeTms => ({
  folio, origen: null, destino: null, fechaInicio: '2026-10-14', anticipo: null, operadorNombre: null, unidadEco: 'UNI-101', clienteNombre: null,
  ingresoFlete: null, kmRecorridos: null, despacho_ref: folio, salida_en: '2026-10-14T14:05:09.000Z', llegada_en: null,
});
const importacion = (o: Partial<Record<string, string[] | number | string>> = {}) => ({
  creados: 0, saltados: [], operadoresSinAmarrar: [], sinOperador: [], operadorOcupado: [], unidadesSinAmarrar: [], sinUnidad: [], clientesSinAmarrar: [], sinCliente: [], ...o,
});

describe('entregasReales.viajes', () => {
  it('lo que no se pudo amarrar (operador, unidad, cliente) NO se da por entregado y se cuenta como pendiente', async () => {
    importarViajes.mockResolvedValue(importacion({ sinOperador: ['IC-2'], sinUnidad: ['IC-3'] }));
    const e = await entregasReales.viajes(TENANT, [viaje('IC-1'), viaje('IC-2'), viaje('IC-3')]);
    expect(e.hechas).toEqual(['IC-1']);
    expect(e.pendientes).toBe(2);
    expect(e.detalle).toMatch(/2 viaje/);
    // A37-TRANSVERSAL-01: el aviso dice la causa real, no culpa siempre al catálogo
    expect(e.detalle).toMatch(/1 sin operador/);
    expect(e.detalle).toMatch(/1 con unidad que no existe/);
  });

  it('B1: un viaje que ya existía y cuya llegada no se pudo guardar queda pendiente, con su causa', async () => {
    importarViajes.mockResolvedValue(importacion({ saltados: ['IC-1', 'IC-2'], llegadaSinGuardar: ['IC-2'] }));
    const e = await entregasReales.viajes(TENANT, [viaje('IC-1'), viaje('IC-2')]);
    expect(e.hechas).toEqual(['IC-1']);
    expect(e.pendientes).toBe(1);
    expect(e.pendientesDesde).toBe('2026-10-14T14:05:09.000Z');
    expect(e.detalle).toMatch(/1 que ya existían y cuya llegada no se pudo guardar/);
  });

  it('un error de la puerta se propaga: nada se marca como hecho', async () => {
    importarViajes.mockResolvedValue(importacion({ error: 'base caída' }));
    await expect(entregasReales.viajes(TENANT, [viaje('IC-1')])).rejects.toThrow(/base caída/);
  });
});

const liq = (clave: string, huella: string): LiquidacionTms => ({
  cuerpo: {
    claveExterna: clave, sistemaOrigen: 'tms', operador: { numeroEmpleado: 'E-0001' }, viajes: ['B1'], periodo: { desde: '2026-10-01', hasta: '2026-10-07' },
    conceptos: [{ clave: 'C001', descripcion: 'Viaje', tipo: 'percepcion', monto: 100 }], total: 100, moneda: 'MXN',
  },
  clave, huella, estado: 'nueva', bitacora: 'B1', poliza: 'P1', ocultos: [], sin_catalogar: [], advertencias: [],
});

describe('entregasReales.liquidaciones', () => {
  beforeEach(() => { canalDeEntrega.mockReset(); canalDeEntrega.mockResolvedValue('whatsapp'); });

  it('guarda la nueva por la puerta de A1 SIN entregarla', async () => {
    buscarPorClave.mockResolvedValue(null);
    recibirLiquidacionExterna.mockResolvedValue({ liquidacion: { id: 'x' } });
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h1')]);
    expect(e.hechas).toEqual(['B1-P1']);
    expect(recibirLiquidacionExterna).toHaveBeenCalledTimes(1);
    expect(recibirLiquidacionExterna.mock.calls[0][0]).toBe(TENANT);
    expect(recibirLiquidacionExterna.mock.calls[0][2]).toBe('h1');
  });

  it('A35-TRANSVERSAL-02: si la flota entrega por correo NO guarda por la vía vieja (sin huérfanas), con el mismo mensaje que el endpoint v1', async () => {
    canalDeEntrega.mockResolvedValue('correo');
    buscarPorClave.mockResolvedValue(null);
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h1'), liq('B2-P2', 'h2')]);
    expect(recibirLiquidacionExterna).not.toHaveBeenCalled();
    expect(e.hechas).toEqual([]); // la clave NO se marca entregada: se reentregará por la vía correcta
    expect(e.pendientes).toBe(2);
    expect(e.detalle).toContain(MENSAJE_CANAL_CORREO_SIN_WHATSAPP);
    expect(canalDeEntrega).toHaveBeenCalledTimes(1); // una lectura por tanda
  });

  it('con canal correo, lo YA recibido sigue su curso (hecha/conflicto) y solo se rechaza crear', async () => {
    canalDeEntrega.mockResolvedValue('correo');
    buscarPorClave.mockResolvedValueOnce({ huella: 'h1' }).mockResolvedValueOnce(null);
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h1'), liq('B2-P2', 'h2')]);
    expect(e.hechas).toEqual(['B1-P1']);
    expect(e.pendientes).toBe(1);
    expect(recibirLiquidacionExterna).not.toHaveBeenCalled();
  });

  it('una corrección de algo ya recibido NO se sobrescribe: se cuenta como conflicto y se dice', async () => {
    buscarPorClave.mockResolvedValue({ huella: 'h-vieja' });
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h-nueva')]);
    expect(recibirLiquidacionExterna).not.toHaveBeenCalled();
    expect(e.conflictos).toBe(1);
    expect(e.detalle).toMatch(/no las sobrescribe/);
    // A37-TRANSVERSAL-03: la huella nueva NO se guarda como entregada
    expect(e.hechas).toEqual([]);
  });

  it('la carrera de dos corridas (clave única) cuenta como hecha; otro error la deja pendiente para reintentar', async () => {
    buscarPorClave.mockResolvedValue(null);
    recibirLiquidacionExterna.mockRejectedValueOnce(new Error('duplicate key value violates unique constraint'));
    recibirLiquidacionExterna.mockRejectedValueOnce(new Error('storage caído'));
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h1'), liq('B2-P2', 'h2')]);
    expect(e.hechas).toEqual(['B1-P1']);
    expect(e.pendientes).toBe(1);
  });
});

const peaje = (n: number): FilaPeajeTms => ({
  origen: 'tms', tag: `TAG-${n}`, unidad: 'UNI-101', caseta: 'Caseta Sintética 1', clase: 'T3', importe: 189.5, cruce_en: '2026-10-14T14:05:09.000Z',
  fecha: '2026-10-14', hora: '08:05:09', despacho_ref: 'IC-1', clave: `k-${n}`, huella: `h-${n}`,
});

describe('entregasReales.peajes', () => {
  it('arma un CSV que el lector de desgloses de A2 entiende (fecha, hora, caseta, importe y TAG) y lo encola con origen `api`', async () => {
    recibirArchivoPeaje.mockResolvedValue({ ok: true, id: 'a', duplicado: false, estado: 'pendiente' });
    const e = await entregasReales.peajes(TENANT, [peaje(1), peaje(2)], { desde: '2026-10-13T00:00:00.000Z', hasta: '2026-10-15T00:00:00.000Z' });
    expect(e.hechas).toEqual(['k-1', 'k-2']);
    const [tenant, cuerpo, origen] = recibirArchivoPeaje.mock.calls[0] as [string, { nombre: string; proveedor: string; contenido: Buffer }, string];
    expect(tenant).toBe(TENANT);
    expect(origen).toBe('api');
    expect(cuerpo.nombre).toBe('tms-peajes-2026-10-13-2026-10-15.csv');
    const lectura = await parsearArchivoDesglose(cuerpo.nombre, cuerpo.contenido);
    if (!lectura.ok) throw new Error(lectura.motivo);
    expect(lectura.lineas).toHaveLength(2);
    expect(lectura.lineas[0]).toMatchObject({ fecha: '2026-10-14', caseta: 'Caseta Sintética 1', monto: 189.5, tag: 'TAG-1', hora: '08:05:09' });
  });

  it('si la cola rechaza el archivo (llena) se propaga el error y nada queda como hecho', async () => {
    recibirArchivoPeaje.mockResolvedValue({ ok: false, codigo: 'cola_llena', motivo: 'Hay 50 archivos pendientes' });
    await expect(entregasReales.peajes(TENANT, [peaje(1)], { desde: '2026-10-13T00:00:00.000Z', hasta: '2026-10-15T00:00:00.000Z' })).rejects.toThrow(/50 archivos/);
  });
});

describe('entregasReales.posiciones', () => {
  it('pasa por la ruta única de A5 y devuelve lo guardado', async () => {
    asentarPosicionesTms.mockResolvedValue({ guardadas: 7, error: undefined });
    const e = await entregasReales.posiciones(TENANT, { filas: [], descartadasPorCoordenada: 0 });
    expect(e).toEqual({ guardadas: 7, error: undefined });
  });
});

describe('depsReales.degradar', () => {
  it('marca la credencial con el error (sin veredicto de éxito) y avisa al operador una vez', async () => {
    await depsReales().degradar(TENANT, 'frase de prueba');
    expect(marcarProbada).toHaveBeenCalledWith(TENANT, 'tms_api_lectura', { ok: false, detalle: 'frase de prueba', verificadoContra: null });
    expect(alertarOperador).toHaveBeenCalledTimes(1);
    expect(alertarOperador.mock.calls[0][0]).toBe('cron.tms.credencial');
  });

  it('si ya no hay credencial activa, igual avisa y no lanza', async () => {
    marcarProbada.mockRejectedValueOnce(new Error('sin credencial'));
    await expect(depsReales().degradar(TENANT, 'x')).resolves.toBeUndefined();
    expect(alertarOperador).toHaveBeenCalledTimes(1);
  });
});

describe('depsReales: quién entra (opt-in) y cómo se guarda el avance', () => {
  const cred = (tenant: string, o: Fila = {}): Fila => ({ tenant_id: tenant, conector_id: 'tms_api_lectura', activo: true, probada_en: '2026-10-15T10:00:00Z', ultimo_error: null, ...o });
  const mapeo = (tenant: string, recurso: string, o: Fila = {}): Fila => ({ tenant_id: tenant, recurso, mapeo: { recurso }, activo: true, ...o });

  it('solo se listan las flotas con credencial activa, PROBADA, sin error vigente y con al menos un mapeo activo', async () => {
    tablas.conector_credencial = [
      cred('t-buena'),
      cred('t-sin-probar', { probada_en: null }),
      cred('t-con-error', { ultimo_error: 'rechazada' }),
      cred('t-sin-mapeo'),
      cred('t-inactiva', { activo: false }),
      cred('t-otro-conector', { conector_id: 'samsara' }),
    ];
    tablas.tms_mapeo = [
      mapeo('t-buena', 'viajes'), mapeo('t-buena', 'peajes', { activo: false }), mapeo('t-buena', 'recurso_raro'),
      mapeo('t-sin-probar', 'viajes'), mapeo('t-con-error', 'viajes'), mapeo('t-inactiva', 'viajes'),
    ];
    leerCredencial.mockResolvedValue({ ...VALORES });
    const flotas = await depsReales().listarFlotas();
    expect(flotas.map((f) => f.tenantId)).toEqual(['t-buena']);
    expect(Object.keys(flotas[0].mapeos)).toEqual(['viajes']);
    expect(leerCredencial).toHaveBeenCalledTimes(1);
    expect(leerCredencial).toHaveBeenCalledWith('t-buena', 'tms_api_lectura');
  });

  it('A37-TRANSVERSAL-08: el turno ROTA por el último INTENTO: quien nunca termina no se queda siempre al frente', async () => {
    tablas.conector_credencial = ['t-a', 't-b', 't-c', 't-d'].map((t) => cred(t));
    tablas.tms_mapeo = ['t-a', 't-b', 't-c', 't-d'].map((t) => mapeo(t, 'viajes'));
    tablas.tms_sincronizacion = [
      { tenant_id: 't-a', recurso: 'viajes', ultima_ok_en: '2026-10-15T11:40:00.000Z', actualizado_en: '2026-10-15T11:40:00.000Z' },
      { tenant_id: 't-b', recurso: 'viajes', ultima_ok_en: '2026-10-15T08:00:00.000Z', actualizado_en: '2026-10-15T08:00:00.000Z' }, // el intento más viejo
      { tenant_id: 't-c', recurso: 'viajes', ultima_ok_en: null, actualizado_en: '2026-10-15T11:50:00.000Z' },                         // nunca terminó, pero acaba de tener turno: al final
      // t-d sin estado: nunca ha tenido turno, va primero
    ];
    leerCredencial.mockResolvedValue({ ...VALORES });
    const flotas = await depsReales().listarFlotas();
    expect(flotas.map((f) => f.tenantId)).toEqual(['t-d', 't-b', 't-a', 't-c']);
    expect(flotas.find((f) => f.tenantId === 't-b')?.ultimaOkEn).toBe('2026-10-15T08:00:00.000Z');
    expect(flotas.find((f) => f.tenantId === 't-c')?.ultimaOkEn).toBeNull(); // la alarma de atraso sigue viendo que nunca terminó
  });

  it('marcar el intento solo manda la marca de tiempo: no pisa el avance guardado', async () => {
    await depsReales().marcarIntento!('t-a', ['viajes', 'peajes']);
    expect(upserts).toHaveLength(1);
    for (const f of upserts[0].filas as Array<Record<string, unknown>>) expect(Object.keys(f).sort()).toEqual(['actualizado_en', 'recurso', 'tenant_id']);
  });

  it('A37-TRANSVERSAL-08: una flota sin turno de reloj y con horas sin lectura exitosa queda en `atrasadas`; la reciente no', async () => {
    const reloj = { t: T0 };
    const viejo = new Date(T0 - 3 * 60 * 60 * 1000).toISOString();
    const reciente = new Date(T0 - 10 * 60 * 1000).toISOString();
    const deps = {
      ahora: () => reloj.t, listarFlotas: async () => [
        { ...flotaCompleta(), tenantId: 't-vieja', ultimaOkEn: viejo },
        { ...flotaCompleta(), tenantId: 't-reciente', ultimaOkEn: reciente },
        { ...flotaCompleta(), tenantId: 't-nunca', ultimaOkEn: null },
        { ...flotaCompleta(), tenantId: 't-sin-dato' },
      ],
    } as unknown as DepsSincronizacion;
    const r = await sincronizarTms(deps, { venceEn: T0 - 1 }); // el reloj ya venció: ninguna flota alcanza turno
    expect(r.sinTurno).toBe(4);
    expect(r.atrasadas).toEqual(['t-vieja', 't-nunca']);
  });

  it('sin ninguna credencial no consulta mapeos ni descifra nada', async () => {
    tablas.conector_credencial = [];
    expect(await depsReales().listarFlotas()).toEqual([]);
    expect(leerCredencial).not.toHaveBeenCalled();
  });

  it('el estado se guarda por (flota, recurso) y se lee con su cursor', async () => {
    const d = depsReales();
    await d.guardarEstado(TENANT, 'viajes', { desde: '2026-10-14T00:00:00.000Z', cursor: { hasta: '2026-10-15T00:00:00.000Z', reanudar: { tipo: 'pagina', pagina: 3 } }, ultimaOkEn: null, ultimoError: null, filasLeidas: 8 });
    expect(upserts[0]).toMatchObject({ tabla: 'tms_sincronizacion', opciones: { onConflict: 'tenant_id,recurso' } });
    expect(upserts[0].filas).toMatchObject({ tenant_id: TENANT, recurso: 'viajes', filas_leidas: 8, cursor: { reanudar: { pagina: 3 } } });
    tablas.tms_sincronizacion = [{ tenant_id: TENANT, recurso: 'viajes', cursor: { hasta: 'h', reanudar: { tipo: 'pagina', pagina: 3 } }, desde: 'd', ultima_ok_en: null, ultimo_error: null, filas_leidas: 8 }];
    expect(await d.leerEstado(TENANT, 'viajes')).toMatchObject({ desde: 'd', cursor: { hasta: 'h', reanudar: { pagina: 3 } }, filasLeidas: 8 });
    expect(await d.leerEstado(TENANT, 'peajes')).toBeNull();
  });

  it('las huellas se guardan por lotes de 500 con la llave (flota, recurso, clave)', async () => {
    const filas = Array.from({ length: 1200 }, (_, i) => ({ clave: `k-${i}`, huella: `h-${i}` }));
    await depsReales().guardarHuellas(TENANT, 'peajes', filas);
    expect(upserts.map((u) => (u.filas as unknown[]).length)).toEqual([500, 500, 200]);
    expect(upserts[0].opciones).toEqual({ onConflict: 'tenant_id,recurso,clave_externa' });
  });

  it('las huellas previas se leen por flota y recurso', async () => {
    tablas.tms_ingesta = [
      { tenant_id: TENANT, recurso: 'peajes', clave_externa: 'k-1', huella: 'h-1' },
      { tenant_id: TENANT, recurso: 'viajes', clave_externa: 'k-1', huella: 'otra' },
      { tenant_id: 'otra-flota', recurso: 'peajes', clave_externa: 'k-1', huella: 'ajena' },
    ];
    const previas = await depsReales().huellasPrevias(TENANT, 'peajes', ['k-1', 'k-2']);
    expect([...previas]).toEqual([['k-1', 'h-1']]);
  });
});


// ═══ A37: dinero y datos que se perdían en silencio ═══════════════════════════════════════════════════════════════════

describe('A37-TRANSVERSAL-01: el recurso viajes necesita un campo de operador', () => {
  it('el mapeo supuesto de viajes ya trae «operadorNombre»', () => {
    expect(Object.keys(MAPEO_VIAJES_SUPUESTO.campos)).toContain('operadorNombre');
  });

  it('un mapeo de viajes SIN campo de operador se rechaza con la causa real y no se pide ni un dato al origen', async () => {
    const reloj = nuevoReloj(); const o = crearOrigen(origenSintetico(), reloj);
    const { operadorNombre: _quitado, ...camposSinOperador } = MAPEO_VIAJES_SUPUESTO.campos;
    const flota: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: { ...MAPEO_VIAJES_SUPUESTO, campos: camposSinOperador } } };
    const m = crearMundo(() => [flota], o, reloj);
    const r = await sincronizarTms(m.deps);
    expect(rec(r, 'viajes').estado).toBe('error');
    expect(rec(r, 'viajes').error).toMatch(/operadorNombre/);
    expect(rec(r, 'viajes').error).not.toMatch(/catálogo/);
    expect(m.viajesEntregados).toHaveLength(0);
  });

  it('con operador en el origen, la fila llega a la puerta con su operadorNombre', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 2 });
    datos.viajes = datos.viajes.map((v, i) => ({ ...v, operador: `Operador Sintético ${i + 1}` }));
    const o = crearOrigen(datos, reloj);
    const vistas: Array<string | null> = [];
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [solo], o, reloj);
    m.deps.entregas.viajes = async (_t, filas) => { vistas.push(...filas.map((f) => f.operadorNombre)); return { hechas: filas.map((f) => f.folio), pendientes: 0 }; };
    await sincronizarTms(m.deps);
    expect(vistas).toEqual(['Operador Sintético 1', 'Operador Sintético 2']);
  });
});

describe('A37-TRANSVERSAL-02: el cursor no avanza más allá de las filas pendientes', () => {
  const soloViajes = (): FlotaTms => ({ tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } });

  it('con un viaje pendiente el `desde` se queda en su salida (no en hasta-1h) y la corrida siguiente lo reintenta', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 3 });
    const salida = new Date(T0 - 3 * 86_400_000).toISOString(); // dentro del tope de 7 días
    const m = crearMundo(() => [soloViajes()], crearOrigen(datos, reloj), reloj);
    let ocupado = true; const intentos: string[][] = [];
    m.deps.entregas.viajes = async (_t, filas) => {
      intentos.push(filas.map((f) => f.folio));
      const pend = ocupado ? filas.filter((f) => f.folio === 'IC-0001') : [];
      return {
        hechas: filas.filter((f) => !pend.includes(f)).map((f) => f.folio), pendientes: pend.length,
        ...(pend.length > 0 ? { pendientesDesde: salida } : {}),
      };
    };
    const r1 = await sincronizarTms(m.deps);
    const e1 = m.estados.get(`${TENANT}|viajes`) as EstadoSync;
    expect(rec(r1, 'viajes')).toMatchObject({ estado: 'parcial', pendientes: 1 });
    expect(e1.desde).toBe(salida);
    expect(Date.parse(e1.desde as string)).toBeLessThan(T0 - 3_600_000);

    ocupado = false; reloj.t += 10 * 60_000;
    await sincronizarTms(m.deps);
    expect(intentos[1]).toEqual(['IC-0001']); // solo el pendiente: los otros ya tienen huella
    const e2 = m.estados.get(`${TENANT}|viajes`) as EstadoSync;
    expect(Date.parse(e2.desde as string)).toBe(T0 + 10 * 60_000 - 3_600_000); // ya sin pendientes: avanza normal
  });

  it('un pendiente sin fecha retiene el `desde` en el inicio de la ventana', async () => {
    const reloj = nuevoReloj(); const m = crearMundo(() => [soloViajes()], crearOrigen(origenSintetico({ viajes: 2 }), reloj), reloj);
    m.deps.entregas.viajes = async (_t, filas) => ({ hechas: filas.slice(1).map((f) => f.folio), pendientes: 1 });
    await sincronizarTms(m.deps);
    expect((m.estados.get(`${TENANT}|viajes`) as EstadoSync).desde).toBe(new Date(T0 - 2 * 86_400_000).toISOString());
  });

  it('el tope: un pendiente de más de 7 días se suelta CON aviso y alarma, no en silencio', async () => {
    const reloj = nuevoReloj(); const m = crearMundo(() => [soloViajes()], crearOrigen(origenSintetico({ viajes: 2 }), reloj), reloj);
    m.deps.entregas.viajes = async (_t, filas) => ({
      hechas: filas.slice(1).map((f) => f.folio), pendientes: 1, pendientesDesde: new Date(T0 - 30 * 86_400_000).toISOString(),
    });
    const r = await sincronizarTms(m.deps);
    expect((m.estados.get(`${TENANT}|viajes`) as EstadoSync).desde).toBe(new Date(T0 - 7 * 86_400_000).toISOString());
    expect(rec(r, 'viajes').aviso).toMatch(/se sueltan/);
    expect(alertarOperador).toHaveBeenCalledWith('cron.tms.pendientes_soltados', expect.objectContaining({ tenantId: TENANT, recurso: 'viajes' }));
  });

  it('entregasReales.viajes devuelve la fecha del pendiente más antiguo', async () => {
    importarViajes.mockResolvedValue(importacion({ operadorOcupado: ['IC-2', 'IC-3'] }));
    const a = { ...viaje('IC-2'), salida_en: '2026-10-03T10:00:00.000Z' };
    const b = { ...viaje('IC-3'), salida_en: '2026-10-02T10:00:00.000Z' };
    const e = await entregasReales.viajes(TENANT, [viaje('IC-1'), a, b]);
    expect(e.pendientesDesde).toBe('2026-10-02T10:00:00.000Z');
  });
});

describe('A37-TRANSVERSAL-03: una corrección en el origen no se descarta en silencio', () => {
  it('liquidaciones: la corrección abre una excepción durable `correccion_pendiente` y NO se marca como entregada', async () => {
    buscarPorClave.mockResolvedValue({ huella: 'h-vieja', total: 100 });
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h-nueva')]);
    expect(e.hechas).toEqual([]);
    expect(e.conflictos).toBe(1);
    expect(abrirExcepcion).toHaveBeenCalledWith(TENANT, 'B1-P1', 'correccion_pendiente', expect.objectContaining({ netoAntes: 100, netoDespues: 100 }), expect.any(Date));
  });

  it('liquidaciones: si no se pudo abrir la excepción, queda pendiente (se reintenta), no perdida', async () => {
    buscarPorClave.mockResolvedValue({ huella: 'h-vieja', total: 100 });
    abrirExcepcion.mockRejectedValueOnce(new Error('tabla ausente'));
    const e = await entregasReales.liquidaciones(TENANT, [liq('B1-P1', 'h-nueva')]);
    expect(e.hechas).toEqual([]);
    expect(e.pendientes).toBe(1);
  });

  it('viajes: un folio ya entregado que cambió de destino NO se da por entregado con la huella nueva; la corrida queda `parcial` y lo dice', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 3 });
    const solo: FlotaTms = { tenantId: TENANT, valores: { ...VALORES }, mapeos: { viajes: MAPEO_VIAJES_SUPUESTO } };
    const m = crearMundo(() => [solo], crearOrigen(datos, reloj), reloj);
    await sincronizarTms(m.deps);
    const huellaAntes = [...m.huellas.entries()].find(([k]) => k.endsWith('|IC-0001'))?.[1];
    datos.viajes[0] = { ...datos.viajes[0], destino: 'Otro Destino Sintético' };
    const r2 = await sincronizarTms(m.deps);
    expect(rec(r2, 'viajes')).toMatchObject({ estado: 'parcial', conflictos: 1, nuevas: 0, omitidas: 2 });
    expect(rec(r2, 'viajes').aviso).toMatch(/cambiaron en el origen/);
    expect(m.viajesEntregados).toHaveLength(3); // la puerta no se vuelve a llamar con la fila cambiada
    expect([...m.huellas.entries()].find(([k]) => k.endsWith('|IC-0001'))?.[1]).toBe(huellaAntes);
  });
});

describe('A39-S39-01: un Icident repetido en la misma tanda no descarta sus filas', () => {
  it('la PRIMERA fila de un Icident repetido se entrega y las repetidas se omiten (antes caían TODAS a «omitida»)', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 3 });
    datos.viajes[1] = { ...datos.viajes[1], Icident: datos.viajes[0].Icident, unidad: 'UNI-999' }; // segundo tramo del mismo despacho
    const m = crearMundo(() => [flotaCompleta()], crearOrigen(datos, reloj), reloj);
    const r = await sincronizarTms(m.deps);
    expect(m.viajesEntregados).toEqual([datos.viajes[0].Icident, datos.viajes[2].Icident]);
    expect(rec(r, 'viajes')).toMatchObject({ leidas: 3, nuevas: 2, omitidas: 1, entregadas: 2 });
    expect(rec(r, 'viajes').aviso).toMatch(/aparece en 2 viajes/); // la advertencia del lector llega al resumen
  });
  it('una segunda corrida no vuelve a entregar nada y sigue avisando de la repetición', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ viajes: 3 });
    datos.viajes[1] = { ...datos.viajes[1], Icident: datos.viajes[0].Icident };
    const m = crearMundo(() => [flotaCompleta()], crearOrigen(datos, reloj), reloj);
    await sincronizarTms(m.deps);
    const r2 = await sincronizarTms(m.deps);
    expect(m.viajesEntregados).toHaveLength(2);
    expect(rec(r2, 'viajes')).toMatchObject({ nuevas: 0, entregadas: 0 });
  });
  it('en peajes una clave repetida entrega una sola vez', async () => {
    const reloj = nuevoReloj(); const datos = origenSintetico({ peajes: 4 });
    datos.peajes[1] = { ...datos.peajes[0] }; // fila idéntica, misma clave
    const m = crearMundo(() => [flotaCompleta()], crearOrigen(datos, reloj), reloj);
    await sincronizarTms(m.deps);
    expect(new Set(m.peajesEntregados).size).toBe(m.peajesEntregados.length);
  });
});
