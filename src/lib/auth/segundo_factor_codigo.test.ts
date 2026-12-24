import { describe, expect, it } from 'vitest';
import { avisoSegundoFactor } from './segundo_factor_codigo';

describe('avisoSegundoFactor', () => {
  it('reconoce el 403 y da el texto y la liga', () => {
    expect(avisoSegundoFactor({ codigo: 'segundo_factor_requerido', error: 'Falta tu código', verificar: '/dashboard/mi-perfil?exige=inscribir' }))
      .toEqual({ mensaje: 'Falta tu código', verificar: '/dashboard/mi-perfil?exige=inscribir' });
  });
  it('una liga que no es a Mi perfil no se usa', () => {
    for (const verificar of ['https://otro.example/x', '//otro.example', 'javascript:alert(1)', '/dashboard/mi-perfil?exige=retar&next=//otro.example', 7]) {
      expect(avisoSegundoFactor({ codigo: 'segundo_factor_requerido', error: 'x', verificar })?.verificar).toBe('/dashboard/mi-perfil?exige=retar');
    }
  });
  it('cualquier otra respuesta es null', () => {
    for (const c of [null, 'x', {}, { codigo: 'otro' }, { error: 'x' }]) expect(avisoSegundoFactor(c)).toBeNull();
  });
});
