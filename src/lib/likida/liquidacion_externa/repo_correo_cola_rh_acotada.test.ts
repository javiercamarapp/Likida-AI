import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// F15 (escaneo Claude Security, 2-dic-2026): la cola `rh` de UNA flota se reclama ACOTADA, y lo que una pasada reclamó y no alcanzó a hacer
// se suelta en pocas peticiones y sin gastar intento. Antes, `reclamarColaRhFlota` reclamaba TODA la cola de la flota en un solo UPDATE (una
// flota con miles de desgloses se la llevaba entera) y soltarla era una petición por fila justo cuando ya no quedaba reloj.
//
// La base es un registrador de cadenas (como `repo_correo.test.ts`): cada `.from()` anota los verbos aplicados y contesta lo que programa
// `comportamiento`. Todo es sintético.
// ═══════════════════════════════════════════════════════════════════════════

type Op = [string, ...unknown[]];
interface Llamada { tabla: string; ops: Op[] }
type Resp = { data?: unknown; error?: { message: string; code?: string } | null; lanza?: string };
const llamadas: Llamada[] = [];
let comportamiento: (l: Llamada) => Resp = () => ({ data: [], error: null });

function constructor(tabla: string) {
  const ll: Llamada = { tabla, ops: [] };
  llamadas.push(ll);
  const b: Record<string, unknown> = {};
  for (const m of ['select', 'insert', 'update', 'upsert', 'delete', 'eq', 'in', 'gte', 'gt', 'lt', 'or', 'is', 'not', 'order', 'range', 'limit', 'neq', 'like']) {
    b[m] = (...a: unknown[]) => { ll.ops.push([m, ...a]); return b; };
  }
  b.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
    const x = comportamiento(ll);
    if (x.lanza) return Promise.reject(new Error(x.lanza)).then(res, rej);
    return Promise.resolve(x).then(res, rej);
  };
  return b;
}
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: constructor }) }));
vi.mock('../presupuesto', async (orig) => ({ ...(await orig<typeof import('../presupuesto')>()), acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => null }));

const r = await import('./repo_correo');
const { MARCA_LOTE, marcaLote } = await import('./entrega_correo');
const { logger } = await import('@/lib/logger');

const T = '10150000-0000-4000-8000-0000000000a1';
const AHORA = new Date('2026-12-03T18:00:00.000Z');
const ISO = AHORA.toISOString();
const LIQ = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

const uuid = (n: number, pref = 'e'): string => `${pref}${String(n).padStart(7, '0')}-0000-4000-8000-000000000000`;
const ids = (n: number, pref = 'e', desde = 0): string[] => Array.from({ length: n }, (_, i) => uuid(desde + i, pref));
const op = (l: Llamada, verbo: string): Op | undefined => l.ops.find((o) => o[0] === verbo);
const esUpdate = (l: Llamada): boolean => l.ops.some((o) => o[0] === 'update');
const lecturas = (): Llamada[] => llamadas.filter((l) => !esUpdate(l));
const escrituras = (): Llamada[] => llamadas.filter(esUpdate);
const idsDe = (l: Llamada): string[] => (l.ops.find((o) => o[0] === 'in' && o[1] === 'id')![2] as string[]);

/** Fila que devolvería el UPDATE ... RETURNING de una entrega reclamada. */
const filaReclamada = (id: string, token: string) => ({
  id, tenant_id: T, liquidacion_externa_id: LIQ, generacion: 1, rol: 'rh', correo: 'rh@ejemplo.test', estado: 'enviando', intentos: 0,
  proximo_intento_en: 'x', claim_token: token, disparo: 'auto', created_at: 'x',
});

/**
 * La base de la cola: las lecturas de ids contestan lo programado (respetando el `limit` que pidió el código, como lo hace PostgREST) y el UPDATE
 * devuelve las filas pedidas con el token que le pusieron.
 */
