import { hoyMx } from '@/lib/formato';

/**
 * El periodo del MES EN CURSO (México) — compartido entre `accionEmitir` (el
 * cálculo real que se emite) y la página (lo que el diálogo de confirmación
 * le anuncia al superadmin ANTES de emitir, vía `FormaEmitirMensualidad`).
 * Una fecha tecleada a mano es la forma más fácil de cobrar dos veces el
 * mismo mes con periodos que no cuadran, y el índice único de la 0057 solo
 * protege si las fechas son las mismas — por eso se calcula en un solo lugar.
 *
 * DAT-23 (auditoría prod): el mes salía de `getUTCMonth()`. El 31 de
 * diciembre a las 18:01 hora de México ya es 1 de enero en UTC, así que
 * "emitir la mensualidad de este mes" emitía la de ENERO — con el periodo
 * equivocado, el índice `una_por_periodo` (0057) sin nada contra qué chocar,
 * y diciembre sin cobrar. El mes es el de México, como el resto del panel.
 */
export function periodoMesActualMx(): { ini: string; fin: string } {
  const [anio, mes] = hoyMx().split('-').map(Number);
  const ini = `${anio}-${String(mes).padStart(2, '0')}-01`;
  // Día 0 del mes SIGUIENTE = último del actual. La aritmética va en UTC a
  // propósito: ya opera sobre un año y un mes resueltos en México, no sobre el
  // reloj.
  const fin = new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
  return { ini, fin };
}
