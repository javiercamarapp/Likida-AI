// ═══════════════════════════════════════════════════════════════════════════
// LECTOR UNIVERSAL DE ARCHIVOS del chat (12-ago-2026: "quiero que tenga
// capacidad para leer cualquier tipo de archivo").
//
// Convierte lo que el contralor adjunte en un EXTRACTO de texto/estructura
// acotado que viaja con la conversación: el agente lo analiza y sus cifras
// cuentan como respaldo de la guardia (vienen del archivo del usuario, no
// de la imaginación del modelo).
//
// TOPES A PROPÓSITO: el extracto viaja en cada turno del chat y se paga por
// token. 15k caracteres ≈ 4k tokens ≈ $0.0012 extra por turno en flash-lite
// — más que suficiente para análisis, imposible de convertir en factura.
//
// Lo que NO se reconoce se dice honesto — nunca se finge haber leído.
// ═══════════════════════════════════════════════════════════════════════════

import * as XLSX from 'xlsx';
import { LIMITES_ZIP } from '../buzon/zip_seguro';
import { esZipParaSheetJS, medirZipInflado, ZipInfladoRechazado, type LimitesZipInflado, type MotivoZipRechazado } from '../importacion/lectura_acotada_libro';

export const MAX_EXTRACTO = 15_000;
const MAX_FILAS_HOJA = 60;
const MAX_HOJAS = 5;
export const MAX_PAGINAS_PDF = 25;
/** F40: bytes de un PDF que se leen en proceso, como máximo. Mismo tope que el del buzón (`MAX_PDF_BYTES` de `buzon/pdf_factura.ts`):
 *  un estado de cuenta o un desglose con texto pesa unos cientos de KB. Por el chat nunca llega más de ~3 MB (`MAX_BASE64`). */
export const MAX_BYTES_PDF_LECTOR = 10 * 1024 * 1024;
/** F40: plazo para extraer el texto de un PDF. La ruta del chat vive 60 s (`maxDuration`): 20 s deja margen para responder. Cifra
 *  NUEVA (decisión de Javier). Corta lo que se queda esperando; una página que consume CPU sin ceder no se puede interrumpir aquí. */
export const PLAZO_LECTURA_PDF_MS = 20_000;

export interface ArchivoLeido {
  /** Qué clase de contenido resultó — la UI y el agente ajustan su lectura. */
  clase: 'pdf' | 'hoja' | 'cfdi' | 'texto';
  titulo: string;
  /** El contenido acotado que viaja al agente. */
  extracto: string;
  /** Meta legible para el globo de confirmación en el chat. */
  meta: Array<[string, string | number]>;
}

export class ArchivoNoSoportado extends Error {
  constructor(public extension: string) {
    super(`formato no soportado: ${extension}`);
    this.name = 'ArchivoNoSoportado';
  }
}

/** A37-S10-04: el libro descomprimido (o su dimensión declarada) pasa de lo que se puede leer con seguridad. F40: también un PDF
 *  que pesa de más o tarda de más en leerse (`tipo: 'pdf'`); los llamadores lo distinguen para decir la verdad al usuario.
 *  `causa`: `'peso'` (por omisión) es lo que pesa o se descomprime de más; `'plazo'` es un PDF cuya lectura no terminó a tiempo, que
 *  puede pesar poco: a ese no se le dice «pesa demasiado». */
export class ArchivoDemasiadoGrande extends Error {
  constructor(public motivo: string, public tipo: 'libro' | 'pdf' = 'libro', public causa: 'peso' | 'plazo' = 'peso') {
    super(`archivo demasiado grande: ${motivo}`);
    this.name = 'ArchivoDemasiadoGrande';
  }
}

/** F3: topes de un libro que llega al chat: los del lector seguro de zips del buzón (por parte, total y razón de compresión). */
const LIMITES_LIBRO_CHAT: LimitesZipInflado = {
  maxEntradas: 500,
  maxBytesEntrada: LIMITES_ZIP.maxBytesEntrada,
  maxBytesTotal: LIMITES_ZIP.maxBytesTotal,
  razonMax: LIMITES_ZIP.maxRazon,
  parteChicaBytes: LIMITES_ZIP.pisoRazon,
};
/** Rechazos de la medición que significan «demasiado grande»; el resto (zip dañado, cifrado, método raro) es un archivo ilegible. */
const MOTIVOS_DE_TAMANO: ReadonlySet<MotivoZipRechazado> = new Set<MotivoZipRechazado>([
  'zip64', 'demasiadas_entradas', 'entrada_grande', 'demasiado_grande', 'razon_desmedida',
]);

/** Tope de filas × columnas declaradas por una hoja antes de materializarla. Una hoja honesta de 60 filas visibles
 *  cabe de sobra; `A1:XFD1048576` declarada en un archivo de pocos KB no. */
const MAX_COLUMNAS_HOJA = 200;

