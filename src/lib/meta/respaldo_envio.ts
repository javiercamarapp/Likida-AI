import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '@/lib/likida/presupuesto';
import type { OpcionesPlantilla } from './plantilla_payload';

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE HACE FALTA PARA ATENDER UN FALLO QUE LLEGA TARDE (mig. 1042).
//
// Meta contesta 200 («aceptado») y segundos después, por el webhook, reporta que no entregó. Para entonces el aviso ya se dio por
// enviado. Aquí se guarda, por wamid, con qué plantilla respaldarlo y qué registro corregir; lo usa `lib/likida/envio_tardio.ts`.
// Nada de este archivo lanza: sin respaldo guardado, el envío sigue siendo válido (solo no podrá corregirse solo).
// ═══════════════════════════════════════════════════════════════════════════

/** El registro que quedó diciendo «enviado». */
export type ReferenciaEnvio =
  | { tipo: 'vigia_mensaje'; conversacionId: string; mensajeId: string }
  | {
    tipo: 'vigia_escalamiento'; conversacionId: string; nivel: 1 | 2 | null; destinatarioHash: string | null; servicio: boolean;
    /** El correo de respaldo de esa persona, si tiene y la flota lo encendió. */
    correo?: { clave: string; directorId: string | null; correo: string; datos: { cliente: string; motivo: string; minutos: number; nivel: 1 | 2 } } | null;
  };

export type PlantillaGuardada = OpcionesPlantilla & { nombre: string; idioma?: string };

export interface RespaldoEnvio {
  wamid: string;
  tenantId: string | null;
  contexto: string;
  telefono: string;
  via: 'texto' | 'botones' | 'plantilla';
  plantilla: PlantillaGuardada;
  referencia: ReferenciaEnvio | null;
}

/** Guarda el respaldo. Devuelve el error de Meta si el acuse de fallo YA había llegado; `null` si no (o si no se pudo guardar). */
export async function guardarRespaldoEnvio(r: RespaldoEnvio): Promise<string | null> {
  try {
    const { data, error } = await acotada(supabaseAdmin().rpc('guardar_wa_envio_respaldo', {
      p_wamid: r.wamid,
      p_datos: { tenant_id: r.tenantId, contexto: r.contexto, telefono: r.telefono, via: r.via, plantilla: r.plantilla, referencia: r.referencia },
    }), 'wa.respaldo.guardar');
    if (error) { logger.warn('wa.respaldo.no_guardado', { contexto: r.contexto, err: error.message }); return null; }
    return typeof data === 'string' && data ? data : null;
  } catch (e) {
    logger.warn('wa.respaldo.no_guardado', { contexto: r.contexto, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** Reclama UNA vez el respaldo de ese wamid. `null`: no había, ya se atendió o no se pudo leer. */
export async function reclamarRespaldoEnvio(wamid: string): Promise<RespaldoEnvio | null> {
  try {
    const { data, error } = await acotada(supabaseAdmin().rpc('reclamar_wa_envio_respaldo', { p_wamid: wamid }), 'wa.respaldo.reclamar');
    if (error) { logger.warn('wa.respaldo.no_reclamado', { id: wamid, err: error.message }); return null; }
    const f = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null | undefined;
    if (!f || typeof f.wamid !== 'string') return null;
    return {
      wamid: f.wamid, tenantId: (f.tenant_id as string | null) ?? null, contexto: String(f.contexto), telefono: String(f.telefono),
      via: f.via as RespaldoEnvio['via'], plantilla: f.plantilla as PlantillaGuardada, referencia: (f.referencia as ReferenciaEnvio | null) ?? null,
    };
  } catch (e) {
    logger.warn('wa.respaldo.no_reclamado', { id: wamid, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/** El código de Meta que trae el error de un acuse (`terminal:131047 Re-engagement message`), o `null`. */
export function codigoDeAcuse(error: string | null): number | null {
  const m = error ? /(?:^|\D)(\d{6})(?:\D|$)/.exec(error) : null;
  return m ? Number(m[1]) : null;
}
