import { describe, expect, it } from 'vitest';
import { objetoDePieza, tipoDePreview } from './objeto_pieza';

describe('objetoDePieza', () => {
  it('una carpeta normal conserva su ruta de siempre', () => {
    expect(objetoDePieza('2026-12/reel-1.v2', 'preview.png')).toBe('piezas/2026-12/reel-1.v2/preview.png');
  });
  it('espacios y acentos se convierten sin chocar con otra carpeta', () => {
    const a = objetoDePieza('Día de prueba', 'p.png')!;
    expect(a).toMatch(/^piezas\/[A-Za-z0-9._-]+\/p\.png$/);
    expect(a).not.toBe(objetoDePieza('D_a_de_prueba', 'p.png'));
  });
  it.each(['', '.', '..', '...', ' .. ', '%2e%2e', 'a/%2e%2e/b', 'a?x', 'a#x', 'a\\b', 'a/', '/a', 'a\tb'])('rechaza %j', (c) => {
    expect(objetoDePieza(c, 'p.png')).toBeNull();
  });
  it.each(['.', '..', ''])('el nombre %j no se vuelve un segmento de puntos', (n) => {
    expect(objetoDePieza('a', n)).toBe('piezas/a/preview');
  });
});

describe('tipoDePreview', () => {
  it('reconoce las imágenes por sus bytes y lo demás queda como binario', () => {
    expect(tipoDePreview(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(tipoDePreview(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(tipoDePreview(Buffer.from('RIFF0000WEBP'))).toBe('image/webp');
    expect(tipoDePreview(Buffer.from('<html>'))).toBe('application/octet-stream');
    expect(tipoDePreview(Buffer.alloc(0))).toBe('application/octet-stream');
  });
});
