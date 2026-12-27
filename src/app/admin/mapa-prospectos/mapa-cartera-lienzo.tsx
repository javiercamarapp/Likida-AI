'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { ErrorEvent as ErrorMl, Map as MapaMl, MapLayerMouseEvent, Marker } from 'maplibre-gl';
import { globosQueCaben } from './globos';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  ATRIBUCION_BASE, CAMARA_3D, CAMARA_PLANA, ESTILOS_MAPA, ID_CAPA_3D,
  cajaDe, capaEdificios3d, esNoche, estiloDe, estiloRespaldo, textoLocalizado, type ClaveEstiloMapa,
} from '../../ui-v2/mapa/mapa-estilos';
import { URL_WORKER_MAPLIBRE } from '../../ui-v2/mapa/mapa-seguimiento-lienzo';
import { leerONull } from '@/lib/observability/leer_o_null';
import { Icono } from '../../ui-proto/iconos';
import { NIVELES_PUNTAJE } from './color';
import { Control } from './control';
import { GRIS_NIVEL, type PropsMapaCartera } from './mapa-cartera';

// ═══════════════════════════════════════════════════════════════════════════
// EL LIENZO MapLibre de la cartera, con el dibujo y los movimientos del prototipo (`core/mapa.js`): cúmulos en tinta con filete blanco,
// puntos en tres grises, controles de vidrio, 3D con edificios y vuelos suaves. Todo movimiento de cámara respeta `prefers-reduced-motion`.
//
// Rendimiento con ~33 mil prospectos: los puntos viven en UNA fuente GeoJSON agrupada en el worker de MapLibre (nunca un nodo del DOM por
// prospecto); elegir uno solo cambia una expresión de pintura, no vuelve a mandar los datos. Solo las ciudades (≤ 40) son marcadores del DOM.
// ═══════════════════════════════════════════════════════════════════════════

const FUENTE = 'likida-cartera';
const CAPA_GRUPOS = `${FUENTE}-grupos`;
const CAPA_CONTEO = `${FUENTE}-conteo`;
const CAPA_PUNTOS = `${FUENTE}-puntos`;

const MS_3D = 1_100;
const MS_BOTON = 300;
/** Los edificios aparecen desde z12; los cúmulos se terminan de abrir en z12. */
const ZOOM_3D = 12.8;
const ZOOM_PUNTO = 12.4;
const ZOOM_CIUDAD = 12.6;
const TINTA = GRIS_NIVEL.dia.alto;
const PAPEL = GRIS_NIVEL.noche.alto;

const reducido = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const ms = (n: number) => (reducido() ? 0 : n);

const radioElegido = (id: string | null | undefined): maplibregl.ExpressionSpecification => ['case', ['==', ['get', 'id'], id ?? ''], 11, 7];

