import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// EL BARRIDO — `barrerPorConciliar` contra Supabase mockeado (auditoría 4, B1).
//
// El hueco que motiva la función: una línea `por_conciliar` solo se resolvía
// si un humano la ligaba a mano, contra una lista de candidatos congelada el
// día del XML — el gasto que llegó DESPUÉS ni aparecía. Lo que estas pruebas
// fijan, en orden de importancia:
//
//   1. El gasto nuevo amarra la línea con el MISMO sello y el MISMO guardia
//      de los otros dos caminos, y la línea se cierra anclada a tenant Y a
//      `estatus = 'por_conciliar'`.
//   2. Cuando el guardia niega el gasto, la línea SE QUEDA pendiente — nunca
//      se marca conciliada una línea cuyo gasto se llevó otro.
//   3. La columna `candidatos` se refresca cuando el fondo de hoy cambió — es
//      lo que `resolverLineaAMano` le ofrece al contador — y NO se reescribe
//      por un puro reordenamiento del SELECT.
//   4. Un error de lectura LANZA: "no hay nada que barrer" y "no pude leer la
//      cola" llevan a acuses opuestos.
// ═══════════════════════════════════════════════════════════════════════════

const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger }));

type Resp = { data: unknown; error: { message: string } | null };

let respLineas: Resp;
let respXml: Resp;
let respGastos: Resp;
let respGastoUpdate: Resp;
let respLineaUpdate: Resp;

/** Cada UPDATE a `gasto` (el sello de `ligarLineaAGasto`): payload y filtros. */
/** `range(desde > 0)` pedidos: OFFSETS. El fondo de gastos del barrido ya no debe usar ninguno (ronda 16). */
let offsetsPedidos: number[];
let filtrosNot: Array<[string, string, unknown]>;
let sellos: Array<{ fila: Record<string, unknown>; por: Array<[string, unknown]> }>;
/** Cada UPDATE a `cfdi_consolidado_linea` (marcar o refrescar): payload y filtros. */
let escriturasLinea: Array<{ fila: Record<string, unknown>; por: Array<[string, unknown]> }>;

