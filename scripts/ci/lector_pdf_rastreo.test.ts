import { describe, it, expect } from 'vitest';
import { existsSync, globSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import nextConfig from '../../next.config';

// F57: los PDF se abren en un proceso aparte que corre `pdf_trabajador.mjs` SIN empaquetar. Si una ruta que lee PDF no lleva ese archivo y sus
// dependencias, el despliegue sale «bien» y esa ruta no puede leer ninguno. Esta prueba sigue los imports de cada ruta y lo comprueba.

const LECTOR = 'src/lib/archivos/pdf_seguro.ts';
const IMPORT = /(?:^|\n)\s*(?:import|export)\s+(?!type\b)[^;'"]*?from\s*['"]([^'"]+)['"]|(?:^|\n)\s*import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

function resolver(desde: string, a: string): string | null {
  const base = a.startsWith('@/') ? join('src', a.slice(2)) : a.startsWith('.') ? join(dirname(desde), a) : null;
  if (base === null) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((x) => base + x).find((r) => existsSync(r) && statSync(r).isFile()) ?? null;
}
const vistos = new Map<string, string[]>();
function importa(f: string): string[] {
  let r = vistos.get(f);
  if (!r) {
    r = /\.tsx?$/.test(f) ? [...readFileSync(f, 'utf8').matchAll(IMPORT)].map((m) => resolver(f, m[1] ?? m[2] ?? m[3])).filter((x): x is string => x !== null) : [];
    vistos.set(f, r);
  }
  return r;
}
function alcanza(entrada: string): boolean {
  const cola = [entrada]; const ya = new Set(cola);
  for (let f = cola.pop(); f !== undefined; f = cola.pop()) {
    if (f === LECTOR) return true;
    for (const i of importa(f)) if (!ya.has(i)) { ya.add(i); cola.push(i); }
  }
  return false;
}
const includes = nextConfig.outputFileTracingIncludes ?? {};
const llevaLector = (ruta: string): boolean => Object.entries(includes).some(([k, v]) => v.includes('./src/lib/archivos/pdf_trabajador.mjs')
  && (k.endsWith('/**') ? ruta === k.slice(0, -3) || ruta.startsWith(k.slice(0, -2)) : ruta === k));

describe('las rutas que leen PDF llevan el proceso lector', () => {
  it('ninguna ruta que alcanza el lector se queda sin sus archivos', () => {
    const entradas = globSync('src/app/**/{page,route,layout}.{ts,tsx}').filter(alcanza);
    expect(entradas.length).toBeGreaterThan(15);
    const ruta = (f: string): string => `/${dirname(f).replace(/^src\/app\/?/, '')}`.replace(/\/\([^)]*\)/g, '');
    expect(entradas.map(ruta).filter((r) => !llevaLector(r)), 'agrégalas a RUTAS_CON_LECTOR_PDF en next.config.ts').toEqual([]);
  });

  it('cada archivo incluido existe en esta instalación', () => {
    const lista = includes['/api/dashboard/archivo'];
    for (const patron of lista) expect(globSync(patron).length, patron).toBeGreaterThan(0);
  });

  it('nadie más abre un PDF por su cuenta', () => {
    const fuera = globSync('src/**/*.{ts,tsx,mjs}').filter((f) => !/\.test\.tsx?$/.test(f) && f !== 'src/lib/archivos/pdf_trabajador.mjs')
      .filter((f) => /(?:from|import\(|require\()\s*['"](?:pdf-parse|pdfjs-dist)/.test(readFileSync(f, 'utf8')));
    expect(fuera).toEqual([]);
  });
});
