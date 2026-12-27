// ═══════════════════════════════════════════════════════════════════════════
// LECTOR SEGURO DE HOJAS DE CÁLCULO: la ÚNICA puerta a `XLSX.read` para un archivo que llega de fuera.
//
// POR QUÉ. La librería (SheetJS 0.20.3) decide el formato por los BYTES, no por la extensión, y abre muchos más de los que Likida
// acepta. Varios de sus lectores repiten celdas según un número escrito en el archivo, así que un archivo de pocos bytes puede pedir
// miles de millones de celdas; `sheetRows` no lo evita. Aquí se identifica el formato, se rechaza lo que no se espera y se mide lo
// que el lector construiría ANTES de llamarlo.
//
// API (firmas exactas)
//   leerLibroSeguro(entrada: ArrayBuffer | Uint8Array, opciones?: OpcionesLibroSeguro): LibroSeguro   → { libro: XLSX.WorkBook, formato }
//   detectarFormatoLibro(entrada: ArrayBuffer | Uint8Array): FormatoLibro                             → 'xlsx' | 'ods' | 'xls' | 'csv'
//   textoCsvSeguro(entrada: ArrayBuffer | Uint8Array, opciones?: OpcionesTextoCsv): string            → texto ya decodificado (sin BOM) y medido
//   class LibroRechazado extends Error { motivo: MotivoLibroRechazado; get esTamano(): boolean }
//   LIMITES_LIBRO: Readonly<LimitesLibro>  (los topes por omisión; cada llamador puede cambiarlos con `opciones.limites`)
//
// USO
//   const { libro, formato } = leerLibroSeguro(buffer, { sheets: 0, sheetRows: 2_001, limites: { maxBytes: 4 * 1024 * 1024 } });
//   · CSV «tipado» (omisión): como siempre lo hizo la librería (1200 → número, 1/2/2026 → fecha serial). `raw: true`: todo texto.
//   · CSV con parser propio: `matrizDeCsvTexto(textoCsvSeguro(bytes, { maxFilas, maxColumnas }))` (`likida/peajes/csv.ts`).
//   · Los mensajes de `LibroRechazado` están en español y se pueden mostrar. `esTamano` distingue «demasiado grande» de «no se pudo leer».
//   · Las fórmulas nunca se interpretan (`cellFormula: false`); se lee el valor guardado.
//
// QUÉ GARANTIZA
//   · Formatos: xlsx/xlsm, ods, xls (contenedor OLE o BIFF suelto) y texto separado. Lo demás (HTML, XML 2003, SYLK, DIF, Lotus, dBASE,
//     RTF, xlsb, Numbers, zip dentro de zip…) se rechaza, venga con la extensión que venga.
//   · Zip: entradas, bytes por entrada, bytes totales y razón, inflando de verdad con tope (`medirZipInflado`).
//   · Antes de interpretar: hojas, celdas, combinaciones, área de hipervínculos, columnas con formato, repeticiones de ODS, cantidad y
//     longitud de cadenas, formatos numéricos y hojas que apuntan a la misma parte.
//   · Después: una `!ref` que declara más de lo presente se recorta a las celdas que hay (`rango: 'sin_tocar'` lo desactiva).
// QUÉ NO: no limita por sí solo las filas de negocio (usa `sheetRows` o `limites.maxFilas`) ni valida el contenido.
// ═══════════════════════════════════════════════════════════════════════════
import * as XLSX from 'xlsx';
import {
  ajustarRangoAPresentes, esZipParaSheetJS, HojaDemasiadoDispersa, medirZipInflado, rangoDeReferencia, ZipInfladoRechazado,
  type LimitesZipInflado, type MotivoZipRechazado,
} from '../likida/importacion/lectura_acotada_libro';

export type FormatoLibro = 'xlsx' | 'ods' | 'xls' | 'csv';

export type MotivoLibroRechazado =
  | 'formato_no_admitido' | 'cifrado' | 'corrupto'
  | 'archivo_grande' | 'comprimido_grande' | 'demasiadas_hojas' | 'demasiadas_filas' | 'demasiadas_columnas' | 'demasiadas_celdas'
  | 'rango_desmedido' | 'texto_desmedido';

