// ═══════════════════════════════════════════════════════════════════════════
// LOS ESTILOS DEL MAPA DE SEGUIMIENTO (MapLibre GL + OpenFreeMap). Piezas puras: sin navegador, sin MapLibre, probables.
//
// · Claro / Mapa / Oscuro = los estilos vectoriales de OpenFreeMap (positron / liberty / dark). Gratis, sin llave, con su
//   propia atribución dentro del estilo (OpenFreeMap · OpenMapTiles · OpenStreetMap).
// · Satélite = Sentinel-2 cloudless 2016 de EOX, licencia CC BY 4.0 (la única capa de esa serie con uso libre, también
//   comercial). Resolución de 10 m: de cerca se ve borroso, por eso la fuente se detiene en z15 y se sobreamplía.
// · 3D = inclinación de cámara + edificios extruidos sobre la capa `building` de OpenMapTiles (solo estilos vectoriales).
// Paleta: solo negro, grises y blanco de Likida. Nada de naranja ni azul en lo que dibuja la app encima del mapa.
// ═══════════════════════════════════════════════════════════════════════════

import type { StyleSpecification, FillExtrusionLayerSpecification, ExpressionSpecification } from 'maplibre-gl';

export type ClaveEstiloMapa = 'claro' | 'mapa' | 'oscuro' | 'satelite';

/** El orden del control segmentado: Claro / Mapa / Oscuro / Satélite. Los rótulos llegan traducidos en `TextosMapa`. */
export const ESTILOS_MAPA: readonly ClaveEstiloMapa[] = ['claro', 'mapa', 'oscuro', 'satelite'];

export const HOST_OPENFREEMAP = 'https://tiles.openfreemap.org';
export const HOST_SATELITE = 'https://tiles.maps.eox.at';

export const URL_ESTILO_VECTORIAL: Record<Exclude<ClaveEstiloMapa, 'satelite'>, string> = {
  claro: `${HOST_OPENFREEMAP}/styles/positron`,
  mapa: `${HOST_OPENFREEMAP}/styles/liberty`,
  oscuro: `${HOST_OPENFREEMAP}/styles/dark`,
};

export const ATRIBUCION_SATELITE =
  '<a href="https://s2maps.eu" target="_blank" rel="noopener">Sentinel-2 cloudless</a> de EOX IT Services GmbH, CC BY 4.0 (contiene datos Copernicus Sentinel 2016 modificados)';

/** La atribución base que acompaña a todo estilo, también al de respaldo: el mapa se dibuja sobre datos de OpenStreetMap. */
export const ATRIBUCION_BASE = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>';

/** Los estilos oscuros piden controles y marcadores en negativo. */
export const esNoche = (e: ClaveEstiloMapa) => e === 'oscuro' || e === 'satelite';

