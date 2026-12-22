import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

// /admin/facturas — la lista de mensualidades de Likida a sus flotas. Lo que se vigila: la base vacía dice qué falta (no «0»), una base
// caída NO se pinta como «ninguna factura», una lista recortada no suma un total parcial, y lo que la fila no tiene se dice.
const dobles = vi.hoisted(() => ({ requireSuperadmin: vi.fn(), listar: vi.fn(), porCobrar: vi.fn(), resumen: vi.fn() }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: dobles.requireSuperadmin }));
vi.mock('@/lib/saas/transferencia', async (importar) => ({ ...(await importar<typeof import('@/lib/saas/transferencia')>()), listarFacturasSaas: dobles.listar, getPorCobrarTodas: dobles.porCobrar }));
vi.mock('@/lib/admin/negocio', () => ({ getResumenNegocio: dobles.resumen }));
vi.mock('@/lib/formato', async (importar) => ({ ...(await importar<typeof import('@/lib/formato')>()), hoyMx: (d?: Date) => (d ? d.toISOString().slice(0, 10) : '2026-11-10') }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {} }) }));
vi.mock('./acciones', () => ({ accionExportarFacturas: vi.fn(), accionEmitir: vi.fn(), accionConciliar: vi.fn() }));

import FacturasPage from './page';

const FILA = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `f-${n}`, tenantId: 't', tenantNombre: `Flota ${n}`, periodoInicio: '2026-10-01', periodoFin: '2026-10-31', monto: 1160, subtotal: 1000, iva: 160, moneda: 'MXN',
  estado: 'pagada', referencia: `R${n}`, metodoCobro: 'transferencia', referenciaBanco: `MOV-${n}`, pagadaEn: '2026-11-02T15:00:00Z', conciliadaEn: null,
  cfdiUuid: 'a1b2c3d4-0000-0000-0000-000000000000', timbradaEn: null, cfdiCanceladoEn: null, cfdiXmlUrl: null, cfdiVerificacionUrl: 'https://verificacfdi.facturaelectronica.sat.gob.mx/x',
  creadaEn: '2026-10-31T00:00:00Z', ...extra,
});
const render = async (sp?: Record<string, string>) => renderToStaticMarkup(await FacturasPage({ searchParams: Promise.resolve(sp ?? {}) }));

beforeEach(() => {
  vi.clearAllMocks();
  dobles.requireSuperadmin.mockResolvedValue({ userId: 'u-1', rol: 'superadmin', tenantId: null });
  dobles.listar.mockResolvedValue({ filas: [], total: 0, truncado: false });
  dobles.porCobrar.mockResolvedValue({ facturas: [], total: 0 });
  dobles.resumen.mockResolvedValue({ flotas: [{ id: 't', nombre: 'Flota 1' }] });
});

it('con la base vacía dice qué falta y cómo se llena, con un solo título', async () => {
  const html = await render();
  expect(html).toContain('Aún no hay facturas');
  expect(html).toContain('Aparecen aquí en cuanto emitas la primera mensualidad');
  expect((html.match(/<h1/g) ?? []).length).toBe(1);
});

it('una base caída NO se pinta como «ninguna factura» ni como un cero', async () => {
  dobles.listar.mockRejectedValue(new Error('caída'));
  dobles.porCobrar.mockRejectedValue(new Error('caída'));
  const html = await render();
  expect(html).toContain('No se pudieron leer las facturas');
  expect(html).not.toContain('Aún no hay facturas');
  expect((html.match(/class="sd"/g) ?? []).length).toBe(4);
  expect(html).not.toContain('$0');
});

it('las cifras del mes separan lo facturado y lo cobrado, y una cancelada no es dinero facturado', async () => {
  dobles.listar.mockResolvedValue({ total: 4, truncado: false, filas: [
    FILA(1, { monto: 1000 }), // de octubre, cobrada en noviembre: cuenta en cobrado, no en facturado
    FILA(2, { monto: 500, periodoInicio: '2026-11-01', estado: 'pendiente', pagadaEn: null, cfdiUuid: null }),
    FILA(3, { monto: 9999, periodoInicio: '2026-11-01', estado: 'cancelada', pagadaEn: null, cfdiUuid: null }),
    FILA(4, { monto: 700, pagadaEn: '2026-10-05T15:00:00Z' }),
  ] });
  const html = await render();
  const kpi = (nombre: string) => html.slice(html.indexOf(`>${nombre}<`), html.indexOf(`>${nombre}<`) + 260);
  expect(kpi('Cobrado en el mes')).toContain('$1,000');
  expect(kpi('Facturado en el mes')).toContain('$500');
});

it('«Por cobrar» no se afirma si la base tiene más facturas de las leídas', async () => {
  const f = { id: 'f', tenantId: 't', tenantNombre: 'F', periodoInicio: '2026-10-01', periodoFin: '2026-10-31', monto: 1160, subtotal: 1000, iva: 160, moneda: 'MXN', estado: 'pendiente', referencia: 'R', cfdiUuid: null };
  dobles.porCobrar.mockResolvedValue({ facturas: [f], total: 1 });
  expect(await render()).toContain('$1,160');
  dobles.porCobrar.mockResolvedValue({ facturas: [f], total: 1200 });
  const html = await render();
  expect(html).not.toContain('$1,160');
  expect(html).toContain('no se suma un total parcial');
});

