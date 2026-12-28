import { describe, it, expect, vi, beforeEach } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 19, FE-19-1 (CRÍTICO) — LA COMPUERTA DE ONBOARDING SÍ DISPARA.
//
// `redirect()` de Next no "devuelve": LANZA un error `NEXT_REDIRECT` y el
// framework lo atrapa arriba para emitir la respuesta 307. Los docs de Next
// empaquetados en este repo lo dicen con todas sus letras:
//
//   node_modules/next/dist/docs/01-app/03-api-reference/04-functions/redirect.md:53
//   «`redirect` throws an error so it should be called **outside** the `try`
//    block when using `try/catch` statements.»
//
// La compuerta vivía DENTRO de un `try { ... } catch { /* sigue al resumen */ }`
// puesto ahí para que un bache leyendo el perfil no cerrara la puerta. El
// `catch` desnudo no distingue el bache del redirect, así que se tragaba el
// `NEXT_REDIRECT` y el dueño aterrizaba SIEMPRE en el Resumen — con el umbral
// de peaje sin declarar y el motor en fail-open pintando un 50% que quizá no
// le toca. Los cinco call sites que el delta cambió para alimentar la
// compuerta (`&rol=flota_admin`) quedaron sin efecto, y la prueba nueva
// `admin/panel_dueno_href.test.ts` certifica el `href`, no que la puerta corra.
//
// Esta prueba fija las DOS mitades del contrato, que es lo que hace que el
// arreglo no se pueda deshacer a medias:
//  · perfil incompleto → el NEXT_REDIRECT SALE (la puerta cierra);
//  · `getPerfilCrudo` REVIENTA → NO redirige (el bache sigue sin cerrar la
//    puerta: mejor el panel a medias que el dueño encerrado fuera).
// ═══════════════════════════════════════════════════════════════════════════

/** Imita el `redirect` real: lanza con el `digest` que Next reconoce. */
class ErrorDeRedirect extends Error {
  digest: string;
  constructor(destino: string) {
    super('NEXT_REDIRECT');
    this.digest = `NEXT_REDIRECT;replace;${destino};307;`;
  }
}
const redirect = vi.fn((destino: string) => { throw new ErrorDeRedirect(destino); });
vi.mock('next/navigation', () => ({ redirect: (d: string) => redirect(d) }));

const resolverTenantEfectivo = vi.fn(async () => ({
  tenantId: 'tenant-1', tenantNombre: 'el cliente de demo',
  nombre: 'Javier', rol: 'flota_admin' as string, tenantExiste: true,
}));
vi.mock('@/lib/auth/tenant-efectivo', () => ({
  resolverTenantEfectivo: (...a: unknown[]) => resolverTenantEfectivo(...(a as [])),
}));

const getPerfilCrudo = vi.fn(async (): Promise<unknown> => ({}));
vi.mock('@/lib/likida/repo', () => ({ getPerfilCrudo: (...a: unknown[]) => getPerfilCrudo(...(a as [])) }));

const onboardingFiscalListo = vi.fn(() => false);
const onboardingPospuesto = vi.fn(() => false);
vi.mock('@/lib/likida/perfil/preguntas', () => ({
  onboardingFiscalListo: (...a: unknown[]) => onboardingFiscalListo(...(a as [])),
  onboardingPospuesto: (...a: unknown[]) => onboardingPospuesto(...(a as [])),
}));

const leerInsightsResumen = vi.fn(async () => ({ principales: [], fallidos: ['peajes'] }));
vi.mock('./inicio-insights', () => ({ leerInsightsResumen: (...a: unknown[]) => leerInsightsResumen(...(a as [])) }));
vi.mock('./inicio-proto', () => ({ InicioProto: function InicioProto() { return null; } }));
// Sin perfil de tenant (0770): este archivo prueba el Resumen de una flota normal (el respaldo v1 se retiró el 11-nov-2026:
// la página ya no consulta la versión de interfaz y siempre entrega el Resumen v2).
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => null, agentesProximamenteDeTenant: async () => [] }));
vi.mock('@/lib/auth/visibilidad', () => ({ puedeVerArea: () => true }));

import DashboardInicio from './page';

const SIN_PARAMS = Promise.resolve({});