function lecturable(resp: () => Resp) {
  const nodo: Record<string, unknown> = {};
  // Cursor por FILA `(fecha, id)` y tope de página: `traerTodoPorLlave` pide
  // `.or(…).order('fecha').order('id').limit(PAGINA)`; el mock filtra, ordena y rebana como el servidor.
  let cursor: { fecha: string; id: string } | null = null;
  let tope = Number.POSITIVE_INFINITY;
  let ordenaPorFecha = false;
  for (const m of ['eq', 'is', 'in', 'lte']) nodo[m] = () => nodo;
  nodo.not = (col: string, op: string, val: unknown) => { filtrosNot.push([col, op, val]); return nodo; };
  nodo.order = (col: string) => { if (col === 'fecha') ordenaPorFecha = true; return nodo; };
  nodo.gte = () => nodo;
  // `.or('fecha.gt.F,and(fecha.eq.F,id.gt.I)')`: el cursor `(fecha, id)` de `traerTodoPorLlave`.
  nodo.or = (expr: string) => {
    const m = /^fecha\.gt\.([\d-]+),and\(fecha\.eq\.\1,id\.gt\.(.+)\)$/.exec(expr);
    if (!m) throw new Error(`filtro or inesperado: ${expr}`);
    cursor = { fecha: m[1], id: m[2] };
    return nodo;
  };
  nodo.limit = (n: number) => { tope = n; return nodo; };
  nodo.maybeSingle = () => Promise.resolve(resp()).then((r) => ({ ...r, data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data }));
  // `traerTodo` pagina con `.range(d, h)`: el mock rebana como lo haría el
  // servidor, y la página que empieza más allá del final llega vacía — que es
  // la prueba de término que `traerTodo` acepta cuando no hay `count`.
  nodo.range = (d: number, h: number) => {
    if (d > 0) offsetsPedidos.push(d);
    return Promise.resolve(resp()).then((r) => ({
      ...r,
      data: Array.isArray(r.data) ? (r.data as unknown[]).slice(d, h + 1) : r.data,
    }));
  };
  nodo.then = (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
    Promise.resolve(resp()).then((r) => {
      if (!Array.isArray(r.data)) return r;
      let filas = r.data as Array<{ id?: string; fecha?: string }>;
      const c = cursor as { fecha: string; id: string } | null;
      if (c !== null) filas = filas.filter((f) => typeof f.id === 'string' && ((f.fecha ?? '') > c.fecha || (f.fecha === c.fecha && f.id > c.id)));
      // El servidor entrega en el orden pedido (`fecha`, `id`).
      if (ordenaPorFecha) filas = [...filas].sort((a, b) => ((a.fecha ?? '') < (b.fecha ?? '') ? -1 : (a.fecha ?? '') > (b.fecha ?? '') ? 1 : (a.id ?? '') < (b.id ?? '') ? -1 : 1));
      return { ...r, data: filas.slice(0, tope) };
    }).then(ok, err);
  return nodo;
}

/** El update encadena `.eq()`/`.is()` cuantas veces haga falta y solo se
 *  resuelve al esperarlo, para que la prueba vea TODOS los filtros con que se
 *  ancló — el mismo criterio del mock de `escalar_viaje.test.ts`. */
function escribible(
  destino: Array<{ fila: Record<string, unknown>; por: Array<[string, unknown]> }>,
  fila: Record<string, unknown>,
  resp: () => Resp,
) {
  const por: Array<[string, unknown]> = [];
  const nodo: Record<string, unknown> = {};
  nodo.eq = (col: string, val: unknown) => { por.push([col, val]); return nodo; };
  nodo.is = (col: string, val: unknown) => { por.push([col, val]); return nodo; };
  nodo.select = () => nodo;
  nodo.then = (ok: (v: unknown) => unknown) => {
    destino.push({ fila, por });
    return Promise.resolve(resp()).then(ok);
  };
  return nodo;
}

vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => ({
      select: () => {
        if (tabla === 'cfdi_consolidado_linea') return lecturable(() => respLineas);
        if (tabla === 'cfdi_xml') return lecturable(() => respXml);
        return lecturable(() => respGastos);
      },
      update: (fila: Record<string, unknown>) =>
        (tabla === 'gasto'
          ? escribible(sellos, fila, () => respGastoUpdate)
          : escribible(escriturasLinea, fila, () => respLineaUpdate)),
    }),
  }),
}));

const { barrerPorConciliar } = await import('./consolidado');

/** Una fila de `cfdi_consolidado_linea` como la devuelve el SELECT del barrido. */
const filaPendiente = (o: Record<string, unknown> = {}) => ({
  id: 'l-1', cfdi_xml_id: 'xml-1', indice: 1, fuente: 'ecc12', fecha: '2026-08-10',
  monto: 500, descripcion: 'DIESEL', estacion_rfc: null, estacion_clave: null,
  folio_operacion: null, candidatos: null,
  ...o,
});

const gasto = (id: string, monto = 500, fecha = '2026-08-10') => ({ id, concepto: 'diesel', monto, fecha });

beforeEach(() => {
  respLineas = { data: [], error: null };
  respXml = { data: [{ id: 'xml-1', cfdi_uuid: 'uuid-1', origen: 'sat' }], error: null };
  respGastos = { data: [], error: null };
  respGastoUpdate = { data: [{ id: 'g' }], error: null };
  respLineaUpdate = { data: [{ id: 'l' }], error: null };
  sellos = [];
  escriturasLinea = [];
  offsetsPedidos = [];
  filtrosNot = [];
  for (const f of Object.values(logger)) f.mockReset();
});

