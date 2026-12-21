/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo con rutas fijas */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ATRIBUCION_SATELITE, COLOR_FILETE_RUTA, COLOR_RUTA, DURACION_CAMARA_MS, ESTILOS_MAPA, HOST_OPENFREEMAP, HOST_SATELITE, URL_ESTILO_VECTORIAL,
  cajaDe, capaEdificios3d, estiloDe, estiloRespaldo, estiloSatelite,
} from './mapa-estilos';
import { ORIGENES_MAPA } from '@/lib/seguridad/csp';

const RAIZ = join(__dirname, '..', '..', '..', '..');

describe('mapa de seguimiento: estilos', () => {
  it('el control segmentado ofrece exactamente Claro / Mapa / Oscuro / Satélite, en ese orden', () => {
    expect(ESTILOS_MAPA.map((e) => e.etiqueta)).toEqual(['Claro', 'Mapa', 'Oscuro', 'Satélite']);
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
