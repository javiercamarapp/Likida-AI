import { describe, it, expect } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import {
  esZipParaSheetJS, medirZipInflado, ZipInfladoRechazado, celdaDeDireccion, rangoDeReferencia, acotarRangoHoja, hayCeldasFueraDelRango,
  ajustarRangoAPresentes, CELDAS_MAX_SIN_RECORTE, HojaDemasiadoDispersa, sumarConsumido,
  type LimitesZipInflado, type MotivoZipRechazado,
} from './lectura_acotada_libro';
import { zipArtesanal, armarEntrada, armarFin, ceros, bytesDe, unirBytes } from './zip_artesanal.test.util';

const MB = 1024 * 1024;
const LIM: LimitesZipInflado = { maxEntradas: 50, maxBytesEntrada: 1 * MB, maxBytesTotal: 2 * MB };
/** Una bomba de 5 MB de ceros (≈ 5 KB comprimida): 5 veces el tope por entrada de `LIM`. */
const BOMBA_5MB = deflateRawSync(ceros(5 * MB));

/** El motivo con el que se rechazó un zip, o `null` si pasó. */
function motivoDe(bytes: Uint8Array, limites: LimitesZipInflado = LIM): MotivoZipRechazado | null {
  try { medirZipInflado(bytes, limites); return null; } catch (e) {
    if (e instanceof ZipInfladoRechazado) return e.motivo;
    throw e;
  }
}

