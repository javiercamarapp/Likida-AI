'use client';

import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { ErrorEvent as ErrorMl, Map as MapaMl, Marker } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  camionParaAcercar, margenDeEncuadre, textosDeGestos,
  CAMARA_3D, CAMARA_PLANA, COLOR_FILETE_RUTA, COLOR_RUTA, DURACION_CAMARA_MS, ESTILOS_MAPA, ID_CAPA_3D, ATRIBUCION_BASE,
  cajaDe, capaEdificios3d, esNoche, estiloDe, estiloRespaldo, textoLocalizado, type ClaveEstiloMapa,
} from './mapa-estilos';
import type { PropsMapaSeguimiento } from './mapa-tipos';

// ═══════════════════════════════════════════════════════════════════════════
// EL LIENZO MapLibre del mapa de seguimiento. Solo navegador: lo carga `MapaSeguimiento` con import diferido y sin SSR.
// Dibuja lo que recibe y nada más: un camión por posición MEDIDA, una línea por ruta. Sin datos no se monta (lo decide el servidor).
// ═══════════════════════════════════════════════════════════════════════════

/** El worker de MapLibre se sirve del mismo origen (CSP `worker-src 'self'`): versión fijada, la prueba compara el archivo con el paquete. */
export const URL_WORKER_MAPLIBRE = '/vendor/maplibre/maplibre-gl-worker-6.23.1.js';

const ID_FUENTE_RUTAS = 'likida-rutas';

const reducido = () => typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
const duracion = () => (reducido() ? 0 : DURACION_CAMARA_MS);

const SVG_CAMION = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>';

