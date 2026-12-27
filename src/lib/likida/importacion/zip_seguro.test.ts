import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { utils as xlsxUtils, write as escribirLibro } from 'xlsx';
import { validarZipDeLibro, ArchivoPeligroso, MAX_PARTE_BYTES, MAX_PARTES } from './zip_seguro';
import { LibroRechazado } from '@/lib/archivos/libro_seguro';
import { matrizDeArchivo, COLUMNAS_MAX_LECTURA } from './archivo';
import { zipArtesanal, armarEntrada, armarFin, ceros, bytesDe, unirBytes } from './zip_artesanal.test.util';

// A37-S45-09 · un zip sintético mínimo cuyo directorio central DECLARA tamaños
// (no se descomprime nada: es justo lo que la validación mide).
function zipDeclarando(partes: Array<{ comprimido: number; real: number }>): ArrayBuffer {
  const nombre = new TextEncoder().encode('xl/worksheets/sheet1.xml');
  const local = new Uint8Array(30 + nombre.length);
  new DataView(local.buffer).setUint32(0, 0x04034b50, true);
  const entradas = partes.map(({ comprimido, real }) => {
    const e = new Uint8Array(46 + nombre.length);
    const d = new DataView(e.buffer);
    d.setUint32(0, 0x02014b50, true);
    d.setUint32(20, comprimido, true);
    d.setUint32(24, real, true);
    d.setUint16(28, nombre.length, true);
    e.set(nombre, 46);
    return e;
  });
  const cdLen = entradas.reduce((a, e) => a + e.length, 0);
  const fin = new Uint8Array(22);
  const f = new DataView(fin.buffer);
  f.setUint32(0, 0x06054b50, true);
  f.setUint16(10, partes.length, true);
  f.setUint32(12, cdLen, true);
  f.setUint32(16, local.length, true);
  const todo = new Uint8Array(local.length + cdLen + fin.length);
  todo.set(local, 0);
  let o = local.length;
  for (const e of entradas) { todo.set(e, o); o += e.length; }
  todo.set(fin, o);
  return todo.buffer;
}

describe('validarZipDeLibro', () => {
  it('rechaza una hoja que se descomprimiría ~1000:1', () => {
    expect(() => validarZipDeLibro(zipDeclarando([{ comprimido: 4_000_000, real: 4_000_000_000 }]))).toThrow(ArchivoPeligroso);
  });
  it('rechaza una parte mayor al tope aunque la razón sea baja', () => {
    expect(() => validarZipDeLibro(zipDeclarando([{ comprimido: MAX_PARTE_BYTES, real: MAX_PARTE_BYTES + 1 }]))).toThrow(ArchivoPeligroso);
  });
  it('rechaza la suma desmedida repartida en muchas partes', () => {
    const partes = Array.from({ length: 20 }, () => ({ comprimido: 2_000_000, real: 8_000_000 }));
    expect(() => validarZipDeLibro(zipDeclarando(partes))).toThrow(ArchivoPeligroso);
  });
  it('deja pasar un libro normal (guardado o comprimido), uno con descriptor de datos y un CSV (no zip)', () => {
    const libro = xlsxUtils.book_new();
    xlsxUtils.book_append_sheet(libro, xlsxUtils.aoa_to_sheet([['placa', 'unidad'], ['AAA-1', 'U1']]), 'Hoja1');
    for (const compression of [false, true]) {
      const bytes = escribirLibro(libro, { type: 'array', bookType: 'xlsx', compression }) as ArrayBuffer;
      expect(() => validarZipDeLibro(bytes)).not.toThrow();
    }
    const conDescriptor = zipArtesanal([{ nombre: 'xl/worksheets/sheet1.xml', datos: bytesDe('<worksheet/>'.repeat(300)), conDescriptor: true }]);
    expect(() => validarZipDeLibro(conDescriptor)).not.toThrow();
    expect(() => validarZipDeLibro(new TextEncoder().encode('placa,unidad\nAAA,1\n').buffer as ArrayBuffer)).not.toThrow();
    // un CSV que empieza con «PK,» no es zip (SheetJS exige PK + dos bytes < 9) y no se confunde con uno
    expect(() => validarZipDeLibro(bytesDe('PK,unidad\nAAA,1\n'))).not.toThrow();
  });
});

