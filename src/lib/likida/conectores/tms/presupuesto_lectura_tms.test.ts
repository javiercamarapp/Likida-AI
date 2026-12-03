import { describe, it, expect } from 'vitest';
import { TmsNoDisponible } from '../../liquidacion_externa/desglose_puerto';
import { MAX_BYTES_EXPORTACION } from './archivo';
import { MAX_FILAS } from './mapeo';
import { crearPresupuestoDeLectura, TOPES_DE_LECTURA } from './presupuesto_lectura_tms';

// F14 (escaneo de seguridad del 2-dic-2026): el presupuesto agregado de lo que un lector del TMS puede leer. Todo sintético.

const MIB = 1024 * 1024;
const falla = (f: () => void): Error | null => { try { f(); return null; } catch (e) { return e as Error; } };

describe('F14 · topes por omisión: salen de constantes que ya existen, no de una cifra nueva', () => {
  it('la ventana admite lo que el camino por API del conector ya admite por lectura y lo que pesa una exportación completa', () => {
    expect(TOPES_DE_LECTURA.filasVentana).toBe(MAX_FILAS);
    expect(TOPES_DE_LECTURA.bytesVentana).toBe(MAX_BYTES_EXPORTACION);
  });

  it('la pasada admite 4 ventanas llenas: más que cualquier relectura legítima, y acotada', () => {
    expect(TOPES_DE_LECTURA.filasPasada).toBe(MAX_FILAS * 4);
    expect(TOPES_DE_LECTURA.bytesPasada).toBe(MAX_BYTES_EXPORTACION * 4);
  });

  it('el volumen real del piloto (18-48 bitácoras por pasada, pico único de 447, unos KB cada una) queda decenas de veces por debajo', () => {
    const pico = 447;
    const kbPorBitacora = 8; // holgado: una bitácora con 20 renglones ronda 2-3 KB
    expect(TOPES_DE_LECTURA.filasVentana / pico).toBeGreaterThan(20);
    expect(TOPES_DE_LECTURA.bytesVentana / (pico * kbPorBitacora * 1024)).toBeGreaterThan(5);
  });
});

describe('F14 · una ventana (una lectura completa: todas sus páginas)', () => {
  it('suma las filas de todas las páginas y lanza TmsNoDisponible al pasarse, con frase propia y sin contenido del proveedor', () => {
    const v = crearPresupuestoDeLectura({ filasVentana: 250 }).abrirVentana();
    v.contar(100);
    v.contar(100);
    const e = falla(() => v.contar(100));
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect(e?.message).toMatch(/tope de 250 filas/);
    expect(e?.message).toMatch(/cursor no avanzó/);
  });

  it('exactamente en el tope pasa; una fila más, no', () => {
    const v = crearPresupuestoDeLectura({ filasVentana: 10 }).abrirVentana();
    expect(falla(() => v.contar(10))).toBeNull();
    expect(falla(() => v.contar(1))).toBeInstanceOf(TmsNoDisponible);
  });

  it('cuenta BYTES, no caracteres: «á» pesa 2', () => {
    const v = crearPresupuestoDeLectura({ bytesVentana: 10 }).abrirVentana();
    expect(falla(() => v.pesar('áááááá'))).toBeInstanceOf(TmsNoDisponible); // 6 caracteres = 12 bytes
    const w = crearPresupuestoDeLectura({ bytesVentana: 10 }).abrirVentana();
    expect(falla(() => w.pesar('abcdefghij'))).toBeNull(); // 10 bytes: justo en el tope
  });

  it('dice el tope en MiB cuando es de megas', () => {
    const v = crearPresupuestoDeLectura({ bytesVentana: 2 * MIB }).abrirVentana();
    v.pesar('x'.repeat(MIB));
    v.pesar('x'.repeat(MIB));
    expect(falla(() => v.pesar('x'))?.message).toMatch(/tope de 2 MiB/);
  });

  it('una ventana NUEVA empieza de cero (la anterior ya terminó)', () => {
    const p = crearPresupuestoDeLectura({ filasVentana: 10, filasPasada: 1_000 });
    const a = p.abrirVentana();
    a.contar(10);
    const b = p.abrirVentana();
    expect(falla(() => b.contar(10))).toBeNull();
  });
});

describe('F14 · la pasada (todas las lecturas de un lector: `listar` relee la ventana entera en cada llamada)', () => {
  it('acumula entre ventanas aunque cada una sea chica, y lo dice como «esta pasada»', () => {
    const p = crearPresupuestoDeLectura({ filasVentana: 100, filasPasada: 150 });
    p.abrirVentana().contar(60);
    p.abrirVentana().contar(60);
    const e = falla(() => p.abrirVentana().contar(60));
    expect(e).toBeInstanceOf(TmsNoDisponible);
    expect(e?.message).toMatch(/esta pasada \(tope de 150 filas\)/);
  });

  it('lo mismo con los bytes', () => {
    const p = crearPresupuestoDeLectura({ bytesVentana: MIB, bytesPasada: 2 * MIB });
    p.abrirVentana().pesar('x'.repeat(MIB));
    p.abrirVentana().pesar('x'.repeat(MIB));
    expect(falla(() => p.abrirVentana().pesar('x'))?.message).toMatch(/esta pasada \(tope de 2 MiB\)/);
  });

  it('un presupuesto NUEVO (otra flota u otra pasada) empieza de cero: una flota hostil no agota el de las demás', () => {
    const hostil = crearPresupuestoDeLectura({ filasPasada: 10 });
    expect(falla(() => hostil.abrirVentana().contar(11))).toBeInstanceOf(TmsNoDisponible);
    const otra = crearPresupuestoDeLectura({ filasPasada: 10 });
    expect(falla(() => otra.abrirVentana().contar(10))).toBeNull();
  });
});

describe('F14 · los topes ausentes caen a los de siempre (un `undefined` explícito NO apaga un tope)', () => {
  it('`{ filasVentana: undefined }` sigue topando en MAX_FILAS', () => {
    const v = crearPresupuestoDeLectura({ filasVentana: undefined }).abrirVentana();
    expect(falla(() => v.contar(MAX_FILAS))).toBeNull();
    expect(falla(() => v.contar(1))).toBeInstanceOf(TmsNoDisponible);
  });
});
