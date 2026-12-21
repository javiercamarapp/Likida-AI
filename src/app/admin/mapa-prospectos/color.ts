// ═══════════════════════════════════════════════════════════════════════════
// CÓMO SE LEE UN PROSPECTO en el mapa y en la lista. Aquí se decide UNA sola vez, sin React.
//
//  · PUNTAJE: el número del anillo y el tono del punto. Es el mismo porcentaje con el que se ordena la lista (urgencia por omisión; cierre,
//    similitud, necesidad o datos completos si se elige ese orden). No es una calificación nueva: son los porcentajes que ya calcula el
//    servidor. Los cortes (70 y 50) son los que ya usa el filtro de urgencia mínima.
//  · URGENCIA: cuatro niveles con nombre. Un prospecto ya cerrado no pide acción (al día) y uno perdido tampoco (frío), aunque su número sea
//    alto. Sin reloj: el nivel sale de lo que viaja en la fila, así el servidor y el cliente coinciden.
// ═══════════════════════════════════════════════════════════════════════════

import type { ProspectoMapa } from '@/lib/admin/prospectos-mapa-client';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import type { Filtros } from './filtros';

export const UMBRAL_URGENTE = 70;
export const UMBRAL_ATENCION = 50;

export const NIVELES_URGENCIA = ['urgente', 'atencion', 'aldia', 'frio'] as const;
export type NivelUrgencia = (typeof NIVELES_URGENCIA)[number];

export function nivelUrgencia(p: Pick<ProspectoMapa, 'urgencia' | 'estado' | 'ultimoToque'>): NivelUrgencia {
  if (p.estado === 'won' || p.estado === 'cerrado') return 'aldia';
  if (p.estado === 'lost' || p.estado === 'perdido') return 'frio';
  if (p.urgencia >= UMBRAL_URGENTE) return 'urgente';
  if (p.urgencia >= UMBRAL_ATENCION) return 'atencion';
  return p.ultimoToque ? 'aldia' : 'frio';
}

export function rotuloNivel(n: NivelUrgencia, tx: TSistema): string {
  return n === 'urgente' ? tx('cer16.urg_urgente') : n === 'atencion' ? tx('cer16.urg_atencion') : n === 'aldia' ? tx('cer16.urg_aldia') : tx('cer16.urg_frio');
}

export const NIVELES_PUNTAJE = ['alto', 'medio', 'bajo'] as const;
export type NivelPuntaje = (typeof NIVELES_PUNTAJE)[number];

export function puntajeDe(p: Pick<ProspectoMapa, 'urgencia' | 'cierre' | 'similitudIcpPct' | 'necesidadPct' | 'completitud'>, orden: Filtros['orden']): number {
  return orden === 'cierre' ? p.cierre
    : orden === 'similitud' ? p.similitudIcpPct
      : orden === 'necesidad' ? p.necesidadPct
        : orden === 'completos' ? p.completitud
          : p.urgencia;
}

export const nivelPuntaje = (n: number): NivelPuntaje => (n >= UMBRAL_URGENTE ? 'alto' : n >= UMBRAL_ATENCION ? 'medio' : 'bajo');
