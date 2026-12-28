import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// /admin/corridas — CERO cobertura de la PÁGINA (corridasFiltradas ya tiene
// prueba propia). Tiene su PROPIA llamada a requireSuperadmin() —redundante
// con el layout, a propósito, mismo patrón que otras páginas de /admin—, sin
// server actions (filtros por GET). Se vigila: fallo de lectura ≠ "no
// existen"; vacío-por-filtro ≠ vacío-real; costoUsd null (no midió) ≠ $0.00
// (gastó cero); "tareas" ambos-o-ninguno; el error de una corrida se pinta
// en la lista, no sólo en su traza.
// ═══════════════════════════════════════════════════════════════════════════

const dobles = vi.hoisted(() => ({
  requireSuperadmin: vi.fn(),
  corridasFiltradas: vi.fn(),
  getCalidadCorridas: vi.fn(),
}));

vi.mock('@/lib/auth/guard', () => ({ requireSuperadmin: dobles.requireSuperadmin }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }), usePathname: () => '/admin/corridas', useSearchParams: () => new URLSearchParams() }));
vi.mock('@/lib/admin/agentes-parados', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/agentes-parados')>()), getAgentesParados: vi.fn(async () => ({ parados: [], habilitados: 3, umbralHoras: 72, latidoDelRunner: null })) }));
vi.mock('@/lib/admin/cola-aprobacion', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/cola-aprobacion')>()), leerResumenBandeja: vi.fn(async () => null) }));
vi.mock('@/lib/admin/bitacora', async (importar) => ({ ...(await importar<typeof import('@/lib/admin/bitacora')>()), opcionesBitacora: vi.fn(async () => ({ flotas: [{ id: 't-1', nombre: 'Transportes Uno' }], personas: [] })) }));
vi.mock('@/lib/admin/calidad', () => ({ getCalidadCorridas: dobles.getCalidadCorridas }));
vi.mock('@/lib/admin/corridas-cruzadas', async (importar) => ({
  ...(await importar<typeof import('@/lib/admin/corridas-cruzadas')>()),
  corridasFiltradas: dobles.corridasFiltradas,
}));

import IndiceCorridas from './page';

async function renderizar(sp: Record<string, string> = {}) {
  return renderToStaticMarkup(await IndiceCorridas({ searchParams: Promise.resolve(sp) }));
}
const CORRIDA_OK = {
  id: 'c-1', agente: 'cobranza', tenantNombre: 'Transportes Uno', estado: 'ok',
  inicio: '2026-01-01T00:00:00Z', duracionMs: 5000, tareasHechas: 3, tareasTotal: 3,
  costoUsd: 0.0042, error: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  dobles.requireSuperadmin.mockResolvedValue({ nombre: 'Javier', avatarUrl: null });
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [], pagina: 1, paginas: 1, total: 0 });
  dobles.getCalidadCorridas.mockResolvedValue({ total: 7, ok: 4, parcial: 1, fallo: 2, porAgente: [] });
});

it('exige superadmin ANTES de leer corridas — puerta propia, redundante con el layout', async () => {
  await renderizar();
  expect(dobles.requireSuperadmin).toHaveBeenCalled();
});

it('sin filtro, cero corridas dice "aún no hay corridas" — vacío REAL', async () => {
  const html = await renderizar();
  expect(html).toContain('Aún no hay corridas');
});

it('con filtro, cero corridas dice "ninguna coincide" — distinto del vacío real', async () => {
  const html = await renderizar({ agente: 'cobranza' });
  expect(dobles.corridasFiltradas).toHaveBeenCalledWith({ agente: 'cobranza', estado: undefined, tenantId: undefined, pagina: 1 });
  expect(html).toContain('Ninguna corrida coincide con el filtro');
});

it('una lectura caída dice "la consulta falló", nunca "no existen"', async () => {
  dobles.corridasFiltradas.mockRejectedValueOnce(new Error('la base no contestó'));
  const html = await renderizar();
  expect(html).toContain('No se pudieron leer las corridas');
  expect(html).toContain('no es que no existan');
});