const MENSAJES: Record<MotivoLibroRechazado, string> = {
  formato_no_admitido: 'El archivo no es un Excel (.xlsx o .xls), un .ods ni un CSV, aunque su nombre lo diga. Ábrelo y guárdalo como .xlsx.',
  cifrado: 'El archivo está protegido con contraseña. Quítale la contraseña y vuelve a subirlo.',
  corrupto: 'El archivo está dañado o incompleto y no se pudo leer.',
  archivo_grande: 'El archivo pesa demasiado para leerse.',
  comprimido_grande: 'El archivo se descomprimiría a un tamaño desmedido.',
  demasiadas_hojas: 'El libro trae demasiadas hojas para leerse.',
  demasiadas_filas: 'El archivo trae demasiadas filas para leerse.',
  demasiadas_columnas: 'El archivo trae demasiadas columnas para leerse.',
  demasiadas_celdas: 'El archivo trae demasiadas celdas para leerse.',
  rango_desmedido: 'El archivo declara rangos o repeticiones demasiado grandes para leerse.',
  texto_desmedido: 'El archivo trae textos demasiado largos para leerse.',
};
const NO_SON_TAMANO: ReadonlySet<MotivoLibroRechazado> = new Set<MotivoLibroRechazado>(['formato_no_admitido', 'cifrado', 'corrupto']);

/** Lo único que lanza este módulo. `message` se puede mostrar tal cual. */
export class LibroRechazado extends Error {
  constructor(readonly motivo: MotivoLibroRechazado, opciones?: ErrorOptions) {
    super(MENSAJES[motivo], opciones);
    this.name = 'LibroRechazado';
  }
  /** `true` = pasa de un tope; `false` = formato no admitido, protegido o dañado. */
  get esTamano(): boolean { return !NO_SON_TAMANO.has(this.motivo); }
}
/** El motivo concreto de un libro rechazado, listo para mostrarse; `respaldo` si el error es de otra cosa. */
export const mensajeDeLibro = (e: unknown, respaldo: string): string => (e instanceof LibroRechazado ? e.message : respaldo);

function rechazar(motivo: MotivoLibroRechazado, causa?: unknown): never {
  throw new LibroRechazado(motivo, causa === undefined ? undefined : { cause: causa });
}

export interface LimitesLibro {
  /** Bytes del archivo tal como llegó. */
  maxBytes: number;
  /** Topes del zip (xlsx/ods). */
  zip: LimitesZipInflado;
  maxHojas: number;
  /** Filas de un CSV leído sin `sheetRows` (con `sheetRows` se corta ahí y no se rechaza). */
  maxFilas: number;
  /** Columnas de un CSV. */
  maxColumnas: number;
  /** Celdas entre todas las hojas, contando las repetidas de un ODS. */
  maxCeldas: number;
  maxCombinaciones: number;
  /** Celdas que abarcan, sumados, los rangos de hipervínculos. */
  maxCeldasHipervinculo: number;
  /** Cadenas compartidas del libro. */
  maxCadenas: number;
  /** Caracteres de UNA celda (Excel no admite más de 32,767). */
  maxCaracteresCelda: number;
  /** Caracteres sumados de todas las celdas ya leídas: una cadena compartida cuenta cada vez que se usa. */
  maxCaracteresTotal: number;
}

const MB = 1024 * 1024;
export const LIMITES_LIBRO: Readonly<LimitesLibro> = {
  maxBytes: 12 * MB,
  zip: { maxEntradas: 2_000, maxBytesEntrada: 48 * MB, maxBytesTotal: 64 * MB, razonMax: 200, parteChicaBytes: MB },
  maxHojas: 256,
  maxFilas: 1_048_576,
  maxColumnas: 16_384,
  maxCeldas: 2_000_000,
  maxCombinaciones: 50_000,
  maxCeldasHipervinculo: 1_100_000, // una columna entera de Excel (1,048,576) con liga cabe; una hoja entera no
  maxCadenas: 1_000_000,
  maxCaracteresCelda: 100_000,
  maxCaracteresTotal: 50_000_000,
};

