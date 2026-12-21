'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { ErrorEvent as ErrorMl, Map as MapaMl, MapLayerMouseEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  ATRIBUCION_BASE, CAMARA_3D, CAMARA_PLANA, DURACION_CAMARA_MS, ESTILOS_MAPA, ID_CAPA_3D,
  cajaDe, capaEdificios3d, esNoche, estiloDe, estiloRespaldo, type ClaveEstiloMapa,
} from '../../ui-v2/mapa/mapa-estilos';
import { URL_WORKER_MAPLIBRE } from '../../ui-v2/mapa/mapa-seguimiento-lienzo';
import { NIVELES_URGENCIA } from './color';
import { GRIS_NIVEL, type PropsMapaCartera } from './mapa-cartera';
import { leerONull } from '@/lib/observability/leer_o_null';

// ═══════════════════════════════════════════════════════════════════════════
// EL LIENZO MapLibre de la cartera. Dibuja los prospectos con coordenadas reales, agrupados por cercanía (el número de cada
// grupo es exacto); al acercarse se separan hasta el punto. Clic en un grupo = acercar; clic en un punto = abrir su ficha.
// Solo tinta, grises y blanco: la urgencia se lee por el tono de gris y, siempre, por la leyenda con texto.
// ═══════════════════════════════════════════════════════════════════════════

const FUENTE = 'likida-cartera';
const CAPA_GRUPOS = `${FUENTE}-grupos`;
const CAPA_CONTEO = `${FUENTE}-conteo`;
const CAPA_PUNTOS = `${FUENTE}-puntos`;
const CAPA_ELEGIDO = `${FUENTE}-elegido`;


/** El encuadre deja libres las piezas de vidrio: estilos arriba, controles a la derecha, leyenda y nota abajo. */
const MARGEN = { top: 96, bottom: 64, left: 40, right: 130 } as const;

const reducido = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const duracion = () => (reducido() ? 0 : DURACION_CAMARA_MS);