/** Satélite: una sola capa raster sobre fondo tinta. Sin edificios (no hay fuente vectorial), así que el 3D solo inclina. */
export function estiloSatelite(): StyleSpecification {
  return {
    version: 8,
    glyphs: `${HOST_OPENFREEMAP}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      satelite: {
        type: 'raster',
        tiles: [`${HOST_SATELITE}/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg`],
        tileSize: 256,
        maxzoom: 15,
        attribution: ATRIBUCION_SATELITE,
      },
    },
    layers: [
      { id: 'fondo', type: 'background', paint: { 'background-color': '#0e0e10' } },
      { id: 'satelite', type: 'raster', source: 'satelite' },
    ],
  };
}

/** Respaldo si el estilo remoto no carga (red caída, CSP, servicio fuera): un lienzo gris liso donde aún caben los camiones. */
export function estiloRespaldo(): StyleSpecification {
  return { version: 8, sources: {}, layers: [{ id: 'fondo', type: 'background', paint: { 'background-color': '#e8e8ea' } }] };
}

export function estiloDe(e: ClaveEstiloMapa): string | StyleSpecification {
  return e === 'satelite' ? estiloSatelite() : URL_ESTILO_VECTORIAL[e];
}

/** Idioma de las etiquetas del mapa base: el de la interfaz. */
export type IdiomaMapa = 'es' | 'en';

/**
 * Los estilos de OpenFreeMap rotulan con `name_en` primero (`coalesce(name_en, name)`), así que en español salían «Mexico»,
 * «Gulf of Mexico», «Mexico City». El nombre se toma del idioma de la interfaz (`name:es` / `name:en`) con respaldo en `name`,
 * que en México ya es el nombre local en español.
 */
export function campoNombre(idioma: IdiomaMapa): ExpressionSpecification {
  return idioma === 'en'
    ? ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]
    : ['coalesce', ['get', 'name:es'], ['get', 'name']];
}

/**
 * El `text-field` que debe llevar una capa de texto del estilo base, o `null` si no rotula nombres (las placas de carretera
 * usan `ref` y se quedan como están).
 */
export function textoLocalizado(actual: unknown, idioma: IdiomaMapa): ExpressionSpecification | null {
  if (actual === undefined || actual === null) return null;
  const s = JSON.stringify(actual);
  return s.includes('"name') || s.includes('{name') ? campoNombre(idioma) : null;
}

export const ID_CAPA_3D = 'likida-edificios-3d';

/** Edificios extruidos de OpenMapTiles (`building`), en gris de la paleta; `null` si el estilo no trae fuente vectorial. */
export function capaEdificios3d(e: ClaveEstiloMapa): FillExtrusionLayerSpecification | null {
  if (e === 'satelite') return null;
  return {
    id: ID_CAPA_3D,
    type: 'fill-extrusion',
    source: 'openmaptiles',
    'source-layer': 'building',
    minzoom: 12,
    paint: {
      'fill-extrusion-color': esNoche(e) ? '#3a3a40' : '#d6d6d9',
      'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
      'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
      'fill-extrusion-opacity': 0.85,
    },
  };
}

/** Cámara del 3D: inclinada y un poco girada; al salir del 3D vuelve a cenital y al norte. */
export const CAMARA_3D = { pitch: 62, bearing: -18 } as const;
export const CAMARA_PLANA = { pitch: 0, bearing: 0 } as const;

/** Tinta y blanco de Likida: las rutas son negras con un filete blanco para que se lean sobre cualquier estilo. */
export const COLOR_RUTA = '#0e0e10';
export const COLOR_FILETE_RUTA = '#ffffff';

/** Las animaciones de cámara respetan `prefers-reduced-motion` y nunca pasan de 220 ms. */
export const DURACION_CAMARA_MS = 220;

/** Caja que contiene todos los puntos, o `null` si no hay ninguno. [[oeste, sur], [este, norte]]. */
export function cajaDe(puntos: ReadonlyArray<readonly [number, number]>): [[number, number], [number, number]] | null {
  if (puntos.length === 0) return null;
  let o = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const [lng, lat] of puntos) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    o = Math.min(o, lng); e = Math.max(e, lng); s = Math.min(s, lat); n = Math.max(n, lat);
  }
  return Number.isFinite(o) ? [[o, s], [e, n]] : null;
}

/** A qué camión se acerca la cámara al entrar al 3D: el elegido; si no hay, el más próximo al centro. Sin camiones, ninguno. */
export function camionParaAcercar<C extends { id: string; lng: number; lat: number }>(camiones: readonly C[], elegido: string | null, centro: { lng: number; lat: number }): C | null {
  const distancia = (c: C) => (c.lng - centro.lng) ** 2 + (c.lat - centro.lat) ** 2;
  return camiones.find((c) => c.id === elegido) ?? camiones.reduce<C | null>((mejor, c) => (mejor === null || distancia(c) < distancia(mejor) ? c : mejor), null);
}

/**
 * Cuánto se aparta el encuadre de lo que va encima (estilos, controles, conteo, leyenda). Angosto y alto: se apilan en dos franjas. Ancho y bajo (el
 * del Inicio): viven en las esquinas, así que se cede ancho, que sobra, y no alto; si no, los camiones quedan encimados en un mapa de medio continente.
 */
export function margenDeEncuadre(ancho: number, alto: number): { top: number; right: number; bottom: number; left: number } {
  if (ancho < 520 && alto >= 440) return { top: 124, right: 40, bottom: 110, left: 40 };
  if (ancho >= 640 && alto < 400) return { top: 34, right: 90, bottom: 34, left: 90 };
  return { top: 76, right: 72, bottom: 64, left: 56 };
}

/** Los avisos propios de MapLibre cuando el mapa va dentro de una página (en inglés usa los suyos). */
export function textosDeGestos(idioma: IdiomaMapa): Record<string, string> {
  return idioma === 'en' ? {} : {
    'CooperativeGesturesHandler.WindowsHelpText': 'Usa Ctrl + la rueda para acercar el mapa',
    'CooperativeGesturesHandler.MacHelpText': 'Usa ⌘ + la rueda para acercar el mapa',
    'CooperativeGesturesHandler.MobileHelpText': 'Usa dos dedos para mover el mapa',
  };
}