export interface OpcionesLibroSeguro {
  /** Filas que se leen por hoja (la librería corta ahí). */
  sheetRows?: number;
  /** Qué hojas se interpretan: índice, nombre o lista. `SheetNames` siempre trae todas. */
  sheets?: number | string | Array<number | string>;
  cellDates?: boolean;
  cellStyles?: boolean;
  /** `false` = no construir el texto con formato (`w`). Úsalo si lees con `raw: true`. */
  cellText?: boolean;
  /** Solo CSV: `true` deja toda celda como texto. */
  raw?: boolean;
  /** Solo CSV: separador; sin valor lo adivina la librería. */
  separador?: string;
  /** Formatos que acepta este llamador (por omisión, los cuatro). */
  formatos?: readonly FormatoLibro[];
  /** `'recortar'` (omisión): una `!ref` desmedida se ajusta a las celdas presentes. `'sin_tocar'`: el llamador la acota. */
  rango?: 'recortar' | 'sin_tocar';
  limites?: Partial<LimitesLibro>;
}

export interface LibroSeguro { libro: XLSX.WorkBook; formato: FormatoLibro }

function comoBytes(entrada: ArrayBuffer | Uint8Array): Buffer {
  return entrada instanceof Uint8Array ? Buffer.from(entrada.buffer, entrada.byteOffset, entrada.byteLength) : Buffer.from(entrada);
}

// ── Formato ─────────────────────────────────────────────────────────────────

const MAGIA_OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const esOle = (b: Buffer): boolean => b.length >= 512 && b.subarray(0, 8).equals(MAGIA_OLE);
/** BIFF suelto (sin contenedor): lo escriben sistemas viejos. Un texto que empieza con tabulador no lo es: su segundo byte es letra. */
const esBiffSuelto = (b: Buffer): boolean => b.length >= 8 && b[0] === 0x09 && b[1] <= 0x08 && b[1] % 2 === 0 && b[3] === 0;

interface ParteLibro { nombre: string; contenido: Uint8Array }