export default function MapaSeguimientoLienzo({ camiones, rutas, nota, etiqueta, textos, idioma = 'es', elegido = null, alElegir, gestos }: PropsMapaSeguimiento) {
  const contenedor = useRef<HTMLDivElement>(null);
  const mapa = useRef<MapaMl | null>(null);
  const [estilo, setEstilo] = useState<ClaveEstiloMapa>('claro');
  const [tres, setTres] = useState(false);
  const [rumbo, setRumbo] = useState(0);
  const [sinFondo, setSinFondo] = useState(false);
  const [sinMapa, setSinMapa] = useState(false);
  const estado = useRef({ estilo, tres });
  useEffect(() => { estado.current = { estilo, tres }; }, [estilo, tres]);

  // Montaje: un solo mapa por vida del componente.
  useEffect(() => {
    if (!contenedor.current) return;
    if (maplibregl.getWorkerUrl() !== URL_WORKER_MAPLIBRE) maplibregl.setWorkerUrl(URL_WORKER_MAPLIBRE);
    let m: MapaMl;
    try { m = new maplibregl.Map({
      container: contenedor.current,
      style: estiloDe('claro'),
      center: [-102.5, 23.6],
      zoom: 4,
      attributionControl: { compact: true, customAttribution: ATRIBUCION_BASE },
      cooperativeGestures: Boolean(gestos),
      locale: gestos ? textosDeGestos(gestos) : {},
      dragRotate: true,
      maxPitch: 70,
    }); } catch {
      // Sin WebGL2 el constructor lanza y tiraba la página entera: se dice aquí y lo demás sigue. Fuera del cuerpo del efecto para no encadenar renders.
      const aviso = requestAnimationFrame(() => setSinMapa(true));
      return () => cancelAnimationFrame(aviso);
    }
    mapa.current = m;
    m.on('rotate', () => setRumbo(m.getBearing()));
    // En un mapa angosto los créditos abiertos tapan el conteo: arrancan plegados en su botón (i), que los abre.
    if (m.getContainer().clientWidth < 640) m.once('load', () => {
      const creditos = m.getContainer().querySelector('.maplibregl-ctrl-attrib');
      creditos?.classList.remove('maplibregl-compact-show');
      creditos?.removeAttribute('open');
    });
    let respaldo = false;
    m.on('error', (ev: ErrorMl) => {
      // Un estilo remoto que no carga deja el lienzo en blanco: se cae a un fondo gris y los camiones se siguen viendo.
      if (respaldo || m.isStyleLoaded()) return;
      const msg = ev.error instanceof Error ? ev.error.message : '';
      if (!/style|Failed to fetch|NetworkError|Load failed/i.test(msg)) return;
      respaldo = true;
      setSinFondo(true);
      m.setStyle(estiloRespaldo());
    });
    const caja = cajaDe(camiones.map((c) => [c.lng, c.lat] as const).concat(rutas.flatMap((r) => r.puntos)));
    // Margen para lo que va encima (estilos, controles, conteo, leyenda): en un mapa angosto y alto se apilan en dos franjas.
    const { clientWidth: ancho, clientHeight: alto } = m.getContainer();
    const padding = margenDeEncuadre(ancho, alto);
    if (caja) m.fitBounds(caja, { padding, maxZoom: 11, duration: 0 });
    return () => { m.remove(); mapa.current = null; };
    // Los datos llegan del servidor una vez; un cambio de props vuelve a dibujar las capas en el efecto de abajo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Capas propias (rutas + edificios 3D): se vuelven a poner en cada cambio de estilo, porque `setStyle` borra todo lo agregado.
  useEffect(() => {
    const m = mapa.current;
    if (!m) return;
    const poner = () => {
      const datos: GeoJSON.FeatureCollection = {
        type: 'FeatureCollection',
        features: rutas.filter((r) => r.puntos.length >= 2).map((r) => ({
          type: 'Feature', properties: { id: r.id }, geometry: { type: 'LineString', coordinates: r.puntos.map(([lng, lat]) => [lng, lat]) },
        })),
      };
      const fuente = m.getSource(ID_FUENTE_RUTAS) as maplibregl.GeoJSONSource | undefined;
      if (fuente) fuente.setData(datos);
      else {
        m.addSource(ID_FUENTE_RUTAS, { type: 'geojson', data: datos });
        m.addLayer({ id: `${ID_FUENTE_RUTAS}-filete`, type: 'line', source: ID_FUENTE_RUTAS, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLOR_FILETE_RUTA, 'line-width': 7 } });
        m.addLayer({ id: ID_FUENTE_RUTAS, type: 'line', source: ID_FUENTE_RUTAS, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': COLOR_RUTA, 'line-width': 4 } });
      }
      const capa = capaEdificios3d(estado.current.estilo);
      if (capa && m.getSource('openmaptiles') && !m.getLayer(ID_CAPA_3D)) m.addLayer(capa);
      if (m.getLayer(ID_CAPA_3D)) m.setLayoutProperty(ID_CAPA_3D, 'visibility', estado.current.tres ? 'visible' : 'none');
    };
    if (m.isStyleLoaded()) poner();
    m.on('style.load', poner);
    return () => { m.off('style.load', poner); };
  }, [rutas]);

  // Etiquetas del mapa base en el idioma de la interfaz: cada estilo vectorial llega rotulando en inglés (`name_en`), y `setStyle`
  // lo restituye en cada cambio, así que se reescribe el `text-field` de cada capa de nombres al cargar cada estilo.
  useEffect(() => {
    const m = mapa.current;
    if (!m) return;
    const localizar = () => {
      for (const capa of m.getStyle()?.layers ?? []) {
        if (capa.type !== 'symbol') continue;
        const campo = textoLocalizado(capa.layout?.['text-field'], idioma);
        if (campo) m.setLayoutProperty(capa.id, 'text-field', campo);
      }
    };
    if (m.isStyleLoaded()) localizar();
    m.on('style.load', localizar);
    return () => { m.off('style.load', localizar); };
  }, [idioma]);

  const avisar = useRef(alElegir);
  useEffect(() => { avisar.current = alElegir; }, [alElegir]);

  // Marcadores: DOM propio (botón accesible, negro redondeado), con el detalle en un popup de texto plano.
  useEffect(() => {
    const m = mapa.current;
    if (!m) return;
    const puestos: Marker[] = camiones.map((c) => {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'rv-mapa__camion';
      el.dataset.camion = c.id;
      el.addEventListener('click', () => avisar.current?.(c.id));
      el.setAttribute('aria-label', [c.etiqueta, c.detalle].filter(Boolean).join(' · '));
      el.innerHTML = SVG_CAMION;
      const cuerpo = document.createElement('div');
      const t = document.createElement('strong');
      t.textContent = c.etiqueta;
      cuerpo.appendChild(t);
      if (c.detalle) { const p = document.createElement('p'); p.textContent = c.detalle; cuerpo.appendChild(p); }
      const popup = new maplibregl.Popup({ offset: 22, closeButton: false, className: 'rv-mapa__popup' }).setDOMContent(cuerpo);
      return new maplibregl.Marker({ element: el }).setLngLat([c.lng, c.lat]).setPopup(popup).addTo(m);
    });
    return () => { for (const p of puestos) p.remove(); };
  }, [camiones]);

  // El elegido en la lista: se marca siempre y el mapa se mueve a él solo cuando cambia la elección (un refresco de posiciones no arrastra la cámara).
  const enfocado = useRef<string | null>(null);
  useEffect(() => {
    const m = mapa.current;
    if (!m) return;
    for (const el of m.getContainer().querySelectorAll<HTMLElement>('[data-camion]')) el.classList.toggle('is-elegido', el.dataset.camion === elegido);
    if (elegido === enfocado.current) return;
    enfocado.current = elegido;
    const c = elegido ? camiones.find((x) => x.id === elegido) : undefined;
    if (c) m.easeTo({ center: [c.lng, c.lat], zoom: Math.max(m.getZoom(), 8), duration: duracion() });
  }, [elegido, camiones]);

  const cambiarEstilo = (e: ClaveEstiloMapa) => {
    if (e === estilo || !mapa.current) return;
    setEstilo(e);
    setSinFondo(false);
    estado.current = { estilo: e, tres };
    mapa.current.setStyle(estiloDe(e));
  };

  const alternar3d = () => {
    const m = mapa.current;
    if (!m) return;
    const ahora = !tres;
    setTres(ahora);
    estado.current = { estilo, tres: ahora };
    if (m.getLayer(ID_CAPA_3D)) m.setLayoutProperty(ID_CAPA_3D, 'visibility', ahora ? 'visible' : 'none');
    else if (ahora) { const capa = capaEdificios3d(estilo); if (capa && m.getSource('openmaptiles')) m.addLayer(capa); }
    // Los edificios aparecen desde z12: al entrar al 3D se acerca lo justo para verlos.
    const zoom = ahora ? Math.max(m.getZoom(), 12.8) : m.getZoom();
    // Si hay que acercarse, se va al elegido o al camión más próximo: acercarse al centro del encuadre dejaría un tramo de mapa sin camiones.
    const c = m.getCenter();
    const destino = zoom > m.getZoom() ? camionParaAcercar(camiones, elegido, c) : null;
    m.easeTo({ ...(ahora ? CAMARA_3D : CAMARA_PLANA), zoom, ...(destino ? { center: [destino.lng, destino.lat] as [number, number] } : {}), duration: duracion() });
  };

  const noche = esNoche(estilo);
  if (sinMapa) return (
    <div className="rv-mapa__sin" role="region" aria-label={etiqueta}>
      <p role="status">{textos.sinMapa}</p>
      <ul>{camiones.map((c) => <li key={c.id}><b>{c.etiqueta}</b>{c.detalle ? <span>{c.detalle}</span> : null}</li>)}</ul>
    </div>
  );
  return (
    <>
    <div className={`rv-mapa${noche ? ' rv-mapa--noche' : ''}`}>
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
          <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" style={{ transform: `rotate(${-rumbo}deg)` }}>
            <path d="M12 3l4 9h-8z" fill="currentColor" /><path d="M12 21l-4-9h8z" fill="currentColor" opacity=".35" />
          </svg>
        </button>
      </div>
      <p className="rv-mapa__nota rv-mapa__vidrio">{nota}</p>
    </div>
    {/* Fuera del lienzo: encima tapaba unidades. */}
    {sinFondo ? <p className="rv-mapa__aviso" role="status">{textos.sinFondo}</p> : null}
    </>
  );
}
