import { describe, expect, it } from 'vitest';
import { menuVendedor } from './menu-vendedor';

const destinos = (soporte: boolean) => {
  const m = menuVendedor({ soporte });
  return [...new Set([m.inicio, ...[...m.grupos.flatMap((g) => g.items), ...m.rail, ...m.dock, ...m.menuCuenta, ...m.buscables].map((d) => d.href)])].sort();
};

describe('el marco de /vendedor ofrece solo lo suyo', () => {
  it('el vendedor ve su tablero y su cuenta; ni una ruta de flota ni del back-office', () => {
    expect(destinos(false)).toEqual(['/cuenta', '/vendedor']);
  });
  it('el superadmin en soporte suma únicamente la salida a su back-office', () => {
    expect(destinos(true)).toEqual(['/admin/flotas', '/cuenta', '/vendedor']);
  });
});
