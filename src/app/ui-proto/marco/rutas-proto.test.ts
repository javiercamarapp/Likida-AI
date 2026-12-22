import { describe, expect, it } from 'vitest';
import { esRutaProto } from './rutas-proto';

describe('esRutaProto', () => {
  const rutas = ['/dashboard', '/dashboard/*', '/admin/flotas/*'];
  it('empata la ruta exacta, con o sin diagonal final', () => {
    expect(esRutaProto('/dashboard/', rutas)).toBe(true);
    expect(esRutaProto('/admin/flotas', rutas)).toBe(false);
  });
  it('`*` empata un identificador y nunca el nombre de otra pantalla', () => {
    expect(esRutaProto('/dashboard/11111111-1111-4111-8111-111111111111', rutas)).toBe(true);
    expect(esRutaProto('/dashboard/viajes', rutas)).toBe(false);
    expect(esRutaProto('/admin/flotas/9f62/extra', rutas)).toBe(false);
  });
  it('`+` empata una palabra cualquiera en ese lugar (el id de un agente), sin tragarse otro segmento', () => {
    const conMas = ['/admin/agentes/+/insumos'];
    expect(esRutaProto('/admin/agentes/control_costos/insumos', conMas)).toBe(true);
    expect(esRutaProto('/admin/agentes/insumos', conMas)).toBe(false);
    expect(esRutaProto('/admin/agentes/a/b/insumos', conMas)).toBe(false);
  });
});
