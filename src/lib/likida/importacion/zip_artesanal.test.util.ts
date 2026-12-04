// ZIPS ARMADOS A MANO para las pruebas de las guardas anti-bomba de descompresión (F2/F57/F64/F46, F3, F13).
//
// Una bomba de verdad no declara la verdad: miente en el directorio central, en el encabezado local, en el conteo de
// entradas o en el fin del directorio, justo donde la guarda y SheetJS leen cosas distintas. Estas piezas arman cada capa por
// separado (local, central, fin) para poder mentir en UNA sin tocar las otras. Los datos comprimidos SON de verdad
// (`deflateRawSync`), así que lo que se «infla» en la prueba es lo que se inflaría en producción.
import { deflateRawSync } from 'node:zlib';

const u16 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff];
const u32 = (n: number): number[] => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
const unir = (...partes: ArrayLike<number>[]): Uint8Array => {
  const total = partes.reduce((s, p) => s + p.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of partes) { out.set(p, o); o += p.length; }
  return out;
};
const texto = (s: string): Uint8Array => new TextEncoder().encode(s);

export interface EntradaArtesanal {
  nombre: string;
  /** Contenido REAL, sin comprimir. */
  datos?: Uint8Array;
  /** 0 = guardado, 8 = deflate (por omisión). Es el método del directorio local y, salvo `metodoCentral`, también del central. */
  metodo?: number;
  metodoCentral?: number;
  /** Bytes que se escriben como datos en lugar de los derivados de `datos` (flujos a mano, p. ej. el vacío `03 00`). */
  crudo?: Uint8Array;
  /** Lo que DECLARA el directorio central (por omisión, lo real). */
  tamanoCentral?: number;
  comprimidoCentral?: number;
  /** Lo que DECLARA el encabezado local (por omisión, lo real; con `conDescriptor`, 0). */
  tamanoLocal?: number;
  comprimidoLocal?: number;
  /** Bandera de bit 3: el local declara 0 y tras los datos va el descriptor con firma (zips «en flujo»). */
  conDescriptor?: boolean;
  flagsLocal?: number;
  extraLocal?: Uint8Array;
  extraCentral?: Uint8Array;
}

export interface EntradaArmada {
  local: Uint8Array;
  /** Construye el registro del directorio central dado el desplazamiento del local dentro del archivo. */
  central: (desplazamientoLocal: number) => Uint8Array;
}

/** Un registro local + sus datos (+ descriptor) y la función que produce su registro central. */
export function armarEntrada(e: EntradaArtesanal): EntradaArmada {
  const nombre = texto(e.nombre);
  const datos = e.datos ?? new Uint8Array(0);
  const metodo = e.metodo ?? 8;
  const comprimidos = e.crudo ?? (metodo === 8 ? deflateRawSync(datos) : datos);
  const usz = e.tamanoCentral ?? datos.length;
  const csz = e.comprimidoCentral ?? comprimidos.length;
  const flags = (e.flagsLocal ?? 0) | (e.conDescriptor ? 8 : 0);
  const uszL = e.tamanoLocal ?? (e.conDescriptor ? 0 : datos.length);
  const cszL = e.comprimidoLocal ?? (e.conDescriptor ? 0 : comprimidos.length);
  const extraL = e.extraLocal ?? new Uint8Array(0);
  const extraC = e.extraCentral ?? new Uint8Array(0);
  const cabecera = unir(
    u32(0x04034b50), u16(20), u16(flags), u16(metodo), u16(0), u16(0x21), u32(0), u32(cszL), u32(uszL),
    u16(nombre.length), u16(extraL.length), nombre, extraL,
  );
  const descriptor = e.conDescriptor ? unir(u32(0x08074b50), u32(0), u32(comprimidos.length), u32(datos.length)) : new Uint8Array(0);
  return {
    local: unir(cabecera, comprimidos, descriptor),
    central: (desplazamientoLocal) => unir(
      u32(0x02014b50), u16(20), u16(20), u16(flags), u16(e.metodoCentral ?? metodo), u16(0), u16(0x21), u32(0), u32(csz), u32(usz),
      u16(nombre.length), u16(extraC.length), u16(0), u16(0), u16(0), u32(0), u32(desplazamientoLocal), nombre, extraC,
    ),
  };
}

