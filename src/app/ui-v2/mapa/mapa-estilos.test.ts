/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo con rutas fijas */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ATRIBUCION_SATELITE, COLOR_FILETE_RUTA, COLOR_RUTA, DURACION_CAMARA_MS, ESTILOS_MAPA, HOST_OPENFREEMAP, HOST_SATELITE, URL_ESTILO_VECTORIAL,
  cajaDe, campoNombre, capaEdificios3d, estiloDe, estiloRespaldo, estiloSatelite, textoLocalizado, camionParaAcercar, margenDeEncuadre, textosDeGestos } from './mapa-estilos';
import { ORIGENES_MAPA } from '@/lib/seguridad/csp';

const RAIZ = join(__dirname, '..', '..', '..', '..');

describe('mapa de seguimiento: estilos', () => {
  it('el control segmentado ofrece exactamente claro / mapa / oscuro / satélite, en ese orden', () => {
    expect(ESTILOS_MAPA).toEqual(['claro', 'mapa', 'oscuro', 'satelite']);
  });

  it('Claro, Mapa y Oscuro son los estilos de OpenFreeMap (positron, liberty, dark)', () => {
    expect(URL_ESTILO_VECTORIAL).toEqual({
      claro: 'https://tiles.openfreemap.org/styles/positron',
      mapa: 'https://tiles.openfreemap.org/styles/liberty',
      oscuro: 'https://tiles.openfreemap.org/styles/dark',
    });
    expect(estiloDe('mapa')).toBe(URL_ESTILO_VECTORIAL.mapa);
  });

  it('el satélite es una fuente raster libre (CC BY 4.0) y lleva su atribución', () => {
    const s = estiloSatelite();
    const fuente = s.sources.satelite as { type: string; tiles: string[]; attribution: string };
    expect(fuente.type).toBe('raster');
    expect(fuente.tiles[0].startsWith(`${HOST_SATELITE}/`)).toBe(true);
    expect(fuente.tiles[0]).toContain('s2cloudless_3857');
    expect(fuente.attribution).toBe(ATRIBUCION_SATELITE);
    expect(ATRIBUCION_SATELITE).toContain('CC BY 4.0');
  });

  it('todo origen remoto del mapa está en la CSP, y nada más', () => {
    const origenes = new Set([HOST_OPENFREEMAP, HOST_SATELITE]);
    expect([...ORIGENES_MAPA].sort()).toEqual([...origenes].sort());
  });

  it('3D: edificios extruidos sobre la capa building de OpenMapTiles, en gris; el satélite no tiene edificios', () => {
    const c = capaEdificios3d('claro')!;
    expect(c.type).toBe('fill-extrusion');
    expect(c['source-layer']).toBe('building');
    expect(c.paint?.['fill-extrusion-color']).toBe('#d6d6d9');
    expect(capaEdificios3d('oscuro')!.paint?.['fill-extrusion-color']).toBe('#3a3a40');
    expect(capaEdificios3d('satelite')).toBeNull();
  });

  it('paleta: rutas en tinta con filete blanco; ningún color propio fuera de negro, grises y blanco', () => {
    expect(COLOR_RUTA).toBe('#0e0e10');
    expect(COLOR_FILETE_RUTA).toBe('#ffffff');
    const fondo = (estiloRespaldo().layers[0] as unknown as { paint: Record<string, string> }).paint['background-color'];
    for (const color of [COLOR_RUTA, COLOR_FILETE_RUTA, fondo, '#d6d6d9', '#3a3a40']) {
      const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16));
      expect(Math.max(r, g, b) - Math.min(r, g, b), color).toBeLessThanOrEqual(8);
    }
  });

  it('las animaciones de cámara no pasan de 220 ms', () => {
    expect(DURACION_CAMARA_MS).toBeLessThanOrEqual(220);
  });

  it('cajaDe: encierra los puntos e ignora coordenadas no finitas; sin puntos, null', () => {
    expect(cajaDe([])).toBeNull();
    expect(cajaDe([[-99.1, 19.4], [-89.6, 21], [Number.NaN, 3]])).toEqual([[-99.1, 19.4], [-89.6, 21]]);
  });
});

