// Los estados de cuenta (CFDI consolidados) que mandó un chofer y esperan a la oficina: la lista, aplicarlos desde el XML ya
// guardado y descartarlos. El rol, el plan y el interruptor los comprueba quien llama (la página de Peajes).

import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { anotarBitacora } from '../bitacora_escritura';
import { exigir } from '../pg';
import { esConsolidado, parseCfdiXml } from './cfdi_xml';
import { guardarYConciliarConsolidado, type ResumenConciliacion } from './consolidado';

/** Cuántos archivos se ofrecen a la vez, y cuántas líneas de cada uno viajan a la pantalla. */
export const TOPE_ARCHIVOS = 20;
export const TOPE_LINEAS = 50;

export interface ConsolidadoEnEspera {
  id: string; uuidCorto: string; recibido: string | null;
  estadoSat: 'vigente' | 'cancelado' | 'no_encontrado' | 'pendiente';
  rfcEmisor: string | null; total: number | null; totalLineas: number;
  lineas: Array<{ indice: number; fecha: string | null; monto: number; descripcion: string | null }>;
}

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Lanza si no se pudo leer (la pantalla lo dice; nunca «no hay»). */
export async function listarConsolidadosEnEspera(tenantId: string): Promise<ConsolidadoEnEspera[]> {
  const res = await acotada(supabaseAdmin().from('cfdi_xml')
    .select('id, cfdi_uuid, xml, created_at, estado_sat')
    .eq('tenant_id', tenantId).eq('origen', 'chofer').eq('tiene_multiples_conceptos', true).is('descartado_en', null)
    .order('created_at', { ascending: false }).order('id').limit(TOPE_ARCHIVOS), 'consolidados.en_espera');
  const filas = (exigir(res, 'consolidados.en_espera') ?? []) as Array<{ id: string; cfdi_uuid: string; xml: string; created_at: string | null; estado_sat: string | null }>;
  return filas.flatMap((f): ConsolidadoEnEspera[] => {
    const x = parseCfdiXml(f.xml);
    if (!x) { logger.warn('consolidados.en_espera_ilegible', { tenant: tenantId, cfdiXmlId: f.id }); return []; }
    return [{
      id: f.id, uuidCorto: f.cfdi_uuid.slice(0, 8), recibido: f.created_at,
      estadoSat: (f.estado_sat as ConsolidadoEnEspera['estadoSat'] | null) ?? 'pendiente',
      rfcEmisor: x.rfcEmisor ?? null, total: x.total ?? null, totalLineas: x.lineas.length,
      lineas: x.lineas.slice(0, TOPE_LINEAS).map((l) => ({ indice: l.indice, fecha: l.fecha?.slice(0, 10) ?? null, monto: l.monto, descripcion: l.descripcion ?? null })),
    }];
  });
}

/** `null` = ese archivo ya no está en espera (otra persona lo resolvió, se descartó o no es de esta flota). */
export async function aplicarConsolidadoDeChofer(tenantId: string, id: string, actor: { id: string }): Promise<ResumenConciliacion | null> {
  if (!ID.test(id)) return null;
  const { data, error } = await acotada(supabaseAdmin().from('cfdi_xml').select('id, cfdi_uuid, xml')
    .eq('tenant_id', tenantId).eq('id', id).eq('origen', 'chofer').is('descartado_en', null).maybeSingle(), 'consolidados.leer_en_espera');
  if (error) throw new Error(`aplicarConsolidadoDeChofer: ${error.message}`);
  if (!data) return null;
  const f = data as { cfdi_uuid: string; xml: string };
  const x = parseCfdiXml(f.xml);
  if (!x || x.uuid?.toLowerCase() !== f.cfdi_uuid || !esConsolidado(x)) return null;
  // Desde aquí responde la oficina por él: la misma política y el mismo cruce que si lo hubiera subido ella.
  const r = await guardarYConciliarConsolidado(tenantId, x, f.xml, 'oficina');
  // Si el SAT no contesta ahora pero ya lo había confirmado cuando lo mandó el chofer, el archivo conserva ese origen: se
  // cambia aquí, para que salga de la lista y la reconsulta lo trate como de la oficina. Si algo impidió aplicarlo
  // (cancelado, de otro RFC…) se queda en la lista: todavía se puede descartar.
  if (r.aviso === undefined || r.aviso === 'sat_pendiente') {
    const { error: errOrigen } = await acotada(supabaseAdmin().from('cfdi_xml').update({ origen: 'oficina' })
      .eq('tenant_id', tenantId).eq('id', id).eq('origen', 'chofer'), 'consolidados.lo_asume_la_oficina');
    if (errOrigen) logger.warn('consolidados.origen_sin_actualizar', { tenant: tenantId, cfdiXmlId: id, err: errOrigen.message });
  }
  await anotarBitacora({
    tenantId, actor, accion: 'cfdi.consolidado_de_chofer_aplicado', entidad: 'tenant', entidadId: tenantId,
    detalle: { cfdi_uuid: f.cfdi_uuid, lineas: r.totalLineas, conciliadas: r.conciliadas, aviso: r.aviso ?? null },
  });
  return r;
}

/** No borra nada: deja de ofrecerse. `false` = ya no estaba en espera. */
export async function descartarConsolidadoDeChofer(tenantId: string, id: string, actor: { id: string }): Promise<boolean> {
  if (!ID.test(id)) return false;
  const { data, error } = await acotada(supabaseAdmin().from('cfdi_xml')
    .update({ descartado_en: new Date().toISOString(), descartado_por: actor.id })
    .eq('tenant_id', tenantId).eq('id', id).eq('origen', 'chofer').is('descartado_en', null).select('cfdi_uuid'), 'consolidados.descartar');
  if (error) throw new Error(`descartarConsolidadoDeChofer: ${error.message}`);
  const fila = ((data ?? []) as Array<{ cfdi_uuid: string }>)[0];
  if (!fila) return false;
  await anotarBitacora({
    tenantId, actor, accion: 'cfdi.consolidado_de_chofer_descartado', entidad: 'tenant', entidadId: tenantId, detalle: { cfdi_uuid: fila.cfdi_uuid },
  });
  return true;
}