function colaConIds(marcadas: string[], listas: string[]) {
  comportamiento = (l) => {
    if (esUpdate(l)) {
      const set = op(l, 'update')![1] as { claim_token: string };
      return { data: idsDe(l).map((id) => filaReclamada(id, set.claim_token)), error: null };
    }
    const limite = op(l, 'limit')![1] as number;
    const soloMarcadas = l.ops.some((o) => o[0] === 'like');
    return { data: (soloMarcadas ? marcadas : listas).slice(0, limite).map((id) => ({ id })), error: null };
  };
}

beforeEach(() => {
  llamadas.length = 0; comportamiento = () => ({ data: [], error: null });
  vi.mocked(logger.warn).mockClear();
});

describe('F15 · reclamarColaRhFlota: la cola de una flota se reclama ACOTADA', () => {
  it('el tope por pasada es una página de PostgREST (1,000): pedir más se recorta en silencio', () => {
    expect(r.TOPE_COLA_RH_POR_PASADA).toBe(1_000);
  });

  it('una flota con 5,000 entregas listas reclama a lo más 1,000 por pasada, con UN token y por tandas pequeñas (la URL lleva la lista de ids)', async () => {
    colaConIds([], ids(5_000));
    const res = await r.reclamarColaRhFlota(T, AHORA);
    expect(res.ok && res.valor).toHaveLength(1_000);
    // Las dos lecturas de ids piden como máximo 1,000.
    expect(lecturas().map((l) => op(l, 'limit')![1])).toEqual([1_000, 1_000]);
    // El UPDATE va en tandas de a lo más 100 ids (≈ 3.7 KB de URL) y todas llevan el MISMO token y el mismo lease.
    const tandas = escrituras();
    expect(tandas).toHaveLength(10);
    expect(Math.max(...tandas.map((l) => idsDe(l).length))).toBeLessThanOrEqual(100);
    const sets = tandas.map((l) => op(l, 'update')![1] as Record<string, unknown>);
    expect(new Set(sets.map((s) => s.claim_token)).size).toBe(1);
    expect(sets[0]).toMatchObject({ estado: 'enviando', claim_expira_en: new Date(AHORA.getTime() + 120_000).toISOString(), updated_at: ISO });
    // Nunca se reclama una fila dos veces.
    expect(new Set(tandas.flatMap(idsDe)).size).toBe(1_000);
    expect(res.ok && new Set(res.valor.map((e) => e.claimToken)).size).toBe(1);
  });

  it('un tope menor (o mayor) que el de la página se respeta (o se recorta a 1,000); nunca baja de 1', async () => {
    colaConIds([], ids(3_000));
    await r.reclamarColaRhFlota(T, AHORA, 120, 10);
    expect(lecturas().map((l) => op(l, 'limit')![1])).toEqual([10, 10]);
    expect(escrituras().flatMap(idsDe)).toHaveLength(10);
    llamadas.length = 0;
    await r.reclamarColaRhFlota(T, AHORA, 120, 50_000);
    expect(lecturas().map((l) => op(l, 'limit')![1])).toEqual([1_000, 1_000]);
    llamadas.length = 0;
    await r.reclamarColaRhFlota(T, AHORA, 120, 0);
    expect(lecturas().map((l) => op(l, 'limit')![1])).toEqual([1, 1]);
  });

  it('las filas de un correo de lote ya marcado se reclaman PRIMERO y sin repetirse; el resto sigue por llegada', async () => {
    colaConIds(['m1', 'm2'], ['a', 'm1', 'b', 'm2', 'c']);
    await r.reclamarColaRhFlota(T, AHORA);
    expect(escrituras().flatMap(idsDe)).toEqual(['m1', 'm2', 'a', 'b', 'c']);
    // La lectura de marcadas filtra por el prefijo de la marca; la de listas, no.
    const [marcadas, listas] = lecturas();
    expect(marcadas.ops).toContainEqual(['like', 'ultimo_error', `${MARCA_LOTE}%`]);
    expect(listas.ops.some((o) => o[0] === 'like')).toBe(false);
    // Con un tope que no alcanza para todo, las marcadas entran primero.
    llamadas.length = 0;
    await r.reclamarColaRhFlota(T, AHORA, 120, 3);
    expect(escrituras().flatMap(idsDe)).toEqual(['m1', 'm2', 'a']);
  });

  it('el prefijo que usa el repo es el MISMO de la marca que escribe el lote (si cambia uno, el otro no se entera)', async () => {
    colaConIds([], []);
    await r.reclamarColaRhFlota(T, AHORA);
    const patron = (lecturas()[0].ops.find((o) => o[0] === 'like')![2]) as string;
    expect(marcaLote(AHORA, 'liqlote:0123456789abcdef', 1, 2).startsWith(patron.replace(/%$/, ''))).toBe(true);
  });

  it('cada lectura y cada UPDATE siguen acotados a la flota, al rol rh y a «lista» (pendiente vencida o enviando con lease vencido)', async () => {
    colaConIds([], ids(3));
    await r.reclamarColaRhFlota(T, AHORA);
    const listas = `and(estado.eq.pendiente,proximo_intento_en.lte.${ISO}),and(estado.eq.enviando,claim_expira_en.lte.${ISO})`;
    for (const l of llamadas) {
      expect(l.tabla).toBe('liquidacion_entrega_correo');
      expect(l.ops).toContainEqual(['eq', 'tenant_id', T]);
      expect(l.ops).toContainEqual(['eq', 'rol', 'rh']);
      expect(l.ops).toContainEqual(['or', listas]);
    }
    // Las lecturas ordenan por llegada, desglose y id: las filas de un mismo desglose quedan juntas.
    expect(lecturas()[1].ops.filter((o) => o[0] === 'order').map((o) => o[1])).toEqual(['created_at', 'liquidacion_externa_id', 'id']);
  });

  it('sin entregas listas no actualiza nada', async () => {
    colaConIds([], []);
    const res = await r.reclamarColaRhFlota(T, AHORA);
    expect(res).toEqual({ ok: true, valor: [] });
    expect(escrituras()).toHaveLength(0);
  });

  it('tabla ausente al leer la cola ⇒ no_disponible, sin lanzar y sin escribir; otro error de base ⇒ lanza (quien llama lo atrapa)', async () => {
    comportamiento = () => ({ data: null, error: { message: 'relation "x" does not exist', code: '42P01' } });
    expect(await r.reclamarColaRhFlota(T, AHORA)).toEqual({ ok: false, motivo: 'no_disponible' });
    expect(escrituras()).toHaveLength(0);
    comportamiento = () => ({ data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } });
    await expect(r.reclamarColaRhFlota(T, AHORA)).rejects.toThrow(/statement timeout/);
  });

  it('si una tanda falla DESPUÉS de que otra reclamó, devuelve lo reclamado y avisa (perderlo dejaría esas filas «enviando» hasta que venza el lease); si falla la primera, lanza', async () => {
    colaConIds([], ids(150));
    const base = comportamiento;
    let tandas = 0;
    comportamiento = (l) => {
      if (esUpdate(l)) { tandas += 1; if (tandas === 2) return { lanza: 'fetch failed' }; }
      return base(l);
    };
    const res = await r.reclamarColaRhFlota(T, AHORA);
    expect(res.ok && res.valor).toHaveLength(100);
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith('liqcorreo.cola_rh_reclamo_parcial', expect.objectContaining({ reclamadas: 100 }));
    llamadas.length = 0; tandas = 1; // la primera tanda de esta llamada es la «2»
    await expect(r.reclamarColaRhFlota(T, AHORA)).rejects.toThrow(/fetch failed/);
  });
});

