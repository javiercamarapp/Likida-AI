// ═══════════════════════════════════════════════════════════════════════════
// RESPUESTAS DE CAMPAÑA POR CONFIRMAR (1060)
//
// El remitente de un correo lo escribe quien lo manda. Lo que no se pudo comprobar no entra al historial del prospecto (detendría sus
// seguimientos y alargaría la conservación de sus datos), pero tampoco se pierde: espera aquí a que una persona decida.
//
// Una BAJA por confirmar pausa además los envíos a ESA dirección: quien la pidió de verdad no debe recibir otro correo mientras se revisa.
// Se levanta al descartarla. No pausa cuando el servidor receptor dijo expresamente que el mensaje no viene de ese dominio.
//
// Una fila por dirección, tipo y resultado de la comprobación: mil correos iguales son una fila.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { logger } from '@/lib/logger';

/** `ilegible`: no se pudo leer el cuerpo, así que no se sabe si pide la baja. Pausa los envíos igual que una baja. */
export type TipoPendiente = 'baja' | 'ilegible' | 'respuesta';
export type VerificacionPendiente = 'rechazado' | 'sin_informacion';
export interface RespuestaPendiente { id: string; correo: string; tipo: TipoPendiente; verificacion: VerificacionPendiente; recibidaEn: string }

/** La tabla aún no existe en esta base (1060 sin aplicar). */
const sinTabla = (e: { code?: string } | null): boolean => e?.code === '42P01' || e?.code === 'PGRST205';

/** `false` = no quedó guardada: el llamador contesta 503 para que el proveedor reintente. Nunca lanza. */
export async function guardarRespuestaPendiente(p: { correo: string; tipo: TipoPendiente; verificacion: VerificacionPendiente; emailId?: string }): Promise<boolean> {
  try {
    const { error } = await acotada(supabaseAdmin().from('correo_respuesta_pendiente').upsert({
      correo: p.correo.trim().toLowerCase(), tipo: p.tipo, verificacion: p.verificacion, email_id: p.emailId?.slice(0, 200) ?? null,
    }, { onConflict: 'correo,tipo,verificacion', ignoreDuplicates: true }), 'respuesta_pendiente.guardar');
    if (!error) return true;
    logger.error('campania.pendiente_no_guardada', { tipo: p.tipo, codigo: error.code, err: error.message });
  } catch (e) {
    logger.error('campania.pendiente_no_guardada', { tipo: p.tipo, err: e instanceof Error ? e.message : String(e) });
  }
  return false;
}

/** De estas direcciones, las que tienen una BAJA (o un correo que no se pudo leer) por confirmar que pausa el envío. LANZA si no se puede leer: no se manda a ciegas. */
export async function correosConBajaPendiente(correos: string[]): Promise<Set<string>> {
  if (correos.length === 0) return new Set();
  const { data, error } = await acotada(supabaseAdmin().from('correo_respuesta_pendiente')
    .select('correo').in('tipo', ['baja', 'ilegible']).eq('verificacion', 'sin_informacion').in('correo', correos), 'respuesta_pendiente.pausadas');
  if (error) {
    if (sinTabla(error)) return new Set();
    throw new Error(`correosConBajaPendiente: ${error.message}`);
  }
  return new Set(((data ?? []) as Array<{ correo: string }>).map((f) => f.correo));
}

/** Las que esperan a una persona: primero las bajas, luego lo que no se pudo leer, y de cada grupo la más vieja. LANZA si no puede leer. */
export async function listarRespuestasPendientes(limite = 50): Promise<RespuestaPendiente[]> {
  const { data, error } = await acotada(supabaseAdmin().from('correo_respuesta_pendiente')
    .select('id, correo, tipo, verificacion, recibida_en')
    .order('tipo', { ascending: true }).order('recibida_en', { ascending: true }).order('id', { ascending: true }).limit(limite), 'respuesta_pendiente.listar');
  if (error) {
    if (sinTabla(error)) return [];
    throw new Error(`listarRespuestasPendientes: ${error.message}`);
  }
  return ((data ?? []) as Array<{ id: string; correo: string; tipo: TipoPendiente; verificacion: VerificacionPendiente; recibida_en: string }>)
    .map((f) => ({ id: f.id, correo: f.correo, tipo: f.tipo, verificacion: f.verificacion, recibidaEn: f.recibida_en }));
}

export async function leerRespuestaPendiente(id: string): Promise<RespuestaPendiente | null> {
  const { data, error } = await acotada(supabaseAdmin().from('correo_respuesta_pendiente')
    .select('id, correo, tipo, verificacion, recibida_en').eq('id', id).maybeSingle(), 'respuesta_pendiente.leer');
  if (error) throw new Error(`leerRespuestaPendiente: ${error.message}`);
  const f = data as { id: string; correo: string; tipo: TipoPendiente; verificacion: VerificacionPendiente; recibida_en: string } | null;
  return f ? { id: f.id, correo: f.correo, tipo: f.tipo, verificacion: f.verificacion, recibidaEn: f.recibida_en } : null;
}

/** Quita lo pendiente de una dirección (de un tipo, o todo si ya se dio de baja): la dirección no se conserva después de decidir. */
export async function borrarRespuestasPendientes(correo: string, tipo?: TipoPendiente): Promise<boolean> {
  let q = supabaseAdmin().from('correo_respuesta_pendiente').delete().eq('correo', correo.trim().toLowerCase());
  if (tipo) q = q.eq('tipo', tipo);
  const { error } = await acotada(q, 'respuesta_pendiente.borrar');
  if (!error || sinTabla(error)) return true;
  logger.error('campania.pendiente_no_borrada', { err: error.message });
  return false;
}
