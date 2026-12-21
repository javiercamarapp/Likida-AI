'use client';

import dynamic from 'next/dynamic';
import type { PropsMapaSeguimiento } from './mapa-tipos';
import './mapa-seguimiento.css';

export type { CamionEnMapa, RutaEnMapa, PropsMapaSeguimiento, TextosMapa } from './mapa-tipos';

// MapLibre pesa ~1 MB y solo existe en el navegador: se carga diferido y sin SSR. Mientras llega, un lienzo gris del mismo
// alto (sin texto de relleno ni animación) para que la página no salte.
const Lienzo = dynamic(() => import('./mapa-seguimiento-lienzo'), {
  ssr: false,
  loading: () => <div className="rv-mapa rv-mapa--cargando" aria-hidden="true" />,
});

/** El mapa de seguimiento (MapLibre + OpenFreeMap). Quien lo usa decide si hay algo que dibujar: este componente no pinta vacíos. */
export function MapaSeguimiento(props: PropsMapaSeguimiento) {
  if (props.camiones.length === 0 && props.rutas.length === 0) return null;
  return <Lienzo {...props} />;
}
