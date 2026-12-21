import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from './presupuesto';
import { traerPorIds } from './pg';

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE EL REGISTRO DE VIAJES ENSEÑA Y `viajes_registro_tenant` NO TRAE (rediseño, 21-dic-2026). SOLO LECTURA, siempre por `tenant_id`:
//   · el nombre del cliente de cada viaje de la página,
//   · lo que cuelga de UN viaje (su documento de Carta Porte y cuántos cruces de caseta tiene ligados),
//   · si la flota recibe sus viajes de un TMS (entonces no se ofrece capturarlos a mano).
// Aquí no hay pesos: lo ve también el jefe de tráfico. `null` = no se pudo leer, y la pantalla dice «sin dato», nunca un 0 ni «no tiene».
// ═══════════════════════════════════════════════════════════════════════════

function avisar(donde: string, tenantId: string, e: unknown): null {
  logger.warn(donde, { tenantId, err: e instanceof Error ? e.message : String(e) });
  return null;
}

/** `viaje.id` → nombre de su cliente. Un viaje sin cliente capturado no aparece en el mapa; `null` = no se pudo leer. */
export async function getClientesDeViajes(tenantId: string, viajeIds: readonly string[]): Promise<Map<string, string> | null> {
  if (viajeIds.length === 0) return new Map();
  try {
    const viajes = await traerPorIds<{ id: string; cliente_id: string | null }>([...viajeIds], (t) => acotada(
      supabaseAdmin().from('viaje').select('id, cliente_id').eq('tenant_id', tenantId).in('id', t), 'viajes_ficha.cliente_id'), 'viajes_ficha.cliente_id');
    const ids = [...new Set(viajes.map((v) => v.cliente_id).filter((x): x is string => Boolean(x)))];
    if (ids.length === 0) return new Map();
    const clientes = await traerPorIds<{ id: string; nombre: string | null }>(ids, (t) => acotada(
      supabaseAdmin().from('cliente').select('id, nombre').eq('tenant_id', tenantId).in('id', t), 'viajes_ficha.clientes'), 'viajes_ficha.clientes');
    const nombre = new Map(clientes.map((c) => [c.id, (c.nombre ?? '').trim()]));
    const salida = new Map<string, string>();
    for (const v of viajes) {
      const n = v.cliente_id ? nombre.get(v.cliente_id) : undefined;
      if (n) salida.set(v.id, n);
    }
    return salida;
  } catch (e) {
    return avisar('viajes_ficha.clientes', tenantId, e);
  }
}

export interface FichaViaje {
  /** El documento de Carta Porte más reciente ligado al viaje; `'ninguno'` = se leyó y no hay; `null` = no se pudo leer. */
  cartaPorte: { id: string; estado: string } | 'ninguno' | null;
  /** Cruces de caseta ligados a este viaje (`count exact`); `null` = no se pudo contar. */
  casetas: number | null;
}

/** Lo que cuelga de un viaje. Cada parte falla por separado: una lectura caída no apaga la otra. */
export async function getFichaViaje(tenantId: string, viajeId: string): Promise<FichaViaje> {
  const cartaPorte = async (): Promise<FichaViaje['cartaPorte']> => {
    try {
      const { data, error } = await acotada(supabaseAdmin().from('cp_documento').select('id, estado')
        .eq('tenant_id', tenantId).eq('viaje_id', viajeId).order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1), 'viajes_ficha.carta_porte');
      if (error) throw new Error(error.message);
      const d = data?.[0];
      return d ? { id: String(d.id), estado: String(d.estado) } : 'ninguno';
    } catch (e) { return avisar('viajes_ficha.carta_porte', tenantId, e); }
  };
  const casetas = async (): Promise<number | null> => {
    try {
      const { count, error } = await acotada(supabaseAdmin().from('peaje_cruce_viaje').select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId).eq('viaje_id', viajeId).eq('estado', 'ligado'), 'viajes_ficha.casetas');
      if (error) throw new Error(error.message);
      return count ?? null;
    } catch (e) { return avisar('viajes_ficha.casetas', tenantId, e); }
  };
  const [cp, n] = await Promise.all([cartaPorte(), casetas()]);
  return { cartaPorte: cp, casetas: n };
}

/** ¿La flota recibe sus viajes o liquidaciones de un TMS? `null` = no se pudo saber (la pantalla no esconde nada por una lectura caída). */
export async function flotaConTms(tenantId: string): Promise<boolean | null> {
  try {
    const [sinc, ext] = await Promise.all([
      acotada(supabaseAdmin().from('tms_sincronizacion').select('tenant_id', { count: 'exact', head: true }).eq('tenant_id', tenantId), 'viajes_ficha.tms'),
      acotada(supabaseAdmin().from('liquidacion_externa').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId), 'viajes_ficha.externas'),
    ]);
    if ((sinc.count ?? 0) > 0 || (ext.count ?? 0) > 0) return true;
    if (sinc.error || ext.error) throw new Error((sinc.error ?? ext.error)!.message);
    return false;
  } catch (e) {
    return avisar('viajes_ficha.tms', tenantId, e);
  }
}
