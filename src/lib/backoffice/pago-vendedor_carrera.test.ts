import { describe, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// C37 / R07-07 (auditoría 30-nov): dos autorizaciones simultáneas de pagos
// distintos del MISMO vendedor leían el mismo saldo y las dos pasaban, aunque
// juntas excedieran lo devengado. El compare-and-set cuidaba el estado de cada
// pago, no el saldo del vendedor. Datos 100 % sintéticos.
// ═══════════════════════════════════════════════════════════════════════════

type Fila = Record<string, unknown>;
const pagos: Fila[] = [];
const tick = () => new Promise<void>((r) => setTimeout(r, 0));

function consultaPago() {
  const filtros: Array<[string, unknown]> = [];
  let cambios: Fila | null = null;
  const coinciden = () => pagos.filter((f) => filtros.every(([k, v]) => f[k] === v));
  const q = {
    select: () => q,
    update: (c: Fila) => { cambios = c; return q; },
    eq: (k: string, v: unknown) => { filtros.push([k, v]); return q; },
    maybeSingle: async () => { await tick(); return { data: coinciden()[0] ?? null, error: null }; },
    then: (ok: (r: { data: Fila[]; error: null }) => unknown) => tick().then(() => {
      const filas = coinciden();
      if (cambios) for (const f of filas) Object.assign(f, cambios);
      return ok({ data: filas.map((f) => ({ id: f.id })), error: null });
    }),
  };
  return q;
}

vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => ({ from: () => consultaPago() }) }));
vi.mock('@/lib/saas/transferencia', () => ({ listarFacturasSaas: vi.fn(), TECHO_FACTURAS_SAAS: 2000 }));
vi.mock('./comisiones', async (orig) => {
  const real = await orig<typeof import('./comisiones')>();
  return {
    ...real,
    leerMovimientosComision: async () => { await tick(); return { estado: 'ok', dato: [{ id: 'm1', vendedorId: 'v1', tipo: 'devengo', montoCent: 100_000 }] }; },
    leerPagosVendedor: async () => { await tick(); return { estado: 'ok', dato: pagos.map((f) => real.aPago(f)) }; },
  };
});

const { autorizarPago } = await import('./pago-vendedor');

const borrador = (id: string, periodo: string): Fila => ({
  id, vendedor_id: 'v1', periodo, monto_autorizado: 800, cfdi_honorarios_uuid: 'a1b2c3d4-0000-4000-8000-000000000001',
  cfdi_honorarios_recibido_en: '2026-11-01', estado: 'borrador', autorizado_en: null, pagado_en: null, referencia_banco: null,
});

describe('autorizar pagos de un vendedor al mismo tiempo', () => {
  it('dos autorizaciones simultáneas no dejan autorizado más que el saldo', async () => {
    pagos.splice(0, pagos.length, borrador('p1', '2026-10'), borrador('p2', '2026-11'));
    const r = await Promise.allSettled([autorizarPago('p1', null, 'actor-1'), autorizarPago('p2', null, 'actor-2')]);
    const autorizadoCent = pagos.filter((f) => f.estado === 'autorizado').reduce((s, f) => s + Math.round(Number(f.monto_autorizado) * 100), 0);
    expect(autorizadoCent).toBeLessThanOrEqual(100_000);
    expect(r.some((x) => x.status === 'rejected')).toBe(true);
  });

  it('una sola autorización dentro del saldo sigue pasando', async () => {
    pagos.splice(0, pagos.length, borrador('p1', '2026-10'));
    await expect(autorizarPago('p1', null, 'actor-1')).resolves.toEqual({ montoCent: 80_000 });
    expect(pagos[0].estado).toBe('autorizado');
  });
});
