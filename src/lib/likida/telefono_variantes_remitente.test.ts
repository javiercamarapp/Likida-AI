// F61: WhatsApp entrega siempre el código de país. Un remitente de 10 dígitos es de otro país, no un mexicano sin lada.
import { describe, expect, it } from 'vitest';
import { canonicoDeRemitente, variantesRemitente, variantesTelefono } from './telefono_variantes';

describe('variantesRemitente', () => {
  it('10 dígitos: nunca se le agrega el 52', () => {
    expect(variantesRemitente('5512345678').some((v) => v.replace(/\D/g, '').startsWith('52'))).toBe(false);
    expect(canonicoDeRemitente('5512345678')).toBeNull();
  });
  it('un remitente mexicano se sigue reconociendo en todas sus formas', () => {
    expect(variantesRemitente('5215512345678')).toEqual(variantesTelefono('5215512345678'));
    expect(canonicoDeRemitente('5215512345678')).toBe('525512345678');
    expect(canonicoDeRemitente('525512345678')).toBe('525512345678');
  });
});