it('costoUsd NULL se pinta "—" con su porqué, nunca como $0.00 (no midió ≠ gastó cero)', async () => {
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [{ ...CORRIDA_OK, costoUsd: null }], pagina: 1, paginas: 1, total: 1 });
  const html = await renderizar();
  expect(html).toContain('no midió su gasto');
  expect(html).not.toContain('$0.00');
});

it('tareasHechas/tareasTotal es ambos-o-ninguno: si uno falta, se pinta "—" completo', async () => {
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [{ ...CORRIDA_OK, tareasHechas: 3, tareasTotal: null }], pagina: 1, paginas: 1, total: 1 });
  const html = await renderizar();
  expect(html).not.toContain('3 de');
});

it('el error de una corrida se pinta en la LISTA, no sólo en su traza', async () => {
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [{ ...CORRIDA_OK, estado: 'fallo', error: 'timeout al llamar al PAC' }], pagina: 1, paginas: 1, total: 1 });
  const html = await renderizar();
  expect(html).toContain('timeout al llamar al PAC');
});

it('la página pedida (?p=) viaja al filtro; una página inválida cae a 1', async () => {
  await renderizar({ p: '4' });
  expect(dobles.corridasFiltradas).toHaveBeenCalledWith(expect.objectContaining({ pagina: 4 }));

  await renderizar({ p: 'nan' });
  expect(dobles.corridasFiltradas).toHaveBeenLastCalledWith(expect.objectContaining({ pagina: 1 }));
});

it('F7: el total real y la siguiente página conservan los filtros', async () => {
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [CORRIDA_OK], pagina: 1, paginas: 3, total: 120 });
  const html = await renderizar({ estado: 'fallo' });
  expect(html).toContain('de 120');
  expect(html).toContain('estado=fallo&amp;p=2');
});

it('F7: no imprime ids de corrida ni nombres internos de columnas', async () => {
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [CORRIDA_OK], pagina: 1, paginas: 1, total: 1 });
  const html = await renderizar();
  expect(html).not.toMatch(/costo_usd|agente_corrida|\bNULL\b/);
});

it('la frase de apoyo dice las corridas y los fallos de HOY, contados desde el inicio del día en México', async () => {
  const html = await renderizar();
  expect(html).toContain('Corridas de hoy: 7; terminaron en fallo: 2.');
  expect(dobles.getCalidadCorridas.mock.calls[0][0]).toMatch(/T00:00:00-06:00$/);
  expect(html).not.toContain('en esta página');
});

it('si lo de hoy no se pudo leer, la frase cae a la genérica y las cifras lo dicen, sin ceros', async () => {
  dobles.getCalidadCorridas.mockRejectedValue(new Error('caída'));
  const html = await renderizar();
  expect(html).not.toContain('Corridas de hoy:');
  expect((html.match(/sin dato/g) ?? []).length).toBeGreaterThanOrEqual(3);
});

it('ya no pinta el mapa de calor de la página', async () => {
  dobles.corridasFiltradas.mockResolvedValue({ corridas: [CORRIDA_OK], pagina: 1, paginas: 1, total: 1 });
  expect(await renderizar()).not.toContain('rv-calor');
});

it('la portada enseña la última corrida con fallo y su motivo antes de la lista; con filtro o en otra página, no', async () => {
  const fallida = { ...CORRIDA_OK, id: 'c-9', estado: 'fallo', error: 'el PAC no contestó' };
  dobles.corridasFiltradas.mockImplementation(async (f: { estado?: string }) => (
    f.estado === 'fallo' ? { corridas: [fallida], pagina: 1, paginas: 1, total: 1 } : { corridas: [CORRIDA_OK], pagina: 1, paginas: 1, total: 1 }));
  const html = await renderizar();
  expect(html).toContain('Últimas corridas con fallo');
  expect(html.indexOf('el PAC no contestó')).toBeLessThan(html.indexOf('<table'));
  expect(await renderizar({ agente: 'cobranza' })).not.toContain('Últimas corridas con fallo');
  expect(await renderizar({ p: '2' })).not.toContain('Últimas corridas con fallo');
});
