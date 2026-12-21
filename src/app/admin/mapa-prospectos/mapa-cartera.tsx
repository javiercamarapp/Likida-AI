'use client';

import dynamic from 'next/dynamic';
import type { TextosMapa } from '../../ui-v2/mapa/mapa-tipos';
import type { NivelUrgencia } from './color';
import '../../ui-v2/mapa/mapa-seguimiento.css';

/** Gris por nivel: lo urgente, lo más oscuro (en los estilos de noche se invierte). La leyenda (cerebro.css) repite estos mismos valores. */
export const GRIS_NIVEL: Record<'dia' | 'noche', Record<NivelUrgencia, string>> = {
  dia: { urgente: 'rgb(14, 14, 16)', atencion: 'rgb(74, 74, 82)', aldia: 'rgb(139, 139, 147)', frio: 'rgb(198, 198, 204)' },
  noche: { urgente: 'rgb(255, 255, 255)', atencion: 'rgb(207, 207, 212)', aldia: 'rgb(154, 154, 162)', frio: 'rgb(92, 92, 100)' },
};

/** Un prospecto con coordenadas REALES (nunca estimadas), listo para dibujarse. */
export interface PuntoCartera {
  id: string;
  lat: number;
  lng: number;
  nivel: NivelUrgencia;
}

export interface PropsMapaCartera {
  puntos: readonly PuntoCartera[];
  /** El prospecto cuya ficha está abierta: se dibuja con anillo. */
  elegido: string | null;
  onElegir: (id: string) => void;
  /** Cambia cuando el encuadre debe moverse (estado elegido, filtros); el mapa se ajusta a los puntos que recibe. */
  encuadre: string;
  /** La píldora sobre el mapa, ya formateada (p. ej. «33,148 prospectos»). */
  nota: string;
  etiqueta: string;
  textos: TextosMapa & { tituloLeyenda: string; niveles: Record<NivelUrgencia, string> };
}

// MapLibre (~1 MB) solo existe en el navegador: se carga diferido y sin SSR, con un lienzo gris del mismo alto mientras llega.
const Lienzo = dynamic(() => import('./mapa-cartera-lienzo'), {
  ssr: false,
  loading: () => <div className="rv-mapa cer-mapa rv-mapa--cargando" aria-hidden="true" />,
});

/** El mapa de la cartera (MapLibre + OpenFreeMap): puntos agrupados, ficha al clic, Claro/Mapa/Oscuro/Satélite y 3D como en el inicio.
 *  Quien lo usa decide si hay algo que dibujar: sin puntos no se monta (nunca un mapa vacío). */
export function MapaCartera(props: PropsMapaCartera) {
  if (props.puntos.length === 0) return null;
  return <Lienzo {...props} />;
}
