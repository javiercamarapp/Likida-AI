import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({ rol: 'flota_admin', perfil: null as string | null, rutas: [] as string[] }));
vi.mock('next/navigation', () => ({ redirect: (r: string) => { throw new Error(`REDIRECT:${r}`); } }));
vi.mock('@/lib/auth/tenant-efectivo', () => ({ resolverTenantEfectivo: async (ruta: string) => { d.rutas.push(ruta); return { tenantId: 't-1', rol: d.rol, userId: 'u-1' }; } }));
vi.mock('@/lib/auth/perfil_tenant', () => ({ perfilDeTenant: async () => d.perfil }));

const PAGINAS = {
  '/dashboard/clientes': () => import('./clientes/page'), '/dashboard/convenios': () => import('./convenios/page'),
  '/dashboard/facturacion': () => import('./facturacion/page'), '/dashboard/rentabilidad': () => import('./rentabilidad/page'),
  '/dashboard/cotizaciones': () => import('./cotizaciones/page'), '/dashboard/combustible-casetas': () => import('./combustible-casetas/page'),
  '/dashboard/arranque': () => import('./arranque/page'),
} as const;
type Ruta = keyof typeof PAGINAS;
const RUTAS = Object.keys(PAGINAS) as Ruta[];
const ir = async (ruta: Ruta, sp: Record<string, string> = {}) => {
  const { default: Pagina } = await PAGINAS[ruta]();
  try { await Pagina({ searchParams: Promise.resolve(sp) }); return 'pintó'; } catch (e) { return (e as Error).message.replace('REDIRECT:', ''); }
};
beforeEach(() => { d.rol = 'flota_admin'; d.perfil = null; d.rutas = []; });

describe('pantallas retiradas de Viajes y Conexiones', () => {
  it.each(RUTAS)('%s: pasa por su propia puerta y manda a donde vive lo suyo, con la flota previsualizada', async (ruta) => {
    const destino = ruta === '/dashboard/arranque' ? '/dashboard/conexiones' : '/dashboard/viajes';
    expect(await ir(ruta, { tenant: 't-9', rol: 'flota_admin', q: 'x' })).toBe(`${destino}?tenant=t-9&rol=flota_admin`);
    expect(d.rutas).toEqual([ruta]);
  });
  it('el contador no abre Viajes: va a su inicio, no a una página en blanco', async () => {
    d.rol = 'contador';
    expect(await ir('/dashboard/facturacion')).toBe('/dashboard');
  });
  it('el jefe de tráfico no abre Conexiones: de Arranque va a su inicio', async () => {
    d.rol = 'encargado';
    expect(await ir('/dashboard/arranque')).toBe('/dashboard');
    expect(await ir('/dashboard/convenios')).toBe('/dashboard/viajes');
  });
  it('ningún destino es a su vez una pantalla retirada', async () => {
    for (const ruta of RUTAS) expect(RUTAS).not.toContain((await ir(ruta)).split('?')[0]);
  });
});
