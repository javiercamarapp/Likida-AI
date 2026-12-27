import { describe, expect, it, vi } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { cuerpoNombre, renderEncabezado } from './pdf_visual';

const X = 48, CAMION = 397.28;
async function medir(nombre: string) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595.28, 841.89]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const cuerpo = cuerpoNombre(nombre, X, CAMION, bold, 17);
  const fin = X + bold.widthOfTextAtSize(nombre, cuerpo);
  const dibujo = vi.spyOn(page, 'drawImage');
  await renderEncabezado(doc, page, CAMION, 784, fin);
  return { cuerpo, fin, camion: dibujo.mock.calls[0]?.[1]?.x };
}

describe('encabezado de los PDF: el camión nunca pisa el nombre de la empresa', () => {
  it('un nombre corto conserva su tamaño y lleva camión', async () => {
    const r = await medir('Flota de muestra');
    expect(r.cuerpo).toBe(17);
    expect(r.camion!).toBeGreaterThan(r.fin);
  });
  it('una razón social larga se ajusta y queda antes del camión', async () => {
    const r = await medir('TRANSPORTES DE MUESTRA DEL SURESTE SA DE CV');
    expect(r.cuerpo).toBeLessThan(17);
    if (r.camion !== undefined) expect(r.camion).toBeGreaterThan(r.fin);
  });
  it('si ni así cabe, el papel sale sin camión', async () => {
    const r = await medir('AUTOTRANSPORTES Y SERVICIOS LOGISTICOS INTEGRALES DE MUESTRA SA DE CV');
    expect(r.cuerpo).toBe(12);
    expect(r.camion).toBeUndefined();
  });
});
