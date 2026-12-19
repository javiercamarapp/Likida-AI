import { describe, it, expect, vi } from 'vitest';
import { crearServidorTmsFalso, comoHttpDeConector } from './falso/servidor';
import type { LiquidacionSintetica } from './falso/datos';
import { TmsCredenciales, TmsLimite, TmsNoDisponible, type CursorDesglose } from '../../liquidacion_externa/desglose_puerto';
import { MAX_FILAS } from './mapeo';

vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const { crearLectorDesglosesTms, lectoresDesglosesTms, errorDeLectura, MENSAJE_TIEMPO_DE_FLOTA_AGOTADO, VIGENCIA_DE_LECTURA_MS } = await import('./lector_desgloses');
const { SesionTms } = await import('./sesion');
const { CONFIG_API_DESGLOSE } = await import('../../liquidacion_externa/desglose_tms_supuesto');

const AHORA = Date.parse('2026-10-15T18:00:00.000Z');
const fila = (n: string, de: string, extra: Partial<LiquidacionSintetica> = {}): LiquidacionSintetica => ({
  operador: 'Operador Ejemplo', operador_numero: 'E-1', unidad: '526', bitacora: n, de, a: '2026-10-14T20:00:00.000Z', dias: 6, poliza: `P-${n}`,
  tipo_operador: 'foraneo', terminal: 'T1', percepciones: [{ concepto: 'Sueldo', valor: 100 }], deducciones: [], desglose: { texto: 'x', renglones: 1 },
  enviado: false, ...extra,
});
function lector(filas: LiquidacionSintetica[], config?: import('../../liquidacion_externa/desglose_tms_supuesto').ConfigApiDesglose) {
  const s = crearServidorTmsFalso({ datos: { liquidaciones: filas, peajes: [], viajes: [], posiciones: [] }, reloj: () => AHORA, vigenciaTokenMs: 3_600_000 });
  const sesion = new SesionTms({
    http: comoHttpDeConector(s), base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
    credenciales: { usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, reloj: { ahora: () => AHORA, dormir: async () => undefined },
  });
  return crearLectorDesglosesTms({ sesion, ahora: () => AHORA, ...(config ? { config } : {}) });
}

/** Como `lector`, pero el TMS además devuelve `n` filas crudas SIN fecha de cursor utilizable (el servidor falso las filtra por fecha). */
function lectorConSinFecha(filas: LiquidacionSintetica[], n: number) {
  const s = crearServidorTmsFalso({ datos: { liquidaciones: filas, peajes: [], viajes: [], posiciones: [] }, reloj: () => AHORA, vigenciaTokenMs: 3_600_000 });
  const base = comoHttpDeConector(s);
  const http: typeof base = async (pet) => {
    const r = await base(pet);
    if (!pet.url.includes('/api/liquidaciones')) return r;
    const cuerpo = JSON.parse(r.cuerpo) as { data: { items: unknown[] } };
    for (let i = 1; i <= n; i++) cuerpo.data.items.push({ bitacora: `X-${i}`, terminal: 'T1', de: 'sin fecha' });
    return { ...r, cuerpo: JSON.stringify(cuerpo) };
  };
  const sesion = new SesionTms({
    http, base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
    credenciales: { usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, reloj: { ahora: () => AHORA, dormir: async () => undefined },
  });
  return crearLectorDesglosesTms({ sesion, ahora: () => AHORA });
}

describe('lector de desgloses sobre el TMS', () => {
  it('primer arranque sin cursor: solo la ventana inicial, no el historial', async () => {
    const l = lector([fila('B-1', '2026-09-01T08:00:00.000Z'), fila('B-2', '2026-10-14T08:00:00.000Z')]);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-2']);
  });

  it('ordena por (instante, clave), respeta el cursor y marca hayMas', async () => {
    const l = lector([fila('B-2', '2026-10-14T09:00:00.000Z'), fila('B-1', '2026-10-14T08:00:00.000Z'), fila('B-3', '2026-10-14T10:00:00.000Z')]);
    const p1 = await l.listar({ tenantId: 't', cursor: null, limite: 2 });
    expect(p1.items.map((d) => d.bitacora)).toEqual(['B-1', 'B-2']);
    expect(p1.hayMas).toBe(true);
    const p2 = await l.listar({ tenantId: 't', cursor: p1.siguiente, limite: 2 });
    expect(p2.items.map((d) => d.bitacora)).toEqual(['B-3']);
  });

  it('una fila que no se puede mapear viene en `rechazadas` con el campo (sin valores) y el cursor la cubre', async () => {
    const l = lector([fila('B-1', '2026-10-14T08:00:00.000Z', { percepciones: [{ concepto: 'Sueldo', valor: '1,5' as unknown as number }] })]);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 5 });
    expect(p.items).toEqual([]);
    expect(p.rechazadas).toEqual([{ clave: 'BIT-T1-B-1', campo: 'percepciones[0].monto' }]);
    expect(p.siguiente).toEqual({ desde: '2026-10-14T08:00:00.000Z', despuesDe: 'BIT-T1-B-1' });
  });

  it('A37-S38-06: sin total_paginas en la respuesta sigue paginando y no da por completa la primera página', async () => {
    const { CONFIG_API_DESGLOSE } = await import('../../liquidacion_externa/desglose_tms_supuesto');
    const filas = ['B-1', 'B-2', 'B-3', 'B-4', 'B-5'].map((b, i) => fila(b, `2026-10-14T0${i + 1}:00:00.000Z`));
    // La API real nombra distinto el total: la ruta configurada no existe en la respuesta.
    const l = lector(filas, { ...CONFIG_API_DESGLOSE, tamano: 2, rutaTotalPaginas: 'data.no_existe' });
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-1', 'B-2', 'B-3', 'B-4', 'B-5']);
    expect(p.hayMas).toBe(false);
  });

  it('A37-S38-06: sin total_paginas y sin fin decidible (tope de páginas) lanza y no avanza el cursor', async () => {
    const { CONFIG_API_DESGLOSE } = await import('../../liquidacion_externa/desglose_tms_supuesto');
    const filas = ['B-1', 'B-2', 'B-3', 'B-4', 'B-5'].map((b, i) => fila(b, `2026-10-14T0${i + 1}:00:00.000Z`));
    const l = lector(filas, { ...CONFIG_API_DESGLOSE, tamano: 2, rutaTotalPaginas: 'data.no_existe', maxPaginas: 2 });
    await expect(l.listar({ tenantId: 't', cursor: null, limite: 10 })).rejects.toThrow();
  });

  it('A37-S38-08: una fila sin fecha utilizable NO mueve el cursor (ni a 1970): el cursor queda en la última fila CON fecha', async () => {
    const l = lectorConSinFecha([fila('B-1', '2026-10-14T08:00:00.000Z')], 2);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-1']);
    expect(p.siguiente).toEqual({ desde: '2026-10-14T08:00:00.000Z', despuesDe: 'BIT-T1-B-1' });
    expect(p.rechazadas).toHaveLength(2); // siguen siendo visibles
  });

  it('A37-S38-08: las filas sin fecha no ocupan páginas ni mandan el cursor a 1970; se reportan en la última página', async () => {
    const l = lectorConSinFecha([fila('B-1', '2026-10-14T08:00:00.000Z')], 3);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 2 });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-1']);
    expect(p.rechazadas).toHaveLength(3);
    expect(p.siguiente).toEqual({ desde: '2026-10-14T08:00:00.000Z', despuesDe: 'BIT-T1-B-1' });
    expect(p.hayMas).toBe(false);
  });

  it('A37-O7-04: con más de una página, las filas sin fecha se reportan YA en la primera (hayMas) y no otra vez en las siguientes', async () => {
    const filas = [fila('B-1', '2026-10-14T08:00:00.000Z'), fila('B-2', '2026-10-14T09:00:00.000Z'), fila('B-3', '2026-10-14T10:00:00.000Z')];
    const l = lectorConSinFecha(filas, 2);
    const p1 = await l.listar({ tenantId: 't', cursor: null, limite: 2 });
    expect(p1.hayMas).toBe(true);
    expect(p1.rechazadas).toHaveLength(2);
    const p2 = await l.listar({ tenantId: 't', cursor: p1.siguiente, limite: 2 });
    expect(p2.items.map((d) => d.bitacora)).toEqual(['B-3']);
    expect(p2.rechazadas ?? []).toHaveLength(0);
    // relectura con ventana de más de una página: viajan en la primera (la única con reLeerDesde)
    const r1 = await l.listar({ tenantId: 't', cursor: { desde: '2026-10-14T10:00:00.000Z', despuesDe: 'BIT-T1-B-3' }, limite: 2, reLeerDesde: '2026-10-14T08:00:00.000Z' });
    expect(r1.hayMas).toBe(true);
    expect(r1.rechazadas).toHaveLength(2);
  });

  it('credencial mala: lanza TmsCredenciales y no filtra la clave', async () => {
    const s = crearServidorTmsFalso({ reloj: () => AHORA });
    const sesion = new SesionTms({
      http: comoHttpDeConector(s), base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
      credenciales: { usuario: 'x', clave: 'clave-secreta' }, reloj: { ahora: () => AHORA, dormir: async () => undefined },
    });
    const err = await crearLectorDesglosesTms({ sesion, ahora: () => AHORA }).listar({ tenantId: 't', cursor: null, limite: 1 }).catch((e: Error) => e);
    expect((err as Error).name).toBe('TmsCredenciales');
    expect(String((err as Error).message)).not.toContain('clave-secreta');
  });
});

