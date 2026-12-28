import { describe, expect, it } from 'vitest';
import { COMERCIOS } from '@/lib/likida/facturacion/comercios';
import { marcaDe } from './logo-marca';

describe('marcaDe: reconoce la marca por su nombre', () => {
  it.each([
    ['WhatsApp Cloud API', 'whatsapp'], ['WhatsApp Business (Meta)', 'whatsapp'], ['google/gemini-2.5-flash', 'gemini'], ['anthropic/claude-sonnet-5', 'claude'], ['openai/gpt-5', 'openai'],
    ['IA (OpenRouter)', 'openrouter'], ['CONTPAQi', 'contpaqi'], ['SAP Business One', 'sap'], ['TAG PASE', 'pase'], ['PASE', 'pase'], ['SW', 'sw'], ['Archivo / Excel', 'excel'],
  ])('%s → %s', (texto, id) => expect(marcaDe(texto)).toBe(id));
  it('no confunde palabras comunes ni inventa', () => {
    for (const x of ['No usamos TMS', 'Otro', 'Pase de abordar', 'satisfecho', 'Producción', '', null, undefined]) expect(marcaDe(x), String(x)).toBeNull();
  });
  it('un portal que atiende a muchas marcas no lleva el logo de una sola', () => {
    for (const clave of ['controlnet', 'facturacion_estacion', 'facturagas', 'zetus', 'mefacturo', 'conekta360', 'libramientos_meta']) {
      const c = COMERCIOS.find((x) => x.clave === clave);
      expect(c, clave).toBeDefined();
      expect(marcaDe(c?.nombre), clave).toBeNull();
    }
  });
});