function xlsxReal(filas = 20): Uint8Array {
  const aoa: Array<Array<string | number>> = [['placa', 'unidad']];
  for (let i = 0; i < filas; i++) aoa.push([`AAA-${i}`, i]);
  const libro = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(libro, XLSX.utils.aoa_to_sheet(aoa), 'Hoja1');
  return new Uint8Array(XLSX.write(libro, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer);
}

describe('esZipParaSheetJS: el mismo despacho que SheetJS', () => {
  it('reconoce PK + dos bytes menores a 9, no solo PK\\x03\\x04', () => {
    expect(esZipParaSheetJS(Uint8Array.of(0x50, 0x4b, 0x03, 0x04))).toBe(true);
    expect(esZipParaSheetJS(Uint8Array.of(0x50, 0x4b, 0x01, 0x02))).toBe(true);
    expect(esZipParaSheetJS(Uint8Array.of(0x50, 0x4b, 0x05, 0x06))).toBe(true);
    expect(esZipParaSheetJS(Uint8Array.of(0x50, 0x4b, 0x07, 0x08))).toBe(true);
  });
  it('un CSV que empieza con «PK,» o cualquier otro archivo no es zip', () => {
    expect(esZipParaSheetJS(bytesDe('PK,unidad\n1,2\n'))).toBe(false);
    expect(esZipParaSheetJS(Uint8Array.of(0x50, 0x4b, 0x09, 0x00))).toBe(false);
    expect(esZipParaSheetJS(bytesDe('placa,unidad\nAAA,1\n'))).toBe(false);
    expect(esZipParaSheetJS(new Uint8Array(0))).toBe(false);
  });
  it('un contenedor CFB con versión 0.0 se despacha al lector de zip; uno normal, no', () => {
    const cfb = (version: number[]) => {
      const b = new Uint8Array(512);
      b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
      b.set(version, 24);
      return b;
    };
    expect(esZipParaSheetJS(cfb([0, 0, 0, 0]))).toBe(true);
    expect(esZipParaSheetJS(cfb([0x3e, 0, 0x03, 0]))).toBe(false); // un .xls de verdad (OLE2 v3)
    expect(esZipParaSheetJS(cfb([0, 0, 0, 0]).subarray(0, 100))).toBe(false); // demasiado corto para ser CFB
  });
});

describe('medirZipInflado', () => {
  it('un .xlsx real pasa y se mide lo REALMENTE inflado', () => {
    const r = medirZipInflado(xlsxReal(), { maxEntradas: 100, maxBytesEntrada: 8 * MB, maxBytesTotal: 24 * MB });
    expect(r.entradas).toBeGreaterThanOrEqual(3);
    expect(r.bytesInflados).toBeGreaterThan(500);
  });

  it('un zip honesto con entradas guardadas (método 0), una vacía y un descriptor de datos pasa', () => {
    const z = zipArtesanal([
      { nombre: 'a.txt', datos: bytesDe('hola'), metodo: 0 },
      { nombre: 'vacia.xml', datos: new Uint8Array(0), crudo: Uint8Array.of(3, 0) },
      { nombre: 'b.xml', datos: bytesDe('<x>'.repeat(500)), conDescriptor: true },
    ]);
    expect(motivoDe(z)).toBeNull();
    expect(medirZipInflado(z, LIM)).toEqual({ entradas: 3, bytesInflados: 4 + 0 + 1500 });
  });

  it('una bomba HONESTA (declara lo que infla) se rechaza por el tamaño declarado, sin inflarla', () => {
    expect(motivoDe(zipArtesanal([{ nombre: 'xl/worksheets/sheet1.xml', datos: ceros(5 * MB) }]))).toBe('entrada_grande');
  });

  it('una bomba que MIENTE en el directorio central y en el encabezado local se rechaza midiendo lo inflado', () => {
    const z = zipArtesanal([{ nombre: 'xl/worksheets/sheet1.xml', crudo: BOMBA_5MB, tamanoCentral: 10, tamanoLocal: 10 }]);
    expect(motivoDe(z)).toBe('entrada_grande');
  });

  it('una bomba «en flujo» (bit 3: tamaño local 0 y descriptor) que declara 10 o 0 bytes se rechaza', () => {
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', crudo: BOMBA_5MB, conDescriptor: true, tamanoCentral: 10 }]))).toBe('entrada_grande');
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', crudo: BOMBA_5MB, conDescriptor: true, tamanoCentral: 0 }]))).toBe('entrada_grande');
  });

  it('una bomba en una entrada que NO es .xml (cualquier nombre) también se rechaza', () => {
    for (const nombre of ['xl/media/relleno.bin', 'docProps/thumbnail.jpeg', 'x']) {
      expect(motivoDe(zipArtesanal([{ nombre, crudo: BOMBA_5MB, tamanoCentral: 10, tamanoLocal: 10 }]))).toBe('entrada_grande');
    }
  });

  it('un flujo vacío «03 00» con un tamaño local gigante (SheetJS reservaría esos bytes en ceros) se rechaza', () => {
    const z = zipArtesanal([{ nombre: 'a.xml', crudo: Uint8Array.of(3, 0), tamanoCentral: 0, tamanoLocal: 900_000_000 }]);
    expect(motivoDe(z)).toBe('corrupto');
  });

  it('la suma repartida en muchas entradas se rechaza: por lo declarado si es honesta y por el total INFLADO si una miente', () => {
    const honestas = Array.from({ length: 5 }, (_, i) => ({ nombre: `p${i}.xml`, datos: ceros(700 * 1024) }));
    expect(motivoDe(zipArtesanal(honestas))).toBe('demasiado_grande');
    // 2 × 600 KB honestas + una que declara 10 bytes pero infla 900 KB: lo declarado cabe (≈ 1.2 MB de 2 MB), lo inflado no
    const conMentirosa = [
      { nombre: 'p0.xml', datos: ceros(600 * 1024) }, { nombre: 'p1.xml', datos: ceros(600 * 1024) },
      { nombre: 'p2.xml', crudo: deflateRawSync(ceros(900 * 1024)), tamanoCentral: 10, tamanoLocal: 10 },
    ];
    expect(motivoDe(zipArtesanal(conMentirosa))).toBe('demasiado_grande');
  });

  it('una entrada que declara de menos pero infla algo que SÍ cabe también se rechaza: un zip honesto no miente', () => {
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', crudo: deflateRawSync(ceros(300 * 1024)), tamanoCentral: 10, tamanoLocal: 10 }]))).toBe('corrupto');
  });

  it('el fin de directorio con entradas «en este disco» distintas de las «totales» se rechaza (SheetJS itera las primeras)', () => {
    const e = [{ nombre: 'a.xml', datos: bytesDe('uno') }, { nombre: 'b.xml', crudo: BOMBA_5MB, tamanoCentral: 10, tamanoLocal: 10 }];
    expect(motivoDe(zipArtesanal(e, { entradasEnDisco: 2, entradasTotales: 1 }))).toBe('corrupto');
    expect(motivoDe(zipArtesanal(e, { entradasEnDisco: 1, entradasTotales: 2 }))).toBe('corrupto');
  });

  it('un encabezado local con método distinto al del directorio central se rechaza (SheetJS manda el local)', () => {
    const z = zipArtesanal([{ nombre: 'a.xml', crudo: BOMBA_5MB, metodo: 8, metodoCentral: 0, tamanoCentral: 10, comprimidoCentral: 10, tamanoLocal: 10, comprimidoLocal: 10 }]);
    expect(motivoDe(z)).toBe('corrupto');
  });

  it('un fin de directorio FALSO de 20 bytes al final (SheetJS toma la última firma) se mide, no se ignora', () => {
    const ok = armarEntrada({ nombre: 'ok.xml', datos: bytesDe('<ok/>') });
    const bomba = armarEntrada({ nombre: 'bomba.xml', crudo: BOMBA_5MB, tamanoCentral: 10, tamanoLocal: 10 });
    const okCD = ok.central(0);
    const bombaCD = bomba.central(ok.local.length);
    const cuerpo = unirBytes(ok.local, bomba.local);
    const dirOk = cuerpo.length;
    const dirBomba = dirOk + okCD.length;
    const decoy = armarFin({ entradasEnDisco: 1, tamanoDirectorio: okCD.length, desplazamientoDirectorio: dirOk });
    const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
    // 20 bytes: firma, discos, 1 entrada «en este disco», 1 «total», tamaño y desplazamiento del directorio de la BOMBA (sin comentario).
    const falso20 = Uint8Array.of(0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 1, 0, 1, 0, ...u32(bombaCD.length), ...u32(dirBomba));
    const z = unirBytes(cuerpo, okCD, bombaCD, decoy, falso20);
    expect(motivoDe(z)).toBe('entrada_grande'); // el decoy dice «1 entrada honesta»; el falso (el último) apunta a la bomba
  });

  it('los campos zip64, el cifrado, un método desconocido y el exceso de entradas se rechazan', () => {
    const zip64 = Uint8Array.of(1, 0, 16, 0, ...new Array(16).fill(0));
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('x'), extraCentral: zip64 }]))).toBe('zip64');
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('x'), extraLocal: zip64 }]))).toBe('zip64');
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('x'), flagsLocal: 0x0001 }]))).toBe('no_admitido');
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('x'), metodo: 9, crudo: bytesDe('x') }]))).toBe('no_admitido');
    const muchas = Array.from({ length: LIM.maxEntradas + 1 }, (_, i) => ({ nombre: `e${i}.xml`, datos: bytesDe('x') }));
    expect(motivoDe(zipArtesanal(muchas))).toBe('demasiadas_entradas');
  });

  it('un tamaño de 0xFFFFFFFF (marca zip64) en el directorio central se rechaza', () => {
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: bytesDe('x'), tamanoCentral: 0xffffffff }]))).toBe('zip64');
  });

  it('lo truncado, sin fin de directorio, o con datos que no son un flujo deflate válido, se rechaza', () => {
    const z = xlsxReal();
    expect(motivoDe(z.subarray(0, z.length - 40), { maxEntradas: 100, maxBytesEntrada: 8 * MB, maxBytesTotal: 24 * MB })).toBe('corrupto');
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', crudo: bytesDe('esto no es deflate de ningún tipo'), tamanoCentral: 10, tamanoLocal: 10 }]))).toBe('corrupto');
  });

  it('la razón descomprimido/comprimido solo se juzga en las partes que no son chicas', () => {
    const lim: LimitesZipInflado = { maxEntradas: 10, maxBytesEntrada: 8 * MB, maxBytesTotal: 16 * MB, razonMax: 200, parteChicaBytes: 1 * MB };
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: ceros(3 * MB) }]), lim)).toBe('razon_desmedida');
    expect(motivoDe(zipArtesanal([{ nombre: 'a.xml', datos: ceros(500 * 1024) }]), lim)).toBeNull();
  });
});

