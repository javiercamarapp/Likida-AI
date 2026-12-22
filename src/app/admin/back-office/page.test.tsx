import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const dobles = vi.hoisted(() => ({
  fuera: null as null | { ok: false; motivo: 'cifras_fuera_del_cierre'; fuera: string[] },
  requireSuperadmin: vi.fn(), leerVistaCierre: vi.fn(), cobradoDelMesAnterior: vi.fn(), leerUpdateInversionistas: vi.fn(),
}));

vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: dobles.requireSuperadmin }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: vi.fn() }));
vi.mock('@/lib/saas/transferencia', () => ({ listarFacturasSaas: vi.fn(), TECHO_FACTURAS_SAAS: 2000 }));
vi.mock('@/lib/admin/negocio', () => ({ costoIaVentana: vi.fn() }));
vi.mock('@/lib/admin/acciones_riesgo', () => ({ pasoExtraSuperadmin: vi.fn(), anotarAccionAdmin: vi.fn(), AVISO_SIN_BITACORA: ' (sin bitácora)' }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/backoffice/cierre', async (importar) => ({
  ...(await importar<typeof import('@/lib/backoffice/cierre')>()),
  leerVistaCierre: dobles.leerVistaCierre,
  cobradoDelMesAnterior: dobles.cobradoDelMesAnterior,
}));
vi.mock('@/lib/backoffice/reporte', async (importar) => { const real = await importar<typeof import('@/lib/backoffice/reporte')>(); return ({
  ...real,
  leerUpdateInversionistas: dobles.leerUpdateInversionistas,
  armarUpdateInversionistas: (...a: Parameters<typeof import('@/lib/backoffice/reporte')['armarUpdateInversionistas']>) => dobles.fuera ?? real.armarUpdateInversionistas(...a),
}); });
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }), usePathname: () => '/admin/back-office', useSearchParams: () => new URLSearchParams() }));
vi.mock('next/link', () => ({ default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a> }));

import BackOfficePage from './page';
import { armarCierre, comprobaciones, type CierreGuardado, type FacturaInsumo, type InsumosCierre, type VistaCierre } from '@/lib/backoffice/cierre';
import { NO_DISPONIBLE, OK } from '@/lib/backoffice/lectura';

const P = '2024-03-01';
const fac: FacturaInsumo = {
  id: 'f1', tenantId: 't1', tenantNombre: 'Flota Uno', estado: 'pagada', periodoInicio: P, totalCent: 116000, subtotalCent: 100000, ivaCent: 16000,
  creadaEn: '2024-03-01T12:00:00Z', pagadaEn: '2024-03-15T16:00:00Z', conciliadaEn: '2024-03-15T16:00:00Z', referenciaBanco: 'SPEI 1',
};
const insumos = (o: Partial<InsumosCierre> = {}): InsumosCierre => ({
  periodo: P, facturas: OK([fac]), facturasTruncadas: false, cobradoSql: OK(116000), costoIa: OK({ totalUsd: 0, porTenantUsd: [] }), tipoCambio: 17,
  gastos: OK([]), comisiones: OK({ periodo: P, devengadoCent: 0, clawbackCent: 0, pagadoCent: 0 }), movimientos: NO_DISPONIBLE, ...o,
});
const guardado = (o: Partial<CierreGuardado> = {}): CierreGuardado => ({
  periodo: P, estado: 'abierto', netoCent: 100000, tipoCambio: 17, snapshot: null, cerradoPor: null, cerradoEn: null, actualizadoEn: '2024-04-02T12:00:00Z', ...o,
});
const vista = (i: InsumosCierre = insumos(), o: Partial<VistaCierre> = {}): VistaCierre => {
  const cierre = armarCierre(i, P);
  return { periodo: P, guardado: OK(guardado()), origen: 'en_vivo', cierre, comprobaciones: comprobaciones(cierre, i, { netoCent: 100000 }), ...o };
};
const html = async (v: VistaCierre) => {
  dobles.leerVistaCierre.mockResolvedValue(v);
  return renderToStaticMarkup(await BackOfficePage({ searchParams: Promise.resolve({ mes: P }) }));
};

beforeEach(() => {
  dobles.fuera = null;
  dobles.requireSuperadmin.mockReset().mockResolvedValue({ userId: 'u1', rol: 'superadmin' });
  dobles.leerVistaCierre.mockReset();
  dobles.cobradoDelMesAnterior.mockReset().mockResolvedValue(null);
  dobles.leerUpdateInversionistas.mockReset().mockResolvedValue(OK(null));
});

describe('Reportes · Actualización a inversionistas', () => {
  it('la puerta va en el render: sin superadmin no se lee nada', async () => {
    dobles.requireSuperadmin.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(BackOfficePage()).rejects.toThrow('NEXT_REDIRECT');
    expect(dobles.leerVistaCierre).not.toHaveBeenCalled();
  });

  it('el update a inversionistas se muestra con el orden fijo, se descarga y nunca se envía', async () => {
    const h = await html(vista());
    expect(h).toContain('Actualización a inversionistas');
    const titulos = [...h.matchAll(/<h4>([^<]+)<\/h4>/g)].map((m) => m[1]);
    expect(titulos).toEqual(['Resumen', 'Métricas', 'Construido', 'Aprendido', 'Lo que sigue', 'Peticiones', 'Gracias']);
    // Lo visible es un documento; el Markdown crudo vive solo en la descarga.
    expect(h).toMatch(/<article class="bo-doc"[\s\S]*<li>Costo de IA: /);
    expect(h.replace(/href="[^"]*"/g, '')).not.toMatch(/##|TL;DR|COGS|clawback|ASKS/);
    expect(h).toContain('download="update-2024-03.md"');
    expect(h).toContain('nunca se envía desde aquí');
    expect(h).toContain('Guardar borrador');
  });

  it('sin borrador del cierre guardado no ofrece guardar el update', async () => {
    const h = await html(vista(insumos(), { guardado: OK(null) }));
    expect(h).toContain('Para guardarlo, genera primero el borrador del cierre');
    expect(h).not.toContain('Guardar borrador');
  });

  it('con una cifra fuera del cierre no se ofrece el texto ni la descarga (nunca un hueco relleno)', async () => {
    dobles.fuera = { ok: false, motivo: 'cifras_fuera_del_cierre', fuera: ['$999'] };
    const h = await html(vista());
    expect(h).toContain('$999');
    expect(h).not.toContain('download="update-');
    expect(h).not.toContain('Guardar borrador');
    expect(h).toContain('/admin/back-office/cierre?mes=2024-03-01');
  });
});
