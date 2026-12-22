import { describe, it, expect } from 'vitest';
import { resolverCiudad } from './ciudades';

describe('resolverCiudad — el texto libre del despachador', () => {
  it('resuelve el nombre limpio, con y sin acentos', () => {
    expect(resolverCiudad('Monterrey')?.nombre).toBe('Monterrey');
    expect(resolverCiudad('CULIACAN')?.nombre).toBe('Culiacán');
    expect(resolverCiudad('Mérida')?.nombre).toBe('Mérida');
  });

  it('los apodos del gremio: CDMX, GDL, MTY, SLP', () => {
    expect(resolverCiudad('CDMX')?.nombre).toBe('Ciudad de México');
    expect(resolverCiudad('México D.F.')?.nombre).toBe('Ciudad de México');
    expect(resolverCiudad('gdl')?.nombre).toBe('Guadalajara');
    expect(resolverCiudad('MTY')?.nombre).toBe('Monterrey');
    expect(resolverCiudad('S.L.P.')?.nombre).toBe('San Luis Potosí');
  });

  it('las variantes de "Cd./Ciudad" apuntan a la misma ciudad', () => {
    expect(resolverCiudad('Cd. Juárez')?.nombre).toBe('Ciudad Juárez');
    expect(resolverCiudad('Ciudad Juarez')?.nombre).toBe('Ciudad Juárez');
    expect(resolverCiudad('Cd Victoria')?.nombre).toBe('Ciudad Victoria');
  });

  it('el estado tras la coma no estorba', () => {
    expect(resolverCiudad('Guadalajara, Jal.')?.nombre).toBe('Guadalajara');
    expect(resolverCiudad('Nuevo Laredo, Tamps')?.nombre).toBe('Nuevo Laredo');
  });

  it('lo que no está en la tabla devuelve null — se dice, no se inventa', () => {
    expect(resolverCiudad('Bodega Central Norte')).toBeNull();
    expect(resolverCiudad('')).toBeNull();
    expect(resolverCiudad(null)).toBeNull();
    expect(resolverCiudad(undefined)).toBeNull();
  });
});

describe('las coordenadas de la tabla son de México', () => {
  it('las ciudades conocidas caen dentro del país', () => {
    for (const nombre of ['Tijuana', 'Cancún', 'Tapachula', 'Ciudad Juárez', 'Ciudad de México']) {
      const c = resolverCiudad(nombre);
      expect(c, nombre).not.toBeNull();
      expect(c!.lat, `${nombre} lat`).toBeGreaterThan(14);
      expect(c!.lat, `${nombre} lat`).toBeLessThan(33);
      expect(c!.lng, `${nombre} lng`).toBeGreaterThan(-118);
      expect(c!.lng, `${nombre} lng`).toBeLessThan(-86);
    }
  });

  it('la geografía relativa es la de México: oeste<este, norte>sur', () => {
    const [tij, cdmx, cun, tap] = ['Tijuana', 'Ciudad de México', 'Cancún', 'Tapachula'].map((n) => resolverCiudad(n)!);
    expect(tij.lng).toBeLessThan(cdmx.lng);
    expect(cdmx.lng).toBeLessThan(cun.lng);
    expect(tij.lat).toBeGreaterThan(cdmx.lat);
    expect(cdmx.lat).toBeGreaterThan(tap.lat);
  });
});
