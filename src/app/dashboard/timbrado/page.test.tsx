import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

// ═══════════════════════════════════════════════════════════════════════════
// /dashboard/timbrado: se fusionó con Carta Porte; al contador le queda la lista de comprobantes, de solo lectura. Sus rótulos («DE PRUEBA»,
// «a medio registrar») y el null-vs-vacío de una lista caída se fijan aquí.
// ═══════════════════════════════════════════════════════════════════════════

const dobles = vi.hoisted(() => ({
  listarTimbrado: vi.fn(),
}));

let sesion: { tenantId: string; rol: string; userId: string } = { tenantId: 't-1', rol: 'contador', userId: 'u-1' };

vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async () => sesion }));
vi.mock('next/navigation', () => ({ redirect: (ruta: string) => { throw new Error(`REDIRECT:${ruta}`); }, useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/carta_porte_timbre', async (importar) => ({
  ...(await importar<typeof import('@/lib/likida/carta_porte_timbre')>()),
  listarTimbrado: dobles.listarTimbrado,
}));

import PaginaTimbrado from './page';

const SP = Promise.resolve({});
async function renderizar() { return renderToStaticMarkup(await PaginaTimbrado({ searchParams: SP })); }

beforeEach(() => {
  vi.clearAllMocks();
  sesion = { tenantId: 't-1', rol: 'contador', userId: 'u-1' };
  dobles.listarTimbrado.mockResolvedValue([]);
});

it.each(['encargado', 'vendedor'])('%s no puede ver la página: redirect antes de tocar la base', async (rol) => {
  sesion = { tenantId: 't-1', rol, userId: 'u-1' };
  await expect(PaginaTimbrado({ searchParams: SP })).rejects.toThrow('REDIRECT:/dashboard');
  expect(dobles.listarTimbrado).not.toHaveBeenCalled();
});

it('quien ve Carta Porte llega a su pestaña «Listas», con su flota y sin leer la lista', async () => {
  sesion = { tenantId: 't-1', rol: 'flota_admin', userId: 'u-1' };
  await expect(PaginaTimbrado({ searchParams: Promise.resolve({ tenant: 'abc' }) })).rejects.toThrow(/^REDIRECT:\/dashboard\/agentes\/carta-porte\?(?=.*tenant=abc)(?=.*tab=listas)/);
  expect(dobles.listarTimbrado).not.toHaveBeenCalled();
});

it('el contador, que no ve esa pantalla, conserva la lista de comprobantes sin ninguna acción de timbrar', async () => {
  expect(await renderizar()).not.toMatch(/<button|Timbrar/);
});

it('una cola caída dice "no se pudo mirar" — nunca se confunde con "nada pendiente"', async () => {
  dobles.listarTimbrado.mockRejectedValueOnce(new Error('caída'));
  const html = await renderizar();
  expect(html).toContain('No se pudo leer la cola');
  expect(html).not.toContain('Sin comprobantes todavía');
  expect(html).not.toContain('No hay viajes en la cola');
});

it('cola vacía DE VERDAD (lectura ok, cero filas) sí dice «sin comprobantes todavía»', async () => {
  const html = await renderizar();
  expect(html).toContain('Sin comprobantes todavía');
});

it('un timbre a medio registrar bloquea con su folio y manda a soporte, no invita a reintentar solo', async () => {
  dobles.listarTimbrado.mockResolvedValue([{
    viajeId: 'v-1', folio: 'V-100', origen: 'Mérida', destino: 'CDMX', xmlGeneradoEn: '2026-01-01T00:00:00Z',
    timbre: { estado: 'pendiente', uuidFiscal: 'uuid-parcial-123', modo: 'produccion', fechaTimbrado: null },
  }]);
  const html = await renderizar();
  expect(html).toContain('A MEDIO REGISTRAR');
  expect(html).toContain('uuid-parcial-123');
  expect(html).toContain('avisa a soporte');
});

it('un timbre completo de sandbox dice "DE PRUEBA (no ampara nada)" en el renglón, no sólo en el encabezado', async () => {
  dobles.listarTimbrado.mockResolvedValue([{
    viajeId: 'v-2', folio: 'V-200', origen: 'Mérida', destino: 'CDMX', xmlGeneradoEn: '2026-01-01T00:00:00Z',
    timbre: { estado: 'vigente', uuidFiscal: 'uuid-real-456', modo: 'sandbox', fechaTimbrado: '2026-01-01T00:00:00Z' },
  }]);
  const html = await renderizar();
  expect(html).toContain('DE PRUEBA (no ampara nada)');
  expect(html).toContain('uuid-real-456');
});

it('con filas: tira de cifras reales (conteos de la cola) y estado como pastilla; sin PAC no inventa nada', async () => {
  dobles.listarTimbrado.mockResolvedValue([
    { viajeId: 'v-1', folio: 'V-1', origen: null, destino: null, xmlGeneradoEn: null, timbre: null },
    { viajeId: 'v-2', folio: 'V-2', origen: 'A', destino: 'B', xmlGeneradoEn: null, timbre: { estado: 'vigente', uuidFiscal: 'u', modo: 'produccion', fechaTimbrado: null } },
    { viajeId: 'v-3', folio: 'V-3', origen: 'A', destino: 'B', xmlGeneradoEn: null, timbre: { estado: 'pendiente', uuidFiscal: null, modo: 'produccion', fechaTimbrado: null } },
  ]);
  const html = await renderizar();
  for (const e of ['Viajes en la lista', 'Sin comprobante', 'Con comprobante', 'Bloqueados']) expect(html).toContain(e);
  expect(html).toMatch(/kpi-v[^>]*>3</);
  expect(html).toMatch(/sin dato/i); // el viaje sin ruta lo dice
  expect(html).toContain('/dashboard/timbrado/v-2');
});