// Un servidor que devuelve EXACTAMENTE estas filas crudas (el falso filtra por fecha y no deja probar un campo de cursor ilegible).
function lectorCrudo(items: unknown[]) {
  const s = crearServidorTmsFalso({ datos: { liquidaciones: [], peajes: [], viajes: [], posiciones: [] }, reloj: () => AHORA, vigenciaTokenMs: 3_600_000 });
  const base = comoHttpDeConector(s);
  const http: typeof base = async (sol) => (new URL(sol.url).pathname === '/api/liquidaciones'
    ? { estado: 200, encabezados: { 'content-type': 'application/json' }, cuerpo: JSON.stringify({ data: { items, total_paginas: 1 } }) }
    : base(sol));
  const sesion = new SesionTms({
    http, base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
    credenciales: { usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, reloj: { ahora: () => AHORA, dormir: async () => undefined },
  });
  return crearLectorDesglosesTms({ sesion, ahora: () => AHORA });
}

describe('A37-A1-liquidaciones-18: una fila sin instante de cursor utilizable NO desaparece en la relectura', () => {
  const sinCursor = { ...fila('B-9', '2026-10-14T08:00:00.000Z'), de: null };
  const normal = fila('B-1', '2026-10-14T09:00:00.000Z');
  it('primera corrida (sin cursor): se reporta en `rechazadas`', async () => {
    const p = await lectorCrudo([sinCursor, normal]).listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.rechazadas).toEqual([{ clave: 'BIT-T1-B-9', campo: 'de' }]);
  });
  it('corridas siguientes (con cursor ⇒ reLeerDesde): se SIGUE reportando, no se filtra por la ventana', async () => {
    const p = await lectorCrudo([sinCursor, normal]).listar({
      tenantId: 't', cursor: { desde: '2026-10-14T09:00:00.000Z', despuesDe: 'BIT-T1-B-1' }, limite: 10, reLeerDesde: '2026-10-13T09:00:00.000Z',
    });
    expect(p.rechazadas).toEqual([{ clave: 'BIT-T1-B-9', campo: 'de' }]);
  });
  it('una fila con instante válido anterior a la ventana de relectura sigue fuera (la ventana se respeta)', async () => {
    const vieja = fila('B-0', '2026-10-01T09:00:00.000Z');
    const p = await lectorCrudo([vieja, normal]).listar({
      tenantId: 't', cursor: { desde: '2026-10-14T09:00:00.000Z', despuesDe: 'BIT-T1-B-1' }, limite: 10, reLeerDesde: '2026-10-13T09:00:00.000Z',
    });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-1']);
  });
});

