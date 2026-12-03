import { describe, it, expect } from 'vitest';
import { MARCADOR_DECISOR, nombreDePila, notasSinPersona, lineaDecisor, reponerDecisor } from './seudonimo';

// AUDITORÍA 18 (C2): el nombre del decisor de un prospecto no viaja al modelo.
describe('nombreDePila', () => {
  it('quita el título y se queda con el primer nombre', () => {
    expect(nombreDePila('Ing. Ramón Treviño')).toBe('Ramón');
    expect(nombreDePila('C.P. María de la Luz Garza')).toBe('María');
    expect(nombreDePila('  Lic Juan Pérez ')).toBe('Juan');
    expect(nombreDePila('Ing.')).toBe('');
  });
});

describe('lineaDecisor', () => {
  it('nunca lleva el nombre; lleva el marcador', () => {
    const l = lineaDecisor('Ing. Ramón Treviño');
    expect(l).not.toContain('Ramón');
    expect(l).not.toContain('Treviño');
    expect(l).toContain(MARCADOR_DECISOR);
  });
  it('sin contacto, pide que no se invente ninguno', () => {
    expect(lineaDecisor(null)).toMatch(/no identificado/);
  });
});

describe('notasSinPersona', () => {
  it('quita correos, teléfonos y el nombre del contacto (completo y de pila)', () => {
    const n = 'Hablé con Ramón Treviño (ramon.trevino@fletes.mx, 81 1234 5678). Ramón dice que liquidan a mano.';
    const r = notasSinPersona(n, 'Ing. Ramón Treviño')!;
    expect(r).not.toContain('ramon.trevino@');
    expect(r).not.toContain('1234 5678');
    expect(r).not.toContain('Ramón');
    expect(r).not.toContain('Treviño');
    expect(r).toContain(MARCADOR_DECISOR);
    expect(r).toContain('liquidan a mano');
  });
  it('respeta palabras que contienen el nombre (Ramona no es Ramón) y cifras cortas', () => {
    const r = notasSinPersona('Flota de 45 unidades; contacto en Ramona, NL.', 'Ramón Treviño')!;
    expect(r).toContain('45 unidades');
    expect(r).toContain('Ramona');
  });
  it('A37-S55-04: el nombre sin acentos/ñ también se tacha, y el correo con letras no ASCII completo', () => {
    const r = notasSinPersona('Hablar con Ramon Trevino, o con RAMÓN; escribe a josé.treviño@fletes.mx', 'Ramón Treviño')!;
    expect(r).not.toMatch(/ramon|trevino|treviño/i);
    expect(r).not.toContain('@');
    expect(r).toContain(MARCADOR_DECISOR);
    expect(notasSinPersona('contacto Ramona', 'Ramón Treviño')).toContain('Ramona');
  });
  it('A37-S55-04: nombre en forma descompuesta (NFD) también se tacha sin dejar la marca suelta', () => {
    const r = notasSinPersona('habla con Ramo\u0301n hoy', 'Ramón Treviño')!;
    expect(r).toBe(`habla con ${MARCADOR_DECISOR} hoy`);
  });
  it('null sigue siendo null', () => {
    expect(notasSinPersona(null, 'X')).toBeNull();
  });
});

describe('reponerDecisor', () => {
  it('sustituye el marcador por el nombre de pila', () => {
    expect(reponerDecisor(`Hola ${MARCADOR_DECISOR}, vi que buscan…`, 'Ing. Ramón Treviño')).toBe('Hola Ramón, vi que buscan…');
  });
  it('sin contacto, quita el marcador y el hueco', () => {
    expect(reponerDecisor(`Hola ${MARCADOR_DECISOR}, vi que buscan`, null)).toBe('Hola, vi que buscan');
    expect(reponerDecisor(`${MARCADOR_DECISOR}, buen día`, null)).toBe('buen día');
  });
});

describe('F28 — reponerDecisor (mensaje del Cerebro de ventas) no imprime como nombre lo que no tiene forma de nombre', () => {
  it.each([
    'https://sitio-malo.example/pago',
    'evil.example',
    'Juan@malo.example',
    'Ing. https://sitio-malo.example/pago',
    '$&$&',
  ])('«%s» se trata como «sin nombre»: saludo limpio y sin rastro del texto', (nombre) => {
    const salida = reponerDecisor(`Hola ${MARCADOR_DECISOR}, vi que buscan`, nombre);
    expect(salida).toBe('Hola, vi que buscan');
  });
  it('los nombres legítimos (acentos, guion, apóstrofo, título) pasan intactos y en todas las apariciones del marcador', () => {
    expect(reponerDecisor(`${MARCADOR_DECISOR} y de nuevo ${MARCADOR_DECISOR}`, 'Dra. María-José Pérez')).toBe('María-José y de nuevo María-José');
    expect(reponerDecisor(`Hola ${MARCADOR_DECISOR}`, "O'Brien Smith")).toBe("Hola O'Brien");
  });
});

describe('A39-S55-01 — el mapa de posiciones no se desfasa con emojis', () => {
  it('el nombre del decisor se tacha ENTERO y el resto de la nota queda intacto aunque haya emojis antes', () => {
    expect(notasSinPersona('😀🚛 Llamó Ramón Treviño por la cotización 😀', 'Ing. Ramón Treviño'))
      .toBe(`😀🚛 Llamó ${MARCADOR_DECISOR} por la cotización 😀`);
    expect(notasSinPersona('😀😀😀😀 Llamó Ramón Treviño', 'Ramón Treviño')).toBe(`😀😀😀😀 Llamó ${MARCADOR_DECISOR}`);
  });
  it('un emoji pegado al nombre no se corta a la mitad', () => {
    expect(notasSinPersona('Habló con Treviño😀 ayer', 'Ramón Treviño')).toBe(`Habló con ${MARCADOR_DECISOR}😀 ayer`);
  });
});
