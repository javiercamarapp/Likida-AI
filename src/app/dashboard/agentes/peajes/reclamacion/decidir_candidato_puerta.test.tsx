import { describe, it, expect, vi, beforeEach } from 'vitest';

// T-A2-43: la server action `accionDecidirCandidato` de la reclamación de peajes repite SU PROPIA puerta de perfil
// (una action es un endpoint por POST directo). Si la puerta rebota (flota con perfil que no permite la ruta),
// la acción NO debe llegar a escribir nada.

const redirect = vi.fn((_: string) => { throw new Error('NEXT_REDIRECT'); });
vi.mock('next/navigation', () => ({ redirect: (a: string) => redirect(a) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const requireSessionTenant = vi.fn();
vi.mock('@/lib/auth/guard', () => ({ requireSessionTenant: (...a: unknown[]) => requireSessionTenant(...a) }));
// MX-002: la puerta de la acción es `resolverTenantAtadoOLanza` (= `resolverTenantEfectivo` + cotejo con la flota pintada); el doble
// de la sesión sigue siendo `requireSessionTenant`, que es lo que cambia entre el render y la acción.
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: (...a: unknown[]) => requireSessionTenant(...a) }));
vi.mock('@/lib/likida/peajes/superficie_perfil', () => ({ superficiePeajesDeTenant: async () => ({ gps: true }) }));
vi.mock('@/lib/likida/peajes/revision_cobros', () => ({
  revisionDeDesglose: vi.fn(), cierreMensualDeFlota: vi.fn(), crearReclamoDeCategoria: vi.fn(), marcarReclamoEnviado: vi.fn(),
  registrarNotaDeCredito: vi.fn(), marcarReclamoRechazado: vi.fn(), justificarCruce: vi.fn(), listarReclamos: async () => ({ reclamos: [], resumen: {} }),
}));
const marcarAtipico = vi.fn(async () => ({ ok: true as const, estado: 'revisado' as const }));
vi.mock('@/lib/likida/peajes/bitacora_conciliada', () => ({ reporteReclamacion: vi.fn() }));
vi.mock('@/lib/likida/peajes/datos', () => ({ listarDecisionesCandidatos: vi.fn(), leerMargenLejosM: vi.fn(), guardarMargenLejosM: vi.fn(), marcarAtipico: (...a: unknown[]) => marcarAtipico(...(a as [])) }));
const ejecutarAccionDeFormulario = vi.fn(async () => ({ ok: true as const, aplicadas: 1, omitidas: 0, reclamos: 0, mensaje: 'hecho' }));
vi.mock('../acciones-candidatos', () => ({ aplicablesDelFiltro: () => [], ejecutarAccionDeFormulario: (...a: unknown[]) => ejecutarAccionDeFormulario(...(a as [])) }));

const { accionesDeReclamos } = await import('./acciones');

// La misma fábrica que usan la pestaña Excepciones y la de Reclamaciones: la flota pintada es `tenant-1`.
async function accion() { return accionesDeReclamos({}, 'tenant-1', '').accionDecidirCandidato; }
const formulario = () => { const fd = new FormData(); fd.set('desglose', '11111111-1111-4111-8111-111111111111'); return fd; };

beforeEach(() => {
  redirect.mockClear(); requireSessionTenant.mockReset(); ejecutarAccionDeFormulario.mockClear();
  requireSessionTenant.mockResolvedValue({ rol: 'flota_admin', tenantId: 'tenant-1' });
});

