import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// <Link> se marca para distinguirlo del <a> simple: es el que precarga su destino en cuanto aparece en pantalla.
vi.mock('next/link', () => ({ default: ({ href, children, ...r }: { href: string; children?: React.ReactNode }) => <a data-next-link="" href={href} {...r}>{children}</a> }));

import { BotonEnlace, FilaLista, Kpi, Tabla } from './piezas';

const API = '/api/export/carta-porte-docs?formato=plantilla_tms&documento=x';

/** Un GET de /api puede SELLAR (la plantilla del TMS marca «exportado»): solo se pide cuando alguien pulsa, nunca por precarga. */
describe('un enlace a /api nunca se precarga', () => {
  const piezas: Array<[string, (href: string) => React.ReactNode]> = [
    ['BotonEnlace', (href) => <BotonEnlace href={href}>Bajar</BotonEnlace>],
    ['Kpi', (href) => <Kpi etiqueta="x" valor="1" href={href} />],
    ['FilaLista', (href) => <FilaLista titulo="x" href={href} />],
    ['Tabla', (href) => <Tabla columnas={[{ titulo: 'x' }]} filas={[{ clave: '1', href, celdas: ['x'] }]} />],
  ];
  it.each(piezas)('%s: /api va en <a> simple y una pantalla sigue en <Link>', (_n, pinta) => {
    const api = renderToStaticMarkup(<>{pinta(API)}</>);
    expect(api).toContain('href="/api/export/');
    expect(api).not.toContain('data-next-link');
    expect(renderToStaticMarkup(<>{pinta('/dashboard/viajes')}</>)).toContain('data-next-link');
  });

  it('ningún <Link> del código apunta a /api', () => {
    const malos: string[] = [];
    const recorrer = (d: string) => {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- recorre el código del propio repo
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) recorrer(p);
        else if (e.name.endsWith('.tsx') && !e.name.includes('.test.')) {
          // eslint-disable-next-line security/detect-non-literal-fs-filename -- ruta salida del recorrido de arriba
          if (/<Link\b[^>]*?href=(\{[`'"]|")\/api\//.test(readFileSync(p, 'utf8'))) malos.push(p);
        }
      }
    };
    recorrer(join(process.cwd(), 'src'));
    expect(malos).toEqual([]);
  });
});
