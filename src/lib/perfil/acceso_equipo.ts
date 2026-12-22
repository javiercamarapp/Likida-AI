import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';

// ═══════════════════════════════════════════════════════════════════════════
// ÚLTIMO ACCESO Y DOS PASOS de las personas de un equipo (solo lectura, para la tabla de Equipo).
//
// Los dos datos viven en Supabase Auth, no en `app_user`. Se piden persona por persona (`getUserById`) porque el listado general de
// Auth no trae los factores. `usuarioIds` SIEMPRE sale de una lectura de `app_user` ya anclada a la flota de la sesión: esta función no
// decide a quién se puede ver. Lo que no se pudo leer queda fuera del mapa y la pantalla dice «sin dato», nunca «sin activar».
// ═══════════════════════════════════════════════════════════════════════════

export interface AccesoPersona {
  /** ISO del último inicio de sesión; `null` = medido: nunca ha entrado. */
  ultimoAcceso: string | null;
  /** ¿Tiene un factor TOTP verificado? */
  dosPasos: boolean;
}

/** Peticiones simultáneas a Auth, y tope de personas por pantalla (lo que pase del tope se queda «sin dato»). */
const LOTE = 10;
const TOPE = 200;

export async function leerAccesoEquipo(usuarioIds: readonly string[]): Promise<Map<string, AccesoPersona>> {
  const mapa = new Map<string, AccesoPersona>();
  const ids = [...new Set(usuarioIds)].slice(0, TOPE);
  let fallas = 0;
  for (let i = 0; i < ids.length; i += LOTE) {
    await Promise.all(ids.slice(i, i + LOTE).map(async (id) => {
      try {
        const { data, error } = await supabaseAdmin().auth.admin.getUserById(id);
        if (error || !data?.user) { fallas++; return; }
        mapa.set(id, {
          ultimoAcceso: data.user.last_sign_in_at ?? null,
          dosPasos: (data.user.factors ?? []).some((f) => f.factor_type === 'totp' && f.status === 'verified'),
        });
      } catch { fallas++; }
    }));
  }
  if (fallas > 0) logger.warn('equipo.acceso_sin_lectura', { fallas, de: ids.length });
  return mapa;
}
