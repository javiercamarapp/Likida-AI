// Cuando el SAT entrega un CFDI que un gasto YA traía (lo mandó el chofer o lo leyó la foto), lo que está en el gasto es lo
// que decía ESE archivo. Aquí se vuelven a copiar los campos del XML del SAT, que es el auténtico (F5, F54).

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { logger } from '@/lib/logger';
import { updateGastoCfdiXml } from '../repo';
import { PROCEDENCIA_SAT } from '../intake/procedencia_cfdi';
import type { CfdiXmlData } from '../intake/cfdi_xml';

export type ResultadoConfirmacion =
  | { estado: 'sin_gasto' }
  | { estado: 'confirmado' | 'revisar'; gastoId: string; motivo?: string }
  | { estado: 'fallo' };

const SQLSTATE_VIAJE_LIQUIDADO = 'CU001';
const SQLSTATE_MONTO_VERIFICADO = 'CU017';

/** Solo CFDI 1:1 de tipo ingreso: los consolidados y las notas de crédito tienen su propio camino. */
export async function confirmarGastoConSat(tenantId: string, uuid: string, cfdi: CfdiXmlData): Promise<ResultadoConfirmacion> {
  if (cfdi.tipoComprobante !== undefined && cfdi.tipoComprobante !== 'I') return { estado: 'sin_gasto' };
  const { data, error } = await acotada(supabaseAdmin()
    .from('gasto').select('id').eq('tenant_id', tenantId).eq('cfdi_uuid', uuid).order('id').limit(2), 'sat_descarga.gasto_con_uuid');
  if (error) {
    logger.warn('sat.confirmar_gasto_fallo', { tenantId, err: error.message });
    return { estado: 'fallo' };
  }
  const filas = (data ?? []) as Array<{ id: string }>;
  if (filas.length === 0) return { estado: 'sin_gasto' };
  const gastoId = filas[0].id;
  // Varios gastos con un mismo CFDI (casetas de un solo comprobante): no se les puede copiar el total a cada uno.
  if (filas.length > 1) return { estado: 'revisar', gastoId, motivo: 'varios gastos comparten este CFDI' };

  try {
    await updateGastoCfdiXml(tenantId, gastoId, { ...cfdi, uuid, fecha: cfdi.fecha?.slice(0, 10) }, PROCEDENCIA_SAT);
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code === SQLSTATE_VIAJE_LIQUIDADO || code === SQLSTATE_MONTO_VERIFICADO) {
      logger.error('sat.gasto_no_corregible', { tenantId, gasto: gastoId, code });
      return {
        estado: 'revisar', gastoId,
        motivo: code === SQLSTATE_VIAJE_LIQUIDADO ? 'su viaje ya se liquidó' : 'su importe ya estaba verificado con otro total',
      };
    }
    logger.warn('sat.confirmar_gasto_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return { estado: 'fallo' };
  }
  // La descarga solo entrega vigentes: deja de estar pendiente. Un «cancelado» posterior no se toca.
  const { error: errEstado } = await acotada(supabaseAdmin()
    .from('gasto').update({ estado_sat: 'vigente' })
    .eq('tenant_id', tenantId).eq('id', gastoId).in('estado_sat', ['pendiente', 'no_encontrado']), 'sat_descarga.estado_vigente');
  if (errEstado) return { estado: 'fallo' };
  return { estado: 'confirmado', gastoId };
}