describe('accionDecidirCandidato: puerta de perfil propia', () => {
  it('flota con perfil que NO permite la ruta: la puerta rebota y la acción no ejecuta nada', async () => {
    const decidir = await accion();
    requireSessionTenant.mockImplementation(async () => { redirect('/dashboard'); });
    await expect(decidir(formulario())).rejects.toThrow('NEXT_REDIRECT');
    expect(requireSessionTenant).toHaveBeenCalledWith('/dashboard/agentes/peajes/reclamacion', expect.anything());
    expect(ejecutarAccionDeFormulario).not.toHaveBeenCalled();
  });

  it('rol sin acceso al área de dinero: no ejecuta', async () => {
    const decidir = await accion();
    requireSessionTenant.mockResolvedValue({ rol: 'operador', tenantId: 'tenant-1' });
    await expect(decidir(formulario())).rejects.toThrow('NEXT_REDIRECT');
    expect(ejecutarAccionDeFormulario).not.toHaveBeenCalled();
  });

  it('sesión de otra flota: no ejecuta', async () => {
    const decidir = await accion();
    requireSessionTenant.mockResolvedValue({ rol: 'flota_admin', tenantId: 'tenant-2' });
    // MX-002: la flota ya no es la que la pantalla pintó → la acción se niega (FlotaCambioError) antes de ejecutar nada.
    await expect(decidir(formulario())).rejects.toThrow(/cambió desde que abriste/);
    expect(ejecutarAccionDeFormulario).not.toHaveBeenCalled();
  });

  it('control: sesión de la flota con rol de dinero SÍ ejecuta', async () => {
    const decidir = await accion();
    await expect(decidir(formulario())).rejects.toThrow('NEXT_REDIRECT'); // termina en redirect de volverReclamos
    expect(ejecutarAccionDeFormulario).toHaveBeenCalledTimes(1);
  });
});

describe('B7 · accionMarcarInusual: puerta propia y quién lo cierra', () => {
  const HALLAZGO = '22222222-2222-4222-8222-222222222222';
  const fd = (o: Record<string, string> = {}) => { const f = formulario(); for (const [k, v] of Object.entries({ hallazgo: HALLAZGO, estado: 'revisado', ...o })) f.set(k, v); return f; };
  const marcar = () => accionesDeReclamos({}, 'tenant-1', '').accionMarcarInusual;
  const destino = () => decodeURIComponent(String(redirect.mock.calls.at(-1)?.[0]));
  beforeEach(() => { marcarAtipico.mockClear(); marcarAtipico.mockResolvedValue({ ok: true, estado: 'revisado' }); });

  it('cierra el caso en la flota pintada, con el actor de la sesión (no el del formulario)', async () => {
    requireSessionTenant.mockResolvedValue({ rol: 'flota_admin', tenantId: 'tenant-1', userId: 'u-1' });
    await expect(marcar()(fd({ por: 'otra persona', estado: 'justificado', motivo: 'Ruta corta' }))).rejects.toThrow('NEXT_REDIRECT');
    expect(marcarAtipico).toHaveBeenCalledWith('tenant-1', HALLAZGO, { estado: 'justificado', por: 'panel:flota_admin:u-1', nota: 'Ruta corta' });
    expect(destino()).toContain('tab=excepciones');
  });
  it('sin permiso, con flota ajena o con un estado que no es de la pantalla no escribe', async () => {
    requireSessionTenant.mockResolvedValue({ rol: 'operador', tenantId: 'tenant-1' });
    await expect(marcar()(fd())).rejects.toThrow('NEXT_REDIRECT');
    requireSessionTenant.mockResolvedValue({ rol: 'flota_admin', tenantId: 'tenant-2' });
    await expect(marcar()(fd())).rejects.toThrow(/cambió desde que abriste/);
    requireSessionTenant.mockResolvedValue({ rol: 'flota_admin', tenantId: 'tenant-1' });
    await expect(marcar()(fd({ estado: 'nuevo' }))).rejects.toThrow('NEXT_REDIRECT');
    await expect(marcar()(fd({ hallazgo: 'x' }))).rejects.toThrow('NEXT_REDIRECT');
    expect(marcarAtipico).not.toHaveBeenCalled();
  });
  it('si la base falla se dice, no se da por cerrado', async () => {
    marcarAtipico.mockRejectedValue(new Error('timeout'));
    await expect(marcar()(fd())).rejects.toThrow('NEXT_REDIRECT');
    expect(destino()).toContain('error=');
  });
});
