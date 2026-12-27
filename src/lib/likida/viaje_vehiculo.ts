import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from './presupuesto';

// QUÉ CAMIÓN SE DIBUJA EN UN VIAJE. SOLO LECTURA, siempre por `tenant_id`, sin pesos. Nunca lanza: el dibujo no puede tumbar la pantalla.

export interface VehiculoDeViaje {
  /** La configuración capturada en la unidad (C2, T3S2…); `null` = sin unidad, sin capturar o no se pudo leer. */
  configVehicular: string | null;
  /** ¿El viaje tiene mercancía capturada? `null` = no se pudo leer (no es «no tiene»). */
  mercancia: boolean | null;
}

function avisar(donde: string, tenantId: string, e: unknown): null {
  logger.warn(donde, { tenantId, err: e instanceof Error ? e.message : String(e) });
  return null;
}

export async function getVehiculoDeViaje(tenantId: string, viajeId: string): Promise<VehiculoDeViaje> {
  const config = async (): Promise<string | null> => {
    try {
      const { data, error } = await acotada(supabaseAdmin().from('viaje').select('unidad:unidad_id(config_vehicular)')
        .eq('tenant_id', tenantId).eq('id', viajeId).maybeSingle(), 'viaje_vehiculo.config');
      if (error) throw new Error(error.message);
      const u = (data?.unidad ?? null) as { config_vehicular?: string | null } | null;
      return u?.config_vehicular?.trim() || null;
    } catch (e) { return avisar('viaje_vehiculo.config', tenantId, e); }
  };
  const mercancia = async (): Promise<boolean | null> => {
    try {
      const { count, error } = await acotada(supabaseAdmin().from('viaje_mercancia').select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId).eq('viaje_id', viajeId), 'viaje_vehiculo.mercancia');
      if (error) throw new Error(error.message);
      return typeof count === 'number' ? count > 0 : null;
    } catch (e) { return avisar('viaje_vehiculo.mercancia', tenantId, e); }
  };
  const [configVehicular, hay] = await Promise.all([config(), mercancia()]);
  return { configVehicular, mercancia: hay };
}
