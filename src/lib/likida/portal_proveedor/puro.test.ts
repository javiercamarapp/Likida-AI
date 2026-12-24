import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  aFacturaPortal, firmarCookie, hashDeCodigo, hashDeInvitacion, leerCookie, normalizarCorreo, normalizarRfcProveedor, nuevaInvitacion, nuevoCodigo,
  portalProveedorConfigurado, type FilaFacturaPortal,
} from './puro';

beforeEach(() => vi.stubEnv('PORTAL_PROVEEDOR_SECRET', 'llave-de-prueba-larga'));
afterEach(() => vi.unstubAllEnvs());

const fila = (x: Partial<FilaFacturaPortal> = {}): FilaFacturaPortal => ({
  id: 'f1', cfdi_uuid: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1', fecha: '2026-12-01', total: '1160.00', estado: 'pendiente', created_at: '2026-12-02T10:00:00Z',
  requiere_revision: false, fuente_datos: 'xml', ocr_confianza: null, pdf_ruta: null, receptor_es_flota: true, motivo_rechazo_proveedor: null, xml_conflicto: null, ...x,
});

describe('identidad del proveedor', () => {
  it('normaliza el RFC y rechaza genéricos y formas inválidas', () => {
    expect(normalizarRfcProveedor(' aaa-010101 aaa ')).toBe('AAA010101AAA');
    for (const malo of ['XAXX010101000', 'XEXX010101000', 'AAA', null, 7]) expect(normalizarRfcProveedor(malo)).toBeNull();
  });
  it('normaliza el correo y no deja pasar varios ni saltos', () => {
    expect(normalizarCorreo(' Ventas@Taller.MX ')).toBe('ventas@taller.mx');
    for (const malo of ['a@b', 'a@b.mx,c@d.mx', 'a@b.mx\nbcc:c@d.mx', '', null]) expect(normalizarCorreo(malo)).toBeNull();
  });
});

describe('enlace, código y cookies', () => {
  it('la invitación se busca por su hash y la basura no llega a la base', () => {
    const i = nuevaInvitacion();
    expect(hashDeInvitacion(i.enClaro)).toBe(i.hash);
    expect(i.hash).not.toContain(i.enClaro);
    for (const malo of ['', 'prv_corto', `${i.enClaro}x`, "prv_' or 1=1", null]) expect(hashDeInvitacion(malo)).toBeNull();
  });
  it('el código son seis dígitos y su hash depende del correo y de la llave', () => {
    expect(nuevoCodigo()).toMatch(/^\d{6}$/);
    const h = hashDeCodigo('a@x.mx', '123456');
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashDeCodigo('b@x.mx', '123456')).not.toBe(h);
    vi.stubEnv('PORTAL_PROVEEDOR_SECRET', 'otra-llave-distinta');
    expect(hashDeCodigo('a@x.mx', '123456')).not.toBe(h);
  });
  it('la cookie vuelve a su valor; alterada, vencida o de otro uso, no vale', () => {
    const ahora = 1_800_000_000_000;
    const c = firmarCookie('reto', 'a.b@x.mx', 60, ahora)!;
    expect(leerCookie('reto', c, ahora)).toBe('a.b@x.mx');
    expect(leerCookie('sesion', c, ahora)).toBeNull();
    expect(leerCookie('reto', c, ahora + 60_000)).toBeNull();
    const partes = c.split('.');
    expect(leerCookie('reto', [partes[0], firmarCookie('reto', 'otro@x.mx', 60, ahora)!.split('.')[1], partes[2], partes[3]].join('.'), ahora)).toBeNull();
    // Solo caracteres que una cookie no recodifica: con un «%» la redirección de una acción la entrega alterada.
    expect(firmarCookie('reto', 'ñandú+a@x.mx', 60, ahora)).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(leerCookie('reto', firmarCookie('reto', 'ñandú+a@x.mx', 60, ahora)!, ahora)).toBe('ñandú+a@x.mx');
    expect(leerCookie('reto', `${c}a`, ahora)).toBeNull();
    expect(leerCookie('reto', undefined, ahora)).toBeNull();
  });
  it('sin llave en el servidor no se emite ni se acepta nada', () => {
    const c = firmarCookie('sesion', 'tok', 60)!;
    for (const v of ['PORTAL_PROVEEDOR_SECRET', 'CORREO_ENLACE_SECRET', 'SUPABASE_AUTH_HOOK_SECRET', 'CRON_SECRET']) vi.stubEnv(v, '');
    expect(portalProveedorConfigurado()).toBe(false);
    expect(firmarCookie('sesion', 'tok', 60)).toBeNull();
    expect(leerCookie('sesion', c)).toBeNull();
    expect(hashDeCodigo('a@x.mx', '123456')).toBeNull();
  });
});

describe('lo que el proveedor ve de su factura', () => {
  it('traduce los estados y nunca dice «pagada»', () => {
    expect(aFacturaPortal(fila()).estado).toBe('recibida');
    expect(aFacturaPortal(fila({ requiere_revision: true })).estado).toBe('en_revision');
    expect(aFacturaPortal(fila({ estado: 'aprobada', requiere_revision: true })).estado).toBe('aprobada');
    expect(aFacturaPortal(fila({ estado: 'rechazada' })).estado).toBe('rechazada');
  });
  it('con dos XML por decidir está en revisión, también si ya se había aprobado', () => {
    for (const estado of ['pendiente', 'aprobada']) {
      const f = aFacturaPortal(fila({ estado, xml_conflicto: 'NOTA INTERNA' }));
      expect(f.estado).toBe('en_revision');
      expect(JSON.stringify(f)).not.toContain('NOTA INTERNA');
    }
    expect(aFacturaPortal(fila({ estado: 'rechazada', xml_conflicto: 'x' })).estado).toBe('rechazada');
  });
  it('el motivo solo acompaña a una rechazada', () => {
    expect(aFacturaPortal(fila({ estado: 'rechazada', motivo_rechazo_proveedor: ' Falta la orden ' })).motivoRechazo).toBe('Falta la orden');
    expect(aFacturaPortal(fila({ motivo_rechazo_proveedor: 'x' })).motivoRechazo).toBeNull();
  });
  it('dice qué falta solo mientras la factura sigue abierta', () => {
    expect(aFacturaPortal(fila()).falta).toEqual([]);
    expect(aFacturaPortal(fila({ fuente_datos: 'pdf_texto', receptor_es_flota: false })).falta).toEqual(['xml', 'receptor']);
    expect(aFacturaPortal(fila({ fuente_datos: null, ocr_confianza: 0.7 })).falta).toEqual(['xml']);
    expect(aFacturaPortal(fila({ fuente_datos: 'pdf_texto', estado: 'aprobada' })).falta).toEqual([]);
  });
});
