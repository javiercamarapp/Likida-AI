import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { FilaViajeImportada } from './importar_viajes';

// B1: la llegada que sella el TMS se guarda en viaje.tms_llegada_en, también cuando el folio ya existía. Nunca toca fecha_fin.
vi.mock('@/lib/logger', () => ({ logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('./crear_viaje_wa', () => ({
  elegirOperadorPorNombre: (_f: unknown, texto: string) => ({ operadorId: `op-${texto}` }),
  OperadorNombreAmbiguo: class OperadorNombreAmbiguo extends Error {},
}));

let existentes: Array<{ folio: string; tms_llegada_en: string | null }> = [];
let fallaFolio: string | null = null;
const lotes: Array<Array<Record<string, unknown>>> = [];
const updates: Array<{ cambios: Record<string, unknown>; filtros: Record<string, unknown> }> = [];
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    rpc: () => Promise.resolve({ data: [], error: null }),
    from: (tabla: string) => ({
      select: () => {
        let porFolio = false;
        const nodo: Record<string, unknown> = {};
        for (const m of ['eq', 'not', 'order', 'abortSignal']) nodo[m] = () => nodo;
        nodo.in = (c: string) => { if (c === 'folio') porFolio = true; return nodo; };
        nodo.range = () => Promise.resolve({ data: [], error: null });
        nodo.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: tabla === 'viaje' && porFolio ? existentes : [], error: null }).then(res);
        return nodo;
      },
      upsert: (lote: Array<Record<string, unknown>>) => {
        lotes.push(lote);
        return { select: () => Promise.resolve({ data: lote.map((f, i) => ({ id: `v-${i}`, folio: f.folio })), error: null }) };
      },
      update: (cambios: Record<string, unknown>) => {
        const filtros: Record<string, unknown> = {};
        const nodo: Record<string, unknown> = {};
        nodo.eq = (c: string, v: unknown) => { filtros[c] = v; return nodo; };
        nodo.abortSignal = () => nodo;
        nodo.then = (res: (v: unknown) => unknown) => {
          updates.push({ cambios, filtros });
          return Promise.resolve({ data: null, error: filtros.folio === fallaFolio ? { message: 'timeout' } : null }).then(res);
        };
        return nodo;
      },
    }),
  }),
}));

const { importarViajes, interpretarFilasViajes, archivoTraeCitas } = await import('./importar_viajes');

const fila = (folio: string, extra: Partial<FilaViajeImportada> = {}): FilaViajeImportada => ({
  folio, origen: null, destino: null, fechaInicio: '2026-10-13', anticipo: null,
  operadorNombre: `OPERADOR ${folio}`, unidadEco: null, clienteNombre: null, ingresoFlete: null, kmRecorridos: null, ...extra,
});
const LLEGADA = '2026-10-15T16:22:07.000Z';

beforeEach(() => { existentes = []; fallaFolio = null; lotes.length = 0; updates.length = 0; });

describe('la llegada del TMS', () => {
  it('se lee del archivo solo con hora, en la zona de la flota', () => {
    const r = interpretarFilasViajes([['Viaje', 'Fecha Llegada'], ['9000001', '2026-10-15 10:22:07'], ['9000002', '15/10/2026'], ['9000003', '']], { zona: 'America/Mexico_City' });
    expect(r.viajes.map((v) => v.tmsLlegadaEn)).toEqual([LLEGADA, undefined, undefined]);
    expect(archivoTraeCitas([['Viaje', 'Fecha Llegada']])).toBe(true);
  });

  it('un viaje nuevo entra con su llegada; sin ella no se toca la columna', async () => {
    await importarViajes('t1', [fila('N-1', { tmsLlegadaEn: LLEGADA }), fila('N-2')]);
    expect(lotes[0][0].tms_llegada_en).toBe(LLEGADA);
    expect(lotes[0][1]).not.toHaveProperty('tms_llegada_en');
    expect(updates).toEqual([]);
  });

  it('un folio que ya existía recibe SOLO la llegada, anclada a su flota y folio; si no cambió, no se escribe', async () => {
    existentes = [{ folio: 'E-1', tms_llegada_en: null }, { folio: 'E-2', tms_llegada_en: '2026-10-15T16:22:07+00:00' }, { folio: 'E-3', tms_llegada_en: LLEGADA }];
    const r = await importarViajes('t1', [fila('E-1', { tmsLlegadaEn: LLEGADA }), fila('E-2', { tmsLlegadaEn: LLEGADA }), fila('E-3')]);
    expect(updates).toEqual([{ cambios: { tms_llegada_en: LLEGADA }, filtros: { tenant_id: 't1', folio: 'E-1' } }]);
    expect(r.saltados).toEqual(['E-1', 'E-2', 'E-3']);
    expect(r).not.toHaveProperty('llegadaSinGuardar');
  });

  it('si la base no la guarda, el folio se dice y los demás siguen', async () => {
    existentes = [{ folio: 'E-1', tms_llegada_en: null }, { folio: 'E-2', tms_llegada_en: null }];
    fallaFolio = 'E-1';
    const r = await importarViajes('t1', [fila('E-1', { tmsLlegadaEn: LLEGADA }), fila('E-2', { tmsLlegadaEn: LLEGADA }), fila('N-1')]);
    expect(r.error).toBeUndefined();
    expect(r.creados).toBe(1);
    expect(r.llegadaSinGuardar).toEqual(['E-1']);
    expect(updates).toHaveLength(2);
  });
});