export default function MapaCarteraLienzo({ puntos, elegido, onElegir, encuadre, nota, etiqueta, textos }: PropsMapaCartera) {
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaMl | null>(null);
  const [estilo, setEstilo] = useState<ClaveEstiloMapa>('claro');
  const [tres, setTres] = useState(false);
  const [rumbo, setRumbo] = useState(0);
  const [sinFondo, setSinFondo] = useState(false);
  const estado = useRef({ estilo, tres, elegido });
  useEffect(() => { estado.current = { estilo, tres, elegido }; }, [estilo, tres, elegido]);
  const elegirRef = useRef(onElegir);
  useEffect(() => { elegirRef.current = onElegir; }, [onElegir]);

  const datos = useMemo<GeoJSON.FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: puntos.map((p) => ({ type: 'Feature', properties: { id: p.id, nivel: p.nivel }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })),
  }), [puntos]);
  const datosRef = useRef(datos);
  useEffect(() => { datosRef.current = datos; }, [datos]);
  const cajaRef = useRef(cajaDe(puntos.map((p) => [p.lng, p.lat] as const)));
  useEffect(() => { cajaRef.current = cajaDe(puntos.map((p) => [p.lng, p.lat] as const)); }, [puntos]);

  // Capas propias: se ponen al cargar y en cada cambio de estilo (`setStyle` borra todo lo agregado).
  const ponerCapas = (m: MapaMl) => {
    const noche = esNoche(estado.current.estilo);
    const gris = GRIS_NIVEL[noche ? 'noche' : 'dia'];
    const tinta = noche ? GRIS_NIVEL.noche.urgente : GRIS_NIVEL.dia.urgente;
    const papel = noche ? GRIS_NIVEL.dia.urgente : GRIS_NIVEL.noche.urgente;
    const fuente = m.getSource(FUENTE) as maplibregl.GeoJSONSource | undefined;
    if (fuente) { fuente.setData(datosRef.current); return; }
    m.addSource(FUENTE, { type: 'geojson', data: datosRef.current, cluster: true, clusterMaxZoom: 12, clusterRadius: 48 });
    m.addLayer({
      id: CAPA_GRUPOS, type: 'circle', source: FUENTE, filter: ['has', 'point_count'],
      paint: {
        'circle-color': tinta, 'circle-opacity': 0.86, 'circle-stroke-color': papel, 'circle-stroke-width': 2,
        'circle-radius': ['step', ['get', 'point_count'], 14, 25, 18, 250, 23, 2500, 29],
      },
    });
    // El número solo si el estilo trae tipografías (el respaldo gris no): sin `glyphs`, una capa de texto rompe el estilo.
    if (m.getStyle().glyphs) {
      m.addLayer({
        id: CAPA_CONTEO, type: 'symbol', source: FUENTE, filter: ['has', 'point_count'],
        layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-allow-overlap': true },
        paint: { 'text-color': papel },
      });
    }
    m.addLayer({
      id: CAPA_PUNTOS, type: 'circle', source: FUENTE, filter: ['!', ['has', 'point_count']],
      paint: {
        'circle-color': ['match', ['get', 'nivel'], 'urgente', gris.urgente, 'atencion', gris.atencion, 'aldia', gris.aldia, gris.frio],
        'circle-radius': ['match', ['get', 'nivel'], 'urgente', 6.5, 'atencion', 5.5, 5],
        'circle-stroke-color': papel, 'circle-stroke-width': 1.5,
      },
    });
    m.addLayer({
      id: CAPA_ELEGIDO, type: 'circle', source: FUENTE, filter: ['==', ['get', 'id'], estado.current.elegido ?? ''],
      paint: { 'circle-color': 'rgba(0,0,0,0)', 'circle-radius': 12, 'circle-stroke-color': tinta, 'circle-stroke-width': 2.5 },
    });
    const capa3d = capaEdificios3d(estado.current.estilo);
    if (capa3d && m.getSource('openmaptiles') && !m.getLayer(ID_CAPA_3D)) m.addLayer(capa3d, CAPA_GRUPOS);
    if (m.getLayer(ID_CAPA_3D)) m.setLayoutProperty(ID_CAPA_3D, 'visibility', estado.current.tres ? 'visible' : 'none');
  };

  // Montaje: un solo mapa por vida del componente.
  useEffect(() => {
    if (!contenedor.current) return;
    if (maplibregl.getWorkerUrl() !== URL_WORKER_MAPLIBRE) maplibregl.setWorkerUrl(URL_WORKER_MAPLIBRE);
    const m = new maplibregl.Map({
      container: contenedor.current,
      style: estiloDe('claro'),
      center: [-102.5, 23.6],
      zoom: 4,
      attributionControl: { compact: true, customAttribution: ATRIBUCION_BASE },
      dragRotate: true,
      maxPitch: 70,
    });
    mapa.current = m;
    m.on('rotate', () => setRumbo(m.getBearing()));
    let respaldo = false;
    m.on('error', (ev: ErrorMl) => {
      if (respaldo || m.isStyleLoaded()) return;
      const msg = ev.error instanceof Error ? ev.error.message : '';
      if (!/style|Failed to fetch|NetworkError|Load failed/i.test(msg)) return;
      respaldo = true;
      setSinFondo(true);
      m.setStyle(estiloRespaldo());
    });
    m.on('style.load', () => ponerCapas(m));
    // Clic en un grupo: acercar hasta que se abra. Clic en un punto: su ficha.
    m.on('click', CAPA_GRUPOS, (ev: MapLayerMouseEvent) => {
      const f = ev.features?.[0];
      const idGrupo = f?.properties?.cluster_id as number | undefined;
      if (!f || idGrupo === undefined || f.geometry.type !== 'Point') return;
      const centro = f.geometry.coordinates as [number, number];
      // Si el grupo ya no existe (el mapa se recargó), no se acerca: el fallo queda registrado, sin aviso al usuario.
      void leerONull('cerebro.mapa_zoom_grupo', (m.getSource(FUENTE) as maplibregl.GeoJSONSource).getClusterExpansionZoom(idGrupo)
        .then((zoom) => { m.easeTo({ center: centro, zoom, duration: duracion() }); }));
    });
    m.on('click', CAPA_PUNTOS, (ev: MapLayerMouseEvent) => {
      const id = ev.features?.[0]?.properties?.id;
      if (typeof id === 'string') elegirRef.current(id);
    });
    for (const capa of [CAPA_GRUPOS, CAPA_PUNTOS]) {
      m.on('mouseenter', capa, () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', capa, () => { m.getCanvas().style.cursor = ''; });
    }
    const caja = cajaRef.current;
    if (caja) m.fitBounds(caja, { padding: MARGEN, maxZoom: 12, duration: 0 });
    return () => { m.remove(); mapa.current = null; };
    // El mapa se crea una vez; los datos entran por los efectos de abajo.
  }, []);

  // Los datos cambian (filtros, latido): se reemplazan en la fuente, sin rehacer el mapa.
  useEffect(() => {
    const f = mapa.current?.getSource(FUENTE) as maplibregl.GeoJSONSource | undefined;
    if (f) f.setData(datos);
  }, [datos]);

  // El encuadre: cuando cambia el estado elegido o los filtros, la cámara va a lo que quedó.
  const primerEncuadre = useRef(true);
  useEffect(() => {
    if (primerEncuadre.current) { primerEncuadre.current = false; return; }
    const caja = cajaRef.current;
    if (mapa.current && caja) mapa.current.fitBounds(caja, { padding: MARGEN, maxZoom: 12, duration: duracion() });
  }, [encuadre]);

  // El anillo del prospecto con la ficha abierta.
  useEffect(() => {
    const m = mapa.current;
    if (m?.getLayer(CAPA_ELEGIDO)) m.setFilter(CAPA_ELEGIDO, ['==', ['get', 'id'], elegido ?? '']);
  }, [elegido]);

  const cambiarEstilo = (e: ClaveEstiloMapa) => {
    if (e === estilo || !mapa.current) return;
    setEstilo(e);
    setSinFondo(false);
    estado.current = { ...estado.current, estilo: e };
    mapa.current.setStyle(estiloDe(e));
  };

  const alternar3d = () => {
    const m = mapa.current;
    if (!m) return;
    const ahora = !tres;
    setTres(ahora);
    estado.current = { ...estado.current, tres: ahora };
    if (m.getLayer(ID_CAPA_3D)) m.setLayoutProperty(ID_CAPA_3D, 'visibility', ahora ? 'visible' : 'none');
    else if (ahora) { const capa = capaEdificios3d(estilo); if (capa && m.getSource('openmaptiles')) m.addLayer(capa, CAPA_GRUPOS); }
    const zoom = ahora ? Math.max(m.getZoom(), 12.8) : m.getZoom();
    m.easeTo({ ...(ahora ? CAMARA_3D : CAMARA_PLANA), zoom, duration: duracion() });
  };

  const noche = esNoche(estilo);
  return (
    <div className={`rv-mapa cer-mapa${noche ? ' rv-mapa--noche' : ''}`}>
      <div ref={contenedor} className="rv-mapa__lienzo" role="region" aria-label={etiqueta} />
      <div className="rv-mapa__estilos rv-mapa__vidrio" role="group" aria-label={textos.grupoEstilos}>
        {ESTILOS_MAPA.map((e) => (
          <button key={e} type="button" aria-pressed={e === estilo} className={`rv-mapa__btn${e === estilo ? ' is-activo' : ''}`} onClick={() => cambiarEstilo(e)}>
            {textos.estilos[e]}
          </button>
        ))}
      </div>
      <div className="rv-mapa__controles rv-mapa__vidrio" role="group" aria-label={textos.grupoControles}>
        <button type="button" className="rv-mapa__btn" aria-label={textos.acercar} onClick={() => mapa.current?.zoomIn({ duration: duracion() })}>+</button>
        <button type="button" className="rv-mapa__btn" aria-label={textos.alejar} onClick={() => mapa.current?.zoomOut({ duration: duracion() })}>−</button>
        <button type="button" aria-pressed={tres} className={`rv-mapa__btn${tres ? ' is-activo' : ''}`} onClick={alternar3d}>3D</button>
        <button type="button" className="rv-mapa__btn" aria-label={textos.norte} onClick={() => mapa.current?.easeTo({ ...CAMARA_PLANA, duration: duracion() })}>
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
            <g transform={`rotate(${-rumbo} 12 12)`}>
              <path d="M12 3l4 9h-8z" fill="currentColor" /><path d="M12 21l-4-9h8z" fill="currentColor" opacity=".35" />
            </g>
          </svg>
        </button>
      </div>
      <ul className="cer-mapa__leyenda rv-mapa__vidrio" aria-label={textos.tituloLeyenda}>
        {NIVELES_URGENCIA.map((n) => (
          <li key={n}><i className="cer-mapa__muestra" data-nivel={n} aria-hidden="true" />{textos.niveles[n]}</li>
        ))}
      </ul>
      <p className="rv-mapa__nota rv-mapa__vidrio">{nota}</p>
      {sinFondo ? <p className="rv-mapa__aviso rv-mapa__vidrio">{textos.sinFondo}</p> : null}
    </div>
  );
}
