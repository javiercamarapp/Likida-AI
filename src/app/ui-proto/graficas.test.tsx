import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ANCHO_CELULAR, Barras, pasoCelular } from './graficas';

const dias = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1).padStart(2, '0'));
const pintar = (etiquetas: string[], ancho: number) => renderToStaticMarkup(<Barras valores={etiquetas.map(() => 3)} etiquetas={etiquetas} ancho={ancho} hi={etiquetas.length - 1} />);

describe('Barras: las etiquetas de una gráfica ancha se leen a 390 px', () => {
  it('van fuera del SVG, a tamaño fijo de 10 px o más', () => {
    const h = pintar(dias(14), 820);
    expect(h).not.toContain('<text');
    expect(h.match(/<rect/g)).toHaveLength(14);
    const css = readFileSync(join(__dirname, 'proto.css'), 'utf8');
    expect(Number(/\.chart-dias\{[^}]*font:(\d+)px/.exec(css)?.[1])).toBeGreaterThanOrEqual(10);
    expect(css).toMatch(/\.chart-dias \.salta\{visibility:hidden\}/);
  });
  it('en el celular se saltan las que no caben y la de hoy siempre queda', () => {
    for (const e of [dias(14), dias(30), Array.from({ length: 12 }, () => 'dic 26')]) {
      const visibles = [...pintar(e, 820).matchAll(/<span( class="salta")?>([^<]*)<\/span>/g)].filter((m) => !m[1]);
      expect(visibles.length * (e[0].length * 6.2 + 6)).toBeLessThanOrEqual(ANCHO_CELULAR + e[0].length * 6.2 + 6);
      expect(visibles.at(-1)?.[2]).toBe(e.at(-1));
    }
    expect(pasoCelular(dias(14), 14)).toBe(1);
    expect(pasoCelular(dias(30), 30)).toBeGreaterThan(1);
  });
  it('una gráfica angosta sigue con sus etiquetas dentro', () => {
    expect(pintar(dias(14), 360)).toContain('<text');
  });
});
