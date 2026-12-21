import { Insignia, type TonoInsignia } from '@/app/ui-proto/piezas';
import type { TBo } from './piezas-bo';

/** El estado con el que se LEE una factura de la mensualidad: el guardado, y «vencida» si sigue sin pagarse después de su corte
 *  (`periodo_inicio`, el mismo criterio que la cobranza en `lib/likida/cobranza_estado.ts`). */
export type EstadoFacturaVista = 'pendiente' | 'vencida' | 'pagada' | 'fallida' | 'cancelada';

export function estadoDeFactura(f: { estado: string; periodoInicio: string }, hoy: string): EstadoFacturaVista | string {
  return (f.estado === 'pendiente' || f.estado === 'fallida') && f.periodoInicio < hoy ? 'vencida' : f.estado;
}

const TONO: Record<EstadoFacturaVista, TonoInsignia> = { pagada: 'ok', pendiente: 'alerta', vencida: 'critico', fallida: 'critico', cancelada: 'gris' };
const conocido = (e: string): e is EstadoFacturaVista => e in TONO;

export const rotuloDeFactura = (e: string, t: TBo): string => (conocido(e) ? t(`fac.${e}`) : e);
export const insigniaDeFactura = (e: string, t: TBo) => <Insignia tono={conocido(e) ? TONO[e] : 'gris'}>{rotuloDeFactura(e, t)}</Insignia>;