describe('F15 · reprogramarEntregasEnLote: soltar lo reclamado en pocas peticiones y SIN gastar intento', () => {
  const filas = (n: number) => ids(n).map((id, i) => ({ id, claimToken: uuid(i, 't') }));
  const AVISAR = new Date('2026-12-03T18:01:00.000Z');

  it('una petición por cada 60 filas, solo `enviando` con SU id y SU token, y sin tocar `intentos`', async () => {
    comportamiento = (l) => ({ data: idsDe(l).map((id) => ({ id })), error: null });
    const liberadas = await r.reprogramarEntregasEnLote(T, filas(130), AVISAR);
    expect(liberadas).toBe(130);
    const tandas = escrituras();
    expect(tandas.map((l) => idsDe(l).length)).toEqual([60, 60, 10]);
    for (const l of tandas) {
      expect(l.ops).toContainEqual(['eq', 'tenant_id', T]);
      expect(l.ops).toContainEqual(['eq', 'estado', 'enviando']);
      const tokens = l.ops.find((o) => o[0] === 'in' && o[1] === 'claim_token')![2] as string[];
      expect(tokens).toHaveLength(idsDe(l).length);
      const set = op(l, 'update')![1] as Record<string, unknown>;
      expect(set).toMatchObject({ estado: 'pendiente', proximo_intento_en: AVISAR.toISOString(), claim_token: null, claim_expira_en: null });
      expect(Object.keys(set)).not.toContain('intentos');
      expect(Object.keys(set)).not.toContain('ultimo_error');
    }
    // Las listas que viajan en la URL (ids + tokens) se quedan muy por debajo de los 8 KB de un proxy.
    expect(Math.max(...tandas.map((l) => [...idsDe(l), ...(l.ops.find((o) => o[0] === 'in' && o[1] === 'claim_token')![2] as string[])].join(',').length))).toBeLessThan(5_000);
  });

  it('`error` indefinido deja el `ultimo_error` de cada fila (una con marca de lote la conserva); con texto o null lo escribe', async () => {
    comportamiento = (l) => ({ data: idsDe(l).map((id) => ({ id })), error: null });
    await r.reprogramarEntregasEnLote(T, filas(2), AVISAR);
    expect(Object.keys(op(escrituras()[0], 'update')![1] as object)).not.toContain('ultimo_error');
    llamadas.length = 0;
    await r.reprogramarEntregasEnLote(T, filas(2), AVISAR, 'lote: [desde x]');
    expect(op(escrituras()[0], 'update')![1]).toMatchObject({ ultimo_error: 'lote: [desde x]' });
    llamadas.length = 0;
    await r.reprogramarEntregasEnLote(T, filas(2), AVISAR, null);
    expect(op(escrituras()[0], 'update')![1]).toMatchObject({ ultimo_error: null });
  });

  it('cuenta solo lo que de verdad soltó (una fila que otro trabajador ya tomó no cumple la condición y no se toca)', async () => {
    comportamiento = (l) => ({ data: idsDe(l).slice(1).map((id) => ({ id })), error: null });
    expect(await r.reprogramarEntregasEnLote(T, filas(5), AVISAR)).toBe(4);
  });

  it('una tanda que falla no impide intentar las demás; al final lanza el primer error', async () => {
    let n = 0;
    comportamiento = (l) => {
      n += 1;
      if (n === 1) return { data: null, error: { message: 'canceling statement due to statement timeout', code: '57014' } };
      return { data: idsDe(l).map((id) => ({ id })), error: null };
    };
    await expect(r.reprogramarEntregasEnLote(T, filas(130), AVISAR)).rejects.toThrow(/statement timeout/);
    expect(escrituras()).toHaveLength(3);
  });

  it('sin filas no consulta nada', async () => {
    expect(await r.reprogramarEntregasEnLote(T, [], AVISAR)).toBe(0);
    expect(llamadas).toHaveLength(0);
  });
});
