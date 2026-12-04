import { describe, it, expect } from 'vitest';
import { textoEncabezadoCsv } from './texto_encabezado_csv';

// El texto libre (proveedor, identificador) que se interpola en un renglón «# …» de un CSV descargable: el renglón entero
// tiene que quedar en UNA celda que empieza con «#». Para eso el texto no puede traer separadores de celda ni de renglón.
describe('textoEncabezadoCsv', () => {
  it('lo normal pasa igual: letras, números, acentos, puntos, guiones y el punto medio', () => {
    for (const t of ['IAVE', 'Pase Urbano · Tepotzotlán', 'b1f0c3a2-9d4e-4c3b-8a1e-0123456789ab', 'Operadora S.A. de C.V.', '']) {
      expect(textoEncabezadoCsv(t)).toBe(t);
    }
  });

  it('coma y punto y coma (separadores de celda según la configuración regional) se vuelven un espacio', () => {
    expect(textoEncabezadoCsv('Operadora de Casetas, S.A. de C.V.')).toBe('Operadora de Casetas S.A. de C.V.');
    expect(textoEncabezadoCsv('PASE;TeleVía')).toBe('PASE TeleVía');
    expect(textoEncabezadoCsv('A,,;B')).toBe('A B');
  });

  it('CR, LF, tabulador, VT, FF, NEL y los separadores Unicode de línea y párrafo se vuelven un espacio', () => {
    expect(textoEncabezadoCsv('a\r\nb\nc\rd\te\vf\fg\u0085h\u2028i\u2029j')).toBe('a b c d e f g h i j');
  });

  it('el resultado nunca trae separadores ni saltos, sea cual sea la entrada', () => {
    const feo = '=cmd|\' /C calc\'!A0,+1;-2\t@SUM(A1)\r\n\u0000\u001f\u007f\u0080\u009f"';
    expect(textoEncabezadoCsv(feo)).not.toMatch(/[,;\t\r\n\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
  });

  it('recorta los extremos y junta los espacios repetidos (lo que dejan los separadores quitados)', () => {
    expect(textoEncabezadoCsv('  PASE ,  ; Norte  ')).toBe('PASE Norte');
    expect(textoEncabezadoCsv(',;\n')).toBe('');
  });
});
