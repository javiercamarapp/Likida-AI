import { describe, it, expect } from 'vitest';
import { esOrigenFacebook, leerEventoRegistro } from './registro_insertado_publico';

const FB = 'https://www.facebook.com';
const fin = (data: Record<string, unknown>, event = 'FINISH') => ({ type: 'WA_EMBEDDED_SIGNUP', event, data });

describe('esOrigenFacebook', () => {
  it('solo https y facebook.com o un subdominio suyo', () => {
    expect(['https://facebook.com', FB, 'https://business.facebook.com'].every(esOrigenFacebook)).toBe(true);
    expect(['http://www.facebook.com', 'https://malfacebook.com', 'https://facebook.com.otro.mx', 'null', ''].some(esOrigenFacebook)).toBe(false);
  });
});

describe('leerEventoRegistro', () => {
  it('lee el número al terminar, venga como texto u objeto y también con la app del teléfono', () => {
    const esperado = { tipo: 'fin', phoneNumberId: '1234567890' };
    expect(leerEventoRegistro(FB, JSON.stringify(fin({ phone_number_id: '1234567890' })))).toEqual(esperado);
    expect(leerEventoRegistro(FB, fin({ phone_number_id: '1234567890' }, 'FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING'))).toEqual(esperado);
  });
  it('un número que no son dígitos no pasa', () => {
    expect(leerEventoRegistro(FB, fin({ phone_number_id: '12/../me' }))).toEqual({ tipo: 'fin', phoneNumberId: null });
    expect(leerEventoRegistro(FB, fin({}))).toEqual({ tipo: 'fin', phoneNumberId: null });
  });
  it('cancelar y fallar se distinguen; lo demás se ignora', () => {
    expect(leerEventoRegistro(FB, fin({ current_step: 'X' }, 'CANCEL'))).toEqual({ tipo: 'cancelado' });
    expect(leerEventoRegistro(FB, fin({}, 'ERROR'))).toEqual({ tipo: 'error' });
    for (const d of ['cb=abc&domain=x', null, 7, { type: 'otro' }]) expect(leerEventoRegistro(FB, d)).toBeNull();
    expect(leerEventoRegistro('https://otro.mx', fin({ phone_number_id: '1234567890' }))).toBeNull();
  });
});