export interface OpcionesFin {
  entradasEnDisco: number;
  entradasTotales?: number;
  tamanoDirectorio: number;
  desplazamientoDirectorio: number;
  comentario?: Uint8Array;
}

/** El registro de fin de directorio central (22 bytes + comentario). */
export function armarFin(o: OpcionesFin): Uint8Array {
  const c = o.comentario ?? new Uint8Array(0);
  return unir(
    u32(0x06054b50), u16(0), u16(0), u16(o.entradasEnDisco), u16(o.entradasTotales ?? o.entradasEnDisco),
    u32(o.tamanoDirectorio), u32(o.desplazamientoDirectorio), u16(c.length), c,
  );
}

export interface OpcionesZipArtesanal {
  /** Bytes antes del primer local (desplazan todo): p. ej. una firma `PK\x01\x02` que la guarda no reconoce como zip. */
  prefijo?: Uint8Array;
  comentario?: Uint8Array;
  /** Fin del directorio: entradas «en este disco» (el campo que lee SheetJS) y entradas «totales» (el que leen otras guardas). */
  entradasEnDisco?: number;
  entradasTotales?: number;
}

/** Un zip completo: locales, directorio central y fin. Cada capa miente solo si se le pide. */
export function zipArtesanal(entradas: EntradaArtesanal[], o: OpcionesZipArtesanal = {}): Uint8Array {
  const prefijo = o.prefijo ?? new Uint8Array(0);
  const armadas = entradas.map(armarEntrada);
  const locales: Uint8Array[] = [];
  const centrales: Uint8Array[] = [];
  let pos = prefijo.length;
  for (const a of armadas) {
    locales.push(a.local);
    centrales.push(a.central(pos));
    pos += a.local.length;
  }
  const directorio = unir(...centrales);
  const fin = armarFin({
    entradasEnDisco: o.entradasEnDisco ?? entradas.length, entradasTotales: o.entradasTotales ?? o.entradasEnDisco ?? entradas.length,
    tamanoDirectorio: directorio.length, desplazamientoDirectorio: pos, comentario: o.comentario,
  });
  return unir(prefijo, ...locales, directorio, fin);
}

/** Datos que se inflan a `bytes` ceros: la bomba honesta. Comprimidos pesan ≈ bytes/1000. */
export const ceros = (bytes: number): Uint8Array => new Uint8Array(bytes);

export const bytesDe = (s: string): Uint8Array => texto(s);
export { unir as unirBytes };

const NS = 'http://schemas.openxmlformats.org/';
const parteXml = (nombre: string, xml: string): EntradaArtesanal => ({ nombre, datos: texto(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${xml}`) });

/**
 * Un .xlsx REAL mínimo (lo abre SheetJS) con el XML de hoja que se le pase, tal cual: así una prueba puede declarar una
 * dimensión como `A1:XFD50000` o poner celdas sueltas sin que el escritor de SheetJS recorra el rectángulo entero.
 */
export function libroXlsxMinimoConHoja(xmlHoja: string, opciones: OpcionesZipArtesanal = {}): Uint8Array {
  return zipArtesanal([
    parteXml('[Content_Types].xml', `<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`),
    parteXml('_rels/.rels', `<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    parteXml('xl/workbook.xml', `<workbook xmlns="${NS}spreadsheetml/2006/main" xmlns:r="${NS}officeDocument/2006/relationships"><sheets><sheet name="Hoja1" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    parteXml('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${NS}package/2006/relationships"><Relationship Id="rId1" Type="${NS}officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    parteXml('xl/worksheets/sheet1.xml', `<worksheet xmlns="${NS}spreadsheetml/2006/main">${xmlHoja}</worksheet>`),
  ], opciones);
}

/** Una celda de texto en línea (`t="inlineStr"`) para armar el XML de una hoja a mano. */
export const celdaTexto = (referencia: string, valor: string): string => `<c r="${referencia}" t="inlineStr"><is><t>${valor}</t></is></c>`;
export const celdaNumero = (referencia: string, valor: number): string => `<c r="${referencia}"><v>${valor}</v></c>`;
