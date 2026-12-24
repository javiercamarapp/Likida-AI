// Topes comunes para abrir con `sharp` una imagen que llega de fuera. El peso del archivo no dice nada: un PNG de pocos KB puede declarar
// 40,000 × 40,000 px. Una foto de teléfono en máxima resolución trae hasta ~50 Mpx: cabe.

/** Píxeles que se aceptan DECODIFICAR. `sharp` lo compara con el encabezado antes de decodificar y lanza si se pasa. */
export const MAX_PIXELES_ENTRADA = 64_000_000;

/** Segundo argumento de `sharp(...)` para toda imagen ajena. */
export const ENTRADA_SEGURA = { limitInputPixels: MAX_PIXELES_ENTRADA } as const;

/** Cuántas veces el ancho puede medir el alto de una imagen reducida. Un ticket largo cabe; una tira de 1 px de ancho no define la memoria. */
const RAZON_ALTO_MAX = 5;

/** Reducción a `ancho` sin agrandar, con el ALTO también acotado: reducir solo por ancho deja crecer el alto sin límite. */
export function reducirA(ancho: number): { width: number; height: number; fit: 'inside'; withoutEnlargement: true } {
  return { width: ancho, height: ancho * RAZON_ALTO_MAX, fit: 'inside', withoutEnlargement: true };
}
