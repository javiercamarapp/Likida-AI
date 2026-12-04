import * as XLSX from 'xlsx';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { exigirZipAcotado, MAX_BYTES_DESCOMPRIMIDOS, ZipNoSeguro } from './zip_seguro';
import { leerPlantillaTms } from './lector_plantilla_tms';
import { prepararContenido } from './contenido';
import { zipArtesanal, armarEntrada, armarFin, ceros, bytesDe, unirBytes } from '../importacion/zip_artesanal.test.util';

function xlsxReal(): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Hoja1');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

/** Cambia en el directorio central lo que la PRIMERA entrada dice que pesará descomprimida (una bomba declara GB en pocos KB). */
function declararDescomprimido(zip: Uint8Array, bytes: number): Uint8Array {
  const copia = new Uint8Array(zip);
  const v = new DataView(copia.buffer);
  for (let i = 0; i < copia.length - 4; i++) {
    if (v.getUint32(i, true) === 0x02014b50) { v.setUint32(i + 24, bytes, true); return copia; }
  }
  throw new Error('sin directorio central');
}

/** Zip de UNA entrada deflate cuyo directorio central declara `declarado` bytes (mentira) y que en realidad infla a `real`. */
function zipMentiroso(real: number, declarado: number): Uint8Array {
  const datos = deflateRawSync(Buffer.alloc(real, 0x41));
  const nombre = Buffer.from('a.xml');
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(datos.length, 18); lh.writeUInt32LE(declarado, 22); lh.writeUInt16LE(nombre.length, 26);
  const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(datos.length, 20); cd.writeUInt32LE(declarado, 24); cd.writeUInt16LE(nombre.length, 28); cd.writeUInt32LE(0, 42);
  const localTotal = Buffer.concat([lh, nombre, datos]);
  const eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10); eocd.writeUInt32LE(46 + nombre.length, 12); eocd.writeUInt32LE(localTotal.length, 16);
  return new Uint8Array(Buffer.concat([localTotal, cd, nombre, eocd]));
}

describe('exigirZipAcotado (A37-S31-05)', () => {
  it('CT-SEG-10: una entrada que declara pocos bytes pero infla por encima del tope se rechaza midiendo el inflado real', () => {
    const tope = 1024 * 1024;
    expect(() => exigirZipAcotado(zipMentiroso(5 * tope, 10), tope)).toThrow(ZipNoSeguro);
    expect(() => exigirZipAcotado(zipMentiroso(5 * tope, 10), tope)).toThrow(/se descomprime a más de/);
  });

  it('CT-SEG-10: un zip hecho a mano que dice la verdad y cabe en el tope pasa', () => {
    expect(() => exigirZipAcotado(zipMentiroso(2048, 2048), 1024 * 1024)).not.toThrow();
  });

  it('un xlsx normal pasa y un archivo que no es zip no se toca', () => {
    expect(() => exigirZipAcotado(xlsxReal())).not.toThrow();
    expect(() => exigirZipAcotado(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]))).not.toThrow();
    expect(() => exigirZipAcotado(new TextEncoder().encode('a,b\n1,2'))).not.toThrow();
  });

  it('un zip que declara más de 100 MB descomprimidos se rechaza ANTES de descomprimir', () => {
    const bomba = declararDescomprimido(xlsxReal(), MAX_BYTES_DESCOMPRIMIDOS + 1);
    expect(() => exigirZipAcotado(bomba)).toThrow(ZipNoSeguro);
    expect(() => exigirZipAcotado(declararDescomprimido(xlsxReal(), 0xffffffff))).toThrow(/demasiado grande/);
  });

  it('un zip truncado (sin directorio central) no se puede verificar y se rechaza', () => {
    const z = xlsxReal();
    expect(() => exigirZipAcotado(z.slice(0, z.length - 40))).toThrow(ZipNoSeguro);
  });

  it('el lector de la plantilla del TMS y la preparación del contenido lo aplican', async () => {
    const bomba = declararDescomprimido(xlsxReal(), MAX_BYTES_DESCOMPRIMIDOS + 1);
    expect(leerPlantillaTms(bomba)).toBeNull();
    await expect(prepararContenido(bomba, 'excel')).rejects.toThrow(/El libro de Excel se descomprime/);
  });
});

// F13: la guarda contaba las entradas del fin de directorio en EOCD+10 (totales), buscaba ese fin en una ventana que arrancaba
// 22 bytes antes del final, tomaba el método y los tamaños del directorio central y solo se activaba con PK\x03\x04; SheetJS
// itera las de EOCD+8 («en este disco»), toma la ÚLTIMA firma de fin de directorio del archivo, manda el método del
// encabezado LOCAL y abre como zip cualquier PK + dos bytes < 9. Cada diferencia era una forma de esconder una bomba.
describe('exigirZipAcotado: cuenta, ubica y mide como SheetJS (F13)', () => {
  const MB = 1024 * 1024;
  const TOPE = 1 * MB;
  const bomba = deflateRawSync(ceros(5 * MB));
  const miente = (extra: object = {}) => ({ nombre: 'xl/worksheets/sheet1.xml', crudo: bomba, tamanoCentral: 10, tamanoLocal: 10, ...extra });
  const rechaza = (bytes: Uint8Array) => expect(() => exigirZipAcotado(bytes, TOPE)).toThrow(ZipNoSeguro);

  it('F13: entradas «en este disco» (EOCD+8, las que itera SheetJS) mayores que las «totales» (EOCD+10, las que contaba la guarda)', () => {
    const ok = { nombre: 'ok.xml', datos: bytesDe('<ok/>') };
    rechaza(zipArtesanal([ok, miente()], { entradasEnDisco: 2, entradasTotales: 1 }));
  });

  it('F13: un fin de directorio FALSO de 20 bytes al final (SheetJS toma la última firma) que apunta a la bomba', () => {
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

  it('F13: método del encabezado local (deflate, lo que usa SheetJS) distinto del que declara el directorio central (guardado)', () => {
    rechaza(zipArtesanal([miente({ metodoCentral: 0, comprimidoCentral: 10, comprimidoLocal: 10 })]));
  });

  it('F13: una bomba sin tamaño declarado (bit 3, central en 0) y una con firma inicial PK\\x01\\x02 se rechazan', () => {
    rechaza(zipArtesanal([miente({ conDescriptor: true, tamanoCentral: 0 })]));
    rechaza(zipArtesanal([miente()], { prefijo: Uint8Array.of(0x50, 0x4b, 0x01, 0x02) }));
  });

  it('un libro real (guardado o comprimido) y un zip honesto con descriptor de datos siguen pasando', () => {
    const ws = XLSX.utils.aoa_to_sheet([['a', 'b'], [1, 2]]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Hoja1');
    for (const compression of [false, true]) {
      expect(() => exigirZipAcotado(new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx', compression }) as ArrayBuffer))).not.toThrow();
    }
    expect(() => exigirZipAcotado(zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('<a/>'.repeat(100)), conDescriptor: true }]), TOPE)).not.toThrow();
  });
});
