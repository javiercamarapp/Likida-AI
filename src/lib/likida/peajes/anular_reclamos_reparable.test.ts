import { describe, it, expect, vi } from 'vitest';
import { crearDbFalsa, type DbFalsa } from './db_falsa.test.util';

let db: DbFalsa;
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => db.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { anularDesgloseDb } = await import('./repo');

const T = 'flota-a84';
const D = '33333333-3333-4333-8333-333333333333';
const estado = () => ({
  desglose_peaje: [{ id: D, tenant_id: T, anulado_en: null }],
  peaje_ingesta_archivo: [{ id: 'a1', tenant_id: T, desglose_id: D, huella: 'huella-original', origen: 'api' }],
  peaje_reclamo: [
    { id: 'r1', tenant_id: T, desglose_id: D, estado: 'preparado', monto_reclamado: 842000 },
    { id: 'r2', tenant_id: T, desglose_id: D, estado: 'enviado', monto_reclamado: 120000 },
  ],
});

// A84-BAK-02: el rechazo de los reclamos mueve una cifra de dinero VISIBLE
// (`reclamos_seguimiento.ts:134` suma los `preparado` al total «por reclamar»).
// Era la única escritura de la función que solo se registraba en el log, así que
// la API contestaba `anulado: true` con $8,420 todavía contando como pendientes.
describe('A84-BAK-02: anular un desglose rechaza sus reclamos, o lo dice', () => {
  it('si falla el rechazo de los reclamos, NO responde «anulado» y el reintento los rechaza', async () => {
    db = crearDbFalsa(estado());
    db.fallar('peaje_reclamo.update', 'corte de red');
    await expect(anularDesgloseDb(T, D, 'subido por error', 'ana')).rejects.toThrow(/reclamo/i);
    // el reclamo sigue contando como preparado: por eso no se puede prometer «anulado»
    expect(db.tablas.peaje_reclamo[0].estado).toBe('preparado');
    expect(db.tablas.desglose_peaje[0].anulado_en).not.toBeNull();

    // Reintento con la base ya sana: el desglose ya estaba anulado, pero los reclamos se reparan.
    db = crearDbFalsa({
      desglose_peaje: db.tablas.desglose_peaje,
      peaje_ingesta_archivo: db.tablas.peaje_ingesta_archivo,
      peaje_reclamo: db.tablas.peaje_reclamo,
    });
    expect(await anularDesgloseDb(T, D, 'otra vez', 'beto')).toBe('ya_anulado');
    expect(db.tablas.peaje_reclamo[0].estado).toBe('rechazado');
  });

  it('el camino feliz rechaza los preparados y NO toca los ya enviados', async () => {
    db = crearDbFalsa(estado());
    expect(await anularDesgloseDb(T, D, 'subido por error', 'ana')).toBe('anulado');
    expect(db.tablas.peaje_reclamo[0].estado).toBe('rechazado');
    expect(db.tablas.peaje_reclamo[1].estado).toBe('enviado');
  });
});
