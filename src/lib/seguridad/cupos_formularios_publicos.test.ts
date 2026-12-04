import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import {
  huellaDeContacto, llaveCorreoCalculadora, llaveTelefonoCalculadora, llaveIpDiaCalculadora,
} from './cupos_formularios_publicos';

// ═══════════════════════════════════════════════════════════════════════════
// R3-8 (escaneo de seguridad, 2-dic-2026): las llaves de Redis por contacto de la calculadora llevaban el correo y el teléfono
// EN CLARO (`marketing-prospecto:correo:ana@x.mx`, `marketing-prospecto:tel:9993700779`): un dato personal enviado a Upstash,
// un tercero, solo para contar envíos. Ahora la llave lleva la huella (sha256 hex, 32 caracteres) del valor NORMALIZADO.
// Lo que estas pruebas fijan: (1) ni el correo ni los dígitos del teléfono están en la llave; (2) dos formas de escribir el
// mismo contacto SIGUEN compartiendo llave (el tope por contacto no se rompe); (3) contactos distintos no la comparten.
// ═══════════════════════════════════════════════════════════════════════════

const HEX32 = /^[0-9a-f]{32}$/;
const sha32 = (v: string): string => createHash('sha256').update(v, 'utf8').digest('hex').slice(0, 32);

describe('llaveCorreoCalculadora', () => {
  it('la llave NO contiene el correo, ni su parte local, ni su dominio: solo la huella (sha256 hex de 32 caracteres)', () => {
    const llave = llaveCorreoCalculadora('Ana.Torres@Prueba-Transportes.MX');
    expect(llave).toMatch(/^marketing-prospecto:correo:[0-9a-f]{32}$/);
    for (const rastro of ['ana', 'torres', 'prueba', 'transportes', '@', '.mx']) expect(llave.toLowerCase(), rastro).not.toContain(rastro);
  });

  it('es la huella sha256 del correo NORMALIZADO (sin espacios en los extremos y en minúsculas)', () => {
    expect(llaveCorreoCalculadora('  Ana.Torres@Prueba.MX ')).toBe(`marketing-prospecto:correo:${sha32('ana.torres@prueba.mx')}`);
  });

  it('el mismo correo escrito con mayúsculas o espacios comparte llave: el tope por contacto sigue funcionando', () => {
    const base = llaveCorreoCalculadora('ana@prueba.mx');
    expect(llaveCorreoCalculadora('ANA@PRUEBA.MX')).toBe(base);
    expect(llaveCorreoCalculadora('  ana@prueba.mx\n')).toBe(base);
    expect(llaveCorreoCalculadora('\tAna@Prueba.Mx ')).toBe(base);
  });

  it('correos distintos tienen llaves distintas (también los que solo difieren en un carácter o en el dominio)', () => {
    const llaves = new Set(['ana@prueba.mx', 'ana@prueba.com', 'anb@prueba.mx', 'ana@prueba.mx.', 'ana+1@prueba.mx'].map(llaveCorreoCalculadora));
    expect(llaves.size).toBe(5);
  });
});

describe('llaveTelefonoCalculadora', () => {
  it('la llave NO contiene los dígitos del teléfono: solo la huella (sha256 hex de 32 caracteres)', () => {
    const llave = llaveTelefonoCalculadora('+52 999 370 0779');
    expect(llave).toMatch(/^marketing-prospecto:tel:[0-9a-f]{32}$/);
    for (const rastro of ['9993700779', '999370', '3700779', '0779', '5299937']) expect(llave, rastro).not.toContain(rastro);
  });

  it('es la huella sha256 de los 10 dígitos nacionales', () => {
    expect(llaveTelefonoCalculadora('999 370 0779')).toBe(`marketing-prospecto:tel:${sha32('9993700779')}`);
  });

  it('«+52 999…» y «999…» son el MISMO contacto: comparten llave, con cualquier formato de escritura', () => {
    const base = llaveTelefonoCalculadora('9993700779');
    for (const forma of ['+52 999 370 0779', '+52 (999) 370-0779', '52 999 370 0779', '529993700779', '999 370 0779', '(999) 370-0779', '999.370.0779', ' 999-370-0779 ']) {
      expect(llaveTelefonoCalculadora(forma), forma).toBe(base);
    }
  });

  it('el celular con el «1» antiguo tras el 52 («+52 1 999…») también es el mismo contacto', () => {
    expect(llaveTelefonoCalculadora('+52 1 999 370 0779')).toBe(llaveTelefonoCalculadora('9993700779'));
    expect(llaveTelefonoCalculadora('5219993700779')).toBe(llaveTelefonoCalculadora('9993700779'));
  });

  it('teléfonos distintos tienen llaves distintas, y un número nacional de 10 dígitos que EMPIEZA con 52 no pierde esos dígitos', () => {
    expect(llaveTelefonoCalculadora('9993700779')).not.toBe(llaveTelefonoCalculadora('9993700778'));
    expect(llaveTelefonoCalculadora('5212345678')).toBe(`marketing-prospecto:tel:${sha32('5212345678')}`);
    expect(llaveTelefonoCalculadora('5212345678')).not.toBe(llaveTelefonoCalculadora('12345678'));
  });

  it('un teléfono y un correo jamás comparten llave (prefijos distintos), aunque la huella coincidiera', () => {
    expect(llaveTelefonoCalculadora('9993700779').startsWith('marketing-prospecto:tel:')).toBe(true);
    expect(llaveCorreoCalculadora('9993700779').startsWith('marketing-prospecto:correo:')).toBe(true);
    expect(llaveTelefonoCalculadora('9993700779')).not.toBe(llaveCorreoCalculadora('9993700779'));
  });
});

describe('huellaDeContacto', () => {
  it('es determinista, de 32 caracteres hexadecimales, y distingue entradas', () => {
    expect(huellaDeContacto('x')).toMatch(HEX32);
    expect(huellaDeContacto('x')).toBe(huellaDeContacto('x'));
    expect(huellaDeContacto('x')).not.toBe(huellaDeContacto('y'));
    expect(huellaDeContacto('x')).toBe(sha32('x'));
  });
});

describe('las demás llaves no cambian', () => {
  it('la de la IP sigue siendo la de siempre (este cambio es solo de correo y teléfono)', () => {
    expect(llaveIpDiaCalculadora('203.0.113.7')).toBe('marketing-prospecto:ip-dia:203.0.113.7');
  });
});
