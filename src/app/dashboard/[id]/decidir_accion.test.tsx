import { beforeEach, expect, it, vi } from 'vitest';
import type { PropsDetalle } from './detalle';

// La acción del servidor detrás de cada diferencia: quién puede, sobre qué flota y qué se contesta. El formulario no decide el alcance.
const mocks = vi.hoisted(() => ({ session: vi.fn(), decidir: vi.fn(), leer: vi.fn(), revalidatePath: vi.fn() }));

vi.mock('@/lib/auth/guard', () => ({ requireSessionTenant: mocks.session }));
vi.mock('@/lib/likida/analytics', () => ({
  getLiquidacionDetalle: async () => ({
    id: 'liq-1', folio: 'F-1', viajeId: 'viaje-1', pdfPath: null, estatus: 'con_diferencias', operadorId: 'op-1', operadorNombre: 'Chofer',
    viaje: { operadorTelefono: null }, gastos: [], diferencias: [],
  }),
}));
vi.mock('@/lib/likida/repo', () => ({ reasignarOperador: vi.fn(), buscarCatalogo: async () => [], contarCatalogo: async () => 0 }));
vi.mock('@/lib/likida/operacion', () => ({ avisarAlChofer: vi.fn() }));
vi.mock('@/lib/likida/convenios/envio', () => ({ instruccionesAlCambiarOperador: vi.fn() }));
vi.mock('@/lib/likida/revision', async (original) => ({ ...await original<typeof import('@/lib/likida/revision')>(), leerRevision: async () => null }));
vi.mock('@/lib/likida/diferencia_decision', () => ({ decidirDiferencia: mocks.decidir, leerDecisiones: mocks.leer }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => { throw new Error('DB no esperada'); } }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('next/navigation', () => ({ redirect: (r: string) => { throw new Error(`REDIRECT:${r}`); }, notFound: () => { throw new Error('404'); } }));
vi.mock('./detalle', () => ({ DetalleLiquidacion: () => null }));

const { default: Page } = await import('./page');
const sesion = (s: object = {}) => ({ rol: 'contador', tenantId: 'flota-1', userId: 'u-1', ...s });
const props = async () => ((await Page({ params: Promise.resolve({ id: 'liq-1' }), searchParams: Promise.resolve({}) })) as unknown as { props: PropsDetalle }).props;
const fd = () => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ huella: 'h', accion: 'descuento', motivo: 'excedente', previa: '', tenant: 'flota-ajena' })) f.set(k, v);
  return f;
};

beforeEach(() => {
  mocks.session.mockReset().mockResolvedValue(sesion());
  mocks.decidir.mockReset().mockResolvedValue({ ok: true });
  mocks.leer.mockReset().mockResolvedValue({ decidible: true });
  mocks.revalidatePath.mockReset();
});

it('guarda con la flota y la persona de la sesión, y aclara que no se descontó nada', async () => {
  const p = await props();
  const r = await p.decisiones!.accion!(null, fd());
  expect(mocks.decidir).toHaveBeenCalledWith({ tenantId: 'flota-1', liquidacionId: 'liq-1', huella: 'h', accion: 'descuento', motivo: 'excedente', previa: null, actorId: 'u-1' });
  expect(r).toEqual({ ok: 'Quedó propuesta para descuento. No se descontó nada: la revisa tu contador.' });
  expect(mocks.revalidatePath).toHaveBeenCalledWith('/dashboard/liq-1');
});

it('si el rol o la flota de la sesión cambiaron desde que se pintó, no escribe', async () => {
  const p = await props();
  mocks.session.mockResolvedValue(sesion({ rol: 'encargado' }));
  expect(await p.decisiones!.accion!(null, fd())).toHaveProperty('error');
  mocks.session.mockResolvedValue(sesion({ tenantId: 'flota-2' }));
  expect(await p.decisiones!.accion!(null, fd())).toHaveProperty('error');
  expect(mocks.decidir).not.toHaveBeenCalled();
});

it('un rechazo se explica y no refresca; una falla del sistema no enseña su texto interno', async () => {
  const p = await props();
  mocks.decidir.mockResolvedValueOnce({ ok: false, motivo: 'ya_decidida' });
  expect((await p.decisiones!.accion!(null, fd())) as { error: string }).toEqual({ error: expect.stringContaining('ya decidió') });
  mocks.decidir.mockRejectedValueOnce(new Error('relation "x" does not exist'));
  expect(JSON.stringify(await p.decisiones!.accion!(null, fd()))).not.toContain('relation');
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
});

it('sin poder leer las decisiones (base sin la 1046) el detalle sigue y lo dice', async () => {
  mocks.leer.mockRejectedValue(new Error('Could not find the function'));
  expect((await props()).decisiones!.estado).toBeNull();
});

it('en «ver como» de solo lectura un superadmin no decide sobre la flota de un cliente', async () => {
  vi.stubEnv('LIKIDA_VER_COMO_SOLO_LECTURA', 'activo');
  try {
    mocks.session.mockResolvedValue(sesion({ rol: 'superadmin' }));
    const p = await props();
    expect(await p.decisiones!.accion!(null, fd())).toHaveProperty('error', expect.stringContaining('solo lectura'));
    expect(mocks.decidir).not.toHaveBeenCalled();
  } finally { vi.unstubAllEnvs(); }
});
