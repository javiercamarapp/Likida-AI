import { describe, it, expect } from 'vitest';
import { areaDeRuta, AREA_PIE, AREA_RESUMEN } from './area-de-ruta';
import { menuPorPerfil } from './menu-por-perfil';

// La etiqueta de área sobre el título sale del MISMO menú que pinta el sidebar para ese rol y perfil: nunca diverge.
describe('areaDeRuta', () => {
  const dueno = menuPorPerfil('flota_admin');
  const cinco = menuPorPerfil('flota_admin', 'cinco_agentes');

  it('el Resumen es «Resumen» y el pie es «Cuenta»', () => {
    expect(areaDeRuta('/dashboard', dueno)).toBe(AREA_RESUMEN);
    expect(areaDeRuta('/dashboard/notificaciones', dueno)).toBe(AREA_PIE);
  });

  it('una pantalla toma el título del grupo del menú que la contiene, y una subpágina o pestaña el de su ENTRADA', () => {
    const casos: Array<[string, string]> = [
      ['/dashboard/viajes', 'Operación'], ['/dashboard/agentes/liquidacion', 'Operación'], ['/dashboard/agentes/liquidacion/formato', 'Operación'],
      ['/dashboard/carta-porte/documentos/abc', 'Operación'], ['/dashboard/huerfanos', 'Operación'], ['/dashboard/politicas', 'Operación'],
      ['/dashboard/agentes/vigia/avisos', 'Agentes'], ['/dashboard/asistencia', 'Agentes'], ['/dashboard/conexiones', 'Cuenta'],
    ];
    for (const [ruta, area] of casos) expect(areaDeRuta(ruta, dueno), ruta).toBe(area);
    expect(areaDeRuta('/dashboard/conexiones', cinco)).toBe('Cuenta');
    // Las retiradas del menú (Normas, Llaves de API) no tienen área de menú: la pantalla pasa la suya.
    expect(areaDeRuta('/dashboard/conocimiento', dueno)).toBeNull();
    expect(areaDeRuta('/dashboard/llaves-api', dueno)).toBeNull();
  });

  it('una ruta que no está en el menú del rol no inventa área (la pantalla pasa la suya)', () => {
    expect(areaDeRuta('/dashboard/ruta-que-no-existe', dueno)).toBeNull();
  });
});
