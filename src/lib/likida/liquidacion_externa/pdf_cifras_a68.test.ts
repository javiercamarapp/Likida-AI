import { describe, it, expect } from 'vitest';
import { generarPdfLiquidacionExterna } from './pdf';
import { validarLiquidacionExterna, type LiquidacionExternaNormalizada } from './esquema';

// ═══════════════════════════════════════════════════════════════════════════
// A68-PRU-01 (auditoría 68, CRÍTICO) — EL PAPEL DE PAGO DEL CHOFER NO TENÍA UNA
// SOLA CIFRA PROBADA.
//
// `pdf.test.ts` comprueba que el archivo sea un PDF, que sea determinista y que
// cambiar la moneda cambie los bytes. Ninguna de esas preguntas es «qué número
// salió impreso». Medido con mutación sobre el árbol de la ronda 68:
//
//   - borrar el signo de la deducción (`pdf.ts:143`) ⇒ 1,725 pruebas VERDES, y
//     el anticipo de $1,000.25 se lee en el papel como una PERCEPCIÓN;
//   - `liq.total * 10` (`pdf.ts:153`) ⇒ 68 pruebas VERDES.
//
// La prueba que había se llama «imprime el signo de las deducciones y la moneda
// del total» y sólo afirma que dos PDFs difieren. Su comentario dice que no se
// puede buscar el texto «porque pdf-lib comprime los streams»: es FALSO desde la
// auditoría 5. `liquidacion/pdf_cifras.test.ts` descomprime el stream y ata
// ETIQUETA ↔ MONTO por la `y` del renglón. Aquí se usa la misma técnica sobre el
// PDF externo, que es el que firma lo que se le paga al operador.
// ═══════════════════════════════════════════════════════════════════════════

type Renglon = { x: number; y: number; texto: string };

/** Los renglones dibujados, con su posición. Misma técnica que `liquidacion/pdf_cifras.test.ts`. */
async function renglones(bytes: Uint8Array): Promise<Renglon[]> {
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
  const out: Renglon[] = [];
  for (const m of raw.matchAll(/1 0 0 1 ([\d.-]+) ([\d.-]+) Tm\n([^\n]*)\n/g)) {
    out.push({ x: Number(m[1]), y: Number(m[2]), texto: m[3] });
  }
  return out;
}

/** El número que imprimió `dinero()` («$3,500.00 MXN», «-$1,000.25 MXN»), o `null`. */
function comoMonto(texto: string): number | null {
  const m = /^(-?)\$([\d,]+\.\d{2})\s+(?:MXN|USD)$/.exec(texto.trim());
  return m ? Number(`${m[1]}${m[2].replace(/,/g, '')}`) : null;
}

/**
 * El MONTO impreso en el mismo renglón que la etiqueta. `undefined` si la etiqueta
 * no se imprimió — que es lo que pasa si alguien descablea el bloque entero, así que
 * `undefined` TIENE que hacer fallar la prueba, nunca pasarla por omisión.
 */
function montoJuntoA(rs: Renglon[], etiqueta: RegExp): number | undefined {
  const fila = rs.find((r) => etiqueta.test(r.texto));
  if (!fila) return undefined;
  const enLaMismaY = rs.filter((r) => Math.abs(r.y - fila.y) < 0.5 && r.x > fila.x);
  for (const r of enLaMismaY) {
    const n = comoMonto(r.texto);
    if (n !== null) return n;
  }
  return undefined;
}

const base = (): LiquidacionExternaNormalizada => validarLiquidacionExterna({
  claveExterna: 'SAP-1',
  sistemaOrigen: 'SAP',
  operador: { telefono: '5512345678' },
  viajes: ['VJ-1'],
  periodo: { desde: '2026-09-01', hasta: '2026-09-07' },
  conceptos: [
    { clave: 'P1', descripcion: 'Sueldo base', tipo: 'percepcion', monto: 3500 },
    { descripcion: 'Anticipo', tipo: 'deduccion', monto: 1000.25 },
  ],
  total: 2499.75,
  moneda: 'MXN',
});

describe('A68-PRU-01 · las cifras que SALEN IMPRESAS en el papel de pago del operador', () => {
  it('la deducción se imprime en negativo y la percepción en positivo: el anticipo no se cobra como pago', async () => {
    const rs = await renglones(await generarPdfLiquidacionExterna({
      liquidacion: base(), operadorNombre: 'Juan Pérez', razonSocial: 'Transportes Ejemplo SA',
    }));

    // El chofer no tiene el contrato: lee el papel. Un anticipo de $1,000.25 que
    // salga sin signo se lee como dinero que le DIERON, no que le descontaron.
    expect(montoJuntoA(rs, /Anticipo/), 'no se imprimió el renglón del anticipo').toBe(-1000.25);
    expect(montoJuntoA(rs, /Sueldo base/), 'no se imprimió el renglón del sueldo').toBe(3500);
  });

  it('el TOTAL impreso es el total de la liquidación, no otro número', async () => {
    const rs = await renglones(await generarPdfLiquidacionExterna({
      liquidacion: base(), operadorNombre: 'Juan Pérez', razonSocial: 'Transportes Ejemplo SA',
    }));
    expect(montoJuntoA(rs, /^TOTAL$/), 'no se imprimió el renglón del TOTAL').toBe(2499.75);
  });

  it('el papel cuadra solo: percepciones − deducciones == TOTAL impreso', async () => {
    const rs = await renglones(await generarPdfLiquidacionExterna({
      liquidacion: base(), operadorNombre: 'Juan Pérez', razonSocial: 'Transportes Ejemplo SA',
    }));
    const sueldo = montoJuntoA(rs, /Sueldo base/);
    const anticipo = montoJuntoA(rs, /Anticipo/);
    const total = montoJuntoA(rs, /^TOTAL$/);
    expect(sueldo).toBeDefined();
    expect(anticipo).toBeDefined();
    expect(total).toBeDefined();
    // Con los signos ya impresos, el papel tiene que sumar: es lo que el contralor cruza.
    expect(Number((sueldo! + anticipo!).toFixed(2))).toBe(total);
  });
});
