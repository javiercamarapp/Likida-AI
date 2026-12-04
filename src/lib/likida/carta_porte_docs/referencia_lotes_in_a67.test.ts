import { describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// A67-REN-01 (auditoría 67, CRÍTICO) — EL TABLERO SUBCONTABA EN SILENCIO.
//
// `cargarInsumosReferencia` lee los hitos con `leerConTope` (hasta
// TOPE_VIAJES = 5,000) y después pedía los viajes y las referencias con
// `.in('id', ids)` pasando la lista ENTERA. PostgREST corta cada respuesta en
// 1,000 filas (`max_rows`) y el recorte NO es un error, así que:
//
//   - los viajes a partir del 1,001 no entraban al mapa `cliente`,
//   - salían con `clienteId: null`,
//   - y `referencia_cliente.ts:81` los descarta.
//
// El tablero mostraba menos viajes de los que hay, sin encender `truncado` ni
// registrar nada. Con 1,200 viajes/mes (flota de 40 unidades) cruza el tope el
// PRIMER MES.
//
// Este servidor se comporta como PostgREST: nunca entrega más de 1,000 filas
// por respuesta, y además GRABA el tamaño de cada lista `.in(...)`.
// ═══════════════════════════════════════════════════════════════════════════

const MAX_ROWS = 1000;
const TOTAL_HITOS = 2500;

const idDe = (i: number) => `v-${String(i).padStart(5, '0')}`;
const tamanosIn: Array<{ tabla: string; columna: string; n: number }> = [];

function constructor(tabla: string) {
  let rango: [number, number] = [0, MAX_ROWS - 1];
  let contar = false;
  let idsPedidos: string[] | null = null;
  const b: Record<string, unknown> = {};
  for (const m of ['order', 'limit', 'gte', 'eq']) b[m] = () => b;
  b.select = (_c: string, o?: { count?: string }) => { contar = o?.count === 'exact'; return b; };
  b.range = (d: number, h: number) => { rango = [d, h]; return b; };
  b.in = (columna: string, lista: string[]) => {
    // `estado`/`tipo` son listas de dominio, no de ids: solo interesan las de ids.
    if (columna === 'id' || columna === 'viaje_id') {
      tamanosIn.push({ tabla, columna, n: lista.length });
      idsPedidos = lista;
    }
    return b;
  };
  b.then = (ok: (v: unknown) => unknown, ko?: (e: unknown) => unknown) => {
    let filas: unknown[] = [];
    let total = 0;
    if (tabla === 'viaje_hito') {
      total = TOTAL_HITOS;
      filas = Array.from({ length: TOTAL_HITOS }, (_, i) => ({ viaje_id: idDe(i), recibido_en: '2026-07-15T12:00:00.000Z' }));
    } else if (tabla === 'viaje') {
      // Una fila por id pedido, cada viaje con SU cliente.
      filas = (idsPedidos ?? []).map((id) => ({ id, cliente_id: `c-${id}` }));
    }
    const [d, h] = rango;
    const pagina = tabla === 'viaje_hito' ? filas.slice(d, Math.min(h + 1, d + MAX_ROWS)) : filas.slice(0, MAX_ROWS);
    return Promise.resolve({ data: pagina, error: null, count: contar ? total : null }).then(ok, ko);
  };
  return b;
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: (t: string) => constructor(t) }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

describe('A67-REN-01 · cargarInsumosReferencia no pierde viajes por el recorte de 1,000 de PostgREST', () => {
  it('con 2,500 cargas, los 2,500 viajes traen su cliente (antes, del 1,001 en adelante salían con clienteId null)', async () => {
    tamanosIn.length = 0;
    const { cargarInsumosReferencia } = await import('./referencia_cliente_puerto');
    const r = await cargarInsumosReferencia('t1');

    expect(r.viajes).toHaveLength(TOTAL_HITOS);
    const sinCliente = r.viajes.filter((v) => v.clienteId === null);
    expect(sinCliente, `${sinCliente.length} viajes perdieron su cliente por el recorte silencioso`).toHaveLength(0);
    // El viaje 2,100 es el testigo: muy por encima del recorte de 1,000.
    expect(r.viajes.find((v) => v.viajeId === idDe(2100))?.clienteId).toBe(`c-${idDe(2100)}`);
  });

  it('ninguna lista `.in(...)` de ids pasa de 1,000: es la propiedad que evita el recorte', async () => {
    tamanosIn.length = 0;
    const { cargarInsumosReferencia } = await import('./referencia_cliente_puerto');
    await cargarInsumosReferencia('t1');

    expect(tamanosIn.length, 'no se pidió ningún lote de ids').toBeGreaterThan(0);
    const excedidas = tamanosIn.filter((t) => t.n > MAX_ROWS);
    expect(excedidas, `lotes por encima de max_rows: ${JSON.stringify(excedidas)}`).toHaveLength(0);
    // 2,500 ids ⇒ 3 lotes por tabla (1,000 + 1,000 + 500), para `viaje` y para la de referencias.
    expect(tamanosIn.filter((t) => t.tabla === 'viaje').map((t) => t.n)).toEqual([1000, 1000, 500]);
  });
});
