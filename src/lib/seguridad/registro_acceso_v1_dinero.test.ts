/* eslint-disable security/detect-non-literal-fs-filename -- lee el árbol de FUENTE del propio repo; ninguna ruta viene de entrada de usuario. */
import { describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// F47 (escaneo de seguridad, 2-dic-2026): la huella de «quién leyó dinero» (`exporte_dinero`) vive en una lista cerrada de rutas
// (`esExporteDeDinero`). Una lista cerrada se desfasa en silencio: la ruta de v1 que alguien agregue mañana con área `dinero` quedaría sin
// huella ni rótulo de dinero. Esta prueba lee el CÓDIGO de las rutas de /api/v1 y falla si una declara `abrir(req, 'dinero')` y la lista
// no la reconoce (o si la lista presume una ruta que ya no existe).
vi.mock('next/server', () => ({ after: () => {} }));
vi.mock('./eventos', () => ({ registrarEventoSeguridad: async () => {} }));
const { esExporteDeDinero } = await import('./registro_acceso');

const RAIZ_V1 = fileURLToPath(new URL('../../app/api/v1/', import.meta.url));
const UN_ID = '11111111-2222-4333-8444-555555555555';

function rutasDe(dir: string): string[] {
  const salida: string[] = [];
  for (const nombre of readdirSync(dir)) {
    const ruta = join(dir, nombre);
    if (statSync(ruta).isDirectory()) salida.push(...rutasDe(ruta));
    else if (nombre === 'route.ts') salida.push(ruta);
  }
  return salida;
}

/** `src/app/api/v1/viajes/[id]/contribucion/route.ts` → `/api/v1/viajes/<id>/contribucion` (los segmentos `[x]` pasan a un uuid de muestra). */
function pathnameDe(archivo: string): string {
  const segmentos = relative(RAIZ_V1, dirname(archivo)).split(sep).filter(Boolean).map((s) => (/^\[.+\]$/.test(s) ? UN_ID : s));
  return ['/api/v1', ...segmentos].join('/');
}

const RUTAS = rutasDe(RAIZ_V1);
// La llamada de código, no la mención en un comentario: `const acceso = await abrir(req, 'dinero');`
const DECLARA_DINERO = /=\s*await abrir\(\s*req\s*,\s*'dinero'\s*\)/;
const rutasDeDinero = RUTAS.filter((f) => DECLARA_DINERO.test(readFileSync(f, 'utf8'))).map(pathnameDe).sort();

describe('F47: toda ruta de /api/v1 con área «dinero» deja huella de exporte de dinero', () => {
  it('el lector de rutas encuentra las rutas de /api/v1 y las de dinero (no un conjunto vacío que pase por accidente)', () => {
    expect(RUTAS.length).toBeGreaterThan(20);
    expect(rutasDeDinero.length).toBeGreaterThanOrEqual(9);
    // Las que la auditoría nombró, como ancla.
    for (const esperada of ['/api/v1/liquidaciones', '/api/v1/liquidaciones-externas/exportacion', '/api/v1/liquidaciones-externas/acuses', '/api/v1/peajes/exportacion']) {
      expect(rutasDeDinero, esperada).toContain(esperada);
    }
  });

  it('todas las rutas de dinero están en la lista (si falla: agrégala a LECTURA_DINERO_V1 en registro_acceso.ts)', () => {
    const sinHuella = rutasDeDinero.filter((r) => !esExporteDeDinero(r));
    expect(sinHuella).toEqual([]);
  });

  it('la lista no presume rutas de v1 que no son de dinero (las de administración y operación no se confunden)', () => {
    const noDinero = RUTAS.map(pathnameDe).filter((r) => !rutasDeDinero.includes(r));
    const sobran = noDinero.filter((r) => esExporteDeDinero(r));
    expect(sobran).toEqual([]);
  });
});