describe('mapa de seguimiento: el worker servido del mismo origen', () => {
  it('es byte por byte el del paquete instalado, y su nombre lleva la versión del paquete', () => {
    const version = JSON.parse(readFileSync(join(RAIZ, 'node_modules/maplibre-gl/package.json'), 'utf8')).version as string;
    const lienzo = readFileSync(join(__dirname, 'mapa-seguimiento-lienzo.tsx'), 'utf8');
    const url = lienzo.match(/URL_WORKER_MAPLIBRE = '([^']+)'/)?.[1];
    expect(url).toBe(`/vendor/maplibre/maplibre-gl-worker-${version}.js`);
    const servido = readFileSync(join(RAIZ, 'public', url!));
    const paquete = readFileSync(join(RAIZ, 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'));
    expect(servido.equals(paquete)).toBe(true);
  });

  it('el lienzo se carga diferido y sin SSR', () => {
    const envoltura = readFileSync(join(__dirname, 'mapa-seguimiento.tsx'), 'utf8');
    expect(envoltura).toMatch(/dynamic\(\(\) => import\('\.\/mapa-seguimiento-lienzo'\), \{\s*ssr: false/);
  });
});

describe('mapa de seguimiento: etiquetas en el idioma de la interfaz', () => {
  // El text-field tal como llega en positron, liberty y dark de OpenFreeMap: inglés primero.
  const DE_OPENFREEMAP = ['case', ['has', 'name:nonlatin'], ['concat', ['get', 'name:latin'], ' ', ['get', 'name:nonlatin']], ['coalesce', ['get', 'name_en'], ['get', 'name']]];

  it('en español: name:es con respaldo en name, nunca name_en (no más «Mexico City» ni «Gulf of Mexico»)', () => {
    const campo = textoLocalizado(DE_OPENFREEMAP, 'es');
    expect(campo).toEqual(['coalesce', ['get', 'name:es'], ['get', 'name']]);
    expect(JSON.stringify(campo)).not.toContain('name_en');
  });

  it('en inglés: name:en, luego name_en y al final name', () => {
    expect(textoLocalizado(DE_OPENFREEMAP, 'en')).toEqual(campoNombre('en'));
    expect(campoNombre('en')).toEqual(['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name']]);
  });

  it('las placas de carretera (ref) y las capas sin texto se quedan como están', () => {
    expect(textoLocalizado(['to-string', ['get', 'ref']], 'es')).toBeNull();
    expect(textoLocalizado(undefined, 'es')).toBeNull();
  });

  it('también reconoce la forma antigua con llaves ("{name}")', () => {
    expect(textoLocalizado('{name:latin}', 'es')).toEqual(campoNombre('es'));
  });
});

describe('camionParaAcercar', () => {
  const flota = [{ id: 'norte', lng: -100, lat: 26 }, { id: 'centro', lng: -99, lat: 19 }];
  it('va al elegido; sin elegido, al más próximo; sin camiones, a ninguno', () => {
    expect(camionParaAcercar(flota, 'norte', { lng: -99, lat: 20 })?.id).toBe('norte');
    expect(camionParaAcercar(flota, null, { lng: -99, lat: 20 })?.id).toBe('centro');
    expect(camionParaAcercar([], null, { lng: -99, lat: 20 })).toBeNull();
  });
});

describe('margenDeEncuadre', () => {
  it('en el mapa ancho y bajo del Inicio deja libre casi todo el alto; en el resto respeta las franjas', () => {
    const m = margenDeEncuadre(850, 340);
    expect(340 - m.top - m.bottom).toBeGreaterThan(260);
    expect(margenDeEncuadre(360, 500).top).toBe(124);
    expect(margenDeEncuadre(980, 620).top).toBe(76);
  });
  it('los avisos de gestos van con los textos que recibe', () => {
    expect(Object.values(textosDeGestos({ windows: 'w', mac: 'm', tactil: 't' }))).toEqual(['w', 'm', 't']);
  });
});

describe('mapa: un equipo sin WebGL2 no tira la página', () => {
  // El constructor de MapLibre LANZA sin WebGL2; dentro de un efecto, eso llegaba a la frontera de error y se llevaba todo Inicio.
  it.each(['mapa-seguimiento-lienzo.tsx', '../../admin/mapa-prospectos/mapa-cartera-lienzo.tsx'])('%s crea el mapa protegido y lo dice', (archivo) => {
    const fuente = readFileSync(join(__dirname, archivo), 'utf8');
    expect(fuente).toMatch(/try \{\s*m = new maplibregl\.Map\(/);
    expect(fuente).toContain('setSinMapa(true)');
    expect(fuente).toContain('textos.sinMapa');
  });
});
