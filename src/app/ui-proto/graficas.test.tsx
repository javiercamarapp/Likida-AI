import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ANCHO_CELULAR, Barras, BarrasH, Dona, Linea, pasoCelular } from './graficas';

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

describe('Linea: mismo trato en una gráfica ancha', () => {
  const linea = (etiquetas: string[], ancho: number) => renderToStaticMarkup(<Linea valores={etiquetas.map((_, i) => i)} etiquetas={etiquetas} ancho={ancho} />);
  it('etiquetas fuera del SVG; en el celular caben y la última queda', () => {
    const meses = Array.from({ length: 12 }, (_, i) => `m${String(i + 1).padStart(2, '0')} 26`);
    const h = linea(meses, 820);
    expect(h).not.toContain('<text');
    const todas = [...h.matchAll(/<span( class="salta")? style="[^"]*left:([\d.]+)%[^"]*">([^<]*)<\/span>/g)];
    expect(todas).toHaveLength(12);
    const visibles = todas.filter((m) => !m[1]);
    expect(visibles.at(-1)?.[3]).toBe('m12 26');
    const huecos = visibles.slice(1).map((m, i) => ((Number(m[2]) - Number(visibles[i][2])) / 100) * ANCHO_CELULAR);
    expect(Math.min(...huecos)).toBeGreaterThanOrEqual(6 * 6.2);
  });
  it('angosta: etiquetas dentro, como antes', () => { expect(linea(dias(14), 360)).toContain('<text'); });
});

describe('los valores negativos se leen como negativos', () => {
  const alturas = (h: string) => [...h.matchAll(/<rect[^>]* y="([\d.]+)"[^>]* height="([\d.]+)"/g)].map((m) => ({ y: Number(m[1]), alto: Number(m[2]) }));

  it('Barras: el negativo cuelga de la base y mide lo mismo que un positivo igual', () => {
    const [arriba, abajo] = alturas(renderToStaticMarkup(<Barras valores={[100, -100]} etiquetas={['a', 'b']} ancho={360} />));
    expect(abajo.y).toBeCloseTo(arriba.y + arriba.alto, 0);
    expect(abajo.alto).toBeCloseTo(arriba.alto, 0);
  });

  it('BarrasH: quien pierde poco no se pinta como la barra más larga, y va en rojo', () => {
    const h = renderToStaticMarkup(<BarrasH filas={[{ etiqueta: 'gana', valor: 200 }, { etiqueta: 'pierde', valor: -50 }]} />);
    expect(h).toContain('width:100.0%');
    expect(h).toMatch(/width:25\.0%;background:var\(--bad\)/);
    expect(h).not.toContain('width:-');
  });

  it('Dona: el detalle usa el formato que se le pide', () => {
    expect(renderToStaticMarkup(<Dona partes={[{ etiqueta: 'casetas', valor: 5 }]} formato={(v) => `$${v}`} />)).toContain('casetas: $5 (100%)');
  });
});
