import { describe, expect, it } from 'vitest';
import { MAX_CARACTERES_LECTOR, MAX_CARACTERES_RENGLON, partirRotulo, renglonesAcotados } from './renglones';
import { leerRotulosCorreo, rotuloDeLinea } from './rotulos';
import { leerCorreoF1 } from './lectores/correo_f1';
import { ciudadEstadoCp, leerCorreoF2 } from './lectores/correo_f2';
import { estadoDe, leerCorreoF3, telefonoDe } from './lectores/correo_f3';
import { cifraFinal, leerBol } from './lectores/bol';
import { leerOrdenAgente } from './lectores/orden_agente';
import { normalizarFecha, normalizarNumero, normalizarPeso } from './normalizar';
import type { ContenidoDoc } from './contenido';

const doc = (formato: ContenidoDoc['formato'], texto: string): ContenidoDoc => ({ formato, texto, imagenes: [], tabla: null, xml: null, avisos: [] });
/** Holgado a propósito: en tiempo lineal son milisegundos; reintentando cada reparto eran minutos. */
const TOPE_MS = 4_000;
const enTiempo = (f: () => unknown): void => {
  const t0 = performance.now();
  f();
  expect(performance.now() - t0).toBeLessThan(TOPE_MS);
};

describe('frontera de texto de los lectores', () => {
  it('parte en renglones, colapsa las corridas de espacios y respeta los tabuladores y las dos columnas', () => {
    expect(renglonesAcotados('Peso:      10 kg   \r\nA  B\n\tC\t\t\tD')).toEqual(['Peso:  10 kg', 'A  B', '\tC\t\t\tD']);
  });
  it('acota el renglón y el documento', () => {
    expect(renglonesAcotados('x'.repeat(MAX_CARACTERES_RENGLON * 2))[0]).toHaveLength(MAX_CARACTERES_RENGLON);
    expect(renglonesAcotados('a\n'.repeat(MAX_CARACTERES_LECTOR)).length).toBeLessThanOrEqual(MAX_CARACTERES_LECTOR / 2 + 1);
  });
  it('«rótulo: valor» se parte igual que siempre', () => {
    expect(partirRotulo('  • Lugar de origen :  Monterrey: planta 2')).toEqual({ rotulo: 'Lugar de origen', valor: 'Monterrey: planta 2' });
    expect(partirRotulo('| Peso |: 10')).toEqual({ rotulo: 'Peso |', valor: '10' });
    expect(partirRotulo('sin rótulo')).toBeNull();
    expect(partirRotulo(':x')).toBeNull();
    expect(partirRotulo(`${'a'.repeat(61)}: x`)).toBeNull();
    expect(partirRotulo('CP: ')).toEqual({ rotulo: 'CP', valor: '' });
  });
});

describe('piezas de los lectores que se reescribieron a análisis lineal', () => {
  it('ciudad, estado y código postal', () => {
    expect(ciudadEstadoCp('Parque Industrial 5, Apodaca, Nuevo León 66600')).toMatchObject({ estado: 'Nuevo León', cp: '66600' });
    expect(ciudadEstadoCp('Apodaca 66600')).toBeNull();
    expect(ciudadEstadoCp('Apodaca, NL 6660')).toBeNull();
  });
  it('teléfono y estado del bloque de domicilio', () => {
    expect(telefonoDe('Tel. +52 (81) 1234-5678')).toBe('+528112345678');
    expect(telefonoDe('Telar 5')).toBeNull();
    expect(estadoDe('Querétaro , Qro.')).toBe('Qro.');
    expect(estadoDe('Calle 5, Centro')).toBeNull();
  });
  it('la cifra final de un total', () => {
    expect(cifraFinal('Total 14 pallets 15,702 lb')).toBe('15,702 lb');
    expect(cifraFinal('Total: 900')).toBe('900');
    expect(cifraFinal('Total')).toBeNull();
  });
});

describe('texto adverso: ningún lector se queda pensando', () => {
  const N = 60_000;
  const RELLENOS = [' ', '\t', '1', '1,', 'a ', ', ', '- ', '(', 'TRL ', 'S.A. ', 'weight ', 'Régimen ', 'Fracción 1 '];
  const ENTRADAS = ['', 'Lugar de origen', 'Peso', 'Caja', 'Total', 'Tel', 'Clave de producto: 12345678', 'IMPORTADOR: x RFC'];
  const textos = RELLENOS.flatMap((r) => ENTRADAS.map((e) => `${e}${r.repeat(Math.ceil(N / r.length))}x`));
  it.each([
    ['correo F1', (t: string) => leerCorreoF1(doc('correo', t))],
    ['correo F2', (t: string) => leerCorreoF2(doc('correo', t))],
    ['correo F3', (t: string) => leerCorreoF3(doc('correo', t))],
    ['BOL', (t: string) => leerBol(doc('pdf_texto', `BILL OF LADING\nNotes: ${t}\n${t}`))],
    ['orden del agente', (t: string) => leerOrdenAgente(doc('pdf_texto', t))],
    ['rótulos', (t: string) => leerRotulosCorreo(t)],
  ] as Array<[string, (t: string) => unknown]>)('%s', (_, leer) => {
    for (const t of textos) enTiempo(() => leer(t));
  }, 60_000);

  it('un solo rótulo, una fecha o una cifra kilométricos', () => {
    for (const t of textos) {
      enTiempo(() => rotuloDeLinea(t));
      enTiempo(() => ciudadEstadoCp(t));
      enTiempo(() => estadoDe(t));
      enTiempo(() => cifraFinal(t));
      enTiempo(() => normalizarFecha(t));
      enTiempo(() => normalizarNumero(t));
      enTiempo(() => normalizarPeso(t));
    }
  }, 60_000);
});