export default function MapaCarteraLienzo({ puntos, ciudades, elegido = null, onElegir, encuadre, nota, etiqueta, textos, idioma }: PropsMapaCartera) {
  const porCiudad = ciudades !== undefined;
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaMl | null>(null);
  const [estilo, setEstilo] = useState<ClaveEstiloMapa>('claro');
  const [tres, setTres] = useState(false);
  const [sinFondo, setSinFondo] = useState(false);
  const [sinMapa, setSinMapa] = useState(false);
  const estado = useRef({ estilo, tres, elegido });
  useEffect(() => { estado.current = { estilo, tres, elegido }; }, [estilo, tres, elegido]);
  /** El fondo pedido no cargó y se puso el gris. Se reinicia al pedir otro estilo: ese también puede fallar. */
  const enRespaldo = useRef(false);
  const elegirRef = useRef(onElegir);
  useEffect(() => { elegirRef.current = onElegir; }, [onElegir]);

  const datos = useMemo<GeoJSON.FeatureCollection>(() => ({
    type: 'FeatureCollection',
    features: porCiudad ? [] : puntos.map((p) => ({ type: 'Feature', properties: { id: p.id, nivel: p.nivel }, geometry: { type: 'Point', coordinates: [p.lng, p.lat] } })),
  }), [puntos, porCiudad]);
  const datosRef = useRef(datos);
  useEffect(() => { datosRef.current = datos; }, [datos]);
  const caja = useMemo(() => cajaDe((ciudades ?? puntos).map((p) => [p.lng, p.lat] as const)), [ciudades, puntos]);
  const cajaRef = useRef(caja);
  useEffect(() => { cajaRef.current = caja; }, [caja]);
  const puntosRef = useRef(puntos);
  useEffect(() => { puntosRef.current = puntos; }, [puntos]);

  /** Aire para las piezas de vidrio; en un lienzo angosto se reduce para que el encuadre quepa. */
  const margen = (m: MapaMl) => (m.getContainer().clientWidth < 560
    ? { top: 100, bottom: 104, left: 28, right: 28 } : { top: 72, bottom: 64, left: 56, right: 72 });

  const poner3d = (m: MapaMl) => {
    const capa = capaEdificios3d(estado.current.estilo);
    if (capa && m.getSource('openmaptiles') && !m.getLayer(ID_CAPA_3D)) m.addLayer(capa, m.getLayer(CAPA_GRUPOS) ? CAPA_GRUPOS : undefined);
    if (m.getLayer(ID_CAPA_3D)) m.setLayoutProperty(ID_CAPA_3D, 'visibility', estado.current.tres ? 'visible' : 'none');
  };

  // Capas propias: se ponen al cargar y en cada cambio de estilo (`setStyle` borra todo lo agregado).
  const ponerCapas = (m: MapaMl) => {
    const gris = GRIS_NIVEL[esNoche(estado.current.estilo) ? 'noche' : 'dia'];
    // Rótulos del mapa base en el idioma de la interfaz (los estilos llegan con `name_en`).
    for (const capa of m.getStyle()?.layers ?? []) {
      if (capa.type !== 'symbol') continue;
      const campo = textoLocalizado(capa.layout?.['text-field'], idioma);
      if (campo) m.setLayoutProperty(capa.id, 'text-field', campo);
    }
    if (!m.getSource(FUENTE)) {
      m.addSource(FUENTE, { type: 'geojson', data: datosRef.current, cluster: true, clusterMaxZoom: 11, clusterRadius: 46 });
      m.addLayer({
        id: CAPA_GRUPOS, type: 'circle', source: FUENTE, filter: ['has', 'point_count'],
        paint: {
          'circle-color': TINTA, 'circle-opacity': 0.9, 'circle-stroke-color': PAPEL, 'circle-stroke-width': 2.5,
          'circle-radius': ['step', ['get', 'point_count'], 16, 6, 21, 14, 27, 1_000, 33],
        },
      });
      // El número solo si el estilo trae tipografías (el respaldo gris no): sin `glyphs`, una capa de texto rompe el estilo.
      if (m.getStyle().glyphs) {
        m.addLayer({
          id: CAPA_CONTEO, type: 'symbol', source: FUENTE, filter: ['has', 'point_count'],
          layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-font': ['Noto Sans Bold'], 'text-size': 13, 'text-allow-overlap': true },
          paint: { 'text-color': PAPEL },
        });
      }
      m.addLayer({
        id: CAPA_PUNTOS, type: 'circle', source: FUENTE, filter: ['!', ['has', 'point_count']],
        paint: {
          'circle-color': ['match', ['get', 'nivel'], 'alto', gris.alto, 'medio', gris.medio, gris.bajo],
          'circle-radius': radioElegido(estado.current.elegido), 'circle-radius-transition': { duration: ms(220) },
          'circle-stroke-color': esNoche(estado.current.estilo) ? TINTA : PAPEL, 'circle-stroke-width': 2.2,
        },
      });
    }
    poner3d(m);
  };
  const ponerCapasRef = useRef(ponerCapas);
  useEffect(() => { ponerCapasRef.current = ponerCapas; });

  const volar = (m: MapaMl, centro: [number, number], zoom: number) => {
    if (reducido()) m.jumpTo({ center: centro, zoom });
    else m.flyTo({ center: centro, zoom, speed: 1.2, curve: 1.4, ...(estado.current.tres ? CAMARA_3D : {}) });
  };

  // Montaje: un solo mapa por vida del componente.
  useEffect(() => {
    if (!contenedor.current) return;
    if (maplibregl.getWorkerUrl() !== URL_WORKER_MAPLIBRE) maplibregl.setWorkerUrl(URL_WORKER_MAPLIBRE);
    let m: MapaMl;
    try {
      m = new maplibregl.Map({
        container: contenedor.current,
        style: estiloDe('claro'),
        center: [-102, 22.8],
        zoom: 4.4,
        attributionControl: { compact: true, customAttribution: ATRIBUCION_BASE },
        dragRotate: true,
        maxPitch: 75,
        canvasContextAttributes: { antialias: true },
      });
    } catch {
      // Sin WebGL no hay mapa: se dice, y la lista sigue sirviendo. Fuera del cuerpo del efecto para no encadenar renders.
      const aviso = requestAnimationFrame(() => setSinMapa(true));
      return () => cancelAnimationFrame(aviso);
    }
    mapa.current = m;
    m.on('error', (ev: ErrorMl) => {
      if (enRespaldo.current || m.isStyleLoaded()) return;
      const msg = ev.error instanceof Error ? ev.error.message : '';
      if (!/style|Failed to fetch|NetworkError|Load failed/i.test(msg)) return;
      enRespaldo.current = true;
      setSinFondo(true);
      m.setStyle(estiloRespaldo());
    });
    m.on('style.load', () => ponerCapasRef.current(m));
    // Clic en un grupo: acercar hasta que se abra. Clic en un punto: su ficha.
    m.on('click', CAPA_GRUPOS, (ev: MapLayerMouseEvent) => {
      const f = ev.features?.[0];
      const idGrupo = f?.properties?.cluster_id as number | undefined;
      if (!f || idGrupo === undefined || f.geometry.type !== 'Point') return;
      const centro = f.geometry.coordinates as [number, number];
      // Si el grupo ya no existe (el mapa se recargó), no se acerca: el fallo queda registrado, sin aviso al usuario.
      void leerONull('cerebro.mapa_zoom_grupo', (m.getSource(FUENTE) as maplibregl.GeoJSONSource).getClusterExpansionZoom(idGrupo)
        .then((zoom) => { m.easeTo({ center: centro, zoom: zoom + 0.4, duration: ms(700) }); }));
    });
    m.on('click', CAPA_PUNTOS, (ev: MapLayerMouseEvent) => {
      const id = ev.features?.[0]?.properties?.id;
      if (typeof id === 'string') elegirRef.current?.(id);
    });
    for (const capa of [CAPA_GRUPOS, CAPA_PUNTOS]) {
      m.on('mouseenter', capa, () => { m.getCanvas().style.cursor = 'pointer'; });
      m.on('mouseleave', capa, () => { m.getCanvas().style.cursor = ''; });
    }
    if (cajaRef.current) m.fitBounds(cajaRef.current, { padding: margen(m), maxZoom: 12, duration: 0 });
    return () => { m.remove(); mapa.current = null; };
    // El mapa se crea una vez; los datos entran por los efectos de abajo.
  }, []);

  // Los datos cambian (filtros, latido): se reemplazan en la fuente, sin rehacer el mapa.
  useEffect(() => {
    const f = mapa.current?.getSource(FUENTE) as maplibregl.GeoJSONSource | undefined;
    if (f) f.setData(datos);
  }, [datos]);

  // El encuadre: cuando cambian los filtros, la cámara va a lo que quedó. La primera vez que hay datos, también (llegan después del mapa).
  const hayDatos = caja !== null;
  const encuadrado = useRef<string | null>(hayDatos ? encuadre : null);
  useEffect(() => {
    if (!hayDatos || encuadrado.current === encuadre) return;
    encuadrado.current = encuadre;
    if (mapa.current && cajaRef.current) mapa.current.fitBounds(cajaRef.current, { padding: margen(mapa.current), maxZoom: 12, duration: ms(900) });
  }, [encuadre, hayDatos]);

  // El prospecto con la ficha abierta: punto más grande y la cámara vuela a él.
  useEffect(() => {
    const m = mapa.current;
    if (!m) return;
    if (m.getLayer(CAPA_PUNTOS)) m.setPaintProperty(CAPA_PUNTOS, 'circle-radius', radioElegido(elegido));
    const p = elegido ? puntosRef.current.find((x) => x.id === elegido) : undefined;
    if (p) volar(m, [p.lng, p.lat], Math.max(m.getZoom(), ZOOM_PUNTO));
  }, [elegido]);

  // Las ciudades: círculo en tinta con su número; al tocarlo, 3D y vuelo a la ciudad.
  const activar3dRef = useRef<(m: MapaMl) => void>(() => undefined);
  useEffect(() => {
    activar3dRef.current = (m) => {
      setTres(true);
      estado.current = { ...estado.current, tres: true };
      poner3d(m);
    };
  });
  const rotuloCiudad = useRef(textos.ciudad);
  useEffect(() => { rotuloCiudad.current = textos.ciudad; }, [textos.ciudad]);
  useEffect(() => {
    const m = mapa.current;
    if (!m || !ciudades) return;
    const max = Math.max(1, ...ciudades.map((c) => c.n));
    const mayorPrimero = [...ciudades].sort((a, b) => b.n - a.n);
    const globos = mayorPrimero.map((c) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'mk-stop cer-ciudad';
      const lado = Math.round(26 + 34 * Math.sqrt(c.n / max));
      el.style.width = `${lado}px`;
      el.style.height = `${lado}px`;
      const rotulo = rotuloCiudad.current(c);
      el.title = rotulo;
      el.setAttribute('aria-label', rotulo);
      const n = document.createElement('b');
      n.textContent = c.n >= 1_000 ? `${Math.round(c.n / 100) / 10}k` : String(c.n);
      el.appendChild(n);
      el.addEventListener('click', () => { activar3dRef.current(m); volar(m, [c.lng, c.lat], ZOOM_CIUDAD); });
      return { el, lado, c, marcador: new maplibregl.Marker({ element: el }).setLngLat([c.lng, c.lat]).addTo(m) as Marker };
    });
    const acomodar = () => {
      const caben = globosQueCaben(globos.map(({ c, lado }) => ({ ...m.project([c.lng, c.lat]), lado })));
      globos.forEach(({ el }, i) => { el.style.visibility = caben[i] ? '' : 'hidden'; });
    };
    acomodar();
    m.on('move', acomodar);
    m.on('resize', acomodar);
    return () => { m.off('move', acomodar); m.off('resize', acomodar); for (const g of globos) g.marcador.remove(); };
  }, [ciudades]);

  const cambiarEstilo = (e: ClaveEstiloMapa) => {
    if (e === estilo || !mapa.current) return;
    setEstilo(e);
    setSinFondo(false);
    estado.current = { ...estado.current, estilo: e };
    enRespaldo.current = false;
    mapa.current.setStyle(estiloDe(e), { diff: false });
  };

  const alternar3d = () => {
    const m = mapa.current;
    if (!m) return;
    const ahora = !tres;
    setTres(ahora);
    estado.current = { ...estado.current, tres: ahora };
    poner3d(m);
    // A escala de país el 3D no enseña nada: se entra por el prospecto elegido o, si no hay, por el primero de la lista (o la ciudad mayor).
    const destino = puntos.find((p) => p.id === elegido) ?? ciudades?.[0] ?? puntos[0];
    const lejos = ahora && m.getZoom() < 12;
    m.easeTo({
      ...(ahora ? CAMARA_3D : CAMARA_PLANA), duration: ms(MS_3D),
      ...(ahora ? { zoom: Math.max(m.getZoom(), ZOOM_3D) } : {}),
      ...(lejos && destino ? { center: [destino.lng, destino.lat] as [number, number] } : {}),
    });
  };

  const inicio = () => {
    const m = mapa.current;
    if (!m) return;
    setTres(false);
    estado.current = { ...estado.current, tres: false };
    poner3d(m);
    if (caja) m.fitBounds(caja, { padding: margen(m), maxZoom: 12, duration: ms(MS_3D), ...CAMARA_PLANA });
    else m.easeTo({ ...CAMARA_PLANA, duration: ms(MS_3D) });
  };

  return (
    <div className={`mapa-w cer-mapa${esNoche(estilo) ? ' noche' : ''}`} data-sin-fondo={sinFondo || sinMapa || undefined}>
      <div ref={contenedor} className="mc" role="region" aria-label={etiqueta} />
      <div className="mctl">
        <div className="glass" role="group" aria-label={textos.grupoEstilos}>
          {ESTILOS_MAPA.map((e) => (
            <Control key={e} clase="vidrio" activo={e === estilo} onClick={() => cambiarEstilo(e)}>{textos.estilos[e]}</Control>
          ))}
        </div>
        <div className="glass" role="group" aria-label={textos.grupoControles}>
          <Control clase="vidrio" aria-label={textos.acercar} onClick={() => mapa.current?.zoomIn({ duration: ms(MS_BOTON) })}>+</Control>
          <Control clase="vidrio" aria-label={textos.alejar} onClick={() => mapa.current?.zoomOut({ duration: ms(MS_BOTON) })}>−</Control>
          <Control clase="vidrio" activo={tres} onClick={alternar3d}>3D</Control>
          <Control clase="vidrio" aria-label={textos.norte} title={textos.norte} onClick={inicio}><Icono nombre="compass" /></Control>
        </div>
      </div>
      {nota ? <div className="mnota glass">{nota}</div> : null}
      <div className="mleg glass">
        {porCiudad ? <span><i className="cer-muestra" data-nivel="alto" />{textos.leyendaCiudades}</span>
          : NIVELES_PUNTAJE.map((n) => <span key={n}><i className="cer-muestra" data-nivel={n} />{textos.niveles?.[n]}</span>)}
      </div>
      {sinFondo || sinMapa ? <div className="cer-sin-fondo" role="status">{sinMapa ? textos.sinMapa : textos.sinFondo}</div> : null}
    </div>
  );
}
