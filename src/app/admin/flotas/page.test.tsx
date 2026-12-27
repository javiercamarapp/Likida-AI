import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({ sup: vi.fn(), resumen: vi.fn(), mrr: vi.fn(), onb: vi.fn(), tel: vi.fn(), planes: vi.fn(), sus: vi.fn(), fac: vi.fn(), techos: vi.fn(), sel: vi.fn(), mens: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }), usePathname: () => '/admin/flotas', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: d.sup }));
vi.mock('@/lib/auth/tenant-demo', () => ({ tenantDemo: () => 'tn-demo' }));
vi.mock('@/lib/auth/admin-context', async (i) => ({ ...(await i<typeof import('@/lib/auth/admin-context')>()), leerSeleccionFlota: d.sel }));
vi.mock('@/lib/admin/negocio', () => ({ getResumenNegocio: d.resumen, getMrr: d.mrr }));
vi.mock('@/lib/admin/onboarding', () => ({ getOnboardingFlotas: d.onb }));
vi.mock('@/lib/likida/contactos', () => ({ telefonosJefe: d.tel }));
vi.mock('@/lib/saas/suscripcion', () => ({ getPlanes: d.planes, listarSuscripcionesVivas: d.sus, getFacturasSaas: d.fac }));
vi.mock('@/lib/saas/transferencia', () => ({ listarFacturasSaas: d.mens, TECHO_FACTURAS_SAAS: 2000 }));
vi.mock('@/lib/admin/techo_ia', () => ({ getTechosIa: d.techos }));
vi.mock('./acciones', () => ({ entrarComoFlota: vi.fn(), salirDeFlota: vi.fn(), accionCrearFlota: vi.fn(), accionFacilidad: vi.fn() }));

import FlotasPage from './page';

const FLOTA = { id: 'tn-1', nombre: 'ACME', plan: 'pro', viajes: 5, costoIaUsd: 10, politicaPropia: true, facilidad15: undefined };
const DEMO = { ...FLOTA, id: 'tn-demo', nombre: 'Demo transportes' };
const SUS = { id: 's-1', tenantId: 'tn-1', planClave: 'pro', planNombre: 'Pro', estado: 'activa', inicio: '2026-10-01', periodoFin: null, vencida: false };
const render = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await FlotasPage({ searchParams: Promise.resolve(sp) }));
/** El valor pintado de una cifra, por su etiqueta. */
const cifra = (html: string, etiqueta: string) => html.split(`>${etiqueta}</span>`)[1]?.split('kpi-s')[0].replace(/<[^>]+>/g, '|') ?? '';

beforeEach(() => {
  vi.clearAllMocks();
  d.sup.mockResolvedValue({ userId: 'u-1' });
  d.sel.mockResolvedValue(null);
  d.resumen.mockResolvedValue({ flotas: [FLOTA, DEMO], tenants: 2, viajesProcesados: 5 });
  d.mrr.mockResolvedValue({ totalMxn: 7500, suscripcionesActivas: 1 });
  d.tel.mockResolvedValue({ 'tn-1': '5512345678' });
  d.onb.mockResolvedValue(new Map());
  d.sus.mockResolvedValue([SUS]);
  d.fac.mockResolvedValue([]);
  d.mens.mockResolvedValue({ filas: [], total: 0, truncado: false });
  d.planes.mockResolvedValue([{ clave: 'pro', nombre: 'Pro', precioMensual: 7500, precioIvaIncluido: false, limiteViajesMes: null }]);
  d.techos.mockResolvedValue({ filas: [{ tenantId: 'tn-1', nombre: 'ACME', topeUsd: 5, origen: 'plan', declaradoUsd: null, usadoHoyUsd: 1.5, pctUsado: 30 }], pisoUsd: 1, truncado: false, gastoIlegible: false });
});

it('pide superadmin en el propio render', async () => {
  d.sup.mockImplementationOnce(() => { throw new Error('REDIRECT:/login'); });
  await expect(render()).rejects.toThrow('REDIRECT:/login');
  expect(d.resumen).not.toHaveBeenCalled();
});

it('la tabla lleva plan, estado, arranque «n de m» y costo de IA, y cada fila deja entrar a la flota', async () => {
  const html = await render();
  expect(html).toContain('ACME');
  expect(html).toContain('>Pro<');
  expect(html).toMatch(/\d de 6/);
  expect(html).toContain('US$1.50 de US$5.00');
  expect(html).toContain('ver=tn-1');
  expect(html).toContain('name="flota" value="tn-1"');
  expect(html).toContain('name="flota" value="demo"');
});

it('las cuentas de demostración se ven con su etiqueta y NO cuentan en las cifras', async () => {
  d.sus.mockResolvedValue([SUS, { ...SUS, id: 's-2', tenantId: 'tn-demo' }]);
  const html = await render();
  expect(html).toContain('Demostración');
  expect(cifra(html, 'Flotas activas')).toMatch(/\|1\|/);
  expect(html).toContain('de 1 registradas');
});

it('suscripciones ilegibles: «sin dato», nunca 0 activas ni «Sin suscripción»', async () => {
  d.sus.mockRejectedValue(new Error('x'));
  const html = await render();
  expect(cifra(html, 'Flotas activas')).toContain('sin dato');
  expect(html).not.toContain('b-gris');
});

it('un teléfono ilegible deja el arranque en «sin dato», nunca «0 de 6»', async () => {
  d.tel.mockRejectedValue(new Error('caída'));
  const html = await render();
  expect(html).not.toMatch(/\d de 6/);
  expect(cifra(html, 'Con arranque incompleto')).toContain('sin dato');
});