describe('/dashboard — la compuerta de onboarding (FE-19-1)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    onboardingFiscalListo.mockReturnValue(false);
    onboardingPospuesto.mockReturnValue(false);
    getPerfilCrudo.mockResolvedValue({});
    resolverTenantEfectivo.mockResolvedValue({ tenantId: 'tenant-1', tenantNombre: 'el cliente de demo', nombre: 'Javier', rol: 'flota_admin', tenantExiste: true });
  });

  it('perfil fiscal incompleto: el NEXT_REDIRECT sale de la página, no se lo traga nadie', async () => {
    // Sin el arreglo, esto NO lanza: el `catch` desnudo se come el redirect
    // y la página devuelve tranquilamente el Resumen del dueño.
    await expect(DashboardInicio({ searchParams: SIN_PARAMS })).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_REDIRECT'),
    });
    expect(redirect).toHaveBeenCalledWith('/dashboard/onboarding');
  });

  it('conserva el sufijo del superadmin al mandar a onboarding', async () => {
    await expect(
      DashboardInicio({ searchParams: Promise.resolve({ tenant: 't-9' }) }),
    ).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
    expect(redirect).toHaveBeenCalledWith('/dashboard/onboarding?tenant=t-9');
  });

  it('un superadmin que mira la cuenta como el dueño ve el Resumen: no contesta el alta del cliente', async () => {
    resolverTenantEfectivo.mockResolvedValue({ tenantId: 'tenant-1', tenantNombre: 'X', nombre: 'Soporte', rol: 'flota_admin', rolReal: 'superadmin', tenantExiste: true } as never);
    await DashboardInicio({ searchParams: SIN_PARAMS });
    expect(redirect).not.toHaveBeenCalled();
  });

  it('perfil YA completo: no redirige — la puerta solo cierra cuando falta algo', async () => {
    onboardingFiscalListo.mockReturnValue(true);
    await expect(DashboardInicio({ searchParams: SIN_PARAMS })).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('«lo confirmo con mi contador»: el Resumen SE ABRE (no rebota al onboarding) y lleva el aviso permanente', async () => {
    // W2: el candado dejaba inalcanzable el Resumen a un director que no conoce de
    // memoria sus ingresos anuales. Pospuesto ≠ declarado: el aviso sigue ahí.
    onboardingPospuesto.mockReturnValue(true);
    const r = await DashboardInicio({ searchParams: SIN_PARAMS }) as { props: { avisoFiscalPospuesto?: boolean } };
    expect(redirect).not.toHaveBeenCalled();
    expect(r.props.avisoFiscalPospuesto).toBe(true);
  });

  it('pospuesto PERO ya declarado: sin aviso (el aviso solo vive mientras el estímulo siga en $0)', async () => {
    onboardingPospuesto.mockReturnValue(true);
    onboardingFiscalListo.mockReturnValue(true);
    const r = await DashboardInicio({ searchParams: SIN_PARAMS }) as { props: { avisoFiscalPospuesto?: boolean } };
    expect(r.props.avisoFiscalPospuesto).toBe(false);
  });

  it('un bache leyendo el perfil NO encierra al dueño fuera de su panel', async () => {
    getPerfilCrudo.mockRejectedValue(new Error('supabase caído'));
    await expect(DashboardInicio({ searchParams: SIN_PARAMS })).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });

  it('el encargado no pasa por la compuerta: no es su onboarding', async () => {
    resolverTenantEfectivo.mockResolvedValue({
      tenantId: 'tenant-1', tenantNombre: 'el cliente de demo',
      nombre: 'Ana', rol: 'encargado', tenantExiste: true,
    });
    await expect(DashboardInicio({ searchParams: SIN_PARAMS })).resolves.toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
    expect(getPerfilCrudo).not.toHaveBeenCalled();
  });

  type ElV2 = { type: { name: string }; props: Record<string, unknown> };

  it('el dueño recibe el Inicio del prototipo con su rol, sin perfil y con los agentes cuyo lector falló', async () => {
    onboardingFiscalListo.mockReturnValue(true);
    const r = await DashboardInicio({ searchParams: SIN_PARAMS }) as ElV2;
    expect(r.type.name).toBe('InicioProto');
    expect(r.props).toMatchObject({ rol: 'flota_admin', perfil: null, fallidos: ['peajes'] });
    expect(leerInsightsResumen).toHaveBeenCalledWith('tenant-1', 'flota_admin', null);
  });

  it('el aviso fiscal pospuesto viaja al Resumen v2', async () => {
    onboardingPospuesto.mockReturnValue(true);
    const r = await DashboardInicio({ searchParams: SIN_PARAMS }) as ElV2;
    expect(r.props.avisoFiscalPospuesto).toBe(true);
  });

  it('la compuerta de onboarding sigue cerrando antes del Resumen v2', async () => {
    await expect(DashboardInicio({ searchParams: SIN_PARAMS })).rejects.toMatchObject({ digest: expect.stringContaining('NEXT_REDIRECT') });
  });

  it('el encargado (sin dinero) recibe el mismo Inicio: lo que ve lo decide su rol dentro de la página', async () => {
    resolverTenantEfectivo.mockResolvedValue({ tenantId: 'tenant-1', tenantNombre: 'x', nombre: 'Ana', rol: 'encargado', tenantExiste: true });
    const r = await DashboardInicio({ searchParams: SIN_PARAMS }) as ElV2;
    expect(r.type.name).toBe('InicioProto');
    expect(r.props.rol).toBe('encargado');
  });

  it('el respaldo v1 del Resumen está retirado: la página no consulta la versión de interfaz ni importa InicioContenido/InicioOperacion', async () => {
    const { readFileSync } = await import('node:fs');
    const fuente = readFileSync(new URL('./page.tsx', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    expect(fuente).not.toMatch(/version_ui|versionUi|InicioContenido|InicioOperacion/);
  });
});
