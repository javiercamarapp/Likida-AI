import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const dobles = vi.hoisted(() => ({ getResumenProspectos: vi.fn() }));
vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: vi.fn(async () => ({ userId: 'u1' })) }));
vi.mock('@/lib/admin/prospectos-mapa', () => ({ getResumenProspectos: dobles.getResumenProspectos }));
vi.mock('@/lib/backoffice/comisiones', () => ({ leerVendedoresBasico: vi.fn(async () => ({ estado: 'ok', dato: [] })) }));
vi.mock('@/lib/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock('./cerebro', () => ({ Cerebro: ({ resumen, sub, vista, prospecto, vendedorInicial }: { resumen: { total: number } | null; sub: string; vista: string; prospecto: string | null; vendedorInicial: string | null }) => <div data-vista={vista} data-p={prospecto ?? ''} data-vendedor={vendedorInicial ?? ''} data-total={resumen?.total ?? 'sin-lectura'}>{sub}</div> }));

vi.mock('./acciones-pantalla', () => ({ accionesSeguimiento: () => ({}) }));
vi.mock('../vendedores/acciones', () => ({ accionCrearProspecto: vi.fn() }));

import PaginaMapaProspectos from './page';

beforeEach(() => { dobles.getResumenProspectos.mockReset(); });

it('lectura fallida: el aviso dice que está vacío POR la avería (no «sin prospectos»)', async () => {
  dobles.getResumenProspectos.mockImplementation(async () => { throw new Error('base caída'); });
  const h = renderToStaticMarkup(await PaginaMapaProspectos());
  expect(h).toContain('La cartera no se pudo leer');
  expect(h).toContain('no porque no haya prospectos');
  expect(h).toContain('role="alert"');
});

it('lectura sana: sin aviso', async () => {
  dobles.getResumenProspectos.mockResolvedValue({ generadoEn: 'x', total: 0, porEtapa: {}, conTelefono: 0, conDecisor: 0, sinPlaza: 0, porEntidad: {} });
  expect(renderToStaticMarkup(await PaginaMapaProspectos())).not.toContain('La cartera no se pudo leer');
});

it('(punto 4) el HTML lleva el RESUMEN, no la cartera: ninguna fila viaja en la página', async () => {
  dobles.getResumenProspectos.mockResolvedValue({ generadoEn: 'x', total: 33_148, porEtapa: { nuevo: 33_148 }, conTelefono: 1, conDecisor: 1, sinPlaza: 0, porEntidad: {} });
  const h = renderToStaticMarkup(await PaginaMapaProspectos());
  expect(h).toContain('data-total="33148"');
  expect(h.length).toBeLessThan(20_000);
});

it('la frase de la página lleva la cifra real de la cartera (estados con prospectos, teléfono y decisor)', async () => {
  dobles.getResumenProspectos.mockResolvedValue({
    generadoEn: 'x', total: 1_250, porEtapa: { nuevo: 1_250 }, conTelefono: 900, conDecisor: 120, sinPlaza: 0,
    porEntidad: { Jalisco: { n: 1_000 }, Yucatán: { n: 250 }, Colima: { n: 0 } },
  });
  const h = renderToStaticMarkup(await PaginaMapaProspectos());
  expect(h).toContain('1,250 prospectos en 2 estados; 900 con teléfono y 120 con decisor identificado.');
});

it('la dirección es una: sin ?vista= (los enlaces ya enviados) abre el Cerebro; con ?vista=mapa, el Mapa con su prospecto y su vendedor', async () => {
  dobles.getResumenProspectos.mockResolvedValue({ generadoEn: 'x', total: 0, porEtapa: {}, conTelefono: 0, conDecisor: 0, sinPlaza: 0, porEntidad: {} });
  const con = async (sp: Record<string, string>) => renderToStaticMarkup(await PaginaMapaProspectos({ searchParams: Promise.resolve(sp) }));
  expect(await con({})).toContain('data-vista="cerebro"');
  expect(await con({ vista: 'otra' })).toContain('data-vista="cerebro"');
  const mapa = await con({ vista: 'mapa', p: 'p1', vendedor: 'v1' });
  expect(mapa).toContain('data-vista="mapa" data-p="p1" data-vendedor="v1"');
});
