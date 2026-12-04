// ═══════════════════════════════════════════════════════════════════════════
// F12 (escaneo de seguridad, 2-dic): el alta masiva de operadores era un oráculo de «¿este número es chofer de otra flota?» sin
// tope real. El límite de 60 llamadas por hora contaba LLAMADAS (200 números por llamada de API, 2,000 por archivo del panel, y la
// vista previa del panel no escribe nada), así que una flota podía preguntar ~120,000 números por hora sin dejar huella.
//
// Lo que se fija aquí: cada flota tiene además un cupo de teléfonos NUEVOS revisados por hora (una ficha por cada 50), la vista
// previa gasta el mismo cupo que la escritura, lo que la flota ya tiene no cuesta (resubir el mismo archivo es gratis) y, sin
// cupo, NO se afirma nada (ni cuáles son de otra flota ni cuáles están libres). Y un lote grande de altas deja un aviso en el log.
//
// Lo que NO se arregla con código (decisión de producto, ver el reporte): que «creado» y «no disponible» sigan siendo distinguibles
// mientras no haya prueba de que el número es de quien lo da de alta (alta «pendiente» hasta el primer mensaje del chofer), y que
// `limite_operadores` del plan se haga cumplir al insertar.
// ═══════════════════════════════════════════════════════════════════════════

import { describe, it, expect, vi, beforeEach } from 'vitest';

type Op = [string, unknown[]];
type Resolver = (tabla: string, ops: Op[]) => unknown;
let resolver: Resolver = () => ({ data: [], error: null });
const from = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (t: string) => from(t) }) }));
const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
vi.mock('@/lib/logger', () => ({ logger }));
vi.mock('@/lib/likida/bitacora_escritura', () => ({ anotarBitacora: vi.fn(async () => true) }));
vi.mock('../terminales', () => ({ resolverTerminalDeFlota: async (_t: string, id?: string | null) => (id ? id : null) }));

// El limitador: registra cada cobro y deja pasar solo los que la prueba permita por categoría de llave (`tel-import-n`, `tel-import`…).
const cobros: Array<{ llave: string; limite: number; ventanaMs: number }> = [];
let cupoPorCategoria: Record<string, number> = {};
vi.mock('@/lib/ratelimit', () => ({
  rateLimit: async (llave: string, limite: number, ventanaMs: number) => {
    cobros.push({ llave, limite, ventanaMs });
    const categoria = llave.split(':')[0];
    if (!(categoria in cupoPorCategoria)) return true;
    cupoPorCategoria[categoria] -= 1;
    return cupoPorCategoria[categoria] >= 0;
  },
}));

function cadena(tabla: string) {
  const ops: Op[] = [];
  const nodo: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'in', 'order', 'range', 'limit', 'insert', 'upsert', 'update', 'maybeSingle', 'single']) {
    nodo[m] = (...a: unknown[]) => { ops.push([m, a]); return nodo; };
  }
  nodo.then = (r: (v: unknown) => unknown, j?: (e: unknown) => unknown) => Promise.resolve().then(() => resolver(tabla, ops)).then(r, j);
  return nodo;
}

const { interpretarFilasOperadores, importarOperadores, planificarOperadores } = await import('./operadores');

const ENC = ['Nombre', 'Teléfono', 'Nº de empleado'];
const T = 't-1';
const OTRA = 't-otra';
const telefono = (i: number) => `55${String(30000000 + i)}`;
/** `n` choferes con teléfonos 5530000000…; la fila 2 es el primero. */
const filasDe = (n: number) => interpretarFilasOperadores([ENC, ...Array.from({ length: n }, (_, i) => [`Chofer ${i}`, telefono(i), `E-${i}`])]).filas;
const cobrosDeNumeros = (origen: 'api' | 'panel' = 'api') => cobros.filter((c) => c.llave === `tel-import-n:${origen}:${T}`);
const cobrosPorLlamada = () => cobros.filter((c) => c.llave === `tel-import:${T}`);