describe('A37-A1-liquidaciones-16: el instante de cursor sin zona se interpreta como hora de México, no la del servidor', () => {
  it('«2026-10-14T08:00:00» (sin zona) ⇒ 14:00Z; con «Z» se respeta', async () => {
    const sinZona = { ...fila('B-1', '2026-10-14T08:00:00.000Z'), de: '2026-10-14T08:00:00' };
    const conZona = { ...fila('B-2', '2026-10-14T09:00:00.000Z'), de: '2026-10-14T09:00:00Z' };
    const p = await lectorCrudo([sinZona, conZona]).listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.siguiente).toEqual({ desde: '2026-10-14T14:00:00.000Z', despuesDe: 'BIT-T1-B-1' });
  });
});

describe('qué flotas leen', () => {
  const base = (c: object | null, canal: 'correo' | 'whatsapp' = 'correo') => lectoresDesglosesTms({
    ahora: () => AHORA, tenantsConEnvioActivo: async () => ['t1'], canalDeEntrega: async () => canal, credencial: async () => c as never,
  });
  const ok = { valores: { base_url: 'https://tms.ejemplo.test', usuario: 'u', clave: 'c' }, probadaEn: '2026-10-01T00:00:00Z', ultimoError: null };
  it('entra con credencial probada, sana y https', async () => { expect(await base(ok)).toHaveLength(1); });
  it('no entra sin credencial, sin probar, con error, con base http o con canal que no es correo', async () => {
    expect(await base(null)).toHaveLength(0);
    expect(await base({ ...ok, probadaEn: null })).toHaveLength(0);
    expect(await base({ ...ok, ultimoError: 'x' })).toHaveLength(0);
    expect(await base({ ...ok, valores: { ...ok.valores, base_url: 'http://tms.ejemplo.test' } })).toHaveLength(0);
    expect(await base(ok, 'whatsapp')).toHaveLength(0);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// A35-BE-02 (CRÍTICO, auditoría 35): sin `data.total_paginas` en la respuesta,
// `Number(undefined)` es NaN, `!Number.isFinite(total)` da true y el lector
// declaraba COMPLETA la lectura de la PRIMERA página. El pull avanza entonces
// el cursor por encima de lo que nunca leyó y el cron reporta `ok`: nóminas
// enteras se pierden EN SILENCIO.
//
// A39 (merge de la ola 7): la GARANTÍA se conserva, el MECANISMO cambió.
// La A35-BE-02 fallaba cerrado de inmediato (lanzaba ante una página llena sin
// total); A37-S38-06 la superó haciendo algo mejor: SIGUE PAGINANDO hasta una
// página vacía o más corta que el tamaño pedido, y solo lanza al tope de
// páginas (`maxPaginas`), que es el caso en que de verdad no se puede decidir
// el fin. Las dos políticas prohíben lo mismo —dar por completa la primera
// página y tirar el resto en silencio—; la de hoy además entrega las nóminas
// en vez de rechazarlas. El tope que sí lanza está fijado arriba, en las dos
// pruebas de A37-S38-06.
// ═══════════════════════════════════════════════════════════════════════════
describe('A35-BE-02 — una respuesta sin `total_paginas` no declara completa una lectura que no lo es', () => {
  const CFG_CHICA = { ...CONFIG_API_DESGLOSE, tamano: 2, maxPaginas: 50 };

  /** Sesión de mentira: devuelve las páginas dadas, SIN `data.total_paginas`. */
  function lectorSinTotal(paginas: unknown[][]) {
    const pedidas: number[] = [];
    const sesion = {
      async peticion(p: { query?: Record<string, unknown> }) {
        const n = Number(p.query?.pagina ?? 1);
        pedidas.push(n);
        return { ok: true as const, r: { estado: 200, cuerpo: JSON.stringify({ data: { items: paginas[n - 1] ?? [] } }) } };
      },
    };
    return {
      pedidas,
      lector: crearLectorDesglosesTms({ sesion: sesion as unknown as InstanceType<typeof SesionTms>, ahora: () => AHORA, config: CFG_CHICA }),
    };
  }

  const cruda = (n: string, de: string) => ({
    bitacora: n, de, a: '2026-10-14T20:00:00.000Z', dias: 6, poliza: `P-${n}`, operador: 'Operador Ejemplo', operador_numero: 'E-1',
    unidad: '526', tipo_operador: 'foraneo', terminal: 'T1', percepciones: [{ concepto: 'Sueldo', valor: 100 }], deducciones: [],
    desglose: { texto: 'x', renglones: 1 }, enviado: false,
  });

  it('página LLENA sin total: NO se da por completa — B-3 no se pierde en silencio', async () => {
    // Página 1 llena (2 de tam 2) y una página 2 con una bitácora más: sin el arreglo
    // `leerVentana` regresa con 2 filas, el cursor las rebasa y B-3 se pierde para siempre.
    // Con A37-S38-06 la página llena sin total NO es el final: pide la 2, ve que es corta
    // (1 < 2) y ahí sí termina. La nómina de B-3 llega; eso es lo que protege esta prueba.
    const { lector: l, pedidas } = lectorSinTotal([
      [cruda('B-1', '2026-10-14T08:00:00.000Z'), cruda('B-2', '2026-10-14T09:00:00.000Z')],
      [cruda('B-3', '2026-10-14T10:00:00.000Z')],
    ]);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-1', 'B-2', 'B-3']);
    expect(pedidas).toEqual([1, 2]); // no declaró completa la primera
  });

  it('página CORTA sin total: sí es el final (el TMS no tiene más que dar) y se entrega lo leído', async () => {
    const { lector: l } = lectorSinTotal([[cruda('B-1', '2026-10-14T08:00:00.000Z')]]);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.items.map((d) => d.bitacora)).toEqual(['B-1']);
  });

  it('respuesta vacía sin total: cero filas, sin lanzar', async () => {
    const { lector: l } = lectorSinTotal([[]]);
    const p = await l.listar({ tenantId: 't', cursor: null, limite: 10 });
    expect(p.items).toEqual([]);
  });
});

describe('INT-01: la credencial que el TMS rechaza se degrada y no se vuelve a probar', () => {
  it('3 pasadas con login 401 = 1 sola petición de login (y una sola alerta)', async () => {
    const { TmsCredenciales } = await import('../../liquidacion_externa/desglose_puerto');
    const servidor = crearServidorTmsFalso({ datos: { liquidaciones: [], peajes: [], viajes: [], posiciones: [] }, reloj: () => AHORA, vigenciaTokenMs: 3_600_000 });
    const http = comoHttpDeConector(servidor);
    let peticionesLogin = 0;
    const contado: typeof http = async (pet) => { if (pet.url.includes('/api/login')) peticionesLogin++; return http(pet); };
    // La clave de la flota está mal: el TMS responde 401 al login.
    const estado = { ultimoError: null as string | null };
    const alertas: string[] = [];
    const deps = {
      ahora: () => AHORA, tenantsConEnvioActivo: async () => ['t1'], canalDeEntrega: async () => 'correo' as const,
      credencial: async () => ({ valores: { base_url: 'https://tms.ejemplo.test', usuario: 'usuario-sintetico', clave: 'clave-MALA' }, probadaEn: '2026-10-01T00:00:00Z', ultimoError: estado.ultimoError }),
      http: () => contado,
      degradar: async (_t: string, detalle: string) => { estado.ultimoError = detalle; alertas.push(detalle); },
    };
    for (let pasada = 1; pasada <= 3; pasada++) {
      const lectores = await lectoresDesglosesTms(deps);
      for (const l of lectores) await expect(l.lector.listar({ tenantId: l.tenantId, cursor: null, limite: 10 })).rejects.toBeInstanceOf(TmsCredenciales);
    }
    expect(peticionesLogin).toBe(1);
    expect(alertas).toHaveLength(1);
    expect(alertas[0]).not.toMatch(/clave-MALA|usuario-sintetico/);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// F14 y F26 (escaneo de seguridad del 2-dic-2026): lo que un TMS lento u hostil puede hacerle a la pasada del cron.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Un TMS hostil (o roto): contesta CADA página del listado llena y declara `totalPaginas` (50 por omisión: el tope de páginas de la
 * configuración). Cuenta las peticiones de datos y deja que CADA petición (login incluido) avance su reloj `costoMs`, para probar el
 * vencimiento sin dormir de verdad. `cuerpo` permite servir EXACTAMENTE lo que se quiera por página (JSON roto, páginas gordas...).
 */
function tmsHostil(o: { filasPorPagina?: number; totalPaginas?: number; cuerpo?: (pagina: number) => string; costoMs?: number }) {
  const marcas = { peticionesDatos: 0, t: AHORA };
  const s = crearServidorTmsFalso({ datos: { liquidaciones: [], peajes: [], viajes: [], posiciones: [] }, reloj: () => AHORA, vigenciaTokenMs: 3_600_000 });
  const base = comoHttpDeConector(s);
  const http: typeof base = async (sol) => {
    marcas.t += o.costoMs ?? 0;
    const u = new URL(sol.url);
    if (u.pathname !== '/api/liquidaciones') return base(sol);
    marcas.peticionesDatos++;
    const pagina = Number(u.searchParams.get('pagina'));
    const filas = Array.from({ length: o.filasPorPagina ?? 100 }, (_, i) => ({ bitacora: `H-${pagina}-${i}`, terminal: 'T1', de: 'sin fecha' }));
    const cuerpo = o.cuerpo ? o.cuerpo(pagina) : JSON.stringify({ data: { items: filas, total_paginas: o.totalPaginas ?? 50 } });
    return { estado: 200, encabezados: { 'content-type': 'application/json' }, cuerpo };
  };
  const sesion = new SesionTms({
    http, base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
    credenciales: { usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, reloj: { ahora: () => marcas.t, dormir: async () => undefined },
  });
  return { marcas, sesion, http };
}
const LEER = { tenantId: 't', cursor: null, limite: 10 } as const;
const MIB = 1024 * 1024;
const DIA_MS = 86_400_000;

describe('F14: presupuesto agregado de lectura del contrato supuesto', () => {
  it('un TMS que llena CADA página y declara 50 se corta en el tope de filas de la ventana: no lee las 50', async () => {
    const { marcas, sesion } = tmsHostil({ filasPorPagina: 100 });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => AHORA, topes: { filasVentana: 250 } });
    const e = await l.listar(LEER).catch((x: Error) => x);
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect((e as Error).message).toMatch(/tope de 250 filas/);
    expect(marcas.peticionesDatos).toBe(3); // 100 + 100 + 100 > 250: la tercera ya no se guarda y la cuarta no se pide
  });

  it('una página con MÁS filas que el tope se rechaza antes de guardarla: ni spread ni conversión de 10 001 filas', async () => {
    const { sesion } = tmsHostil({ cuerpo: () => JSON.stringify({ data: { items: new Array(MAX_FILAS + 1).fill({}), total_paginas: 1 } }) });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => AHORA });
    const e = await l.listar(LEER).catch((x: Error) => x);
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect((e as Error).message).toMatch(new RegExp(`tope de ${MAX_FILAS} filas`));
  });

  it('el peso se cuenta ANTES de interpretar: la página que rebasa el tope de bytes ni se parsea', async () => {
    // Páginas 1 y 2: JSON válido de ~0.9 MB. Página 3: 0.4 MB que NO es JSON; si se interpretara primero, el error sería «no trae la lista».
    const gorda = (pagina: number) => (pagina < 3
      ? JSON.stringify({ data: { items: [{ bitacora: `H-${pagina}`, terminal: 'T1', de: 'sin fecha' }], total_paginas: 50, relleno: 'x'.repeat(900_000) } })
      : 'x'.repeat(400_000));
    const { marcas, sesion } = tmsHostil({ cuerpo: gorda });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => AHORA, topes: { bytesVentana: 2 * MIB } });
    const e = await l.listar(LEER).catch((x: Error) => x);
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect((e as Error).message).toMatch(/tope de 2 MiB/);
    expect((e as Error).message).not.toMatch(/no trae la lista/);
    expect(marcas.peticionesDatos).toBe(3);
  });

  it('el presupuesto de la PASADA suma las lecturas REALES del lector (las que piden al TMS) y un lector NUEVO empieza de cero', async () => {
    const { sesion } = tmsHostil({ filasPorPagina: 60, totalPaginas: 1 });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => AHORA, topes: { filasPasada: 150 } });
    const hace = (dias: number) => new Date(AHORA - dias * DIA_MS).toISOString();
    // R4-T1: lo que ya está guardado de la pasada se sirve de memoria y NO cuenta; una relectura que EMPIEZA ANTES de lo guardado es otra lectura.
    await l.listar({ ...LEER, reLeerDesde: hace(1) }); // 60
    await l.listar({ ...LEER, reLeerDesde: hace(2) }); // 120
    await expect(l.listar({ ...LEER, reLeerDesde: hace(3) })).rejects.toThrow(/esta pasada \(tope de 150 filas\)/); // 180
    const otraFlota = crearLectorDesglosesTms({ sesion, ahora: () => AHORA, topes: { filasPasada: 150 } });
    await expect(otraFlota.listar(LEER)).resolves.toBeDefined();
  });

  it('una lectura rechazada NO devuelve ni una fila y el cursor que recibió sigue siendo el de la flota (el pull lo deja intacto)', async () => {
    const { sesion } = tmsHostil({ filasPorPagina: 100 });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => AHORA, topes: { filasVentana: 150 } });
    const cursor: CursorDesglose = { desde: '2026-10-14T09:00:00.000Z', despuesDe: 'BIT-T1-B-1' };
    const e = await l.listar({ tenantId: 't', cursor, limite: 10 }).catch((x: Error) => x);
    expect(e).toBeInstanceOf(TmsNoDisponible); // lanzó: no hay `PaginaDesgloses` con la que avanzar el cursor
  });

  it('VOLUMEN REAL del piloto con los topes por omisión: 48 bitácoras y el pico de 447, paginadas como lo hace el pull, pasan completas', async () => {
    for (const n of [48, 447]) {
      const base0 = Date.parse('2026-10-14T00:00:00.000Z');
      const filas = Array.from({ length: n }, (_, i) => fila(`B-${i + 1}`, new Date(base0 + i * 60_000).toISOString()));
      const l = lector(filas); // topes por omisión
      const vistas: string[] = [];
      let cursor: CursorDesglose | null = null;
      let pagina = await l.listar({ tenantId: 't', cursor, limite: 100 });
      vistas.push(...pagina.items.map((d) => d.bitacora));
      while (pagina.hayMas) {
        cursor = pagina.siguiente;
        pagina = await l.listar({ tenantId: 't', cursor, limite: 100 });
        vistas.push(...pagina.items.map((d) => d.bitacora));
      }
      expect(vistas, `${n} bitácoras`).toHaveLength(n);
    }
  });
});

