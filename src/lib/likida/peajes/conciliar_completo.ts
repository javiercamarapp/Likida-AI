import { conciliarDesglose, type ResumenCruceDesglose } from '../intake/desglose_peaje';
import { revisarAtipicosDeDesglose } from './revision_atipicos';
import { vincularDesglose } from './vinculos_conciliacion';

// ═══════════════════════════════════════════════════════════════════════════
// «CONCILIAR» A MANO, COMPLETO (B3). Además del cruce contra gastos, busca los cruces inusuales y recalcula el vínculo con viajes del
// archivo elegido: antes esos dos pasos solo corrían al procesar un archivo NUEVO, y encenderlos no servía para lo ya cargado.
//
// Cada paso respeta su interruptor (`apagado`) y no lanza. NO manda avisos: los hallazgos nuevos quedan para el barrido del cron, que
// aplica la fecha de corte de la flota en todos los canales; conciliar un archivo viejo no reenvía historial.
// ═══════════════════════════════════════════════════════════════════════════

/** La acción vive bajo los 60 s de la página: si el cruce ya gastó esto, los otros dos pasos no se empiezan y se dice. */
export const PRESUPUESTO_CRUCE_MS = 30_000;

export type PasoAtipicos = { estado: 'ok'; hallazgos: number; nuevos: number } | { estado: 'apagado' | 'fallo' | 'sin_tiempo' };
export type PasoVinculos =
  | { estado: 'ok'; ligados: number; ambiguos: number; conflictos: number; sinViaje: number; sinUnidad: number }
  | { estado: 'apagado' | 'fallo' | 'sin_tiempo' };

export async function conciliarCompleto(
  tenantId: string, desgloseId: string, reloj: () => number = Date.now,
): Promise<{ cruce: ResumenCruceDesglose; atipicos: PasoAtipicos; vinculos: PasoVinculos }> {
  const inicio = reloj();
  const cruce = await conciliarDesglose(tenantId, desgloseId, 'manual');
  if (reloj() - inicio > PRESUPUESTO_CRUCE_MS) return { cruce, atipicos: { estado: 'sin_tiempo' }, vinculos: { estado: 'sin_tiempo' } };
  const [a, v] = await Promise.all([revisarAtipicosDeDesglose(tenantId, desgloseId, 'manual'), vincularDesglose(tenantId, desgloseId)]);
  return {
    cruce,
    atipicos: a.estado === 'ok' ? { estado: 'ok', hallazgos: a.hallazgos, nuevos: a.nuevos } : { estado: a.estado === 'apagado' ? 'apagado' : 'fallo' },
    vinculos: v.estado === 'ok'
      ? { estado: 'ok', ligados: v.ligados, ambiguos: v.ambiguos, conflictos: v.conflictos, sinViaje: v.sinViaje, sinUnidad: v.sinUnidad }
      : { estado: v.estado },
  };
}
