import { describe, expect, it } from 'vitest';
import { estadoMfa, exigirAal2SiHayFactor, veredictoMfaSuperadmin, topeAal2SuperadminMin, superadminPuedeInscribirPrimerFactor } from './mfa';
import type { SupabaseClient } from '@supabase/supabase-js';

function sbCon(totp: Array<{ id: string; status: string }>, aal: string | null) {
  return {
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({ data: aal ? { currentLevel: aal } : null, error: null }),
      },
    },
  } as unknown as SupabaseClient;
}

/** Supabase Auth con hipo: la lista de factores NO se pudo leer. */
function sbRoto(modo: 'error' | 'lanza') {
  return {
    auth: {
      mfa: {
        listFactors: async () => {
          if (modo === 'lanza') throw new Error('fetch failed');
          return { data: null, error: { message: '500 from /auth/v1/factors' } };
        },
        getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal1' }, error: null }),
      },
    },
  } as unknown as SupabaseClient;
}

describe('estadoMfa', () => {
  it('con factor verificado: inscrito, con su id', async () => {
    const e = await estadoMfa(sbCon([{ id: 'f1', status: 'verified' }], 'aal1'));
    expect(e).toMatchObject({ inscrito: true, factorId: 'f1', aal: 'aal1' });
  });
  it('factor a medias NO cuenta como inscrito, pero se lista para limpiarlo', async () => {
    const e = await estadoMfa(sbCon([{ id: 'f2', status: 'unverified' }], 'aal1'));
    expect(e.inscrito).toBe(false);
    expect(e.sinVerificar).toEqual(['f2']);
  });
});

describe('exigirAal2SiHayFactor — la política incremental', () => {
  it('sin factor: pasa (no se exige lo que no existe)', async () => {
    expect(await exigirAal2SiHayFactor(sbCon([], 'aal1'))).toEqual({ ok: true });
  });
  it('con factor y sesión AAL1: se exige verificar', async () => {
    expect(await exigirAal2SiHayFactor(sbCon([{ id: 'f1', status: 'verified' }], 'aal1')))
      .toEqual({ ok: false, motivo: 'verificar' });
  });
  it('con factor y sesión AAL2: pasa', async () => {
    expect(await exigirAal2SiHayFactor(sbCon([{ id: 'f1', status: 'verified' }], 'aal2')))
      .toEqual({ ok: true });
  });

  // AUDITORÍA 18, B14: el comentario decía "fallar cerrado" y el código
  // convertía un listFactors() con error en "no tiene factores" → pasaba.
  it('si NO se pudo leer la lista de factores: se RECHAZA (fallar cerrado), no "sin inscribir"', async () => {
    expect(await exigirAal2SiHayFactor(sbRoto('error'))).toEqual({ ok: false, motivo: 'no_verificable' });
    expect(await exigirAal2SiHayFactor(sbRoto('lanza'))).toEqual({ ok: false, motivo: 'no_verificable' });
  });

  it('estadoMfa lo dice con `legible:false`, y no afirma inscrito ni AAL', async () => {
    const e = await estadoMfa(sbRoto('error'));
    expect(e.legible).toBe(false);
    expect(e.inscrito).toBe(false);
    expect(e.factorId).toBeNull();
  });

  it('una lectura sana es legible', async () => {
    expect((await estadoMfa(sbCon([], 'aal1'))).legible).toBe(true);
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// C17 (auditoría 30-nov, R11-02): el AAL2 del superadmin no caducaba — una sesión verificada con TOTP el 1-oct seguía en AAL2 el
// 30-nov con cookie de 400 días. Ahora el TOTP del superadmin tiene antigüedad máxima (por omisión 12 h, configurable).
// ═══════════════════════════════════════════════════════════════════════════
const AHORA = Date.parse('2026-11-30T18:00:00Z');
function sbAal2(totpHaceMin: number | null) {
  return {
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: [{ id: 'f1', status: 'verified' }] }, error: null }),
        getAuthenticatorAssuranceLevel: async () => ({
          data: {
            currentLevel: 'aal2',
            currentAuthenticationMethods: [
              { method: 'otp', timestamp: Math.floor((AHORA - 40 * 86_400_000) / 1000) },
              ...(totpHaceMin === null ? [] : [{ method: 'totp', timestamp: Math.floor((AHORA - totpHaceMin * 60_000) / 1000) }]),
            ],
          },
          error: null,
        }),
      },
    },
  } as unknown as SupabaseClient;
}

describe('veredictoMfaSuperadmin — el AAL2 caduca (C17)', () => {
  it('TOTP de hace 1 h: ok', async () => {
    expect(await veredictoMfaSuperadmin(sbAal2(60), { ahoraMs: AHORA, env: {} })).toBe('ok');
  });
  it('TOTP de hace 13 h (tope por omisión 12 h): retar, aunque la sesión siga en AAL2', async () => {
    expect(await veredictoMfaSuperadmin(sbAal2(13 * 60), { ahoraMs: AHORA, env: {} })).toBe('retar');
  });
  it('la sesión del 1-oct verificada una sola vez: retar', async () => {
    expect(await veredictoMfaSuperadmin(sbAal2(60 * 24 * 60), { ahoraMs: AHORA, env: {} })).toBe('retar');
  });
  it('AAL2 sin marca de TOTP legible: no se puede probar que sea reciente → retar', async () => {
    expect(await veredictoMfaSuperadmin(sbAal2(null), { ahoraMs: AHORA, env: {} })).toBe('retar');
  });
  it('el tope es configurable (LIKIDA_SUPERADMIN_MFA_TOPE_MIN) y se acota a 15–1440 min', async () => {
    expect(await veredictoMfaSuperadmin(sbAal2(90), { ahoraMs: AHORA, env: { LIKIDA_SUPERADMIN_MFA_TOPE_MIN: '60' } })).toBe('retar');
    expect(topeAal2SuperadminMin({})).toBe(720);
    expect(topeAal2SuperadminMin({ LIKIDA_SUPERADMIN_MFA_TOPE_MIN: '5' })).toBe(15);
    expect(topeAal2SuperadminMin({ LIKIDA_SUPERADMIN_MFA_TOPE_MIN: '99999' })).toBe(1440);
    expect(topeAal2SuperadminMin({ LIKIDA_SUPERADMIN_MFA_TOPE_MIN: 'basura' })).toBe(720);
  });
  it('una marca futura (reloj adelantado más de 1 min) no cuenta como reciente', async () => {
    expect(await veredictoMfaSuperadmin(sbAal2(-10), { ahoraMs: AHORA, env: {} })).toBe('retar');
  });
});

describe('superadminPuedeInscribirPrimerFactor (C16)', () => {
  it('sin la variable nadie está autorizado (cerrado por omisión)', () => {
    expect(superadminPuedeInscribirPrimerFactor('u-1', {})).toBe(false);
  });
  it('solo la cuenta listada, sin importar espacios ni mayúsculas', () => {
    const env = { LIKIDA_SUPERADMIN_ALTA_FACTOR: ' U-1 , u-2' };
    expect(superadminPuedeInscribirPrimerFactor('u-1', env)).toBe(true);
    expect(superadminPuedeInscribirPrimerFactor('u-2', env)).toBe(true);
    expect(superadminPuedeInscribirPrimerFactor('u-3', env)).toBe(false);
    expect(superadminPuedeInscribirPrimerFactor('', env)).toBe(false);
  });
});