/**
 * R4-T1: el lector guarda la lectura de la PASADA. `pullDesgloses` llama a `listar` varias veces por pasada (relectura ampliada de 14 días y
 * páginas de 100) y cada llamada pedía de nuevo al TMS `[desde, ahora]` COMPLETA: con R filas la pasada «leía» ~16·R − 12 000 y el tope de
 * la pasada se agotaba con R > ~3 250 aunque el TMS fuera honesto (el cursor no avanzaba y la flota se quedaba sin lo nuevo).
 */
describe('R4-T1: la ventana se lee del TMS UNA vez por pasada', () => {
  function lectorContado(filas: LiquidacionSintetica[], ahora: () => number = () => AHORA) {
    const servidor = crearServidorTmsFalso({ datos: { liquidaciones: filas, peajes: [], viajes: [], posiciones: [] }, reloj: ahora, vigenciaTokenMs: 3_600_000 });
    const sesion = new SesionTms({
      http: comoHttpDeConector(servidor), base: 'https://tms.ejemplo.test', login: { ruta: '/api/login', cuerpo: { usuario: '{usuario}', clave: '{clave}' }, campo_token: 'token' },
      credenciales: { usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, reloj: { ahora, dormir: async () => undefined },
    });
    return { servidor, lector: crearLectorDesglosesTms({ sesion, ahora }) };
  }
  const hace = (dias: number) => new Date(AHORA - dias * DIA_MS).toISOString();

  it('las páginas siguientes del pull salen de memoria: 250 filas = 3 peticiones al TMS (una lectura), no 3 + 2 + 1', async () => {
    const base0 = Date.parse('2026-10-14T00:00:00.000Z');
    const filas = Array.from({ length: 250 }, (_, i) => fila(`B-${String(i + 1).padStart(3, '0')}`, new Date(base0 + i * 60_000).toISOString()));
    const { servidor, lector } = lectorContado(filas);
    const vistas: string[] = [];
    let cursor: CursorDesglose | null = null;
    let pagina = await lector.listar({ tenantId: 't', cursor, limite: 100 });
    vistas.push(...pagina.items.map((d) => d.bitacora));
    while (pagina.hayMas) {
      cursor = pagina.siguiente;
      pagina = await lector.listar({ tenantId: 't', cursor, limite: 100 });
      vistas.push(...pagina.items.map((d) => d.bitacora));
    }
    expect(vistas).toEqual(filas.map((f) => f.bitacora)); // todas, en orden, sin repetir ni saltar ninguna
    expect(servidor.solicitudesDatos).toBe(3); // 250 filas en páginas de 100 del TMS = UNA lectura completa
  });

  it('una relectura que empieza ANTES de la guardada es otra lectura (no se sirve una ventana más angosta); una que empieza después, sale de memoria', async () => {
    const filas = [fila('B-VIEJA', hace(2.5)), fila('B-MEDIA', hace(0.5)), fila('B-RECIENTE', hace(0.1))];
    const { servidor, lector } = lectorContado(filas);
    const claves = (p: { items: Array<{ bitacora: string }> }) => p.items.map((d) => d.bitacora);

    expect(claves(await lector.listar({ ...LEER, reLeerDesde: hace(1) }))).toEqual(['B-MEDIA', 'B-RECIENTE']);
    expect(servidor.solicitudesDatos).toBe(1);
    expect(claves(await lector.listar({ ...LEER, reLeerDesde: hace(0.3) }))).toEqual(['B-RECIENTE']); // más angosta: de memoria
    expect(servidor.solicitudesDatos).toBe(1);
    expect(claves(await lector.listar({ ...LEER, reLeerDesde: hace(3) }))).toEqual(['B-VIEJA', 'B-MEDIA', 'B-RECIENTE']); // más ancha: otra lectura
    expect(servidor.solicitudesDatos).toBe(2);
  });

  it('la lectura guardada es de ESTA pasada: pasada su vigencia se vuelve a leer (un lector reutilizado no sirve datos viejos para siempre)', async () => {
    let t = AHORA;
    const filas = [fila('B-1', hace(0.5))];
    const { servidor, lector } = lectorContado(filas, () => t);
    expect((await lector.listar(LEER)).items.map((d) => d.bitacora)).toEqual(['B-1']);
    filas.push(fila('B-2', hace(0.4))); // el TMS recibe otra bitácora DESPUÉS de la lectura

    t += VIGENCIA_DE_LECTURA_MS - 1;
    expect((await lector.listar(LEER)).items.map((d) => d.bitacora)).toEqual(['B-1']); // misma pasada: la instantánea (B-2 entra en la siguiente)
    expect(servidor.solicitudesDatos).toBe(1);

    t += 2; // la vigencia venció
    expect((await lector.listar(LEER)).items.map((d) => d.bitacora)).toEqual(['B-1', 'B-2']);
    expect(servidor.solicitudesDatos).toBe(2);
  });

  it('una lectura que FALLA no deja nada guardado: el siguiente `listar` vuelve a pedirla (el cursor no avanza con datos a medias)', async () => {
    const { sesion, marcas } = tmsHostil({ filasPorPagina: 100 });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => AHORA, topes: { filasVentana: 150 } });
    await expect(l.listar(LEER)).rejects.toBeInstanceOf(TmsNoDisponible);
    const primera = marcas.peticionesDatos;
    await expect(l.listar(LEER)).rejects.toBeInstanceOf(TmsNoDisponible);
    expect(marcas.peticionesDatos).toBeGreaterThan(primera); // no se sirvió de una lectura incompleta: volvió a pedir (y volvió a rebasar el tope)
  });
});