/** Una base donde no existe nadie y toda alta entra. */
function baseVacia() {
  const visto = { inserciones: 0 };
  resolver = (tabla, ops) => {
    const ins = ops.find(([m]) => m === 'insert');
    if (tabla === 'operador' && ins) {
      visto.inserciones++;
      const filas = ins[1][0] as Array<Record<string, unknown>>;
      return { data: filas.map((f, i) => ({ id: `o-${visto.inserciones}-${i}`, telefono: f.telefono })), error: null };
    }
    return { data: [], error: null };
  };
  return visto;
}

beforeEach(() => {
  from.mockReset().mockImplementation((t: string) => cadena(t));
  for (const f of Object.values(logger)) f.mockReset();
  cobros.length = 0;
  cupoPorCategoria = {};
  baseVacia();
});

describe('F12: el cupo cuenta teléfonos NUEVOS revisados, no llamadas', () => {
  it('120 números libres cuestan 3 fichas (una por cada 50), y el tope por llamada de siempre se cobra UNA vez', async () => {
    const r = await importarOperadores(T, filasDe(120), { origen: 'api' });
    expect(r.error).toBeUndefined();
    expect(r.creados).toHaveLength(120);
    expect(cobrosDeNumeros()).toHaveLength(3);
    expect(cobrosPorLlamada()).toHaveLength(1);
    // El cupo es por hora y por flota, y distinto por origen: la API (automática) 60 fichas = 3,000 números por hora.
    expect(cobrosDeNumeros()[0]).toMatchObject({ limite: 60, ventanaMs: 3_600_000 });
  });

  it('el panel tiene su propio cupo, más holgado (una carga de 2,000 gasta dos veces: vista previa y confirmación), y no se mezcla con el de la API', async () => {
    await planificarOperadores(T, filasDe(60)); // sin origen: la vista previa del panel
    expect(cobrosDeNumeros('panel')).toHaveLength(2);
    expect(cobrosDeNumeros('panel')[0]).toMatchObject({ limite: 200, ventanaMs: 3_600_000 });
    expect(cobrosDeNumeros('api')).toHaveLength(0);
    await importarOperadores(T, filasDe(60), { origen: 'api' });
    expect(cobrosDeNumeros('api')).toHaveLength(2);
    expect(cobrosDeNumeros('panel')).toHaveLength(2);
  });

  it('un número de OTRA flota cuesta igual que uno libre: lo que se limita es lo que se pregunta', async () => {
    // 30 de los 60 son choferes activos de otra flota.
    resolver = (tabla, ops) => {
      if (tabla === 'operador' && !ops.some(([m]) => m === 'insert')) {
        return { data: Array.from({ length: 30 }, (_, i) => ({ id: `x-${i}`, tenant_id: OTRA, nombre: 'Ajeno', telefono: `52${telefono(i)}`, activo: true })), error: null };
      }
      if (tabla === 'operador') return { data: [], error: null };
      return { data: [], error: null };
    };
    const plan = await planificarOperadores(T, filasDe(60), 'api');
    expect(plan.error).toBeUndefined();
    expect(plan.errores).toHaveLength(30);
    expect(cobrosDeNumeros()).toHaveLength(2); // 60 revisados → 2 fichas
  });

  it('lo que la flota YA tiene no cuesta: resubir el mismo archivo no gasta cupo (la idempotencia sigue siendo gratis)', async () => {
    const filas = filasDe(120);
    resolver = (tabla, ops) => {
      if (tabla === 'operador' && !ops.some(([m]) => m === 'insert')) {
        return { data: filas.map((f) => ({ id: `o-${f.fila}`, tenant_id: T, nombre: f.nombre, telefono: f.telefono, activo: true })), error: null };
      }
      return { data: [], error: null };
    };
    const r = await importarOperadores(T, filas, { origen: 'panel' });
    expect(r.duplicados).toHaveLength(120);
    expect(r.creados).toEqual([]);
    expect(cobrosDeNumeros('panel')).toHaveLength(0);
  });

  it('un propio dado de baja tampoco cuesta (es de la flota: no revela nada ajeno)', async () => {
    resolver = (tabla, ops) => {
      if (tabla === 'operador' && !ops.some(([m]) => m === 'insert')) {
        return { data: [{ id: 'o-0', tenant_id: T, nombre: 'Viejo', telefono: `52${telefono(0)}`, activo: false }], error: null };
      }
      return { data: [], error: null };
    };
    const plan = await planificarOperadores(T, filasDe(1));
    expect(plan.errores).toHaveLength(1);
    expect(cobrosDeNumeros('panel')).toHaveLength(0);
  });

  it('las altas SIN teléfono (por correo) no son números revisados: no gastan este cupo', async () => {
    const filas = interpretarFilasOperadores([
      ['Nombre', 'Nº de empleado', 'Correo'],
      ['Ana Torres', 'E-1', 'ana@ejemplo.test'],
      ['Luis Mora', 'E-2', 'luis@ejemplo.test'],
    ], { sinTelefono: true }).filas;
    const plan = await planificarOperadores(T, filas);
    expect(plan.nuevas).toHaveLength(2);
    expect(cobrosDeNumeros('panel')).toHaveLength(0);
  });
});