describe('barrerPorConciliar', () => {
  it('sin pendientes: resumen en ceros, ni un update, y el log lo registra igual', async () => {
    const r = await barrerPorConciliar('t1');
    expect(r).toEqual({ revisadas: 0, conciliadas: 0, candidatosRefrescados: 0, siguenPendientes: 0, cortadosPorReloj: 0 });
    expect(sellos).toEqual([]);
    expect(escriturasLinea).toEqual([]);
    expect(logger.info).toHaveBeenCalledWith('peajes.barrido', { tenant: 't1', revisadas: 0, conciliadas: 0, candidatosRefrescados: 0, siguenPendientes: 0, cortadosPorReloj: 0 });
  });

  it('A37-S46-07: el barrido NO lee líneas sin fecha (saturaban el corte de 1,000)', async () => {
    await barrerPorConciliar('t1');
    expect(filtrosNot).toContainEqual(['fecha', 'is', null]);
  });

  it('UN ERROR DE LECTURA LANZA: una base caída no es una cola vacía', async () => {
    respLineas = { data: null, error: { message: 'timeout' } };
    await expect(barrerPorConciliar('t1')).rejects.toThrow(/timeout/);
    expect(sellos).toEqual([]);
  });

  it('si los candidatos no se pueden leer, LANZA en vez de barrer contra un fondo vacío', async () => {
    // Barrer con "cero gastos disponibles" por un error de red refrescaría
    // TODAS las colas a "sin candidatos" — le quitaría al contador justo lo
    // que tenía para elegir.
    respLineas = { data: [filaPendiente()], error: null };
    respGastos = { data: null, error: { message: 'fetch failed' } };
    await expect(barrerPorConciliar('t1')).rejects.toThrow(/fetch failed/);
    expect(escriturasLinea).toEqual([]);
  });

  it('camino feliz: el gasto que llegó DESPUÉS del XML amarra la línea', async () => {
    respLineas = { data: [filaPendiente()], error: null };
    respGastos = { data: [gasto('g-9')], error: null };

    const r = await barrerPorConciliar('t1');

    expect(r).toEqual({ revisadas: 1, conciliadas: 1, candidatosRefrescados: 0, siguenPendientes: 0, cortadosPorReloj: 0 });
    // El sello es el de `ligarLineaAGasto`: uuid + orden, anclado a tenant y
    // con el guardia de disponibilidad.
    expect(sellos).toHaveLength(1);
    expect(sellos[0].fila).toEqual({ cfdi_uuid: 'uuid-1', cfdi_orden: 1, xml_verificado: true });
    expect(sellos[0].por).toContainEqual(['id', 'g-9']);
    expect(sellos[0].por).toContainEqual(['tenant_id', 't1']);
    expect(sellos[0].por).toContainEqual(['cfdi_uuid', null]);
    // La línea se cierra con su autor y anclada a estatus: dos barridos (o un
    // humano en paralelo) no pueden cerrarla dos veces.
    expect(escriturasLinea).toHaveLength(1);
    expect(escriturasLinea[0].fila).toMatchObject({ estatus: 'conciliada', gasto_id: 'g-9', resuelto_por: 'barrido' });
    expect(typeof escriturasLinea[0].fila.resuelto_en).toBe('string');
    expect(escriturasLinea[0].por).toContainEqual(['id', 'l-1']);
    expect(escriturasLinea[0].por).toContainEqual(['tenant_id', 't1']);
    expect(escriturasLinea[0].por).toContainEqual(['estatus', 'por_conciliar']);
  });

  // RONDA 16 (carga de 250 camiones): el fondo de gastos sin CFDI del rango pasó de `traerTodo` por
  // OFFSET a cursor por `id` (la misma lectura que `consolidado.candidatos_gasto`). Con 2,300 candidatos
  // el que casa es el ÚLTIMO por id: si el barrido se quedara en la primera página, no lo vería.
  it('lee el fondo completo por CURSOR de id (sin offsets) y liga el gasto de la última página', async () => {
    respLineas = { data: [filaPendiente()], error: null };
    respGastos = {
      data: [
        ...Array.from({ length: 2_299 }, (_, i) => gasto(`g-${String(i).padStart(5, '0')}`, 100)),
        gasto('g-99999', 500),
      ],
      error: null,
    };
    const r = await barrerPorConciliar('t1');
    expect(r.conciliadas).toBe(1);
    expect(sellos[0].por).toContainEqual(['id', 'g-99999']);
    expect(offsetsPedidos).toEqual([]);
  });

  it('el guardia niega el gasto (otro lo reclamó): la línea SE QUEDA pendiente, sin marcar', async () => {
    respLineas = { data: [filaPendiente()], error: null };
    respGastos = { data: [gasto('g-9')], error: null };
    respGastoUpdate = { data: [], error: null };   // cero filas: el guardia lo negó

    const r = await barrerPorConciliar('t1');

    expect(r).toEqual({ revisadas: 1, conciliadas: 0, candidatosRefrescados: 0, siguenPendientes: 1, cortadosPorReloj: 0 });
    expect(escriturasLinea).toEqual([]);   // ni conciliada ni refresco a medias
  });

  it('si la línea no se pudo marcar tras el sello, cuenta pendiente y se grita — el sello no se deshace', async () => {
    respLineas = { data: [filaPendiente()], error: null };
    respGastos = { data: [gasto('g-9')], error: null };
    respLineaUpdate = { data: null, error: { message: 'blip de red' } };

    const r = await barrerPorConciliar('t1');

    expect(r.conciliadas).toBe(0);
    expect(r.siguenPendientes).toBe(1);
    expect(logger.error).toHaveBeenCalledWith('barrido.marcar_conciliada_error', expect.objectContaining({ linea: 'l-1', gasto: 'g-9' }));
  });

  it('línea ambigua: no liga, pero le refresca al contador lo que hoy hay para elegir', async () => {
    // Guardada con CERO candidatos (el día del XML no había nada); hoy hay
    // dos del mismo monto — sigue siendo decisión humana, pero ya con opciones.
    respLineas = { data: [filaPendiente({ candidatos: null })], error: null };
    respGastos = { data: [gasto('g-a'), gasto('g-b')], error: null };

    const r = await barrerPorConciliar('t1');

    expect(r).toEqual({ revisadas: 1, conciliadas: 0, candidatosRefrescados: 1, siguenPendientes: 1, cortadosPorReloj: 0 });
    expect(sellos).toEqual([]);
    expect(escriturasLinea).toHaveLength(1);
    expect(escriturasLinea[0].fila.candidatos).toEqual([
      { gastoId: 'g-a', monto: 500, fecha: '2026-08-10' },
      { gastoId: 'g-b', monto: 500, fecha: '2026-08-10' },
    ]);
    expect(escriturasLinea[0].por).toContainEqual(['estatus', 'por_conciliar']);
  });

  it('los mismos candidatos en otro orden NO se reescriben: el orden del SELECT no es noticia', async () => {
    respLineas = {
      data: [filaPendiente({
        candidatos: [
          { gastoId: 'g-b', monto: 500, fecha: '2026-08-10' },
          { gastoId: 'g-a', monto: 500, fecha: '2026-08-10' },
        ],
      })],
      error: null,
    };
    respGastos = { data: [gasto('g-a'), gasto('g-b')], error: null };

    const r = await barrerPorConciliar('t1');

    expect(r).toEqual({ revisadas: 1, conciliadas: 0, candidatosRefrescados: 0, siguenPendientes: 1, cortadosPorReloj: 0 });
    expect(escriturasLinea).toEqual([]);
  });

  it('un gasto que un consolidado liga SALE del fondo del siguiente — y la lista vieja que lo ofrecía se refresca', async () => {
    respLineas = {
      data: [
        filaPendiente({ id: 'l-1', cfdi_xml_id: 'xml-1' }),
        filaPendiente({
          id: 'l-2', cfdi_xml_id: 'xml-2',
          candidatos: [{ gastoId: 'g-1', monto: 500, fecha: '2026-08-10' }],
        }),
      ],
      error: null,
    };
    respXml = { data: [{ id: 'xml-1', cfdi_uuid: 'uuid-1', origen: 'sat' }, { id: 'xml-2', cfdi_uuid: 'uuid-2', origen: 'sat' }], error: null };
    respGastos = { data: [gasto('g-1')], error: null };

    const r = await barrerPorConciliar('t1');

    // El grupo xml-1 se lleva a g-1; para xml-2 ya no está disponible, así que
    // su línea sigue pendiente y su lista —que aún lo ofrecía— queda vacía:
    // ofrecerle a un contador un gasto ya sellado es un clic a un error.
    expect(r).toEqual({ revisadas: 2, conciliadas: 1, candidatosRefrescados: 1, siguenPendientes: 1, cortadosPorReloj: 0 });
    expect(sellos).toHaveLength(1);
    expect(sellos[0].fila).toEqual({ cfdi_uuid: 'uuid-1', cfdi_orden: 1, xml_verificado: true });
    const refresco = escriturasLinea.find((e) => e.por.some(([c, v]) => c === 'id' && v === 'l-2'));
    expect(refresco?.fila.candidatos).toBeNull();
  });

  it('una línea sin fecha nunca liga sola — la regla dura del matcher se respeta también aquí', async () => {
    respLineas = { data: [filaPendiente({ fecha: null, fuente: 'concepto_base' })], error: null };
    // Sin rango de fechas ni siquiera se consulta el fondo; si se consultara,
    // este dato haría un match de monto que la regla prohíbe.
    respGastos = { data: [gasto('g-9')], error: null };

    const r = await barrerPorConciliar('t1');

    expect(r).toEqual({ revisadas: 1, conciliadas: 0, candidatosRefrescados: 0, siguenPendientes: 1, cortadosPorReloj: 0 });
    expect(sellos).toEqual([]);
    expect(escriturasLinea).toEqual([]);   // [] contra null guardado no es un cambio
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// EL RELOJ DEL BARRIDO (REN-30-C1, reincidente de la auditoría 30).
//
// El «Ejecutar ahora» de Peajes recorría la cola entera —hasta 1,000 líneas,
// `await` por `await`, 3 consultas por línea— sin un solo chequeo de reloj,
// desde una Server Action que no declara `maxDuration`. Medido por la 31:
// 3,047 viajes de red, 914 s nominales contra los 300 s que es lo máximo que
// declara cualquier ruta de este repo. Cuando la plataforma corta a medias, el
// contador ve un error genérico sobre un barrido que SÍ amarró líneas.
//
// El hermano exacto ya tenía la respuesta: `cobranza/page.tsx:117` le pasa
// `venceEn: ahoraMs() + 25_000` a su motor y la vista pinta `cortadosPorReloj`.
// Lo que estas pruebas fijan:
//   · con el reloj vencido no se toca NADA y el resumen lo dice;
//   · `revisadas` cuenta lo que de verdad se revisó — nunca afirma haber
//     mirado una línea que el corte dejó fuera (CLAUDE.md: «un rótulo tiene
//     que ser verdad»);
//   · sin `venceEn` el comportamiento es el de siempre (reloj infinito).
// ═══════════════════════════════════════════════════════════════════════════

describe('barrerPorConciliar — el reloj de corte (REN-30-C1)', () => {
  it('con el reloj YA vencido no sella ni marca nada, y el resumen no miente sobre lo revisado', async () => {
    respLineas = { data: [filaPendiente(), filaPendiente({ id: 'l-2', indice: 2 })], error: null };
    respGastos = { data: [gasto('g-9'), gasto('g-8', 500, '2026-08-10')], error: null };

    const r = await barrerPorConciliar('t1', { venceEn: Date.now() - 1 });

    expect(r.cortadosPorReloj, 'las dos líneas quedaron fuera del corte').toBe(2);
    expect(r.revisadas, 'no se revisó ninguna: afirmar 2 sería el rótulo falso').toBe(0);
    expect(r.conciliadas).toBe(0);
    expect(sellos, 'un sello escrito después del corte es el gasto que nadie contó').toEqual([]);
    expect(escriturasLinea).toEqual([]);
  });

  it('corta A MEDIAS y cuenta bien las dos mitades', async () => {
    // El reloj alcanza para la primera línea y vence antes de la segunda: el
    // barrido es re-entrante, así que lo que no entró lo toma la corrida
    // siguiente — pero el acuse tiene que decir cuántas fueron.
    respLineas = { data: [filaPendiente(), filaPendiente({ id: 'l-2', indice: 2 })], error: null };
    respGastos = { data: [gasto('g-9')], error: null };

    let llamadas = 0;
    const ahoraReal = Date.now;
    const t0 = ahoraReal();
    vi.spyOn(Date, 'now').mockImplementation(() => (llamadas++ === 0 ? t0 : t0 + 60_000));

    const r = await barrerPorConciliar('t1', { venceEn: t0 + 1_000 });
    vi.mocked(Date.now).mockRestore();

    expect(r.revisadas).toBe(1);
    expect(r.cortadosPorReloj).toBe(1);
  });

  it('sin `venceEn` el reloj es infinito: el barrido de siempre, intacto', async () => {
    respLineas = { data: [filaPendiente()], error: null };
    respGastos = { data: [gasto('g-9')], error: null };

    const r = await barrerPorConciliar('t1');

    expect(r).toEqual({ revisadas: 1, conciliadas: 1, candidatosRefrescados: 0, siguenPendientes: 0, cortadosPorReloj: 0 });
    expect(sellos).toHaveLength(1);
  });
});
