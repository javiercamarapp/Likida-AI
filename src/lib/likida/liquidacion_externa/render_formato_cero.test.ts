// ═══════════════════════════════════════════════════════════════════════════
// A71-PRU-01 / A72-PRU-01 — EL «-0.00» DEL RECIBO.
//
// `render_formato.ts` armaba la celda de importe con un `Intl.NumberFormat`
// propio, por fuera de `lib/formato.ts`. La columna de importe se dibuja CON
// SIGNO (`montoFirmado` devuelve `-c.monto` para una deducción), así que un
// concepto con `monto: 0` da `-0`, e `Intl` conserva el signo del cero:
// `format(-0)` → «-0.00».
//
// El MISMO papel imprimía «-0.00» en el renglón y «$0.00» en el total, porque
// el total sí pasa por `mxn()`, que normaliza el cero desde A37-S25-08. Y el
// cero no es un caso imposible: `esquema.ts` admite `monto` con `min: 0` a
// propósito («si de verdad es cero, manda 0»).
//
// Lo que ve el contralor es un renglón en negativo por cero pesos en el
// documento que firma. Esta prueba lee el PDF REAL dibujado.
// ═══════════════════════════════════════════════════════════════════════════
import { describe, expect, it } from 'vitest';
import { generarPdfFormato, type DatosFormato } from './render_formato';
import type { FormatoFlota } from './formato_flota';

/** Renglones DIBUJADOS del PDF (misma técnica que `liquidacion/pdf_cifras.test.ts`). */
async function textosDibujados(bytes: Uint8Array): Promise<string[]> {
  const { inflateSync } = await import('node:zlib');
  const buf = Buffer.from(bytes);
  let raw = '';
  for (let i = 0; i < buf.length; i++) {
    if (buf[i] === 0x73 && buf.subarray(i, i + 6).toString('latin1') === 'stream') {
      let ini = i + 6;
      while (buf[ini] === 0x0d || buf[ini] === 0x0a) ini++;
      const fin = buf.indexOf(Buffer.from('endstream'), ini);
      if (fin < 0) continue;
      try { raw += inflateSync(buf.subarray(ini, fin)).toString('latin1'); } catch { /* no comprimido */ }
      i = fin;
    }
  }
  raw = raw.replace(/<([0-9A-Fa-f]+)>\s*Tj/g, (_m, hex: string) => Buffer.from(hex, 'hex').toString('latin1'));
  return [...raw.matchAll(/1 0 0 1 ([\d.-]+) ([\d.-]+) Tm\n([^\n]*)\n/g)].map((m) => m[3]);
}

/** Una tabla con columna de importe ÚNICA y sin `tipo`: la que `conSigno` pasa a `montoFirmado`. */
const FORMATO: FormatoFlota = {
  version: 1,
  titulo: 'LIQUIDACIÓN SEMANAL',
  salida: 'pdf',
  fechas: 'dmy',
  datos: [{ etiqueta: 'Operador', campo: 'operador' }],
  columnas: [
    { encabezado: 'Cve.', campo: 'clave' },
    { encabezado: 'Concepto', campo: 'descripcion' },
    { encabezado: 'Importe neto', campo: 'monto' },
  ],
  total: { mostrar: true, etiqueta: 'Neto a pagar' },
};

/** Una deducción de CERO pesos: el fondo de ahorro de una semana sin retención. */
const DATOS: DatosFormato = {
  claveExterna: 'L-200', sistemaOrigen: 'SAP', operadorNombre: 'Juan Pérez',
  razonSocial: 'Transportes Ejemplo SA', viajes: ['VJ-1'],
  desde: '2026-09-01', hasta: '2026-09-07',
  conceptos: [
    { clave: 'P010', descripcion: 'Sueldo base', tipo: 'percepcion', monto: 3500 },
    { clave: 'D020', descripcion: 'Fondo de ahorro', tipo: 'deduccion', monto: 0 },
  ],
  total: 3500, moneda: 'MXN',
};

describe('el cero del recibo nunca se imprime con signo (A71-PRU-01)', () => {
  it('una deducción de $0 NO sale como «-0.00» en el PDF', async () => {
    const textos = await textosDibujados(await generarPdfFormato(FORMATO, DATOS));
    expect(textos, 'el PDF dibujó un cero negativo').not.toContain('-0.00');
  });

  it('ese renglón imprime «0.00» y sigue siendo el renglón del fondo de ahorro', async () => {
    const textos = await textosDibujados(await generarPdfFormato(FORMATO, DATOS));
    expect(textos).toContain('Fondo de ahorro');
    expect(textos).toContain('0.00');
  });

  it('la deducción con monto REAL sí conserva su signo (el arreglo no borra el signo)', async () => {
    const conMonto: DatosFormato = {
      ...DATOS,
      conceptos: [{ clave: 'D010', descripcion: 'Anticipo', tipo: 'deduccion', monto: 1000.25 }],
      total: 2499.75,
    };
    const textos = await textosDibujados(await generarPdfFormato(FORMATO, conMonto));
    expect(textos).toContain('-1,000.25');
  });
});