describe('F12: sin cupo NO se afirma nada', () => {
  it('con el cupo agotado la importación no escribe y no dice qué números son de otra flota ni cuáles están libres', async () => {
    cupoPorCategoria = { 'tel-import-n': 0 };
    const visto = baseVacia();
    const r = await importarOperadores(T, filasDe(120), { origen: 'api' });
    expect(r.error).toMatch(/Demasiados teléfonos nuevos revisados/);
    expect(r.creados).toEqual([]);
    expect(r.duplicados).toEqual([]);
    expect(r.errores).toEqual([]);
    expect(visto.inserciones).toBe(0);
    expect(r.error).not.toMatch(/otra flota|libre|registrad/i);
  });

  it('la VISTA PREVIA (que no escribe) gasta el mismo cupo, y agotado tampoco afirma nada', async () => {
    cupoPorCategoria = { 'tel-import-n': 1 }; // alcanza para 1 ficha; 120 números piden 3
    const plan = await planificarOperadores(T, filasDe(120));
    expect(cobrosDeNumeros('panel').length).toBeGreaterThanOrEqual(1);
    expect(plan.error).toMatch(/Demasiados teléfonos nuevos revisados/);
    expect(plan.nuevas).toEqual([]);
    expect(plan.duplicados).toEqual([]);
    expect(plan.errores).toEqual([]);
  });

  it('el rechazo del tope por llamada de siempre sigue igual', async () => {
    cupoPorCategoria = { 'tel-import': 0 };
    const r = await importarOperadores(T, filasDe(3), { origen: 'panel' });
    expect(r.error).toMatch(/Demasiadas importaciones de operadores/);
    expect(cobrosDeNumeros('panel')).toHaveLength(0); // ni siquiera se llega a revisar números
  });
});

describe('F12: un lote grande de altas nuevas deja aviso en el log', () => {
  it('100 altas nuevas o más: una línea `importar_operadores.alta_masiva` con la flota, el origen y la cifra', async () => {
    await importarOperadores(T, filasDe(100), { origen: 'api' });
    expect(logger.warn).toHaveBeenCalledWith('importar_operadores.alta_masiva', { tenantId: T, origen: 'api', creados: 100 });
  });

  it('99 no avisan (una carga normal de roster no es ruido)', async () => {
    await importarOperadores(T, filasDe(99), { origen: 'panel' });
    expect(logger.warn).not.toHaveBeenCalledWith('importar_operadores.alta_masiva', expect.anything());
  });
});
