import { describe, it, expect, vi, beforeEach } from 'vitest';
import { libroXlsxMinimoConHoja, celdaTexto } from './zip_artesanal.test.util';

// ═══════════════════════════════════════════════════════════════════════════
// T2 (resto): el camino REAL de `medirZipInflado` debe usar `sumarConsumido` con lo que zlib reporta en `engine.bytesWritten`.
// zlib no se deja romper a propósito, así que aquí el motor se sustituye: delega en el real y, si la prueba lo pide, devuelve otro
// `bytesWritten`. Con el cálculo anterior (`consumido += engine.bytesWritten`) un `NaN`, un negativo o un `undefined` dejaban la guarda
// de solapes (`consumido > tamaño`) apagada y el zip se aceptaba; ahora se rechaza como corrupto.
// ═══════════════════════════════════════════════════════════════════════════
const motor = vi.hoisted(() => ({ falso: false, bytesWritten: undefined as unknown }));

vi.mock('node:zlib', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:zlib')>();
  const inflateRawSync = (...args: unknown[]): unknown => {
    const salida = (real.inflateRawSync as (...a: unknown[]) => unknown)(...args);
    if (!motor.falso) return salida;
    return { buffer: (salida as { buffer: Buffer }).buffer, engine: { bytesWritten: motor.bytesWritten } };
  };
  return { ...real, inflateRawSync, default: { ...real, inflateRawSync } };
});

const { medirZipInflado, ZipInfladoRechazado } = await import('./lectura_acotada_libro');

const MB = 1024 * 1024;
const LIM = { maxEntradas: 50, maxBytesEntrada: 1 * MB, maxBytesTotal: 2 * MB };
const libro = libroXlsxMinimoConHoja(`<sheetData><row r="1">${celdaTexto('A1', 'Folio')}</row></sheetData>`);

function motivo(bytes: Uint8Array): string | null {
  try { medirZipInflado(bytes, LIM); return null; } catch (e) {
    if (e instanceof ZipInfladoRechazado) return e.motivo;
    throw e;
  }
}

describe('medirZipInflado: lo que zlib reporta como consumido se valida', () => {
  beforeEach(() => { motor.falso = false; motor.bytesWritten = undefined; });

  it('con el motor real (control de la sustitución) un libro normal pasa', () => {
    const r = medirZipInflado(libro, LIM);
    expect(r.entradas).toBeGreaterThanOrEqual(3);
    expect(r.bytesInflados).toBeGreaterThan(0);
  });

  it('con un `bytesWritten` normal (el tamaño de cada entrada comprimida, que cabe de sobra en el archivo) también pasa', () => {
    motor.falso = true;
    motor.bytesWritten = 10;
    expect(motivo(libro)).toBeNull();
  });

  it.each([
    ['NaN', Number.NaN],
    ['un negativo', -1],
    ['undefined', undefined],
    ['un texto numérico', '10'],
    ['Infinity', Number.POSITIVE_INFINITY],
  ])('un `bytesWritten` %s se rechaza como corrupto: la guarda de solapes no se apaga', (_nombre, valor) => {
    motor.falso = true;
    motor.bytesWritten = valor;
    expect(motivo(libro)).toBe('corrupto');
  });
});
