// ═══════════════════════════════════════════════════════════════════════════
// FACTORES RECONOCIDOS DEL SUPERADMIN (re-auditoría 1-dic-2026, N1; mig. 1021).
//
// La autorización fuera de banda del primer factor (C16, `LIKIDA_SUPERADMIN_ALTA_FACTOR`) solo se revisaba en Mi perfil: con una
// sesión AAL1 se podía inscribir y verificar un TOTP directo contra la API de Auth y la consola lo aceptaba. Ahora la consola solo
// abre con factores que el sistema reconoce en `superadmin_factor_aprobado`:
//   · los que Mi perfil verifica mientras la cuenta está autorizada en `LIKIDA_SUPERADMIN_ALTA_FACTOR` (`registrarFactorAprobado`);
//   · los que ya existían al aplicar la 1021 (respaldo de la migración: superadmins activos y no baneados; ver la cabecera).
// La tabla es deny-all para anon/authenticated (RLS sin políticas y sin grants): solo service_role lee y escribe. Quien tenga la
// sesión del superadmin no puede reconocerse un factor a sí mismo.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { logger } from '@/lib/logger';
import { superadminPuedeInscribirPrimerFactor } from '@/lib/auth/mfa';

const TABLA = 'superadmin_factor_aprobado';

/** De `ids` (factores verificados de la sesión), los que están reconocidos. `null` = no se pudo leer (el llamador falla cerrado). */
export async function leerFactoresAprobados(ids: string[]): Promise<Set<string> | null> {
  if (ids.length === 0) return new Set();
  try {
    const { data, error } = await acotada(
      supabaseAdmin().from(TABLA).select('factor_id').in('factor_id', ids).order('factor_id'),
      'auth.superadmin_factor.leer',
    );
    if (error || !Array.isArray(data)) {
      logger.error('auth.superadmin_factor.ilegible', { err: error?.message ?? 'sin datos' });
      return null;
    }
    return new Set((data as Array<{ factor_id: string }>).map((f) => f.factor_id));
  } catch (e) {
    logger.error('auth.superadmin_factor.ilegible', { err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** Reconoce un factor ya VERIFICADO por la vía autorizada (Mi perfil). Idempotente. `false` = no quedó anotado. */
export async function registrarFactorAprobado(userId: string, factorId: string): Promise<boolean> {
  try {
    const { error } = await acotada(
      supabaseAdmin().from(TABLA).upsert({ factor_id: factorId, user_id: userId, via: 'mi_perfil' }, { onConflict: 'factor_id', ignoreDuplicates: true }),
      'auth.superadmin_factor.registrar',
    );
    if (error) {
      logger.error('auth.superadmin_factor.sin_registrar', { userId, factorId, err: error.message });
      return false;
    }
    logger.info('auth.superadmin_factor.registrado', { userId, factorId });
    return true;
  } catch (e) {
    logger.error('auth.superadmin_factor.sin_registrar', { userId, factorId, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// AUTORIZACIÓN DEL PRIMER FACTOR (re-auditoría 1-dic-2026, R2; mig. 1031).
//
// Dos vías, cualquiera basta: (a) la variable `LIKIDA_SUPERADMIN_ALTA_FACTOR` (la de C16; la pila E2E de CI la usa; exige despliegue
// para cambiarla) y (b) una fila vigente y sin usar en `superadmin_alta_factor`, que el dueño otorga con service_role
// (`otorgar_alta_factor_superadmin(user_id, minutos)`, máx. 2 h) SIN despliegue. La fila se consume al dejar reconocido el factor.
// Sin la tabla (migración no aplicada) o sin filas, solo cuenta la variable: igual que antes de la 1031.
// ═══════════════════════════════════════════════════════════════════════════

/** ¿Puede esta cuenta de superadmin inscribir/activar su primer factor ahora? Falla cerrado ante cualquier error de lectura. */
export async function altaFactorAutorizada(userId: string): Promise<boolean> {
  if (!userId) return false;
  if (superadminPuedeInscribirPrimerFactor(userId)) return true;
  try {
    const { data, error } = await acotada(supabaseAdmin().rpc('alta_factor_superadmin_vigente', { p_user: userId }), 'auth.superadmin_alta_factor.vigente');
    if (error) {
      logger.warn('auth.superadmin_alta_factor.ilegible', { userId, err: error.message });
      return false;
    }
    return data === true;
  } catch (e) {
    logger.warn('auth.superadmin_alta_factor.ilegible', { userId, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

/**
 * Gasta la autorización por fila DESPUÉS de dejar reconocido el factor (una inscripción por autorización). Si falla, se avisa en el
 * log y la autorización sigue hasta vencer (máx. 2 h): nunca deja a nadie fuera. No-op si la autorización venía solo de la variable.
 */
export async function consumirAltaFactor(userId: string): Promise<void> {
  try {
    const { error } = await acotada(supabaseAdmin().rpc('consumir_alta_factor_superadmin', { p_user: userId }), 'auth.superadmin_alta_factor.consumir');
    if (error) logger.warn('auth.superadmin_alta_factor.sin_consumir', { userId, err: error.message });
  } catch (e) {
    logger.warn('auth.superadmin_alta_factor.sin_consumir', { userId, err: e instanceof Error ? e.message : String(e) });
  }
}
