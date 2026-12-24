import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ sesion: { estado: 'ok', acceso: { id: 'acc', tenantId: 't-1', rfc: 'AAA010101AAA' }, tokenHash: 'x' } as unknown, cabe: true, subidas: [] as unknown[][] }));
vi.mock('@/lib/ratelimit', async (o) => ({ ...(await o<typeof import('@/lib/ratelimit')>()), rateLimit: async () => h.cabe }));
vi.mock('@/lib/likida/portal_proveedor/sesion', () => ({ sesionProveedor: async () => h.sesion }));
vi.mock('@/lib/likida/facturacion/flota_fiscal', () => ({ getFiscalDeFlota: async () => ({ flota: { rfc: 'BBB010101BBB' } }) }));
vi.mock('@/lib/likida/portal_proveedor/subida', () => ({
  subirDelProveedor: async (...a: unknown[]) => { h.subidas.push(a); return [{ nombre: 'f.xml', resultado: 'recibida' }]; },
}));
import { POST } from './route';

function peticion(opciones: { campos?: Record<string, string>; origen?: string; archivos?: number; largo?: string } = {}) {
  const fd = new FormData();
  for (let i = 0; i < (opciones.archivos ?? 1); i++) fd.append('archivo', new File(['<a/>'], '../../f.xml'));
  for (const [k, v] of Object.entries(opciones.campos ?? {})) fd.append(k, v);
  return new Request('https://likida.test/api/proveedor/subir', {
    method: 'POST', body: fd,
    headers: { 'sec-fetch-site': opciones.origen ?? 'same-origin', ...(opciones.largo ? { 'content-length': opciones.largo } : {}) },
  });
}
beforeEach(() => {
  h.sesion = { estado: 'ok', acceso: { id: 'acc', tenantId: 't-1', rfc: 'AAA010101AAA' }, tokenHash: 'x' };
  h.cabe = true; h.subidas.length = 0;
});

describe('POST /api/proveedor/subir', () => {
  it('sube con el alcance de la sesión e ignora la flota y el RFC del formulario', async () => {
    const res = await POST(peticion({ campos: { tenantId: 't-2', rfc: 'CCC010101CCC', acceso: 'otro' } }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(h.subidas[0][0]).toMatchObject({ id: 'acc', tenantId: 't-1', rfc: 'AAA010101AAA' });
    expect(h.subidas[0][1]).toMatchObject([{ nombre: 'f.xml' }]);
  });
  it.each([
    ['otro origen', () => peticion({ origen: 'cross-site' }), 403],
    ['tamaño declarado', () => peticion({ largo: '9000000' }), 413],
    ['demasiados archivos', () => peticion({ archivos: 6 }), 413],
    ['sin archivos', () => peticion({ archivos: 0, campos: { a: 'b' } }), 400],
  ])('%s: no llega a la ingesta', async (_n, req, estado) => {
    expect((await POST(req())).status).toBe(estado);
    expect(h.subidas).toEqual([]);
  });
  it('sin sesión 401, base caída 503 y límite 429, sin leer el cuerpo', async () => {
    for (const [estado, esperado] of [['sin_sesion', 401], ['no_disponible', 503]] as const) {
      h.sesion = { estado };
      const req = peticion();
      expect((await POST(req)).status).toBe(esperado);
      expect(req.bodyUsed).toBe(false);
    }
    h.cabe = false;
    const req = peticion();
    expect((await POST(req)).status).toBe(429);
    expect(req.bodyUsed).toBe(false);
  });
});
