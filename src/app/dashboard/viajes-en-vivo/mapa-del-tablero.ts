import { resolverCiudad } from '@/lib/likida/geo/ciudades';
import type { FilaViaje } from '@/lib/likida/orquestador/tablero_viajes';
import type { CamionEnMapa, RutaEnMapa } from '@/app/ui-v2/mapa/mapa-tipos';
import type { IdiomaFormato } from '@/lib/formato';
import { haceTexto } from '../inicio-mapa-datos';

/**
 * Lo que el mapa de «En vivo» dibuja, sacado SOLO de las filas del tablero (el mismo mapa de MapLibre del inicio): un camión por posición
 * MEDIDA del tractor, con su antigüedad tal como la calculó el modelo, y una línea origen → posición → destino cuando las dos ciudades están
 * en el catálogo (un trazo, no el recorrido medido). Nada se estima: sin coordenadas no hay camión y sin camión no hay línea, así que un
 * tablero sin posiciones no dibuja mapa.
 */
export function mapaDelTablero(filas: readonly FilaViaje[], idioma: IdiomaFormato = 'es'): { camiones: CamionEnMapa[]; rutas: RutaEnMapa[] } {
  const camiones: CamionEnMapa[] = [];
  const rutas: RutaEnMapa[] = [];
  for (const f of filas) {
    const p = f.posicion;
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const etiqueta = f.folio ?? f.viajeId.slice(0, 8);
    camiones.push({ id: f.viajeId, etiqueta, lat: p.lat, lng: p.lng, detalle: [f.chofer, haceTexto(p.antiguedadMin, idioma)].filter(Boolean).join(' · ') });
    const o = resolverCiudad(f.origen);
    const d = resolverCiudad(f.destino);
    if (o && d) rutas.push({ id: f.viajeId, puntos: [[o.lng, o.lat], [p.lng, p.lat], [d.lng, d.lat]] });
  }
  return { camiones, rutas };
}