/** Las partes COMO LAS VE LA LIBRERÍA (su mismo lector de contenedores): sin dos opiniones sobre qué trae el archivo. */
function partesDe(b: Buffer): ParteLibro[] {
  let cfb: { FullPaths: string[]; FileIndex: Array<{ content?: ArrayLike<number> }> };
  try { cfb = XLSX.CFB.read(b, { type: 'buffer' }); } catch (e) { return rechazar('corrupto', e); }
  return cfb.FullPaths.map((ruta, i) => {
    const c = cfb.FileIndex[i]?.content ?? [];
    return { nombre: ruta.replace(/^Root Entry\//, '').replace(/\\/g, '/').toLowerCase(), contenido: c instanceof Uint8Array ? c : Uint8Array.from(c) };
  });
}

function formatoDeZip(partes: ParteLibro[]): 'xlsx' | 'ods' {
  const nombres = new Set(partes.map((p) => p.nombre));
  // Un zip dentro del zip (`Index.zip`), Numbers y UOF tienen lectores propios que no respetan estos topes.
  if (partes.some((p) => /(^|\/)(index\.zip|objectdata\.xml|[^/]*\.iwa)$/.test(p.nombre))) rechazar('formato_no_admitido');
  if (nombres.has('meta-inf/manifest.xml')) return nombres.has('content.xml') ? 'ods' : rechazar('formato_no_admitido');
  if (!nombres.has('[content_types].xml') || !partes.some((p) => /workbook[^/]*\.xml$/.test(p.nombre))) rechazar('formato_no_admitido');
  return 'xlsx';
}

/** El texto del CSV: UTF-8, UTF-16 con BOM (el «Texto Unicode» de Excel) o Windows-1252. Lanza si no es texto separado. */
function decodificarCsv(b: Buffer): string {
  let texto: string;
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff)) {
    texto = new TextDecoder(b[0] === 0xff ? 'utf-16le' : 'utf-16be').decode(b);
  } else {
    try { texto = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { texto = new TextDecoder('windows-1252').decode(b); }
  }
  if (texto.charCodeAt(0) === 0xfeff) texto = texto.slice(1);
  texto = texto.replace(/\x1a$/, ''); // fin de archivo de DOS
  exigirTextoSeparado(texto);
  return texto;
}

function exigirTextoSeparado(texto: string): void {
  if (texto.includes('\x00')) rechazar('formato_no_admitido'); // binario (dBASE, Lotus…)
  const inicio = texto.slice(0, 65_536);
  let control = 0;
  for (let i = 0; i < inicio.length; i += 1) {
    const c = inicio.charCodeAt(i);
    if (c < 32 && c !== 9 && c !== 10 && c !== 11 && c !== 12 && c !== 13) control += 1;
  }
  if (control > inicio.length / 100) rechazar('formato_no_admitido');
  const cabeza = texto.slice(0, 1_024).trimStart();
  if (/^(?:<|\{\\rt|%PDF|socialcalc:version:|TABLE[ \t]*\r?\n0,1\b)/i.test(cabeza)) rechazar('formato_no_admitido'); // HTML/XML, RTF, PDF, DIF
  // SYLK. «ID;Placa;…» es un encabezado legítimo: solo es SYLK si además trae sus registros de celda.
  if (/^ID;[PNE]/.test(cabeza) && /(?:^|\n)(?:C|B|F);(?:[^\r\n]{0,80};|)[YX]\d/.test(inicio)) rechazar('formato_no_admitido');
}

/** Qué es el archivo según sus BYTES. Lanza `LibroRechazado('formato_no_admitido')` si no es ninguno de los cuatro. */
export function detectarFormatoLibro(entrada: ArrayBuffer | Uint8Array): FormatoLibro {
  return prepararFormato(comoBytes(entrada), LIMITES_LIBRO.zip).formato;
}

const ZIP_DE_TAMANO: ReadonlySet<MotivoZipRechazado> = new Set<MotivoZipRechazado>(['zip64', 'demasiadas_entradas', 'entrada_grande', 'demasiado_grande', 'razon_desmedida']);

function prepararFormato(b: Buffer, zip: LimitesZipInflado): { formato: FormatoLibro; partes: ParteLibro[]; texto: string } {
  if (esZipParaSheetJS(b)) {
    try { medirZipInflado(b, zip); } catch (e) {
      if (e instanceof ZipInfladoRechazado) return rechazar(ZIP_DE_TAMANO.has(e.motivo) ? 'comprimido_grande' : 'corrupto', e);
      throw e;
    }
    const partes = partesDe(b);
    return { formato: formatoDeZip(partes), partes, texto: '' };
  }
  if (esOle(b)) {
    const partes = partesDe(b);
    if (partes.some((p) => /(^|\/)encryptedpackage$/.test(p.nombre))) rechazar('cifrado');
    const flujos = partes.filter((p) => p.contenido.length > 0 && /(^|\/)(workbook|book)$/.test(p.nombre));
    if (flujos.length === 0) rechazar('formato_no_admitido'); // Word, Quattro, Works…
    return { formato: 'xls', partes: flujos, texto: '' };
  }
  if (esBiffSuelto(b)) return { formato: 'xls', partes: [{ nombre: 'workbook', contenido: b }], texto: '' };
  return { formato: 'csv', partes: [], texto: decodificarCsv(b) };
}

// ── Medición previa ─────────────────────────────────────────────────────────

/** Cuenta coincidencias y corta en cuanto pasa del tope. */
function contar(texto: string, patron: RegExp, tope: number, motivo: MotivoLibroRechazado): number {
  let n = 0;
  patron.lastIndex = 0;
  while (patron.exec(texto) !== null) { n += 1; if (n > tope) rechazar(motivo); }
  return n;
}

/** Celdas que abarca «A1:C3» leído como lo lee la librería (solo mayúsculas y dígitos). Lo ilegible cuenta 1: no se recorre. */
function areaDe(referencia: string): number {
  const m = /^([A-Z]*)(\d*)(?::([A-Z]*)(\d*)|)/.exec(referencia);
  if (!m || m[3] === undefined) return 1;
  const columna = (s: string): number => { let c = 0; for (let i = 0; i < s.length; i += 1) c = c * 26 + s.charCodeAt(i) - 64; return c; };
  const ancho = columna(m[3]) - columna(m[1]) + 1;
  const alto = Number(m[4] || 0) - Number(m[2] || 0) + 1;
  return ancho > 0 && alto > 0 ? ancho * alto : 1;
}

const sinComentarios = (t: string): string => {
  let salida = '';
  let desde = 0;
  for (;;) {
    const ini = t.indexOf('<!--', desde);
    if (ini < 0) return salida + t.slice(desde);
    salida += t.slice(desde, ini);
    const fin = t.indexOf('-->', ini + 4);
    if (fin < 0) return salida;
    desde = fin + 3;
  }
};

/** Una parte como texto de un byte por carácter. UTF-16 se rechaza: la librería sí lo decodifica y aquí no se vería. */
function textoDeParte(p: ParteLibro): string {
  const c = p.contenido;
  if ((c[0] === 0xff && c[1] === 0xfe) || (c[0] === 0xfe && c[1] === 0xff) || (c[1] === 0xfe && c[2] === 0xff)) rechazar('formato_no_admitido');
  return Buffer.from(c.buffer, c.byteOffset, c.byteLength).toString('latin1');
}

/** Se revisan TODAS las partes, no por nombre: qué parte es una hoja lo decide el propio archivo. */
function medirXlsx(partes: ParteLibro[], l: LimitesLibro, o: OpcionesLibroSeguro): void {
  let celdas = 0; let filas = 0; let combinadas = 0; let ligas = 0; let cadenas = 0; let columnas = 0; let formatoMasLargo = 0;
  for (const p of partes) {
    const crudo = textoDeParte(p);
    for (const t of crudo.includes('<!--') ? [crudo, sinComentarios(crudo)] : [crudo]) {
      celdas += contar(t, /<(?:\w+:|)c[ \t\r\n/>]/g, l.maxCeldas - celdas, 'demasiadas_celdas');
      filas += contar(t, /<\/(?:\w+:|)row>/g, l.maxCeldas - filas, 'demasiadas_filas');
      combinadas += contar(t, /<(?:\w+:|)mergeCell\b/g, l.maxCombinaciones - combinadas, 'rango_desmedido');
      cadenas += contar(t, /<\/?(?:\w+:|)(?:si|sstItem)>/g, 2 * l.maxCadenas - cadenas, 'texto_desmedido');
      for (const m of t.matchAll(/<(?:\w+:|)hyperlink [^<>]*>/g)) {
        let area = 1;
        for (const r of m[0].matchAll(/ref\s*=\s*["']?([^"'\s>]*)/gi)) area = Math.max(area, areaDe(r[1]));
        ligas += area;
        if (!(ligas <= l.maxCeldasHipervinculo)) rechazar('rango_desmedido');
      }
      if (o.cellStyles) {
        for (const m of t.matchAll(/<(?:\w+:|)col\b[^<>]*>/g)) {
          const de = (k: string): number => Math.max(0, ...[...m[0].matchAll(new RegExp(`${k}\\s*=\\s*["']?\\s*(\\d+)`, 'gi'))].map((x) => Number(x[1])));
          columnas += Math.max(1, de('max'));
          if (!(columnas <= 4_000_000)) rechazar('rango_desmedido');
        }
      }
      for (const m of t.matchAll(/<(?:\w+:|)t\b[^<>]*>([^<]*)/g)) if (m[1].length > 6 * l.maxCaracteresCelda) rechazar('texto_desmedido');
      for (const m of t.matchAll(/formatCode\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) formatoMasLargo = Math.max(formatoMasLargo, (m[1] ?? m[2]).length);
    }
    if (/(^|\/)[^/]*workbook[^/]*\.xml$/.test(p.nombre)) {
      if (contar(crudo, /<(?:\w+:|)sheet[ \t\r\n]/g, l.maxHojas, 'demasiadas_hojas') === 0) rechazar('corrupto');
      const ids = [...crudo.matchAll(/<(?:\w+:|)sheet[ \t\r\n][^<>]*>/g)].map((m) => /\b(?:\w+:)id\s*=\s*["']([^"']*)/i.exec(m[0])?.[1] ?? '');
      if (new Set(ids).size !== ids.length) rechazar('rango_desmedido');
    }
    // Varias «hojas» que apuntan a la misma parte: cada una se interpretaría otra vez completa.
    if (/workbook[^/]*\.xml\.rels$/.test(p.nombre)) {
      const destinos = [...crudo.matchAll(/<(?:\w+:|)Relationship\b[^<>]*>/g)]
        .map((m) => m[0]).filter((r) => /\/(?:worksheet|chartsheet|dialogsheet|xlMacrosheet)["']/i.test(r))
        .map((r) => destinoNormal(/\bTarget\s*=\s*["']([^"']*)/i.exec(r)?.[1] ?? ''));
      if (new Set(destinos).size !== destinos.length) rechazar('rango_desmedido');
      if (destinos.some((d) => d.endsWith('.bin'))) rechazar('formato_no_admitido');
    }
    if (/(^|\/)(workbook|sheet\d*|sharedstrings|styles)\.bin$/.test(p.nombre)) rechazar('formato_no_admitido'); // xlsb
  }
  if (formatoMasLargo > 4_096 || (o.cellText !== false && formatoMasLargo > 255 && formatoMasLargo * celdas > 128_000_000)) rechazar('texto_desmedido');
}

/** Los dos últimos tramos de una ruta, ya resuelta: «/xl/./worksheets/../worksheets/Sheet1.xml» → «worksheets/sheet1.xml». */
function destinoNormal(ruta: string): string {
  const pila: string[] = [];
  for (const tramo of ruta.replace(/\\/g, '/').toLowerCase().split('/')) {
    if (tramo === '..') pila.pop(); else if (tramo !== '' && tramo !== '.') pila.push(tramo);
  }
  return pila.slice(-2).join('/');
}

/** Lo que la librería reconoce como etiqueta en un ODS (su mismo patrón: otra lectura vería otras celdas). */
// eslint-disable-next-line security/detect-unsafe-regex -- los tramos se delimitan con `=` y comillas: no hay dos formas de repartir el mismo texto.
const ETIQUETA_ODS = /<([\/]?)([^\s?><!\/:"]*:|)([^\s?<>:\/"]+)(?:\s+[^<>=?"'\s]+="[^"]*?")*\s*[\/]?>/g;

function repeticiones(etiqueta: string, eje: 'rows' | 'columns'): number {
  let max = 1;
  const patron = eje === 'rows' ? /number-rows-repeated[^\s="']*\s*=\s*["']?\s*([^"'\s>]*)/gi : /number-columns-repeated[^\s="']*\s*=\s*["']?\s*([^"'\s>]*)/gi;
  for (const m of etiqueta.matchAll(patron)) max = Math.max(max, Number(m[1]) || 0, parseInt(m[1], 10) || 0);
  return max;
}

function medirOds(partes: ParteLibro[], l: LimitesLibro, o: OpcionesLibroSeguro): void {
  let celdas = 0; let hojas = 0; let relleno = 0;
  for (const p of partes) {
    textoDeParte(p); // rechaza UTF-16
    if (!/\.xml$/.test(p.nombre)) continue;
    const t = sinComentarios(Buffer.from(p.contenido.buffer, p.contenido.byteOffset, p.contenido.byteLength).toString('utf8'));
    // Contadores que la librería convierte en texto: espacios repetidos y dígitos de un formato numérico.
    for (const m of t.matchAll(/(?:text:c|(?:decimal-places|-digits)[^\s="']*)\s*=\s*["']\s*([^"']*)/g)) {
      relleno += Math.max(0, Number(m[1]) || 0, parseInt(m[1], 10) || 0);
      if (!(relleno <= 5_000_000)) rechazar('rango_desmedido');
    }
    let filaRepetida = 1;
    ETIQUETA_ODS.lastIndex = 0;
    for (let m = ETIQUETA_ODS.exec(t); m !== null; m = ETIQUETA_ODS.exec(t)) {
      if (m[1] === '/') continue;
      const nombre = m[3].replace(/_[\s\S]*$/, '');
      if (nombre === 'table-row' || nombre === '行') filaRepetida = repeticiones(m[0], 'rows');
      else if (nombre === 'table' || nombre === '工作表') { hojas += 1; if (hojas > l.maxHojas) rechazar('demasiadas_hojas'); }
      else if (nombre === 'table-cell' || nombre === '数据' || (nombre === 'covered-table-cell' && o.cellStyles)) {
        // LibreOffice rellena hasta el final de la hoja con celdas VACÍAS repetidas (`…/>`): la librería solo las salta.
        const vacia = nombre !== 'covered-table-cell' && m[0].endsWith('/>');
        celdas += vacia ? 1 : filaRepetida * repeticiones(m[0], 'columns');
        if (!(celdas <= l.maxCeldas)) rechazar(vacia ? 'demasiadas_celdas' : 'rango_desmedido');
      }
    }
  }
}

/** Registros BIFF cuyo costo no depende de lo que pesan, sino de un rango escrito en ellos. */
function medirXls(flujos: ParteLibro[], l: LimitesLibro, o: OpcionesLibroSeguro): void {
  let hojas = 0; let ligas = 0; let combinadas = 0; let columnas = 0;
  for (const { contenido } of flujos) {
    const v = new DataView(contenido.buffer, contenido.byteOffset, contenido.byteLength);
    const n = v.byteLength;
    for (let p = 0; p + 4 <= n;) {
      const tipo = v.getUint16(p, true); const largo = v.getUint16(p + 2, true); const d = p + 4;
      const u16 = (i: number): number => (d + i + 2 <= n ? v.getUint16(d + i, true) : 0);
      if (tipo === 0x0085) { hojas += 1; if (hojas > l.maxHojas) rechazar('demasiadas_hojas'); }
      else if (tipo === 0x01b8 || tipo === 0x0800) {
        const i = tipo === 0x0800 ? 2 : 0;
        ligas += Math.max(1, u16(i + 2) - u16(i) + 1) * Math.max(1, u16(i + 6) - u16(i + 4) + 1);
        if (ligas > 2 * l.maxCeldasHipervinculo) rechazar('rango_desmedido');
      } else if (tipo === 0x00e5) {
        combinadas += u16(0);
        if (u16(0) * 8 + 2 > largo) rechazar('corrupto');
        if (combinadas > l.maxCombinaciones) rechazar('rango_desmedido');
      } else if (tipo === 0x007d && o.cellStyles) {
        columnas += Math.max(1, u16(2) - u16(0) + 1);
        if (columnas > 4_000_000) rechazar('rango_desmedido');
      } else if ((tipo === 0x041e || tipo === 0x001e) && largo > 2_048) rechazar('texto_desmedido');
      p = d + largo;
    }
  }
}

function medirCsv(texto: string, l: { maxFilas: number; maxColumnas: number; maxCeldas: number; maxCaracteresCelda: number }, separador: string | undefined, hastaFila: number): void {
  const declarado = texto.startsWith('sep=') ? texto[4] : separador; // Excel escribe «sep=;» en la primera línea
  const seps = declarado ? [declarado.charCodeAt(0)] : [44, 59, 9, 124];
  const cuenta = seps.map(() => 0);
  // Como la librería y el parser propio: las comillas solo encierran si la celda EMPIEZA con ellas («tubo de 5"» no abre nada).
  let filas = 0; let celdas = 0; let comillas = false; let entrecomillada = false; let inicioCelda = 0;
  const cerrarFila = (): void => {
    filas += 1;
    const ancho = Math.max(...cuenta) + 1;
    cuenta.fill(0);
    if (ancho > l.maxColumnas) rechazar('demasiadas_columnas');
    celdas += ancho;
    if (celdas > l.maxCeldas) rechazar('demasiadas_celdas');
  };
  for (let i = 0; i < texto.length; i += 1) {
    const c = texto.charCodeAt(i);
    if (i === inicioCelda) entrecomillada = c === 34;
    if (c === 34 && entrecomillada) { comillas = !comillas; continue; }
    if (comillas) { if (i - inicioCelda > l.maxCaracteresCelda) rechazar('texto_desmedido'); continue; }
    if (c === 10 || c === 13) {
      if (c === 13 && texto.charCodeAt(i + 1) === 10) i += 1;
      inicioCelda = i + 1;
      cerrarFila();
      if (filas >= hastaFila) return;
      if (filas > l.maxFilas) rechazar('demasiadas_filas');
      continue;
    }
    const k = seps.indexOf(c);
    if (k >= 0) { cuenta[k] += 1; inicioCelda = i + 1; } else if (i - inicioCelda > l.maxCaracteresCelda) rechazar('texto_desmedido');
  }
  if (texto.length > 0) cerrarFila();
}

// ── Lectura ─────────────────────────────────────────────────────────────────

export interface OpcionesTextoCsv {
  maxBytes?: number; maxFilas?: number; maxColumnas?: number; maxCeldas?: number; maxCaracteresCelda?: number;
  /** Si se conoce; sin valor se cuentan las columnas con «,» «;» tabulador y «|», la que dé más. */
  separador?: string;
}

/** El texto de un CSV, decodificado y medido, para quien usa su propio parser. Lanza si los bytes son de otro formato (también Excel). */
export function textoCsvSeguro(entrada: ArrayBuffer | Uint8Array, opciones: OpcionesTextoCsv = {}): string {
  const { separador, ...topes } = opciones;
  const l = { ...LIMITES_LIBRO, ...definidos(topes) };
  const b = comoBytes(entrada);
  if (b.length > l.maxBytes) rechazar('archivo_grande');
  if (esZipParaSheetJS(b) || esOle(b) || esBiffSuelto(b)) rechazar('formato_no_admitido');
  const texto = decodificarCsv(b);
  medirCsv(texto, l, separador, Infinity);
  return texto;
}

function definidos<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** Lee un libro o CSV de origen ajeno. Lanza SOLO `LibroRechazado`. */
export function leerLibroSeguro(entrada: ArrayBuffer | Uint8Array, opciones: OpcionesLibroSeguro = {}): LibroSeguro {
  const o = opciones;
  const l: LimitesLibro = { ...LIMITES_LIBRO, ...definidos(o.limites ?? {}) };
  let b = comoBytes(entrada);
  if (b.length === 0) rechazar('corrupto');
  if (b.length > l.maxBytes) rechazar('archivo_grande');
  const { formato, partes, texto } = prepararFormato(b, l.zip);
  if (o.formatos && !o.formatos.includes(formato)) rechazar('formato_no_admitido');

  if (formato === 'xlsx') medirXlsx(partes, l, o);
  else if (formato === 'ods') medirOds(partes, l, o);
  else if (formato === 'xls') medirXls(partes, l, o);
  else {
    medirCsv(texto, l, o.separador, o.sheetRows && o.sheetRows > 0 ? o.sheetRows : Infinity);
    // Con el BOM delante la librería va directo a su lector de texto separado: no vuelve a adivinar el formato por los primeros bytes.
    b = Buffer.from(`\ufeff${texto}`, 'utf8');
  }

  let libro: XLSX.WorkBook;
  try {
    libro = XLSX.read(b, definidos({
      type: 'buffer' as const, cellFormula: false, cellHTML: false, bookVBA: false, dense: false,
      sheetRows: o.sheetRows, sheets: o.sheets, cellDates: o.cellDates, cellStyles: o.cellStyles, cellText: o.cellText,
      raw: formato === 'csv' ? o.raw : undefined, FS: formato === 'csv' ? o.separador : undefined,
    }));
  } catch (e) {
    return rechazar(/password|encrypt/i.test(e instanceof Error ? e.message : '') ? 'cifrado' : 'corrupto', e);
  }
  revisarLeido(libro, l, o.rango ?? 'recortar');
  return { libro, formato };
}

function revisarLeido(libro: XLSX.WorkBook, l: LimitesLibro, rango: 'recortar' | 'sin_tocar'): void {
  if (libro.SheetNames.length > l.maxHojas) rechazar('demasiadas_hojas');
  let caracteres = 0;
  for (const nombre of libro.SheetNames) {
    const hoja = libro.Sheets[nombre];
    if (!hoja) continue; // hoja no pedida en `sheets`
    for (const llave in hoja) {
      if (llave.charCodeAt(0) === 33) continue; // «!ref», «!merges»…
      const v: unknown = (hoja[llave] as XLSX.CellObject).v;
      if (typeof v !== 'string') continue;
      if (v.length > l.maxCaracteresCelda) rechazar('texto_desmedido');
      caracteres += v.length;
      if (caracteres > l.maxCaracteresTotal) rechazar('texto_desmedido');
    }
    if (rango === 'sin_tocar') continue;
    try {
      const declarado = rangoDeReferencia(hoja['!ref']);
      if (!declarado) continue;
      const ajustado = ajustarRangoAPresentes(hoja, declarado);
      if (ajustado.e.r !== declarado.e.r || ajustado.e.c !== declarado.e.c) hoja['!ref'] = XLSX.utils.encode_range(ajustado);
    } catch (e) {
      rechazar(e instanceof HojaDemasiadoDispersa ? 'rango_desmedido' : 'corrupto', e);
    }
  }
}
