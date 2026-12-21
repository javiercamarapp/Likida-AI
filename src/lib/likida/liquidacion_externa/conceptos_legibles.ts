import { presentar } from './desglose_recibir';
import type { ConfigCorreo } from './repo_correo';

export interface RenglonLegible { descripcion: string; monto: number }

/**
 * Los renglones guardados, con los nombres que el operador ve en su Excel: mismos renombres y mismo renglón de viaje (`presentar`).
 * Solo cambia CÓMO se nombran y agrupan; la suma no. Sin configuración leída, van como llegaron del sistema de la flota.
 */
export function conceptosLegibles(
  conceptos: ReadonlyArray<{ tipo: 'percepcion' | 'deduccion'; descripcion: string; monto: number }>,
  tipoOperador: Parameters<typeof presentar>[0]['tipoOperador'] | null, config: ConfigCorreo | null,
): { percepciones: RenglonLegible[]; deducciones: RenglonLegible[] } {
  const de = (tipo: 'percepcion' | 'deduccion') => conceptos.filter((c) => c.tipo === tipo).map((c) => ({ concepto: c.descripcion, monto: c.monto }));
  const crudo = { percepciones: de('percepcion'), deducciones: de('deduccion') };
  const vista = config ? presentar({ ...crudo, tipoOperador: tipoOperador ?? undefined }, config) : crudo;
  const a = (r: { concepto: string; monto: number }): RenglonLegible => ({ descripcion: r.concepto, monto: r.monto });
  return { percepciones: vista.percepciones.map(a), deducciones: vista.deducciones.map(a) };
}
