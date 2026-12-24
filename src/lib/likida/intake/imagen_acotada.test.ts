import { describe, it, expect } from 'vitest';
import sharp from 'sharp';
import { MAX_PIXELES_ENTRADA } from '@/lib/archivos/imagen_segura';
import { medirFotoParaPrevalidar, metadatosDeFoto } from './calidad_foto';
import { decodificarCodigosYReducir, redimensionarParaVision } from './cfdi_imagen';

const png = (width: number, height: number): Promise<Buffer> => sharp({ create: { width, height, channels: 3, background: { r: 200, g: 200, b: 200 } }, limitInputPixels: false })
  .png({ compressionLevel: 9 }).toBuffer();
const url = (b: Buffer): string => `data:image/png;base64,${b.toString('base64')}`;

describe('imágenes ajenas: píxeles y alto acotados', () => {
  it('una imagen que declara más píxeles del tope no se decodifica: cada paso falla abierto', async () => {
    const b = await png(9_000, Math.ceil(MAX_PIXELES_ENTRADA / 9_000) + 100);
    expect(b.length).toBeLessThan(2 * 1024 * 1024);
    expect(await metadatosDeFoto(url(b))).toBeNull();
    expect(await medirFotoParaPrevalidar(url(b))).toEqual({ medidas: null, motivo: null, error: true });
    expect(await decodificarCodigosYReducir(b)).toEqual({ codigos: [], reducida: null });
    await expect(redimensionarParaVision(b)).rejects.toThrow(/pixel limit/i);
  }, 60_000);

  it('una tira muy alta se reduce también en alto; un ticket largo conserva su ancho', async () => {
    const tira = await sharp(await redimensionarParaVision(await png(400, 30_000))).metadata();
    expect(tira.height).toBeLessThanOrEqual(8_000);
    const ticket = await sharp(await redimensionarParaVision(await png(2_000, 6_000))).metadata();
    expect([ticket.width, ticket.height]).toEqual([1_600, 4_800]);
  }, 60_000);
});
