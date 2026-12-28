// LA CONTRASEÑA, OPCIONAL (decisión del dueño, 28-dic-2026). Se entra con Google o con el enlace del correo, que siguen siendo lo normal; quien
// quiera puede crear además una contraseña desde Mi perfil y usarla en /login. Nadie la recibe hecha ni la fija por otra persona, y quien la
// olvida entra con el enlace y pone otra: no hay correo de «restablecer».
import type { SupabaseClient } from '@supabase/supabase-js';

export const CLAVE_MIN = 12;
/** bcrypt (Supabase Auth) solo mira los primeros 72 BYTES: pasado eso, dos contraseñas distintas abrirían la misma cuenta. */
export const CLAVE_MAX_BYTES = 72;
/** Ponerle contraseña a una cuenta es dejarle otra llave: se pide haber entrado hace menos de un día, no solo tener la sesión abierta. */
const SESION_RECIENTE_S = 24 * 60 * 60;

export type FalloClave = 'clave_corta' | 'clave_larga' | 'clave_distinta' | 'clave_debil' | 'clave_igual' | 'clave_sesion' | 'clave_factor' | 'clave_limite' | 'clave';

export function validarClave(clave: string, repetida: string): FalloClave | null {
  if ([...clave].length < CLAVE_MIN) return 'clave_corta';
  if (new TextEncoder().encode(clave).length > CLAVE_MAX_BYTES) return 'clave_larga';
  return clave === repetida ? null : 'clave_distinta';
}

/** Segundos (época) de la última vez que ESTA sesión probó su identidad; null si no se puede saber. */
export function ultimaEntrada(metodos: unknown): number | null {
  if (!Array.isArray(metodos)) return null;
  const marcas = metodos.map((m) => (m as { timestamp?: unknown } | null)?.timestamp).filter((x): x is number => typeof x === 'number' && Number.isFinite(x));
  return marcas.length > 0 ? Math.max(...marcas) : null;
}

const POR_CODIGO: Readonly<Record<string, FalloClave>> = {
  weak_password: 'clave_debil', same_password: 'clave_igual', insufficient_aal: 'clave_factor',
  reauthentication_needed: 'clave_sesion', over_request_rate_limit: 'clave_limite',
};

/**
 * Pone o cambia la contraseña de la persona de ESTA sesión (nunca recibe un id). Falla cerrado: con segundo factor activo exige haberlo
 * verificado en la sesión, y si no se puede saber cuándo se entró, se pide volver a entrar.
 */
export async function guardarClave(sb: SupabaseClient, clave: string, ahoraMs: number): Promise<FalloClave | null> {
  const { data: nivel, error: errNivel } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
  if (errNivel || !nivel) return 'clave';
  if (nivel.nextLevel === 'aal2' && nivel.currentLevel !== 'aal2') return 'clave_factor';
  const entrada = ultimaEntrada(nivel.currentAuthenticationMethods);
  if (entrada === null || ahoraMs / 1000 - entrada > SESION_RECIENTE_S) return 'clave_sesion';
  const { error } = await sb.auth.updateUser({ password: clave });
  return error ? POR_CODIGO[error.code ?? ''] ?? 'clave' : null;
}
