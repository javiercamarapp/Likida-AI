/* eslint-disable security/detect-non-literal-fs-filename -- recorre src/app por rutas propias del repo */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// GUARDA DE FRONTERA servidor → cliente (caída real de /dashboard: «Functions cannot be passed directly to Client Components»).
// `renderToStaticMarkup` no impone esa frontera, así que se lee el código: una pieza de CLIENTE recibe `formato` como id (texto),
// nunca como función; y las gráficas que sí aceptan una función siguen siendo de servidor.
const RAIZ = join(__dirname, '..');

function archivos(dir: string, salida: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) archivos(p, salida);
    else if (/\.tsx$/.test(n) && !/\.test\./.test(n)) salida.push(p);
  }
  return salida;
}
export const esCliente = (src: string) => {
  let s = src.trimStart();
  while (s.startsWith('//') || s.startsWith('/*')) {
    const fin = s.startsWith('//') ? s.indexOf('\n') + 1 : s.indexOf('*/') + 2;
    if (fin < 2) return false;
    s = s.slice(fin).trimStart();
  }
  return s.startsWith("'use client'") || s.startsWith('"use client"');
};
/** Props `formato*` declaradas como función: `formato?: (v: number) => string`. */
export const formatosFuncion = (src: string) => [...src.matchAll(/\bformato\w*\??:\s*\([^)]*\)\s*=>/g)].map((m) => m[0]);

describe('frontera servidor → cliente: `formato`', () => {
  const fuentes = archivos(RAIZ).map((f) => ({ f: relative(RAIZ, f), src: readFileSync(f, 'utf8') }));

  it('el detector distingue una función de un id', () => {
    expect(formatosFuncion('{ formato?: (v: number) => string }')).toHaveLength(1);
    expect(formatosFuncion("{ formato?: 'num' | 'money' }")).toHaveLength(0);
    expect(esCliente("// nota\n'use client';\n")).toBe(true);
    expect(esCliente("import x from 'y'; // 'use client'")).toBe(false);
  });

  it('las gráficas que reciben una función siguen siendo de servidor', () => {
    const graficas = fuentes.find((x) => x.f === 'ui-proto/graficas.tsx')!;
    expect(formatosFuncion(graficas.src).length).toBeGreaterThan(0);
    expect(esCliente(graficas.src)).toBe(false);
  });

  it('ninguna pieza de cliente declara `formato` como función', () => {
    expect(fuentes.filter((x) => esCliente(x.src) && formatosFuncion(x.src).length > 0).map((x) => x.f)).toEqual([]);
  });
});
