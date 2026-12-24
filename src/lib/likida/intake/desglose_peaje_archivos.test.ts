import { describe, it, expect, vi } from 'vitest';
import { crearDbFalsa, type DbFalsa } from '../peajes/db_falsa.test.util';

let db: DbFalsa;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
const { listarArchivosDesglose } = await import('./desglose_peaje');

const T = 't-1';
const d = (id: string, o: Record<string, unknown> = {}) => ({
  id, tenant_id: T, proveedor: 'Proveedor', archivo_nombre: `${id}.xlsx`, periodo_desde: null, periodo_hasta: null,
  periodo_oficial_desde: null, periodo_oficial_hasta: null, creado_en: '2026-03-01T00:00:00Z', anulado_en: null, ...o,
});

describe('listarArchivosDesglose (B4)', () => {
  it('trae TODOS los archivos, del periodo más reciente al más antiguo, aunque el viejo se haya cargado al último', async () => {
    const decenas = Array.from({ length: 12 }, (_, i) => d(`d${i}`, { periodo_oficial_desde: `2026-0${1 + Math.floor(i / 3)}-${['01', '11', '21'][i % 3]}`, periodo_oficial_hasta: `2026-0${1 + Math.floor(i / 3)}-${['10', '20', '28'][i % 3]}`, creado_en: `2026-06-${String(28 - i).padStart(2, '0')}T00:00:00Z` }));
    db = crearDbFalsa({ desglose_peaje: decenas });
    const r = await listarArchivosDesglose(T);
    expect(r).toHaveLength(12);
    expect(r.map((x) => x.desgloseId)).toEqual(decenas.map((x) => x.id).reverse());
  });
  it('el periodo oficial manda sobre el medido; sin periodo va al final; no ve anulados ni otra flota', async () => {
    db = crearDbFalsa({ desglose_peaje: [
      d('sin'), d('medido', { periodo_desde: '2026-02-01', periodo_hasta: '2026-02-10' }),
      d('oficial', { periodo_desde: '2026-01-25', periodo_hasta: '2026-02-09', periodo_oficial_desde: '2026-02-11', periodo_oficial_hasta: '2026-02-20' }),
      d('anulado', { anulado_en: '2026-03-02T00:00:00Z' }), d('ajeno', { tenant_id: 't-2' }),
    ] });
    const r = await listarArchivosDesglose(T);
    expect(r.map((x) => x.desgloseId)).toEqual(['oficial', 'medido', 'sin']);
    expect(r[0]).toMatchObject({ periodoDesde: '2026-02-11', periodoHasta: '2026-02-20' });
  });
  it('un error de lectura se lanza: jamás «sin archivos»', async () => {
    db = crearDbFalsa({ desglose_peaje: [] });
    db.fallar('desglose_peaje.select', 'timeout');
    await expect(listarArchivosDesglose(T)).rejects.toThrow();
  });
});
