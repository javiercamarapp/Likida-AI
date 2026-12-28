import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { guardarClave, ultimaEntrada, validarClave } from './contrasena';

const AHORA = 1_800_000_000_000;
const buena = 'camion azul de enero';
function cliente(nivel: object, error: { code?: string } | null = null) {
  const updateUser = vi.fn(async () => ({ data: {}, error }));
  const sb = { auth: { updateUser, mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1', nextLevel: 'aal1', currentAuthenticationMethods: [{ method: 'otp', timestamp: AHORA / 1000 - 60 }], ...nivel }, error: null }) } } };
  return { sb: sb as unknown as SupabaseClient, updateUser };
}

describe('validarClave', () => {
  it('pide 12 caracteres, cabe en los 72 bytes que mira bcrypt y las dos coinciden', () => {
    expect(validarClave('corta', 'corta')).toBe('clave_corta');
    expect(validarClave('ñ'.repeat(37), 'ñ'.repeat(37))).toBe('clave_larga');
    expect(validarClave(buena, `${buena} `)).toBe('clave_distinta');
    expect(validarClave(buena, buena)).toBeNull();
  });
});

describe('guardarClave', () => {
  it('con la sesión reciente guarda', async () => {
    const { sb, updateUser } = cliente({});
    expect(await guardarClave(sb, buena, AHORA)).toBeNull();
    expect(updateUser).toHaveBeenCalledWith({ password: buena });
  });
  it('con segundo factor activo y sin verificar en esta sesión no escribe nada', async () => {
    const { sb, updateUser } = cliente({ nextLevel: 'aal2' });
    expect(await guardarClave(sb, buena, AHORA)).toBe('clave_factor');
    expect(updateUser).not.toHaveBeenCalled();
  });
  it('una sesión de hace más de un día, o sin fecha legible, pide volver a entrar', async () => {
    for (const m of [[{ method: 'otp', timestamp: AHORA / 1000 - 90_000 }], [], undefined]) {
      const { sb, updateUser } = cliente({ currentAuthenticationMethods: m });
      expect(await guardarClave(sb, buena, AHORA)).toBe('clave_sesion');
      expect(updateUser).not.toHaveBeenCalled();
    }
  });
  it('traduce el motivo de Supabase y no finge éxito con uno desconocido', async () => {
    expect(await guardarClave(cliente({}, { code: 'weak_password' }).sb, buena, AHORA)).toBe('clave_debil');
    expect(await guardarClave(cliente({}, { code: 'otro' }).sb, buena, AHORA)).toBe('clave');
  });
  it('ultimaEntrada toma la marca más nueva', () => {
    expect(ultimaEntrada([{ timestamp: 5 }, 'pwd', { timestamp: 9 }])).toBe(9);
  });
});