describe('dimensión de la hoja (F8)', () => {
  it('celdaDeDireccion y rangoDeReferencia leen la notación A1', () => {
    expect(celdaDeDireccion('A1')).toEqual({ r: 0, c: 0 });
    expect(celdaDeDireccion('XFD50000')).toEqual({ r: 49_999, c: 16_383 });
    expect(celdaDeDireccion('$B$3')).toEqual({ r: 2, c: 1 });
    expect(celdaDeDireccion('!ref')).toBeNull();
    expect(celdaDeDireccion('1A')).toBeNull();
    expect(rangoDeReferencia('A1:XFD50000')).toEqual({ s: { r: 0, c: 0 }, e: { r: 49_999, c: 16_383 } });
    expect(rangoDeReferencia('C4')).toEqual({ s: { r: 3, c: 2 }, e: { r: 3, c: 2 } });
    expect(rangoDeReferencia(undefined)).toBeNull();
  });

  it('acotarRangoHoja recorta el rectángulo declarado a las columnas (y filas) topadas, desde su esquina', () => {
    const r = acotarRangoHoja('B2:XFD50000', { maxColumnas: 64, maxFilas: 100 });
    expect(r).toMatchObject({ s: { r: 1, c: 1 }, e: { r: 100, c: 64 }, columnasDeclaradas: 16_383, filasDeclaradas: 49_999, recortado: true });
    const sinFilas = acotarRangoHoja('A1:XFD50000', { maxColumnas: 64 });
    expect(sinFilas?.e).toEqual({ r: 49_999, c: 63 });
  });

  it('una hoja dentro del tope no se recorta, y una sin rectángulo da null', () => {
    expect(acotarRangoHoja('A1:E500', { maxColumnas: 64 })).toMatchObject({ e: { r: 499, c: 4 }, recortado: false });
    expect(acotarRangoHoja(undefined, { maxColumnas: 64 })).toBeNull();
  });

  it('hayCeldasFueraDelRango distingue un rectángulo declarado de más de datos reales fuera del tope', () => {
    const rango = acotarRangoHoja('A1:XFD3', { maxColumnas: 64 })!;
    expect(hayCeldasFueraDelRango({ '!ref': 'A1:XFD3', A1: { v: 1 }, B3: { v: 2 } }, rango)).toBe(false);
    expect(hayCeldasFueraDelRango({ '!ref': 'A1:XFD3', A1: { v: 1 }, XFD1: { v: 2 } }, rango)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// T1: `acotarRangoHoja` fallaba ABIERTO. Solo entendía columnas de 1-3 letras y filas de 1-7 dígitos; cualquier otra `!ref` daba
// null y los tres llamadores lo leían como «sin rectángulo» = sin límite (un .xlsx de 1.5 KB con `A1:ZZZZ20` → 2.3 s y +613 MB; un
// CSV de 12 MB de comas → `A1:AAMWTE1` → 7.2 s y 2 GB). Estas pruebas son deterministas: miran el rectángulo, no el reloj.
// ═══════════════════════════════════════════════════════════════════════════
describe('T1: la dimensión declarada se acota sobre NÚMEROS, sin importar cuántas letras o dígitos use', () => {
  /** El motivo con el que se rechazó una `!ref`, `null` si se interpretó. */
  function motivoDeRango(referencia: string): MotivoZipRechazado | 'otro' | null {
    try { acotarRangoHoja(referencia, { maxColumnas: 64, maxFilas: 100 }); return null; } catch (e) { return e instanceof ZipInfladoRechazado ? e.motivo : 'otro'; }
  }

  it('celdaDeDireccion lee columnas de más de 3 letras y filas de más de 7 dígitos', () => {
    expect(celdaDeDireccion('ZZZZ20')).toEqual({ r: 19, c: 475_253 });
    expect(celdaDeDireccion('AAMWTE1')).toEqual({ r: 0, c: 12_582_912 });
    expect(celdaDeDireccion('B12582914')).toEqual({ r: 12_582_913, c: 1 });
    expect(celdaDeDireccion('$ZZZZ$20')).toEqual({ r: 19, c: 475_253 });
    expect(celdaDeDireccion('xfd1')).toEqual({ r: 0, c: 16_383 });
    for (const noEs of ['', '$', 'A', '12', 'A1B', 'A-1', 'A1:B2', '!ref', '1A']) expect(celdaDeDireccion(noEs), noEs).toBeNull();
  });

  it('rangoDeReferencia lee `A1:ZZZZ20`, `A1:B99999999` y `A1:AAMWTE1` (antes: null = sin límite)', () => {
    expect(rangoDeReferencia('A1:ZZZZ20')).toEqual({ s: { r: 0, c: 0 }, e: { r: 19, c: 475_253 } });
    expect(rangoDeReferencia('A1:B99999999')).toEqual({ s: { r: 0, c: 0 }, e: { r: 99_999_998, c: 1 } });
    expect(rangoDeReferencia('A1:AAMWTE1')).toEqual({ s: { r: 0, c: 0 }, e: { r: 0, c: 12_582_912 } });
  });

  it('acotarRangoHoja topa esos rectángulos en columnas y en filas', () => {
    expect(acotarRangoHoja('A1:ZZZZ20', { maxColumnas: 200 })).toMatchObject({ e: { r: 19, c: 199 }, columnasDeclaradas: 475_254, recortado: true });
    expect(acotarRangoHoja('A1:B99999999', { maxColumnas: 200, maxFilas: 2001 })).toMatchObject({ e: { r: 2000, c: 1 }, filasDeclaradas: 99_999_999, recortado: true });
    expect(acotarRangoHoja('A1:AAMWTE1', { maxColumnas: 61, maxFilas: 2001 })).toMatchObject({ e: { r: 0, c: 60 }, columnasDeclaradas: 12_582_913, recortado: true });
  });

  it('una `!ref` que EXISTE y no se puede interpretar se rechaza: nunca es «sin límite»', () => {
    const noFinito = [`A1:${'Z'.repeat(400)}1`, `A1:B${'9'.repeat(400)}`];
    for (const referencia of ['basura', 'A1:', ':B2', 'B2:A1', 'C3:B3', ...noFinito]) expect(motivoDeRango(referencia), referencia.slice(0, 16)).toBe('corrupto');
  });

  it('sin `!ref` la hoja está vacía: null (no hay nada que acotar); con una normal todo sigue como siempre', () => {
    for (const referencia of [undefined, null, '']) expect(acotarRangoHoja(referencia, { maxColumnas: 64 }), String(referencia)).toBeNull();
    expect(rangoDeReferencia(null)).toBeNull();
    expect(acotarRangoHoja('B2:E500', { maxColumnas: 64, maxFilas: 1000 })).toEqual({
      s: { r: 1, c: 1 }, e: { r: 499, c: 4 }, columnasDeclaradas: 4, filasDeclaradas: 499, recortado: false,
    });
  });

  it('hayCeldasFueraDelRango ve las celdas de más de 3 letras: antes se ignoraban como «no celdas»', () => {
    const rango = acotarRangoHoja('A1:ZZZZ3', { maxColumnas: 64 })!;
    expect(hayCeldasFueraDelRango({ A1: { v: 1 }, B3: { v: 2 } }, rango)).toBe(false);
    expect(hayCeldasFueraDelRango({ A1: { v: 1 }, ZZZZ1: { v: 2 } }, rango)).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// T3: con el ancho ya topado queda el ÁREA: `A1:GR60000` con UNA celda (2 KB) declara 12 M de celdas y `defval: ''` las materializaba.
// ═══════════════════════════════════════════════════════════════════════════
describe('T3: el rectángulo se recorta a las celdas presentes cuando su área pasa del presupuesto', () => {
  const hojaDe = (celdas: Record<string, unknown>) => ({ '!ref': 'A1:GR60000', ...celdas });
  const rangoGrande = () => acotarRangoHoja('A1:GR60000', { maxColumnas: 200 })!;

  it('una dimensión enorme con UNA celda se pide del tamaño de las celdas presentes', () => {
    const rango = rangoGrande();
    expect(rango.recortado).toBe(false); // cabe en el ancho: lo que sobra es el ÁREA, no las columnas
    expect(ajustarRangoAPresentes(hojaDe({ A1: { v: 'x' } }), rango)).toEqual({ s: { r: 0, c: 0 }, e: { r: 0, c: 0 } });
  });

  it('la envolvente cubre todas las celdas presentes, también con filas y columnas intermedias vacías', () => {
    expect(ajustarRangoAPresentes(hojaDe({ A1: { v: 1 }, D3: { v: 2 }, B10: { v: 3 } }), rangoGrande())).toEqual({ s: { r: 0, c: 0 }, e: { r: 9, c: 3 } });
  });

  it('las llaves que no son celdas (`!merges`, `!cols`…) no cuentan', () => {
    const hoja = hojaDe({ A1: { v: 1 }, '!merges': [{ s: { r: 0, c: 0 }, e: { r: 9, c: 9 } }], '!cols': [{ wch: 10 }] });
    expect(ajustarRangoAPresentes(hoja, rangoGrande()).e).toEqual({ r: 0, c: 0 });
  });

  it('las celdas fuera del rectángulo acotado cuentan para la envolvente, pero el fin nunca crece más allá del acotado', () => {
    const rango = acotarRangoHoja('A1:XFD60000', { maxColumnas: 200 })!;
    // La última fila con celda es la 15,000: la envolvente (15,000 × 200 = 3 M) cabe en el presupuesto, así que se pide tal cual. Con la última
    // fila en la 60,000 serían 12 M y la hoja se rechaza: ver «T3 (resto)».
    const hoja = { A1: { v: 1 }, XFD1: { v: 2 }, A15000: { v: 3 } };
    expect(ajustarRangoAPresentes(hoja, rango).e).toEqual({ r: 14_999, c: 199 }); // sigue viéndose ANCHA: el llamador puede avisarlo
  });

  it('por debajo del presupuesto NO se toca: un libro normal se lee igual, relleno final incluido', () => {
    const chico = acotarRangoHoja('A1:J100', { maxColumnas: 200 })!;
    expect(ajustarRangoAPresentes({ A1: { v: 1 } }, chico)).toEqual({ s: { r: 0, c: 0 }, e: { r: 99, c: 9 } });
    const justo = acotarRangoHoja(`A1:B${CELDAS_MAX_SIN_RECORTE / 2}`, { maxColumnas: 200 })!;
    expect(ajustarRangoAPresentes({ A1: { v: 1 } }, justo).e).toEqual(justo.e);
    const pasado = acotarRangoHoja(`A1:B${CELDAS_MAX_SIN_RECORTE / 2 + 1}`, { maxColumnas: 200 })!;
    expect(ajustarRangoAPresentes({ A1: { v: 1 } }, pasado).e).toEqual({ r: 0, c: 0 });
  });

  it('el presupuesto cubre el catálogo más grande que se acepta (50,000 filas × 64 columnas)', () => {
    expect(50_000 * 64).toBeLessThanOrEqual(CELDAS_MAX_SIN_RECORTE);
  });

  it('en modo denso (`!data`) las celdas no son llaves: el rectángulo se deja tal cual, no se pierden datos', () => {
    const denso = { '!ref': 'A1:GR60000', '!data': [[{ v: 'x' }]] };
    expect(ajustarRangoAPresentes(denso, rangoGrande())).toEqual({ s: { r: 0, c: 0 }, e: { r: 59_999, c: 199 } });
  });

  it('una hoja sin celdas con una dimensión enorme se pide de una sola celda (la de inicio)', () => {
    expect(ajustarRangoAPresentes({ '!ref': 'A1:GR60000' }, rangoGrande())).toEqual({ s: { r: 0, c: 0 }, e: { r: 0, c: 0 } });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// T3 (resto) y P3: la envolvente tiene un tope DURO de área. La regla anterior (rechazar solo con menos del 1 % de celdas) se evadía: 122,001 celdas
// en 61,000 × 200 costaban 6-9 s de CPU y ~1 GB, y una hoja de 8 columnas × 60,000 más UNA celda en GR, 11 s y 1.7 GB.
// ═══════════════════════════════════════════════════════════════════════════
describe('T3 (resto): una envolvente que pasa del presupuesto se rechaza, tenga las celdas que tenga', () => {
  /** `columnas` llenas de `filas` filas, más lo que se pida en `extra`. */
  const lleno = (filas: number, columnas: string[], extra: Record<string, unknown> = {}): Record<string, unknown> => {
    const h: Record<string, unknown> = { ...extra };
    for (let i = 1; i <= filas; i++) for (const c of columnas) h[`${c}${i}`] = { v: i };
    return h;
  };

  it('dos celdas lejanas (A1 y GR60000) se rechazan en vez de construir 12 M de celdas', () => {
    const rango = acotarRangoHoja('A1:GR60000', { maxColumnas: 200 })!;
    expect(() => ajustarRangoAPresentes({ '!ref': 'A1:GR60000', A1: { v: 'x' }, GR60000: { v: 'y' } }, rango)).toThrow(HojaDemasiadoDispersa);
  });

  it('pasar del 1 % de celdas ya no la salva: dos columnas llenas y una celda lejana a lo ancho (P3)', () => {
    const rango = acotarRangoHoja('A1:GR20500', { maxColumnas: 200 })!; // 4.1 M de celdas con 41,001 presentes
    expect(() => ajustarRangoAPresentes(lleno(20_500, ['A', 'B'], { GR1: { v: 'ancho' } }), rango)).toThrow(HojaDemasiadoDispersa);
  });

  it('ocho columnas × 60,000 filas se piden tal cual (480 mil celdas); con UNA celda en GR se rechazan (P3)', () => {
    const rango = acotarRangoHoja('A1:GR60000', { maxColumnas: 200 })!;
    const hoja = lleno(60_000, ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
    expect(ajustarRangoAPresentes(hoja, rango)).toEqual({ s: { r: 0, c: 0 }, e: { r: 59_999, c: 7 } });
    hoja.GR1 = { v: 'suelta' };
    expect(() => ajustarRangoAPresentes(hoja, rango)).toThrow(HojaDemasiadoDispersa);
  });

  it('el tope es exacto: en el presupuesto pasa y una fila más se rechaza (a escala chica: 100 celdas)', () => {
    const rango = acotarRangoHoja('A1:J100', { maxColumnas: 200 })!;
    expect(ajustarRangoAPresentes({ A1: { v: 1 }, J10: { v: 1 } }, rango, 100).e).toEqual({ r: 9, c: 9 });
    expect(() => ajustarRangoAPresentes({ A1: { v: 1 }, J11: { v: 1 } }, rango, 100)).toThrow(HojaDemasiadoDispersa);
  });

  it('las celdas fuera del rectángulo acotado no estiran la envolvente más allá de él', () => {
    const rango = acotarRangoHoja('A1:AZ100', { maxColumnas: 5 })!; // acotado a 500 celdas
    expect(ajustarRangoAPresentes({ A1: { v: 1 }, Z2: { v: 1 } }, rango, 100).e).toEqual({ r: 1, c: 4 });
  });

  it('por debajo del presupuesto no se rechaza nada, ni con una sola celda: el catálogo más grande (A1:BL50000) y un libro de 20,000 × 10 se piden iguales', () => {
    const catalogo = acotarRangoHoja('A1:BL50000', { maxColumnas: 64 })!; // 3.2 M ≤ 4 M
    expect(ajustarRangoAPresentes({ A1: { v: 1 } }, catalogo)).toEqual({ s: { r: 0, c: 0 }, e: { r: 49_999, c: 63 } });
    const normal = acotarRangoHoja('A1:J20000', { maxColumnas: 200 })!; // 200,000
    expect(ajustarRangoAPresentes({ A1: { v: 1 } }, normal)).toEqual({ s: { r: 0, c: 0 }, e: { r: 19_999, c: 9 } });
  });

  it('en modo denso (`!data`) no se rechaza: no hay llaves que contar y el rectángulo se deja', () => {
    const denso = { '!ref': 'A1:GR60000', '!data': [[{ v: 'x' }]] };
    expect(ajustarRangoAPresentes(denso, acotarRangoHoja('A1:GR60000', { maxColumnas: 200 })!).e).toEqual({ r: 59_999, c: 199 });
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// T2: la guarda acotaba la SALIDA y el número de entradas, no el INPUT consumido ni los solapes. Varias entradas (con `extra` local de
// relleno) pueden EMPEZAR en una misma cadena de bloques deflate vacíos: salida 0 B, pasa todos los topes, y cada entrada recorre la
// cadena otra vez; la propia guarda era el amplificador (3 MB × 2,000 entradas = 38 s de CPU síncrona antes de que SheetJS tocara nada).
// ═══════════════════════════════════════════════════════════════════════════
const u16 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff];
const u32 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

/**
 * `entradas` entradas deflate cuyos encabezados locales se SOLAPAN: el campo «extra» de cada uno llega justo hasta el inicio de UNA
 * cadena de bloques deflate vacíos (`02 08 20 80 00` = 4 bloques vacíos en 5 bytes, y un bloque final `03 00`) y el encabezado
 * siguiente cae dentro de ese «extra». Salida de 0 bytes; el archivo trae la cadena UNA vez y cada entrada la recorre entera.
 */
function zipCadenaCompartida(entradas: number, bytesCadena: number): Uint8Array {
  const grupos = Math.floor(bytesCadena / 5);
  const cadena = new Uint8Array(grupos * 5 + 2);
  for (let g = 0; g < grupos; g++) cadena.set([0x02, 0x08, 0x20, 0x80, 0x00], g * 5);
  cadena.set([0x03, 0x00], grupos * 5);
  const nombre = (i: number) => bytesDe(`${String(i).padStart(4, '0')}.x`);
  const largoNombre = nombre(0).length;
  const paso = 30 + largoNombre + 4; // encabezado local + nombre + la cabecera (id, largo) del campo extra
  const inicioCadena = entradas * paso;
  const cuerpo = new Uint8Array(inicioCadena + cadena.length);
  const centrales: Uint8Array[] = [];
  for (let i = 0; i < entradas; i++) {
    const lh = i * paso;
    const extra = inicioCadena - (lh + 30 + largoNombre);
    cuerpo.set([...u32(0x04034b50), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0x21), ...u32(0), ...u32(cadena.length), ...u32(0), ...u16(largoNombre), ...u16(extra)], lh);
    cuerpo.set(nombre(i), lh + 30);
    cuerpo.set([...u16(0xcafe), ...u16(extra - 4)], lh + 30 + largoNombre); // un campo extra de id desconocido, de relleno
    centrales.push(Uint8Array.of(
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0), ...u16(8), ...u16(0), ...u16(0x21), ...u32(0), ...u32(cadena.length), ...u32(0),
      ...u16(largoNombre), ...u16(0), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(lh), ...nombre(i),
    ));
  }
  cuerpo.set(cadena, inicioCadena);
  const directorio = unirBytes(...centrales);
  return unirBytes(cuerpo, directorio, armarFin({ entradasEnDisco: entradas, tamanoDirectorio: directorio.length, desplazamientoDirectorio: cuerpo.length }));
}

describe('T2: el INPUT que se lee también se acota (cadenas deflate compartidas entre entradas)', () => {
  const LIM_CADENA: LimitesZipInflado = { maxEntradas: 2000, maxBytesEntrada: 48 * MB, maxBytesTotal: 64 * MB, razonMax: 200, parteChicaBytes: 1 * MB };

  it('el zip armado es válido para quien lo lee por entrada: UNA entrada con la cadena pasa (salida 0 B), lo que se rechaza es el solape', () => {
    const z = zipCadenaCompartida(1, 300_000);
    expect(medirZipInflado(z, LIM_CADENA)).toEqual({ entradas: 1, bytesInflados: 0 });
  });

  it('varias entradas que empiezan en la MISMA cadena se rechazan: lo leído entre todas pasa del tamaño del archivo', () => {
    // 60 entradas × 300 KB de cadena = 18 MB de input sobre un archivo de 300 KB. Sin el arreglo: se acepta (≈ 0.1 s).
    const z = zipCadenaCompartida(60, 300_000);
    expect(z.length).toBeLessThan(310_000);
    expect(motivoDe(z, LIM_CADENA)).toBe('corrupto');
  });

  it('dos entradas bastan: la segunda repite lo que la primera ya consumió', () => {
    expect(motivoDe(zipCadenaCompartida(2, 300_000), LIM_CADENA)).toBe('corrupto');
  });

  it('un zip normal de varias entradas (un .xlsx real con miles de filas) sigue aceptándose', () => {
    const z = xlsxReal(2000);
    const r = medirZipInflado(z, { maxEntradas: 100, maxBytesEntrada: 8 * MB, maxBytesTotal: 24 * MB });
    expect(r.entradas).toBeGreaterThanOrEqual(3);
    expect(r.bytesInflados).toBeGreaterThan(20_000);
  });

  it('un zip honesto con descriptor de datos (bit 3), entradas guardadas y campos extra de relleno sigue aceptándose', () => {
    const entradas = Array.from({ length: 12 }, (_, i) => ({
      nombre: `xl/worksheets/sheet${i}.xml`,
      datos: bytesDe(`<row r="${i}"/>`.repeat(2000)),
      conDescriptor: i % 2 === 0,
      ...(i % 3 === 0 ? { extraLocal: Uint8Array.of(0xfe, 0xca, 4, 0, 1, 2, 3, 4) } : {}),
    }));
    const z = zipArtesanal([...entradas, { nombre: 'guardada.bin', datos: bytesDe('x'.repeat(5000)), metodo: 0 }, { nombre: 'vacia.xml', datos: new Uint8Array(0), crudo: Uint8Array.of(3, 0) }]);
    expect(motivoDe(z, LIM_CADENA)).toBeNull();
  });

  it('lo que sobra después del flujo de una entrada (relleno hasta la siguiente) no se cuenta como leído', () => {
    // Cada entrada lleva 50 KB de relleno tras su flujo: el archivo es grande, pero lo CONSUMIDO por los flujos es poco.
    const entradas = Array.from({ length: 6 }, (_, i) => ({ nombre: `p${i}.xml`, crudo: unirBytes(deflateRawSync(bytesDe('<a/>'.repeat(100))), new Uint8Array(50_000)), tamanoCentral: 400, tamanoLocal: 400 }));
    expect(motivoDe(zipArtesanal(entradas), LIM_CADENA)).toBeNull();
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// T2 (resto, repaso del revisor): `consumido += engine.bytesWritten` daba por bueno lo que zlib devolviera. Si no fuera un número finito
// (`NaN`, `undefined`…) la cuenta quedaba en `NaN`, `NaN > tamaño` es falso y la guarda de solapes se apagaba SIN error. Aquí la función
// pura; que el camino real la use lo prueba `lectura_acotada_libro_motor.test.ts`, que sustituye el motor de zlib.
// ═══════════════════════════════════════════════════════════════════════════
describe('T2 (resto): `sumarConsumido` falla cerrado ante lo que zlib no debería devolver', () => {
  it('suma un valor normal, también el 0 (una entrada vacía consume 0 bytes de lo que sobra)', () => {
    expect(sumarConsumido(0, 5)).toBe(5);
    expect(sumarConsumido(10, 5)).toBe(15);
    expect(sumarConsumido(10, 0)).toBe(10);
  });

  it.each([
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['un negativo', -1],
    ['undefined', undefined],
    ['null', null],
    ['un texto numérico', '12'],
    ['un objeto', {}],
  ])('rechaza %s como corrupto en vez de dejar la cuenta en un valor que apaga la guarda', (_nombre, valor) => {
    let rechazo: unknown = null;
    try { sumarConsumido(10, valor); } catch (e) { rechazo = e; }
    expect(rechazo).toBeInstanceOf(ZipInfladoRechazado);
    expect((rechazo as ZipInfladoRechazado).motivo).toBe('corrupto');
  });
});
