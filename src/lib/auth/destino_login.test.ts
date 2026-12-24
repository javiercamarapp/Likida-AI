import { describe, expect, it } from 'vitest';
import { destinoDeLogin } from './destino_login';

describe('destinoDeLogin', () => {
  it('conserva las rutas propias con sus parámetros', () => {
    for (const r of ['/dashboard', '/dashboard/viajes?tab=x&desglose=9', '/admin/soporte?ticket=1', '/admin/compliance?vista=seguridad', '/vendedor', '/mcp/autorizar?client_id=a']) {
      expect(destinoDeLogin(r)).toBe(r);
    }
  });

  it('rechaza lo ajeno, lo que solo se parece y lo vacío', () => {
    for (const r of [null, undefined, '', '/', '//evil.com', 'https://evil.com/dashboard', '/admin.evil.com', '/dashboardx', '/dashboard\\@evil.com', '/login', '/admin/\r\nx']) {
      expect(destinoDeLogin(r)).toBeNull();
    }
  });
});
