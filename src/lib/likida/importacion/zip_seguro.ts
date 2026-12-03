// ═══════════════════════════════════════════════════════════════════════════
// PRE-VALIDACIÓN DE UN .xlsx ANTES DE DESCOMPRIMIRLO (A37-S45-09; reescrita por el escaneo del 2-dic-2026: F2, F57, F64, F46).
//
// `sheetRows` corta el recorrido de FILAS, pero SheetJS descomprime la hoja y
// las cadenas compartidas COMPLETAS antes de parsear: un .xlsx de 4 MB que se
// expande ~1000:1 agota la memoria de la función. El tope de 4 MB es sobre el
// archivo comprimido, así que no ayuda.
//
// Un .xlsx es un zip. ANTES esta guarda sumaba los tamaños que el directorio central DECLARABA y solo miraba archivos que
// empiezan con `PK\x03\x04`: un zip que miente en esos tamaños (los escribe quien arma el archivo y SheetJS no los usa) o que
// cambia la firma llegaba entero a SheetJS, que lo infla sin tope. Ahora la medición vive en `lectura_acotada_libro.ts`: lee el
// zip COMO lo lee SheetJS e INFLA de verdad cada parte con tope duro; esta función solo fija los topes de los importadores y
// traduce el motivo a su mensaje. Lo que no cuadra entre el directorio, el encabezado local y lo realmente inflado se rechaza.
//
// Un archivo que SheetJS NO trata como zip (CSV, .xls binario) pasa sin tocarse.
// ═══════════════════════════════════════════════════════════════════════════
import { esZipParaSheetJS, medirZipInflado, ZipInfladoRechazado, type LimitesZipInflado, type MotivoZipRechazado } from './lectura_acotada_libro';

/** Suma de tamaños descomprimidos, como máximo. Una plantilla real de
 *  2,000 filas pesa unos cientos de KB descomprimida. */
export const MAX_DESCOMPRIMIDO_BYTES = 64 * 1024 * 1024;
/** Una sola parte (la hoja o las cadenas compartidas), como máximo. */
export const MAX_PARTE_BYTES = 48 * 1024 * 1024;
/** Cuántas partes puede traer el zip. Un libro normal trae decenas. */
export const MAX_PARTES = 2_000;
/** Máxima razón descomprimido/comprimido aceptada en una parte grande. */
const RAZON_MAX = 200;
const PARTE_CHICA = 1024 * 1024;

const LIMITES: LimitesZipInflado = {
  maxEntradas: MAX_PARTES,
  maxBytesEntrada: MAX_PARTE_BYTES,
  maxBytesTotal: MAX_DESCOMPRIMIDO_BYTES,
  razonMax: RAZON_MAX,
  parteChicaBytes: PARTE_CHICA,
};

const MENSAJES: Record<MotivoZipRechazado, string> = {
  corrupto: 'El archivo parece un zip dañado: su directorio no coincide con su contenido.',
  no_admitido: 'El archivo usa un método de compresión o un cifrado que un Excel normal no necesita.',
  zip64: 'El archivo usa un formato zip demasiado grande para un Excel normal.',
  demasiadas_entradas: 'El archivo trae demasiadas partes internas para ser un Excel normal.',
  entrada_grande: 'Una parte del Excel se descomprimiría a un tamaño desmedido.',
  demasiado_grande: 'El Excel se descomprimiría a un tamaño desmedido.',
  razon_desmedida: 'El Excel se descomprimiría a un tamaño desmedido para lo que pesa.',
};

export class ArchivoPeligroso extends Error {}

/** Lanza `ArchivoPeligroso` si el zip se descomprimiría a una expansión desmedida o no se puede medir con certeza. */
export function validarZipDeLibro(buffer: ArrayBuffer | Uint8Array): void {
  // A37-O7-05: también acepta una vista (Buffer/Uint8Array) respetando su desplazamiento dentro del ArrayBuffer.
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  // Si SheetJS no lo trata como zip (CSV, .xls binario), no hay nada que medir aquí.
  if (!esZipParaSheetJS(bytes)) return;
  try {
    medirZipInflado(bytes, LIMITES);
  } catch (e) {
    if (e instanceof ZipInfladoRechazado) throw new ArchivoPeligroso(MENSAJES[e.motivo]);
    throw e;
  }
}
