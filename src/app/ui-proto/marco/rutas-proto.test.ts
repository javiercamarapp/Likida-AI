import { describe, expect, it } from 'vitest';
import { esRutaProto } from './rutas-proto';

describe('esRutaProto', () => {
  const rutas = ['/dashboard', '/dashboard/*', '/admin/flotas/*'];
  it('empata la ruta exacta, con o sin diagonal final', () => {
    expect(esRutaProto('/dashboard/', rutas)).toBe(true);
    expect(esRutaProto('/admin/flotas', rutas)).toBe(false);
  });
  it('`*` empata un identificador y nunca el nombre de otra pantalla', () => {
    expect(esRutaProto('/dashboard/9f62ddca-53bd-4f00-9da5-452ad9cb4bf6', rutas)).toBe(true);
    expect(esRutaProto('/dashboard/viajes', rutas)).toBe(false);
    expect(esRutaProto('/admin/flotas/9f62/extra', rutas)).toBe(false);
  });
});
