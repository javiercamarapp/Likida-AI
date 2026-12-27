import type { PrAbierto, PiezaBus } from '@/lib/admin/bus';
import type { ItemEscalacion } from '@/lib/admin/escalaciones';
import type { PiezaEnCola } from '@/lib/likida/agentes/cola';
import { hoyMx } from '@/lib/formato';

/** Por qué va donde va: se escribe en pantalla, así el orden no es una caja negra. */
export type Motivo = 'vencida' | 'urgente' | 'pieza' | 'espera';

export interface Pendiente {
  clave: string;
  tipo: 'escalacion' | 'envio' | 'pieza' | 'cambio';
  /** Solo en escalaciones: de qué fuente viene. */
  fuente?: ItemEscalacion['fuente'];
  titulo: string;
  /** De quién es: la flota, la empresa o la rutina. */
  quien: string | null;
  detalle: string | null;
  desde: string;
  vence: string | null;
  href: string;
  motivo: Motivo;
}

/** Un plazo de solo fecha (ARCO) vence al TERMINAR ese día en México; uno con hora, a esa hora. */
export function yaVencio(vence: string | null, ahora: number): boolean {
  if (!vence) return false;
  return vence.length === 10 ? vence < hoyMx(new Date(ahora)) : new Date(vence).getTime() < ahora;
}

/**
 * Pura. La cola de «Tu turno» en un solo orden: plazo vencido, envío urgente, pieza lista para publicar y después lo que espera (escalaciones,
 * envíos y cambios de código). Dentro de cada grupo se respeta el orden en que llega: cada lectura ya viene por urgencia.
 */
export function colaDeTurno({ escalaciones, envios, piezas, cambios, ahora }: {
  escalaciones: readonly ItemEscalacion[]; envios: readonly PiezaEnCola[]; piezas: readonly PiezaBus[]; cambios: readonly PrAbierto[]; ahora: number;
}): Pendiente[] {
  const esc = escalaciones.map((e, i): Pendiente => ({
    clave: `esc-${e.fuente}-${i}`, tipo: 'escalacion', fuente: e.fuente, titulo: e.titulo, quien: e.tenantNombre, detalle: e.detalle,
    // Sin pantalla propia se lleva a la cola, que sí la explica.
    desde: e.desde, vence: e.vence, href: e.href ?? '/admin/escalaciones', motivo: yaVencio(e.vence, ahora) ? 'vencida' : 'espera',
  }));
  const env = envios.map((e): Pendiente => ({
    clave: `env-${e.id}`, tipo: 'envio', titulo: e.titulo, quien: e.prospectoEmpresa ?? e.agente, detalle: null, desde: e.creadoEn, vence: null,
    href: '/admin/aprobaciones', motivo: e.prioridad === 'urgente' ? 'urgente' : 'espera',
  }));
  const pie = piezas.map((p): Pendiente => ({ clave: `pie-${p.id}`, tipo: 'pieza', titulo: p.titulo, quien: p.rutina, detalle: null, desde: p.creadoEn, vence: null, href: '#piezas', motivo: 'pieza' }));
  const cam = cambios.map((c): Pendiente => ({ clave: `cam-${c.numero}`, tipo: 'cambio', titulo: `#${c.numero} · ${c.titulo}`, quien: null, detalle: null, desde: c.creadoEn, vence: null, href: c.url, motivo: 'espera' }));
  return [
    ...esc.filter((x) => x.motivo === 'vencida'), ...env.filter((x) => x.motivo === 'urgente'), ...pie,
    ...esc.filter((x) => x.motivo === 'espera'), ...env.filter((x) => x.motivo === 'espera'), ...cam,
  ];
}
