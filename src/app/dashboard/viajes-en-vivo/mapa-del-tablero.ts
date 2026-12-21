import type { FilaViaje } from '@/lib/likida/orquestador/tablero_viajes';
import type { CamionEnMapa } from '@/app/ui-v2/mapa/mapa-tipos';
import type { IdiomaFormato } from '@/lib/formato';
import { haceTexto } from '../inicio-mapa-datos';

/**
 * Lo que el mapa de «Viajes en vivo» dibuja, sacado SOLO de las filas del tablero: un camión por posición MEDIDA del tractor, con su
 * antigüedad tal como la calculó el modelo. No se traza ninguna ruta: la app no guarda el recorrido, y una línea recta entre ciudades se
 * leería como uno. Sin coordenadas no hay camión.
 */
export function camionesDelTablero(filas: readonly FilaViaje[], idioma: IdiomaFormato = 'es'): CamionEnMapa[] {
  return filas.flatMap((f) => {
    const p = f.posicion;
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) return [];
    return [{ id: f.viajeId, etiqueta: f.folio ?? f.viajeId.slice(0, 8), lat: p.lat, lng: p.lng, detalle: [f.chofer, haceTexto(p.antiguedadMin, idioma)].filter(Boolean).join(' · ') }];
  });
}

/** El viaje cuya última posición es la más vieja: el que se resalta. `null` con menos de dos posiciones (no hay con qué comparar). */
export function senalMasVieja(filas: readonly FilaViaje[]): string | null {
  const con = filas.filter((f) => f.posicion && f.posicion.antiguedadMin >= 0);
  if (con.length < 2) return null;
  return con.reduce((a, b) => (b.posicion!.antiguedadMin > a.posicion!.antiguedadMin ? b : a)).viajeId;
}
