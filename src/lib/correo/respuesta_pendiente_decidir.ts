// La decisión humana sobre una respuesta de campaña que no se pudo comprobar (1060). Aparte de `respuesta_pendiente.ts` porque esta parte
// suprime y borra, y aquella la consulta la puerta de envío (`agentes/cola.ts`): juntas harían un ciclo de imports.
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { suprimirCorreoConfirmado } from '@/lib/likida/agentes/enviador';
import { borrarDatosPersonaPorBajaPorCorreo, resolverProspectoPorCorreo } from '@/lib/correo/respuesta_campana';
import { borrarRespuestasPendientes, leerRespuestaPendiente } from '@/lib/correo/respuesta_pendiente';

export type DecisionRespuesta = 'dar_de_baja' | 'es_real' | 'descartar';

/** LANZA si algo no se pudo completar: la fila sigue pendiente y se puede volver a intentar (todo es idempotente). `false` = ya no existía. */
export async function decidirRespuestaPendiente(id: string, decision: DecisionRespuesta, actorId: string): Promise<boolean> {
  const p = await leerRespuestaPendiente(id);
  if (!p) return false;
  if (decision === 'dar_de_baja') {
    const s = await suprimirCorreoConfirmado(p.correo, 'baja confirmada por una persona (respuesta de campaña)');
    if (!s.ok) throw new Error(`suprimir: ${s.motivo}`);
    await borrarDatosPersonaPorBajaPorCorreo(p.correo);
  } else if (decision === 'es_real') {
    if (p.tipo === 'baja') throw new Error('una petición de baja no se archiva como respuesta');
    const r = await resolverProspectoPorCorreo(p.correo);
    if ('error' in r) throw new Error(r.error);
    if (r.prospectoId) {
      const { error } = await acotada(supabaseAdmin().from('prospecto_contacto').insert({
        prospecto_id: r.prospectoId, canal: 'correo', direccion: 'respuesta', resumen: 'Contestó por correo (remitente confirmado por una persona)', actor_id: actorId,
      }), 'respuesta_pendiente.historial');
      if (error) throw new Error(`historial: ${error.message}`);
    }
  }
  if (!(await borrarRespuestasPendientes(p.correo, decision === 'dar_de_baja' ? undefined : p.tipo))) throw new Error('no se pudo cerrar la respuesta pendiente');
  // Sin la dirección: la bitácora sobrevive a un borrado de datos personales.
  await anotarBitacora({
    tenantId: null, actor: { id: actorId }, accion: `respuesta_campana_${decision}`, entidad: 'prospecto', entidadId: id, detalle: { tipo: p.tipo, verificacion: p.verificacion },
  });
  return true;
}
