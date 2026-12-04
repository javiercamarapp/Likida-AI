// A37-S31-05 · Un .xlsx es un zip: 12 MB comprimidos pueden declarar GB al descomprimirse (zip bomb). Antes de que
// `XLSX.read` descomprima nada se mide el zip y se rechaza lo que pase del tope o no se pueda verificar: fail-closed.
// CT-SEG-10: el tamaño DECLARADO lo escribe quien arma el zip y puede mentir (declarar KB y descomprimir GB). Por eso se MIDE
// el inflado real de cada entrada con un tope duro (`maxOutputLength`): nunca se materializa más del tope restante.
// F13 (escaneo del 2-dic-2026): esta guarda contaba las entradas en un campo distinto del que itera SheetJS, buscaba el fin del
// directorio en otra ventana, solo miraba archivos que empiezan con `PK\x03\x04` y se fiaba del método del directorio central
// (SheetJS usa el del encabezado local). La medición compartida (`lectura_acotada_libro.ts`) lee el zip como lo lee SheetJS.
import { esZipParaSheetJS, medirZipInflado, ZipInfladoRechazado, type MotivoZipRechazado } from '../importacion/lectura_acotada_libro';

/** Total descomprimido que se acepta para un libro de embarque (un libro de 2,000 filas pesa unos cuantos MB). */
export const MAX_BYTES_DESCOMPRIMIDOS = 100 * 1024 * 1024;
export const MAX_ENTRADAS_ZIP = 2_000;

export class ZipNoSeguro extends Error {
  constructor(motivo: string) { super(motivo); this.name = 'ZipNoSeguro'; }
}

const demasiado = (tope: number): string => `El libro de Excel se descomprime a más de ${tope / 1024 / 1024} MB: no es un documento de embarque.`;

const mensajeDe = (motivo: MotivoZipRechazado, tope: number): string => {
  switch (motivo) {
    case 'no_admitido': return 'El archivo comprimido usa un método de compresión no admitido.';
    case 'zip64': return 'El archivo comprimido es demasiado grande para leerse.';
    case 'demasiadas_entradas': return 'El archivo comprimido trae demasiados elementos para ser un libro de Excel.';
    case 'entrada_grande':
    case 'demasiado_grande':
    case 'razon_desmedida': return demasiado(tope);
    case 'corrupto': return 'El archivo comprimido está dañado o incompleto.';
  }
};

/** Lanza `ZipNoSeguro` si el archivo es un zip que SheetJS abriría y que se descomprime por encima del tope o no se puede verificar. Otros formatos pasan. */
export function exigirZipAcotado(bytes: Uint8Array, tope = MAX_BYTES_DESCOMPRIMIDOS): void {
  if (!esZipParaSheetJS(bytes)) return;
  try {
    medirZipInflado(bytes, { maxEntradas: MAX_ENTRADAS_ZIP, maxBytesEntrada: tope, maxBytesTotal: tope });
  } catch (e) {
    if (e instanceof ZipInfladoRechazado) throw new ZipNoSeguro(mensajeDe(e.motivo, tope));
    throw e;
  }
}