it('las pestañas: Por cobrar, Vencidas y Pagadas enseñan solo las suyas, con su conteo', async () => {
  dobles.listar.mockResolvedValue({ total: 3, truncado: false, filas: [
    FILA(1), FILA(2, { estado: 'pendiente', periodoInicio: '2026-11-01', pagadaEn: null }), FILA(3, { estado: 'pendiente', periodoInicio: '2026-12-01', pagadaEn: null }),
  ] });
  const vencidas = await render({ estado: 'vencida' });
  expect(vencidas).toContain('<b>R2</b>');
  expect(vencidas).not.toContain('<b>R3</b>');
  expect(vencidas).not.toContain('<b>R1</b>');
  const cobrar = await render({ estado: 'por_cobrar' });
  expect(cobrar).toContain('<b>R2</b>');
  expect(cobrar).toContain('<b>R3</b>');
  expect(await render({ estado: 'pagada' })).not.toContain('<b>R2</b>');
  expect(await render({ q: 'flota 3' })).not.toContain('<b>R2</b>');
});

it('marcar pagada solo se ofrece en una factura sin pagar', async () => {
  dobles.listar.mockResolvedValue({ total: 1, truncado: false, filas: [FILA(1)] });
  expect(await render()).not.toContain('Marcar pagada');
  dobles.listar.mockResolvedValue({ total: 1, truncado: false, filas: [FILA(1, { estado: 'fallida', pagadaEn: null })] });
  expect(await render()).toContain('Marcar pagada');
});

it('el detalle: una pagada sin CFDI se marca «Sin timbrar»; un CFDI enseña su UUID corto y la liga del SAT; uno cancelado lo dice', async () => {
  dobles.listar.mockResolvedValue({ total: 3, truncado: false, filas: [FILA(1), FILA(2, { cfdiCanceladoEn: '2026-11-05T00:00:00Z' }), FILA(3, { cfdiUuid: null })] });
  const uno = await render({ ver: 'f-1' });
  expect(uno).toContain('a1b2c3d4…');
  expect(uno).toContain('Verificar en el SAT');
  expect(await render({ ver: 'f-2' })).toContain('CFDI cancelado');
  expect(await render({ ver: 'f-3' })).toContain('Sin timbrar');
});

it('una factura sin desglose lo dice: no se puede timbrar', async () => {
  dobles.listar.mockResolvedValue({ total: 1, truncado: false, filas: [FILA(1, { subtotal: null, iva: null })] });
  expect(await render({ ver: 'f-1' })).toContain('sin desglose: no se puede timbrar');
});

it('con la lista recortada se dice «Se muestran N de M» y las cifras NO suman un total parcial', async () => {
  dobles.listar.mockResolvedValue({ total: 9000, truncado: true, filas: [FILA(1)] });
  const html = await render();
  expect(html).toContain('Se muestran 1 de 9,000 facturas');
  expect(html).toContain('no se suma un total parcial');
});

it('las fechas viajan a la lectura ya validadas; un rango al revés se avisa y no se lee', async () => {
  await render({ estado: 'pagada', desde: '2026-01-01', hasta: '2026-03-31' });
  expect(dobles.listar).toHaveBeenCalledWith(expect.objectContaining({ desde: '2026-01-01', hasta: '2026-03-31' }));
  dobles.listar.mockClear();
  const html = await render({ desde: '2026-12-01', hasta: '2026-01-01' });
  expect(html).toContain('El rango está al revés');
  expect(dobles.listar).not.toHaveBeenCalledWith(expect.objectContaining({ desde: '2026-12-01' }));
});

it('sin facturas con un filtro puesto, dice que no hay con ese filtro (no «aún no hay»)', async () => {
  const html = await render({ estado: 'fallida' });
  expect(html).toContain('Ninguna factura con ese filtro');
});

it('sin superadmin la página no lee nada', async () => {
  dobles.requireSuperadmin.mockRejectedValueOnce(new Error('REDIRECT:/login'));
  await expect(render()).rejects.toThrow('REDIRECT');
  expect(dobles.listar).not.toHaveBeenCalled();
});

it('la gráfica por mes separa lo facturado de lo cobrado; con la lista recortada no se dibuja', async () => {
  const filas = [FILA(1, { monto: 100, pagadaEn: '2026-11-02T15:00:00Z' }), FILA(2, { monto: 40, periodoInicio: '2026-11-01', estado: 'pendiente', pagadaEn: null })];
  dobles.listar.mockResolvedValue({ filas, total: 2, truncado: false });
  const tarjeta = (h: string) => h.split('<h3>Facturado y cobrado por mes</h3>')[1].split('</section>')[0];
  const html = tarjeta(await render());
  expect(html).toContain(': $100</title>');
  expect(html).toContain(': $40</title>');
  expect(html).toContain('Línea: cobrado');
  dobles.listar.mockResolvedValue({ filas, total: 9000, truncado: true });
  expect(tarjeta(await render())).toContain('No se pudo leer');
});
