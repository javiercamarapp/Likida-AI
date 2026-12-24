import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

const h = vi.hoisted(() => ({ galletas: new Map<string, string>(), pedidos: [] as string[], despues: [] as Array<() => unknown>, cabe: true, token: null as string | null, aceptado: null as unknown }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (n: string) => (h.galletas.has(n) ? { name: n, value: h.galletas.get(n) } : undefined), has: (n: string) => h.galletas.has(n),
    set: (n: string, v: string) => h.galletas.set(n, v), delete: (n: string) => h.galletas.delete(n),
  }),
}));
vi.mock('next/navigation', () => ({ redirect: (u: string) => { throw new Error(`IR ${u}`); }, useRouter: () => ({ refresh: () => {} }) }));
vi.mock('next/server', () => ({ after: (f: () => unknown) => { h.despues.push(f); } }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: async () => h.cabe }));
vi.mock('@/lib/supabase/server', () => ({ supabaseServer: async () => { throw new Error('el portal no usa la sesión del panel'); } }));
vi.mock('@/lib/likida/portal_proveedor/servicio', () => ({
  pedirCodigo: async (c: string) => { h.pedidos.push(c); }, mandarCodigo: async () => {},
  entrarConCodigo: async () => h.token, aceptarInvitacion: async () => h.aceptado,
}));

import { aceptarInvitacionAccion, pedirCodigoAccion, verificarCodigoAccion } from './acciones';
import { ContenidoPanel } from './contenido';
import { TR_PUBLICO_ES, trPublico } from '@/lib/i18n/publico_tr';
import { COOKIE_RETO_PROVEEDOR, COOKIE_SESION_PROVEEDOR, type FacturaPortal } from '@/lib/likida/portal_proveedor/puro';

const forma = (c: Record<string, string>) => { const f = new FormData(); for (const [k, v] of Object.entries(c)) f.append(k, v); return f; };
beforeEach(() => {
  vi.stubEnv('PORTAL_PROVEEDOR_SECRET', 'llave-de-prueba-larga');
  h.galletas.clear(); h.pedidos.length = 0; h.despues.length = 0; h.cabe = true; h.token = null; h.aceptado = null;
});

describe('entrar', () => {
  it('pedir código contesta igual sin haber consultado si el correo existe: la búsqueda corre después', async () => {
    await expect(pedirCodigoAccion(null, forma({ correo: 'Uno@X.mx' }))).rejects.toThrow('IR /proveedor');
    expect(h.pedidos).toEqual([]);
    expect(h.galletas.has(COOKIE_RETO_PROVEEDOR)).toBe(true);
    await h.despues[0]();
    expect(h.pedidos).toEqual(['uno@x.mx']);
  });
  it('con el límite agotado no se pide nada', async () => {
    h.cabe = false;
    expect(await pedirCodigoAccion(null, forma({ correo: 'uno@x.mx' }))).toEqual({ error: TR_PUBLICO_ES.t('prv.limite') });
    expect(h.despues).toEqual([]);
  });
  it('sin reto o con código malo, el mismo mensaje y ninguna sesión', async () => {
    const mal = { error: TR_PUBLICO_ES.t('prv.codigo.mal') };
    expect(await verificarCodigoAccion(null, forma({ codigo: '123456' }))).toEqual(mal);
    await pedirCodigoAccion(null, forma({ correo: 'uno@x.mx' })).catch(() => {});
    expect(await verificarCodigoAccion(null, forma({ codigo: '123456' }))).toEqual(mal);
    expect(h.galletas.has(COOKIE_SESION_PROVEEDOR)).toBe(false);
    h.token = 'token-de-sesion';
    await expect(verificarCodigoAccion(null, forma({ codigo: '123456' }))).rejects.toThrow('IR /proveedor');
    expect(h.galletas.get(COOKIE_SESION_PROVEEDOR)).toMatch(/^v1\./);
    expect(h.galletas.has(COOKIE_RETO_PROVEEDOR)).toBe(false);
  });
  it('aceptar la invitación no abre sesión: solo lleva al paso del código', async () => {
    expect(await aceptarInvitacionAccion(null, forma({ token: 'x' }))).toEqual({ error: TR_PUBLICO_ES.t('prv.inv.mala.texto') });
    h.aceptado = { id: 'a', correo: 'uno@x.mx', idioma: 'en' };
    await expect(aceptarInvitacionAccion(null, forma({ token: 'x' }))).rejects.toThrow('IR /proveedor');
    expect(h.galletas.has(COOKIE_SESION_PROVEEDOR)).toBe(false);
    expect(h.galletas.get('likida_lang')).toBe('en');
  });
});

const factura = (x: Partial<FacturaPortal>): FacturaPortal => ({
  id: 'f', uuid: 'abcdef12-0000-4000-8000-000000000000', fecha: '2026-12-01', total: 1160, estado: 'recibida', recibidaEn: '2026-12-02T18:00:00Z',
  motivoRechazo: null, tieneXml: true, tienePdf: false, falta: [], ...x,
});
const pintar = (facturas: FacturaPortal[], tr = TR_PUBLICO_ES) =>
  renderToStaticMarkup(<ContenidoPanel tr={tr} facturas={facturas} hayMas={false} archivos={[]} otros={[]} />);

describe('el panel', () => {
  it('enseña estado, motivo y lo que falta, y aclara que no sabe de pagos', () => {
    const html = pintar([factura({ falta: ['xml'] }), factura({ id: 'g', estado: 'rechazada', motivoRechazo: 'Falta la orden' }), factura({ id: 'h', estado: 'rechazada' })]);
    expect(html).toContain('Motivo: Falta la orden');
    expect(html).toContain('La empresa no escribió el motivo');
    expect(html).toContain('Factura ABCDEF12: sube el XML');
    expect(html).toContain('El portal no registra pagos');
    expect(html).not.toContain('Pagada');
  });
  it('sale en inglés', async () => {
    const html = pintar([factura({ estado: 'aprobada' })], await trPublico('en'));
    expect(html).toContain('Approved');
    expect(html).not.toMatch(/Aprobada|Facturas/);
  });
});