it('un plan activo sin precio no deja un ingreso inventado', async () => {
  d.mrr.mockResolvedValue({ totalMxn: null, suscripcionesActivas: 1 });
  const html = await render();
  expect(cifra(html, 'Ingreso mensual recurrente')).toContain('sin dato');
  expect(html).toContain('Hay un plan activo sin precio declarado');
});

it('filtra por estado y por texto', async () => {
  expect(await render({ est: 'prueba' })).toContain('Ninguna flota coincide con el filtro');
  expect(await render({ q: 'acm' })).not.toContain('Demo transportes');
});

it('el detalle trae sus últimas facturas, la ficha y el panel del jefe', async () => {
  d.fac.mockResolvedValue([{ id: 'f-1', periodoInicio: '2026-01-01', periodoFin: '2026-01-31', monto: 8700, estado: 'pendiente' }]);
  const html = await render({ ver: 'tn-1' });
  expect(d.fac).toHaveBeenCalledWith('tn-1', 4);
  expect(html).toContain('/admin/flotas/tn-1');
  expect(html).toContain('/dashboard?tenant=tn-1&amp;rol=encargado');
  expect(html).toContain('Vencida');
});

it('sin elegir, la primera de la lista visible sale grande; un filtro la cambia y sin coincidencias no hay detalle', async () => {
  const html = await render();
  expect(html).toContain('<h2>ACME</h2>');
  expect(html.match(/aria-current="true"[^>]*href="[^"]*ver=[^"]*|href="[^"]*ver=[^"]*"[^>]*aria-current="true"/g)).toHaveLength(1);
  expect(await render({ q: 'demo' })).toContain('<h2>Demo transportes</h2>');
  expect(await render({ q: 'zzz' })).not.toContain('class="fl-cab"');
});

it('con menos de dos meses de datos no hay cajas de gráfica ni selector: una línea lo dice', async () => {
  const html = await render();
  expect(html).not.toContain('meses=6');
  expect(html).toContain('Aún no hay dos meses con datos.');
  expect(await render({ meses: '3' })).toContain('meses=6'); // un recorte puesto a mano se puede deshacer
});

it('la lista caída es error con reintento, no «sin flotas»; vacía dice qué falta', async () => {
  d.resumen.mockRejectedValue(new Error('x'));
  const html = await render();
  expect(html).toContain('No se pudo leer la lista de flotas');
  expect(html).not.toContain('Aún no hay flotas');
  d.resumen.mockResolvedValue({ flotas: [], tenants: 0, viajesProcesados: 0 });
  expect(await render()).toContain('Aún no hay flotas');
});

it('el alta conserva su formulario y dice si los planes no se pudieron leer', async () => {
  const html = await render({ alta: '1' });
  expect(html).toContain('name="nombre"');
  expect(html).toContain('name="emailAdmin"');
  d.planes.mockRejectedValue(new Error('x'));
  expect(await render({ alta: '1' })).toContain('No se pudieron leer los planes');
});

it('llegar sin flota elegida lo explica y conserva el destino; un error de la entrada se dice', async () => {
  const html = await render({ next: '/dashboard/viajes', error: 'flota' });
  expect(html).toContain('Elige la flota a la que quieres entrar');
  expect(html).toContain('name="next" value="/dashboard/viajes"');
  expect(html).toContain('Esa flota no existe o no se pudo comprobar.');
});

describe('gráficas por mes', () => {
  const mesAtras = (n: number) => { const x = new Date(); x.setUTCDate(15); x.setUTCMonth(x.getUTCMonth() - n); return x.toISOString(); };
  const FAC = (n: number, extra = {}) => ({ tenantId: 'tn-1', tenantNombre: 'ACME', periodoInicio: `${mesAtras(n).slice(0, 7)}-01`, periodoFin: `${mesAtras(n).slice(0, 7)}-28`, monto: 1160, subtotal: 1000, estado: 'pagada', pagadaEn: null, ...extra });
  const barras = (html: string, titulo: string) => (html.split(`<h3>${titulo}</h3>`)[1]?.split('</section>')[0].match(/<title>[^<]*<\/title>/g) ?? []).map((x) => x.replace(/<[^>]+>/g, '').split(': ')[1]);

  it('con dos meses de datos dibuja altas y mensualidades sin IVA, y las demos no cuentan', async () => {
    d.resumen.mockResolvedValue({ flotas: [{ ...FLOTA, creadaEn: mesAtras(2) }, { ...DEMO, creadaEn: mesAtras(5) }], tenants: 2 });
    d.mens.mockResolvedValue({ filas: [FAC(0), FAC(1), FAC(1, { tenantId: 'tn-demo', tenantNombre: 'Demo transportes' })], total: 3, truncado: false });
    const html = await render();
    expect(barras(html, 'Flotas nuevas por mes')).toEqual(['1', '0', '0']);
    expect(barras(html, 'Ingreso mensual recurrente')).toEqual(['$1,000', '$1,000']);
  });
  it('el selector recorta la ventana y conserva el filtro', async () => {
    d.resumen.mockResolvedValue({ flotas: [{ ...FLOTA, creadaEn: mesAtras(8) }], tenants: 1 });
    const html = await render({ meses: '3', est: 'activa' });
    expect(barras(html, 'Flotas nuevas por mes')).toHaveLength(3);
    expect(html).toContain('est=activa&amp;meses=6');
  });
  it('una lista recortada o ilegible no se dibuja como si fuera completa', async () => {
    d.mens.mockResolvedValue({ filas: [FAC(0), FAC(1)], total: 9000, truncado: true });
    expect(barras(await render(), 'Ingreso mensual recurrente')).toEqual([]);
    d.mens.mockRejectedValue(new Error('caída'));
    expect(await render()).toContain('No se pudo leer');
  });
});
