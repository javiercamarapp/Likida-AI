import { describe, it, expect } from 'vitest';
import { leerExportWhatsapp } from './export_whatsapp';

const leer = (t: string) => leerExportWhatsapp(t, { equipo: ['Ana'], sal: 's' });

describe('leerExportWhatsapp: encabezados', () => {
  it.each([
    ['[12/09/2026, 10:23:45 a. m.] Ana: hola', '2026-09-12T16:23:45.000Z', 'ios'],
    ['[12/09/26, 10:23:45 p.m.]   Ana: hola', '2026-09-13T04:23:45.000Z', 'ios'],
    ['[12/09/2026 22:23:45] Ana: hola', '2026-09-13T04:23:45.000Z', 'ios'],
    ['12/09/2026 10:23 - Ana: hola', '2026-09-12T16:23:00.000Z', 'android'],
    ['12/9/26, 10:23 a.\u00a0m. - Ana: hola', '2026-09-12T16:23:00.000Z', 'android'],
    ['12/9/26, 10:23\u202fPM - Ana: hola', '2026-09-13T04:23:00.000Z', 'android'],
  ])('%s', (linea, enviadoEn, formato) => {
    const r = leer(`${linea}\nsigue`);
    expect(r.formato).toBe(formato);
    expect(r.mensajes).toEqual([expect.objectContaining({ enviadoEn, rol: 'equipo', texto: 'hola\nsigue' })]);
  });

  it.each([
    ['android', `1/1/26 1:11${' '.repeat(200_000)}x`],
    ['android con a. m.', `1/1/26${' '.repeat(100_000)}1:11 a${' '.repeat(100_000)}x`],
    ['ios', `[1/1/26 1:11${' '.repeat(200_000)}x`],
    ['ios con separador raro al final', `[1/1/26 1:11]${' '.repeat(200_000)}\u2028`],
  ])('una línea larga de espacios (%s) se lee en tiempo lineal', (_, linea) => {
    const antes = performance.now();
    leer(`${linea}\n${linea}`);
    expect(performance.now() - antes).toBeLessThan(3_000);
  });
});