function recortar(s: string): string {
  const limpio = s.replace(/\x00/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return limpio.length > MAX_EXTRACTO ? `${limpio.slice(0, MAX_EXTRACTO)}\n…[recortado: el archivo sigue]` : limpio;
}

function extensionDe(nombre: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(nombre.trim());
  return (m?.[1] ?? '').toLowerCase();
}

// ── PDF ─────────────────────────────────────────────────────────────────────

async function leerPdf(nombre: string, buffer: Buffer): Promise<ArchivoLeido> {
  // F40: el PDF lo analiza pdfjs EN PROCESO. Sin topes, un PDF hostil agotaba bytes, tiempo o ambos. Lo que lo acota DE VERDAD: el tope
  // de bytes (se rechaza lo que pesa de más ANTES de abrirlo), `isEvalSupported: false` (cierra la evaluación dinámica de pdfjs), `last`
  // (solo las últimas páginas) y el `maxDuration` de la ruta, que es el límite DURO. El plazo de abajo solo corta una lectura que cede al
  // event loop (falla cerrado, con un error que dice que fue el tiempo): la CPU síncrona de pdfjs no se interrumpe desde aquí, y por eso
  // al vencer el plazo tampoco se espera a que pdfjs cierre.
  if (buffer.length > MAX_BYTES_PDF_LECTOR) {
    throw new ArchivoDemasiadoGrande(`el PDF pesa más de ${MAX_BYTES_PDF_LECTOR / 1024 / 1024} MB`, 'pdf');
  }
  // pdf-parse v2: clase PDFParse sobre pdfjs (legacy build, corre en Node
  // sin worker). `last` acota páginas — el extracto igual recorta chars.
  const { PDFParse } = await import('pdf-parse');
  const parser = new PDFParse({ data: buffer, isEvalSupported: false });
  // El plazo se arma justo antes de pedir el texto y se desarma en `finally`: una lectura a tiempo no deja temporizadores.
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  let vencio = false;
  try {
    const plazo = new Promise<never>((_, rechazar) => {
      temporizador = setTimeout(() => {
        vencio = true;
        rechazar(new ArchivoDemasiadoGrande(`el PDF tardó más de ${PLAZO_LECTURA_PDF_MS / 1000} s en leerse`, 'pdf', 'plazo'));
      }, PLAZO_LECTURA_PDF_MS);
    });
    const r = await Promise.race([parser.getText({ last: MAX_PAGINAS_PDF }), plazo]);
    const texto = r.text?.trim() ?? '';
    const paginas = r.pages?.length ?? 0;
    if (texto.length < 40) {
      // Un PDF escaneado no trae capa de texto — decirlo vale más que
      // entregar un extracto vacío con cara de lectura.
      return {
        clase: 'pdf', titulo: nombre,
        extracto: '(Este PDF no trae texto seleccionable — parece un escaneo. Pídele al usuario una foto o imagen de la página para leerla con el OCR.)',
        meta: [['Páginas leídas', paginas], ['Texto legible', 'no — parece escaneo']],
      };
    }
    return {
      clase: 'pdf', titulo: nombre, extracto: recortar(texto),
      meta: [['Páginas leídas', paginas], ['Caracteres leídos', Math.min(texto.length, MAX_EXTRACTO)]],
    };
  } finally {
    clearTimeout(temporizador);
    // Vencido el plazo, pdfjs sigue ocupado y su cierre puede no terminar nunca: no se espera (la respuesta sale ya; el rechazo del
    // cierre queda manejado). En una lectura normal sí se espera, como siempre.
    const cierre = parser.destroy().catch(() => {});
    if (!vencio) await cierre;
  }
}

// ── Excel / CSV ─────────────────────────────────────────────────────────────

function leerHoja(nombre: string, buffer: Buffer): ArchivoLeido {
  // A37-S10-04 — .xlsx/.ods son un ZIP y `XLSX.read` lo descomprime SIN tope de expansión: un archivo de pocos KB con una
  // hoja XML de GB (bomba) agotaba la memoria o bloqueaba el event loop hasta el maxDuration. Antes de parsear se mide con
  // el lector seguro de zips (límites por entrada, totales y razón de compresión).
  // F3: la guarda de antes solo miraba archivos que empiezan con `PK\x03\x04` y se fiaba de tamaños declarados; SheetJS también abre
  // otras firmas y toma método y tamaños del encabezado local. Ahora se lee como SheetJS e INFLA de verdad con tope
  // (`lectura_acotada_libro.ts`): lo que no cuadra o pasa de los topes no llega a `XLSX.read`.
  if (esZipParaSheetJS(buffer)) {
    try {
      medirZipInflado(buffer, LIMITES_LIBRO_CHAT);
    } catch (e) {
      if (!(e instanceof ZipInfladoRechazado)) throw e;
      if (MOTIVOS_DE_TAMANO.has(e.motivo)) throw new ArchivoDemasiadoGrande('el libro se descomprime a un tamaño que no se puede leer con seguridad');
      throw new Error(`el libro no se pudo leer con seguridad: ${e.message}`); // dañado o cifrado: la ruta lo dice como archivo ilegible
    }
  }
  // A37-S46-06: sin `sheetRows` un .xlsx que declara A1:XFD1048576 materializaba el
  // rango completo antes del recorte a 60. Se lee solo una fila más que lo mostrable
  // (la de más delata que hay más) y el conteo se dice como «más de N».
  const libro = XLSX.read(buffer, { type: 'buffer', sheetRows: MAX_FILAS_HOJA + 1 });
  const hojas = libro.SheetNames.slice(0, MAX_HOJAS);
  const partes: string[] = [];
  let filasTotales = 0;
  let hayMasFilas = false;
  for (const h of hojas) {
    const hoja = libro.Sheets[h];
    // A37-S10-04: ancho acotado: la lectura de filas se limita a las primeras MAX_COLUMNAS_HOJA columnas.
    const leer = hoja['!ref'] ? XLSX.utils.decode_range(hoja['!ref']) : null;
    const rangoLeido = leer ? XLSX.utils.encode_range({ s: leer.s, e: { r: leer.e.r, c: Math.min(leer.e.c, leer.s.c + MAX_COLUMNAS_HOJA - 1) } }) : undefined;
    const filas = XLSX.utils.sheet_to_json<Array<string | number | boolean | null>>(hoja, { header: 1, raw: true, defval: '', range: rangoLeido });
    filasTotales += Math.min(filas.length, MAX_FILAS_HOJA);
    if (filas.length > MAX_FILAS_HOJA) hayMasFilas = true;
    const visibles = filas.slice(0, MAX_FILAS_HOJA)
      .map((f) => f.map((c) => String(c ?? '').slice(0, 60)).join(' | '))
      .join('\n');
    partes.push(`### Hoja: ${h} (${filas.length > MAX_FILAS_HOJA ? `más de ${MAX_FILAS_HOJA} filas, primeras ${MAX_FILAS_HOJA}` : `${filas.length} filas`})\n${visibles}`);
  }
  return {
    clase: 'hoja', titulo: nombre, extracto: recortar(partes.join('\n\n')),
    meta: [
      ['Hojas', libro.SheetNames.length > MAX_HOJAS ? `${MAX_HOJAS} de ${libro.SheetNames.length} leídas` : libro.SheetNames.length],
      ['Filas', hayMasFilas ? `más de ${filasTotales} (se leyeron las primeras ${MAX_FILAS_HOJA} de cada hoja)` : filasTotales],
    ],
  };
}

// ── XML (CFDI o genérico) ───────────────────────────────────────────────────

function atributo(xml: string, nombre: string): string | null {
  const m = new RegExp(`\\b${nombre}="([^"]{1,120})"`).exec(xml);
  return m?.[1] ?? null;
}

function leerXml(nombre: string, buffer: Buffer): ArchivoLeido {
  const xml = buffer.toString('utf8');
  const esCfdi = /cfdi:Comprobante|Comprobante\b/.test(xml) && /TimbreFiscalDigital|UUID=/i.test(xml);
  if (esCfdi) {
    const campos: Array<[string, string]> = [];
    const total = atributo(xml, 'Total');
    const fecha = atributo(xml, 'Fecha');
    const uuid = /UUID="([^"]{36})"/i.exec(xml)?.[1] ?? null;
    const rfcs = [...xml.matchAll(/\bRfc="([^"]{12,13})"/g)].map((m) => m[1]);
    if (total) campos.push(['Total', total]);
    if (fecha) campos.push(['Fecha', fecha]);
    if (uuid) campos.push(['UUID', uuid]);
    if (rfcs[0]) campos.push(['RFC emisor', rfcs[0]]);
    if (rfcs[1]) campos.push(['RFC receptor', rfcs[1]]);
    return {
      clase: 'cfdi', titulo: nombre,
      extracto: recortar(`CFDI adjunto (campos extraídos del XML):\n${campos.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nXML (inicio):\n${xml.slice(0, 4_000)}`),
      meta: campos.length > 0 ? campos : [['Contenido', 'XML tipo CFDI, campos no legibles']],
    };
  }
  return { clase: 'texto', titulo: nombre, extracto: recortar(xml), meta: [['Tipo', 'XML'], ['Caracteres', xml.length]] };
}

// ── El despachador ──────────────────────────────────────────────────────────

const EXT_HOJA = new Set(['xlsx', 'xls', 'csv', 'tsv', 'ods']);
const EXT_TEXTO = new Set(['txt', 'json', 'md', 'log']);

/** Lee CUALQUIER archivo soportado a un extracto acotado. Las IMÁGENES no
 *  pasan por aquí: van al OCR de comprobantes (extraerComprobante), que es
 *  un camino más listo que un extracto de texto. */
export async function leerArchivoUniversal(nombre: string, buffer: Buffer): Promise<ArchivoLeido> {
  const ext = extensionDe(nombre);
  if (ext === 'pdf') return leerPdf(nombre, buffer);
  if (EXT_HOJA.has(ext)) return leerHoja(nombre, buffer);
  if (ext === 'xml') return leerXml(nombre, buffer);
  if (EXT_TEXTO.has(ext)) {
    const texto = buffer.toString('utf8');
    return { clase: 'texto', titulo: nombre, extracto: recortar(texto), meta: [['Caracteres', texto.length]] };
  }
  throw new ArchivoNoSoportado(ext || '(sin extensión)');
}
