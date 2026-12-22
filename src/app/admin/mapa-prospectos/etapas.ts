import type { TSistema } from '@/lib/i18n/sistema_tr';
import { nombreEtapaTr } from '@/lib/i18n/rotulos_tr';
import type { TonoInsignia } from '../../ui-proto/piezas';

// Las etapas del embudo como las usan el mapa, el Cerebro y la ficha. Puro: el servidor sigue siendo quien valida cada cambio.

/** `lost` y `perdido` son el MISMO estado en dos vocabularios (migración del embudo): se rotulan igual y se cuentan como UNA etapa. */
export const etapaVisible = (estado: string): string => (estado === 'lost' ? 'perdido' : estado);

/** El nombre corto de la etapa, el mismo en chips, insignias, filtros y ficha («Nuevo» y «Demo», como el tablero de vendedores). */
export const nombreEtapa = (estado: string, tx: TSistema): string =>
  (estado === 'nuevo' ? tx('ven21.etapa_nuevo') : estado === 'demo' ? tx('ven21.etapa_demo') : nombreEtapaTr(etapaVisible(estado), tx));

/** El embudo completo en orden, para el filtro del cajón. */
export const ORDEN_EMBUDO = [
  'negociacion', 'proposal', 'pilot', 'demo', 'appointment', 'rescheduled',
  'no-show', 'cancelled', 'contactado', 'nuevo', 'won', 'cerrado', 'perdido',
] as const;

/** Los chips de la lista y los cinco pasos del embudo: cada uno con los valores que se guardan en la base (incluidos los históricos). */
export const PASOS = [
  { clave: 'nuevo', estados: ['nuevo'] },
  { clave: 'contactado', estados: ['contactado'] },
  { clave: 'demo', estados: ['demo'] },
  { clave: 'proposal', estados: ['proposal', 'negociacion'] },
  { clave: 'won', estados: ['won', 'cerrado'] },
] as const;
export const PASO_PERDIDO = { clave: 'perdido', estados: ['perdido', 'lost'] } as const;

export const sumarEstados = (porEtapa: ReadonlyMap<string, number>, estados: readonly string[]): number =>
  estados.reduce((s, e) => s + (porEtapa.get(e) ?? 0), 0);

/** ¿El filtro de etapas es exactamente este chip? */
export function esPaso(etapas: ReadonlySet<string> | null, estados: readonly string[]): boolean {
  return etapas !== null && etapas.size === estados.length && estados.every((e) => etapas.has(e));
}

export const tonoEtapa = (estado: string): TonoInsignia =>
  (estado === 'won' || estado === 'cerrado' ? 'ok' : ['demo', 'proposal', 'negociacion', 'pilot'].includes(estado) ? 'acc' : 'gris');

const AVANCE = ['nuevo', 'contactado', 'appointment', 'rescheduled', 'demo', 'proposal', 'pilot', 'won'];
const CANONICO: Record<string, string> = { negociacion: 'proposal', cerrado: 'won', perdido: 'lost' };

/** El siguiente paso hacia adelante que el embudo permite, o `null` si no hay (ganado, perdido) o si la cita se cayó: ahí hay que elegir (en la ficha). */
export function siguienteEtapa(estado: string, transiciones: Readonly<Record<string, readonly string[]>>): string | null {
  const aqui = AVANCE.indexOf(CANONICO[estado] ?? estado);
  if (aqui < 0) return null;
  return (transiciones[estado] ?? [])
    .filter((d) => d !== 'lost' && AVANCE.indexOf(d) > aqui)
    .sort((a, b) => AVANCE.indexOf(a) - AVANCE.indexOf(b))[0] ?? null;
}
