import { beforeEach, expect, it, vi } from 'vitest';
import type { PropsDetalle } from './detalle';

// La acción se alcanza por POST directo: el permiso y la pertenencia del gasto se comprueban en el servidor, no en el botón.

const m = vi.hoisted(() => ({ session: vi.fn(), confirmar: vi.fn() }));
vi.mock('@/lib/auth/guard', () => ({ requireSessionTenant: m.session }));
vi.mock('@/lib/likida/analytics', () => ({
  getLiquidacionDetalle: async () => ({
    id: 'liq-1', folio: 'F-1', viajeId: 'v1', pdfPath: null, estatus: 'revisar', operadorId: 'o1', operadorNombre: 'Operador',
    viaje: { operadorTelefono: null },
    gastos: [{ id: 'g1', concepto: 'diesel', monto: 5400, ocrExtra: { litros: 200, litrosTicket: 150, litrosDeclaradosPor: 'chofer' } }],
  }),
}));
vi.mock('@/lib/likida/repo', () => ({ reasignarOperador: vi.fn(), buscarCatalogo: async () => [], contarCatalogo: async () => 0 }));
vi.mock('@/lib/likida/operacion', () => ({ avisarAlChofer: vi.fn() }));
vi.mock('@/lib/likida/convenios/envio', () => ({ instruccionesAlCambiarOperador: vi.fn() }));
vi.mock('@/lib/likida/gasto_correccion', () => ({ confirmarLitrosGasto: m.confirmar, corregirMontoGasto: vi.fn() }));
vi.mock('@/lib/likida/revision', async (original) => ({
  ...await original<typeof import('@/lib/likida/revision')>(),
  leerRevision: async () => ({ revision: 'pendiente', revisadaPor: null, revisadaEn: null, motivo: null, ajustes: [], viajeEstatus: 'liquidado', firmable: true }),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('DB no esperada'); } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (r: string) => { throw new Error(`REDIRECT:${r}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('./detalle', () => ({ DetalleLiquidacion: () => null }));

const { default: Page } = await import('./page');
const como = (rol: string) => m.session.mockResolvedValue({ rol, tenantId: 'flota-1', userId: 'u-1' });
const revision = async () => {
  const el = await Page({ params: Promise.resolve({ id: 'liq-1' }), searchParams: Promise.resolve({}) });
  return (el as unknown as { props: PropsDetalle }).props.revision!;
};
const forma = (gastoId = 'g1') => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ gastoId, factura: '200', ticket: '150', motivo: 'visto' })) fd.set(k, v);
  return fd;
};

beforeEach(() => { m.confirmar.mockReset().mockResolvedValue({ ok: true, litros: 200 }); como('flota_admin'); });

it('quien firma ve lo pendiente y lo confirma con su nombre', async () => {
  const r = await revision();
  expect(r.gastos[0].litros).toEqual({ factura: 200, ticket: 150 });
  expect(await r.confirmarLitros!(null, forma())).toHaveProperty('ok');
  expect(m.confirmar).toHaveBeenCalledWith({
    tenantId: 'flota-1', gastoId: 'g1', visto: { factura: 200, ticket: 150 }, actor: { id: 'u-1' }, motivo: 'visto',
  });
});

it('un gasto de otra liquidación o una sesión que ya no firma no confirman nada', async () => {
  const { confirmarLitros } = await revision();
  expect(await confirmarLitros!(null, forma('g-ajeno'))).toHaveProperty('error');
  como('encargado');
  expect(await confirmarLitros!(null, forma())).toHaveProperty('error');
  expect(m.confirmar).not.toHaveBeenCalled();
});
