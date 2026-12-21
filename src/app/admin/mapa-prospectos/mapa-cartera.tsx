'use client';

import dynamic from 'next/dynamic';
import type { TextosMapa } from '../../ui-v2/mapa/mapa-tipos';
import type { NivelPuntaje } from './color';

/** Gris por nivel de puntaje: lo alto, lo más oscuro (en los estilos de noche se invierte). La leyenda (cerebro.css) repite estos valores. */
export const GRIS_NIVEL: Record<'dia' | 'noche', Record<NivelPuntaje, string>> = {
  dia: { alto: 'rgb(14, 14, 16)', medio: 'rgb(110, 110, 118)', bajo: 'rgb(185, 185, 191)' },
  noche: { alto: 'rgb(255, 255, 255)', medio: 'rgb(180, 180, 188)', bajo: 'rgb(110, 110, 118)' },
};

/** Un prospecto con coordenadas REALES (nunca estimadas), listo para dibujarse. */
export interface PuntoCartera { id: string; lat: number; lng: number; nivel: NivelPuntaje }
/** Una ciudad con prospectos ubicados: el centro es el promedio de sus coordenadas reales. */
export interface CiudadCartera { nombre: string; lat: number; lng: number; n: number }

export interface TextosLienzo extends TextosMapa {
  niveles?: Record<NivelPuntaje, string>;
  leyendaCiudades?: string;
  ciudad: (c: CiudadCartera) => string;
}

export interface PropsMapaCartera {
  /** `puntos`: cúmulos que se abren al acercarse. `ciudades`: un círculo por ciudad (al tocarlo, vuela a ella en 3D). */
  puntos: readonly PuntoCartera[];
  ciudades?: readonly CiudadCartera[];
  /** El prospecto cuya ficha está abierta: se dibuja más grande y la cámara vuela a él. */
  elegido?: string | null;
  onElegir?: (id: string) => void;
  /** Cambia cuando el encuadre debe moverse (estado elegido, filtros); el mapa se ajusta a los puntos que recibe. */
  encuadre: string;
  nota?: string;
  etiqueta: string;
  textos: TextosLienzo;
  idioma: 'es' | 'en';
}

// MapLibre (~1 MB) solo existe en el navegador: se carga diferido y sin SSR, con el marco gris del mismo alto mientras llega.
const Lienzo = dynamic(() => import('./mapa-cartera-lienzo'), {
  ssr: false,
  loading: () => <div className="mapa-w cer-mapa" aria-hidden="true" />,
});

/** El mapa de la cartera (MapLibre + OpenFreeMap): Claro/Mapa/Oscuro/Satélite, 2D/3D con edificios y vuelos suaves. */
export function MapaCartera(props: PropsMapaCartera) {
  return <Lienzo {...props} />;
}
