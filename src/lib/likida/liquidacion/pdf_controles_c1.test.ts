import { describe, it, expect } from 'vitest';
import { sanearWinAnsi } from './winansi';

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 22 · BE-1 (ALTO) — un byte C1 cerraba la liquidación sin papel.
//
// El saneador reemplazaba `[^ -ÿ–—•€]`. Ese rango es 0x20–0xFF e INCLUYE los
// controles C1 (0x7F–0x9F), que la codificación WinAnsi de pdf-lib no puede
// escribir: `drawText` lanza, la generación del PDF muere, y la liquidación se
// cierra SIN PAPEL —de forma irreversible, porque los triggers 0036/0037 no
// dejan reabrirla— mientras al chofer se le dice que el contralor sí lo tiene.
//
// Y llega gratis: 0x92 es la comilla tipográfica de Windows-1252 (cualquier
// nombre pegado desde Word), y un OCR sobre un ticket con ruido produce bytes
// C1 sin esfuerzo.
//
// A76-PRU-01 — ESTA PRUEBA LLAMA AL SANEADOR, NO LO COPIA. Antes raspaba los
// `.replace(...)` del FUENTE con un regex y los re-ejecutaba en un pipeline
// propio, así que `sanearWinAnsi` nunca se invocaba: mover el `.replace` de los
// controles C1 a un helper que nadie llama reintroducía BE-1 entero con la suite
// en VERDE (19/19). Una prueba que lee el código en vez de ejecutarlo comprueba
// que las líneas sigan escritas, no que el papel salga. Los bytes se construyen
// con `String.fromCharCode` a propósito — escribirlos literales en este archivo
// los volvería invisibles al leer el diff.
// ═══════════════════════════════════════════════════════════════════════════

const REEMPLAZO = '?';

describe('BE-1: los controles C1 no llegan a WinAnsi', () => {
  it('ningún byte 0x7F–0x9F sobrevive al saneador', () => {
    for (let c = 0x7f; c <= 0x9f; c++) {
      const crudo = String.fromCharCode(c);
      const salida = sanearWinAnsi(`Juan${crudo}Perez`);
      expect(salida.includes(crudo), `el byte 0x${c.toString(16)} pasó entero`).toBe(false);
      expect(salida).toBe(`Juan${REEMPLAZO}Perez`);
    }
  });

  it('la comilla tipográfica de Windows-1252 (0x92): el caso que llega pegando desde Word', () => {
    const salida = sanearWinAnsi(`Transportes Bajio${String.fromCharCode(0x92)}s`);
    expect(salida.includes(String.fromCharCode(0x92))).toBe(false);
  });

  it('y lo que SÍ se puede imprimir se conserva: acentos, guion largo, viñeta, euro', () => {
    const salida = sanearWinAnsi('Pérez — diésel • €');
    expect(salida).toContain('Pérez');
    expect(salida).toContain('—');
    expect(salida).toContain('•');
    expect(salida).toContain('€');
  });
});