describe('F26: el lector se detiene en el vencimiento que la pasada le fija a la flota', () => {
  it('con `acotarTiempo`, un TMS lento deja de recibir páginas al vencer y la lectura se rechaza completa y con su frase', async () => {
    const { marcas, sesion } = tmsHostil({ filasPorPagina: 100, costoMs: 2_000 });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => marcas.t });
    sesion.acotarTiempo(AHORA + 5_000);
    const e = await l.listar(LEER).catch((x: Error) => x);
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect((e as Error).message).toBe(MENSAJE_TIEMPO_DE_FLOTA_AGOTADO);
    // login (2 s) · página 1 (4 s) · página 2 (6 s ≥ 5 s): la tercera ya no se pide, aunque el TMS declare 50.
    expect(marcas.peticionesDatos).toBe(2);
  });

  it('SIN vencimiento el mismo TMS se lee completo (el vencimiento es lo que lo detiene, no otra cosa)', async () => {
    const { marcas, sesion } = tmsHostil({ filasPorPagina: 100, totalPaginas: 8, costoMs: 2_000 });
    const l = crearLectorDesglosesTms({ sesion, ahora: () => marcas.t });
    await expect(l.listar(LEER)).resolves.toBeDefined();
    expect(marcas.peticionesDatos).toBe(8);
  });

  it('las entradas de `lectoresDesglosesTms` traen `acotarTiempo` y acota la sesión de ESA flota', async () => {
    const { marcas, http } = tmsHostil({ filasPorPagina: 100, costoMs: 2_000 });
    const ok = { valores: { base_url: 'https://tms.ejemplo.test', usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, probadaEn: '2026-10-01T00:00:00Z', ultimoError: null };
    const [entrada] = await lectoresDesglosesTms({
      ahora: () => marcas.t, tenantsConEnvioActivo: async () => ['t1'], canalDeEntrega: async () => 'correo', credencial: async () => ok,
      http: () => http, dormir: async () => undefined, seleccion: { contrato: 'supuesto' },
    });
    expect(entrada.tenantId).toBe('t1');
    entrada.acotarTiempo(AHORA + 5_000);
    await expect(entrada.lector.listar(LEER)).rejects.toThrow(MENSAJE_TIEMPO_DE_FLOTA_AGOTADO);
    expect(marcas.peticionesDatos).toBe(2);
  });

  it('`acotarTiempo` de una flota NO toca a las demás (cada flota tiene su sesión)', async () => {
    const { marcas, http } = tmsHostil({ filasPorPagina: 100, totalPaginas: 3, costoMs: 2_000 });
    const ok = { valores: { base_url: 'https://tms.ejemplo.test', usuario: 'usuario-sintetico', clave: 'clave-sintetica' }, probadaEn: '2026-10-01T00:00:00Z', ultimoError: null };
    const [a, b] = await lectoresDesglosesTms({
      ahora: () => marcas.t, tenantsConEnvioActivo: async () => ['t1', 't2'], canalDeEntrega: async () => 'correo', credencial: async () => ok,
      http: () => http, dormir: async () => undefined, seleccion: { contrato: 'supuesto' },
    });
    a.acotarTiempo(AHORA); // vencida desde ya
    await expect(a.lector.listar(LEER)).rejects.toThrow(MENSAJE_TIEMPO_DE_FLOTA_AGOTADO);
    await expect(b.lector.listar(LEER)).resolves.toBeDefined();
  });
});

describe('errorDeLectura: la falla de una petición, como error tipado del puerto', () => {
  it('credencial → TmsCredenciales; 429/límite → TmsLimite; el resto → TmsNoDisponible genérico', () => {
    expect(errorDeLectura({ motivo: 'x', falla: 'credencial' })).toBeInstanceOf(TmsCredenciales);
    expect(errorDeLectura({ motivo: 'el sistema mantuvo el límite 429 después de 3 reintentos.', falla: 'proveedor' })).toBeInstanceOf(TmsLimite);
    const otra = errorDeLectura({ motivo: 'no se pudo llamar', falla: 'proveedor' });
    expect(otra).toBeInstanceOf(TmsNoDisponible);
    expect(otra.message).toBe(new TmsNoDisponible().message);
  });

  it('F26: sin `falla` (se acabó el reloj de la corrida) NO es «el sistema no está disponible»: lleva su propia frase', () => {
    const e = errorDeLectura({ motivo: 'x quedó con trabajo pendiente al vencer el presupuesto.' });
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect(e.message).toBe(MENSAJE_TIEMPO_DE_FLOTA_AGOTADO);
    expect(e.message).not.toBe(new TmsNoDisponible().message);
  });
});
