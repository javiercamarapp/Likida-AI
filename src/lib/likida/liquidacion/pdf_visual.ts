import { rgb, type PDFDocument, type PDFFont, type PDFPage } from 'pdf-lib';
import { RENDER_PDF_BASE64 } from '@/lib/marca/render_pdf';

// ═══════════════════════════════════════════════════════════════════════════
// LO VISUAL DE LOS PDF: el render del encabezado y la franja de composición. Determinístico (mismos datos, mismos bytes) y en vector
// salvo el render. La franja solo se dibuja si sus partes suman el total que el papel imprime; si no, no aparece.
// ═══════════════════════════════════════════════════════════════════════════

const TINTA = rgb(0.06, 0.06, 0.09);
const GRIS = rgb(0.45, 0.47, 0.52);
const TONOS = [rgb(0.055, 0.055, 0.063), rgb(0.52, 0.52, 0.553), rgb(0.725, 0.725, 0.749), rgb(0.353, 0.353, 0.38), rgb(0.85, 0.85, 0.87)];

/** Lo que el camión y su aire ocupan a la izquierda de `xDerecha`. */
const ANCHO_RENDER = 62;

/** Tamaño del nombre de la empresa: el pedido, o el que lo deja caber junto al camión (nunca menos de 12). */
export const cuerpoNombre = (nombre: string, x: number, xDerecha: number, font: PDFFont, pedido: number): number =>
  Math.min(pedido, Math.max(12, Math.floor((pedido * (xDerecha - ANCHO_RENDER - x)) / font.widthOfTextAtSize(nombre, pedido) * 10) / 10));

/** El camión del encabezado, a la derecha y lejos de las cifras. Si el nombre llega hasta él (`xNombre`), o el JPEG no se pudiera
 *  incrustar, el papel sale sin él: el nombre de la empresa manda. */
export async function renderEncabezado(doc: PDFDocument, page: PDFPage, xDerecha: number, y: number, xNombre: number, alto = 30): Promise<void> {
  if (xNombre > xDerecha - ANCHO_RENDER + 1) return;
  try {
    const img = await doc.embedJpg(Uint8Array.from(atob(RENDER_PDF_BASE64), (c) => c.charCodeAt(0)));
    const ancho = (img.width / img.height) * alto;
    page.drawImage(img, { x: xDerecha - ancho, y, width: ancho, height: alto });
  } catch { /* decorativo: nunca tira el documento */ }
}

export interface PartePdf { etiqueta: string; valor: number; texto: string }

/** Junta lo menor en «Otros» para que quepan a lo más `max` partes; el total no cambia. */
export function agrupar(partes: readonly PartePdf[], formato: (v: number) => string, max = 5): PartePdf[] {
  const orden = [...partes].sort((a, b) => b.valor - a.valor);
  if (orden.length <= max) return orden;
  const resto = Math.round(orden.slice(max - 1).reduce((a, p) => a + p.valor, 0) * 100) / 100;
  return [...orden.slice(0, max - 1), { etiqueta: 'Otros', valor: resto, texto: formato(resto) }];
}

/** ¿Se puede dibujar? Partes positivas que suman el total impreso (al centavo). */
export const cuadraFranja = (partes: readonly PartePdf[], total: number): boolean =>
  partes.length > 1 && partes.every((p) => p.valor > 0) && Math.abs(partes.reduce((a, p) => a + p.valor, 0) - total) < 0.011;

/** Alto que ocupa la franja con su leyenda (dos por renglón). */
export const altoFranja = (n: number) => 26 + Math.ceil(n / 2) * 13;

/** Barra única repartida por parte, con su leyenda debajo. `y` es el borde superior; `limpiar` sanea y recorta el texto. */
export function franjaPdf(page: PDFPage, o: { x: number; y: number; ancho: number; partes: readonly PartePdf[]; font: PDFFont; bold: PDFFont; limpiar: (s: string, ancho: number) => string }): void {
  const total = o.partes.reduce((a, p) => a + p.valor, 0);
  const libre = o.ancho - (o.partes.length - 1) * 2;
  let x = o.x;
  o.partes.forEach((p, i) => {
    const w = (p.valor / total) * libre;
    page.drawRectangle({ x, y: o.y - 9, width: w, height: 9, color: TONOS[i % TONOS.length] });
    x += w + 2;
  });
  const col = o.ancho / 2;
  o.partes.forEach((p, i) => {
    const cx = o.x + (i % 2) * (col + 8);
    const cy = o.y - 24 - Math.floor(i / 2) * 13;
    page.drawRectangle({ x: cx, y: cy, width: 6, height: 6, color: TONOS[i % TONOS.length] });
    const wt = o.bold.widthOfTextAtSize(p.texto, 8);
    page.drawText(o.limpiar(p.etiqueta, col - 30 - wt), { x: cx + 11, y: cy, size: 8, font: o.font, color: GRIS });
    page.drawText(p.texto, { x: cx + col - 8 - wt, y: cy, size: 8, font: o.bold, color: TINTA });
  });
}
