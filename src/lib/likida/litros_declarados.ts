// Los litros de una factura los escribe quien la hizo; el SAT confirma su total, no su cantidad. Cuando el XML lo entregó el
// chofer o llegó por correo y el ticket decía otra cosa, lo ve la oficina antes de contarlos para el estímulo del diésel. Lo que
// entrega la oficina o baja del SAT no se coteja. Puro: lo usan la escritura del gasto, el motor del cuadre y el panel.

import type { OrigenCfdi } from './intake/procedencia_cfdi';

type Extra = Record<string, unknown> | null | undefined;

export interface LitrosDistintos { factura: number; ticket: number; confirmado: boolean }

/** Lo que puede separar a dos lecturas de la misma carga: un litro, o el 0.5 % en cargas grandes. */
export function toleranciaLitros(ticket: number): number {
  return Math.max(1, ticket * 0.005);
}

const positivo = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);

/** Pone los litros del XML en `ocr_extra` y conserva, si los había, los que se leyeron del ticket. No muta la entrada. */
export function conLitrosDeXml(extra: Extra, litros: number, origen: OrigenCfdi, yaTeniaXml = false): Record<string, unknown> {
  const n: Record<string, unknown> = { ...(extra ?? {}) };
  const leidos = positivo(n.litros);
  if (origen !== 'sat' && !yaTeniaXml && leidos !== null && leidos !== litros && positivo(n.litrosTicket) === null) n.litrosTicket = leidos;
  if (origen === 'chofer' || origen === 'correo') n.litrosDeclaradosPor = origen; else delete n.litrosDeclaradosPor;
  n.litros = litros;
  return n;
}

/** Las dos cifras cuando no coinciden, y si alguien de la oficina ya confirmó ESAS dos. `null` = no hay nada que cotejar. */
export function litrosDistintos(extra: Extra): LitrosDistintos | null {
  if (!extra || (extra.litrosDeclaradosPor !== 'chofer' && extra.litrosDeclaradosPor !== 'correo')) return null;
  const factura = positivo(extra.litros);
  const ticket = positivo(extra.litrosTicket);
  if (factura === null || ticket === null || Math.abs(factura - ticket) <= toleranciaLitros(ticket)) return null;
  const c = extra.litrosConfirmados as { factura?: unknown; ticket?: unknown } | null | undefined;
  return { factura, ticket, confirmado: c?.factura === factura && c?.ticket === ticket };
}

/** Lo que falta por confirmar. */
export function litrosPorConfirmar(extra: Extra): Pick<LitrosDistintos, 'factura' | 'ticket'> | null {
  const d = litrosDistintos(extra);
  return d && !d.confirmado ? { factura: d.factura, ticket: d.ticket } : null;
}