// F2 (+F57, F64, F46): la guarda leía SOLO los tamaños que el archivo DECLARA y solo si empezaba con PK\x03\x04, y SheetJS
// infla todo lo que encuentra sin tope de salida. Aquí cada capa miente (central, local, conteo de entradas, fin de
// directorio, firma inicial) con datos comprimidos REALES: lo que importa es lo que de verdad se infla.
describe('validarZipDeLibro: mide lo REALMENTE inflado, no lo que el archivo declara (F2, F57, F64, F46)', () => {
  const MB = 1024 * 1024;
  let bombaParte: Uint8Array | undefined;
  /** Una parte de ceros que se infla a MAX_PARTE_BYTES + 1 MB (≈ 50 KB comprimida): pasa del tope por parte. */
  const bomba = (): Uint8Array => (bombaParte ??= deflateRawSync(ceros(MAX_PARTE_BYTES + MB)));
  const miente = (extra: object = {}) => ({ nombre: 'xl/worksheets/sheet1.xml', crudo: bomba(), tamanoCentral: 10, tamanoLocal: 10, ...extra });
  const rechaza = (bytes: Uint8Array, mensaje: RegExp = /descomprimir/) => {
    expect(() => validarZipDeLibro(bytes)).toThrow(ArchivoPeligroso);
    expect(() => validarZipDeLibro(bytes)).toThrow(mensaje);
  };

  it('F2: tamaños MENTIROSOS en el directorio central y en el encabezado local (dicen 10 bytes, la parte infla por encima del tope)', () => {
    rechaza(zipArtesanal([miente()]));
  });
  it('F2: sin tamaño declarado (bit 3: el local dice 0 y la parte infla por encima del tope), con el central en 10 o en 0', () => {
    rechaza(zipArtesanal([miente({ conDescriptor: true })]));
    rechaza(zipArtesanal([miente({ conDescriptor: true, tamanoCentral: 0 })]));
  });
  it('F46: una parte que declara 0 bytes pero trae datos se rechaza, y también si la bomba va en una parte que no es .xml', () => {
    rechaza(zipArtesanal([miente({ tamanoCentral: 0, tamanoLocal: 0, nombre: 'xl/media/relleno.bin' })]));
    rechaza(zipArtesanal([{ nombre: 'ok.xml', datos: bytesDe('<ok/>') }, miente({ nombre: 'docProps/thumbnail.jpeg' })]));
  });
  it('F57: un zip con firma PK\\x01\\x02, PK\\x05\\x06 o PK\\x07\\x08 (SheetJS lo abre como zip; la guarda lo ignoraba) también se mide', () => {
    for (const firma of [[0x50, 0x4b, 0x01, 0x02], [0x50, 0x4b, 0x05, 0x06], [0x50, 0x4b, 0x07, 0x08]]) {
      rechaza(zipArtesanal([miente()], { prefijo: Uint8Array.of(...firma) }));
    }
  });
  it('F57: un contenedor con la firma de OLE2/CFB y versión 0.0 (SheetJS lo reenvía a su lector de zip) también se mide', () => {
    const cfb = new Uint8Array(512);
    cfb.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
    rechaza(zipArtesanal([miente()], { prefijo: cfb }));
  });
  it('F64: el fin de directorio con entradas «en este disco» (las que itera SheetJS) distintas de las «totales» (las que contaba la guarda)', () => {
    const entradas = [{ nombre: 'a.xml', datos: bytesDe('uno') }, miente({ nombre: 'b.xml' })];
    rechaza(zipArtesanal(entradas, { entradasEnDisco: 2, entradasTotales: 1 }), /zip dañado/);
  });
  it('F64: un fin de directorio FALSO de 20 bytes al final (SheetJS toma la última firma; la guarda arrancaba 22 bytes antes) apunta a la bomba', () => {
    const ok = armarEntrada({ nombre: 'ok.xml', datos: bytesDe('<ok/>') });
    const trampa = armarEntrada(miente({ nombre: 'trampa.xml' }));
    const okCD = ok.central(0);
    const trampaCD = trampa.central(ok.local.length);
    const cuerpo = unirBytes(ok.local, trampa.local);
    const decoy = armarFin({ entradasEnDisco: 1, tamanoDirectorio: okCD.length, desplazamientoDirectorio: cuerpo.length });
    const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
    const falso20 = Uint8Array.of(0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 1, 0, 1, 0, ...u32(trampaCD.length), ...u32(cuerpo.length + okCD.length));
    rechaza(unirBytes(cuerpo, okCD, trampaCD, decoy, falso20));
  });
  it('F46: un encabezado local con método distinto al del directorio central (SheetJS manda el local) se rechaza', () => {
    rechaza(zipArtesanal([miente({ metodoCentral: 0, comprimidoCentral: 10, comprimidoLocal: 10 })]), /zip dañado/);
  });
  it('un zip truncado, sin fin de directorio, no se puede verificar y se rechaza (en vez de dejarlo pasar)', () => {
    const z = zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('<a/>') }]);
    rechaza(z.subarray(0, z.length - 30), /zip dañado/);
  });
  it('demasiadas partes internas siguen rechazándose', () => {
    const muchas = Array.from({ length: MAX_PARTES + 1 }, (_, i) => ({ nombre: `p${i}.xml`, datos: new Uint8Array(0), crudo: Uint8Array.of(3, 0) }));
    rechaza(zipArtesanal(muchas), /demasiadas partes/);
  });
  it('de punta a punta: matrizDeArchivo rechaza la bomba mentirosa ANTES de dársela a SheetJS', () => {
    const z = zipArtesanal([miente()]);
    expect(() => matrizDeArchivo(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer)).toThrow(LibroRechazado);
  });
});

describe('matrizDeArchivo', () => {
  it('lee un .xlsx real normal', () => {
    const hoja = xlsxUtils.aoa_to_sheet([['placa', 'unidad'], ['AAA-1', 'U1']]);
    const libro = xlsxUtils.book_new();
    xlsxUtils.book_append_sheet(libro, hoja, 'Hoja1');
    const bytes = escribirLibro(libro, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
    expect(matrizDeArchivo(bytes)).toEqual([['placa', 'unidad'], ['AAA-1', 'U1']]);
  });
  it('rechaza una hoja con demasiadas columnas', () => {
    const fila = Array.from({ length: COLUMNAS_MAX_LECTURA + 5 }, (_, i) => `c${i}`);
    const csv = fila.join(',') + '\n';
    expect(() => matrizDeArchivo(new TextEncoder().encode(csv).buffer as ArrayBuffer)).toThrow(/columnas/);
  });
});
