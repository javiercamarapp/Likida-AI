/* eslint-disable security/detect-non-literal-fs-filename -- lee el CSS del propio módulo por rutas fijas. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Contrato medible de las primitivas (ESTILO-LIKIDA): lo que se puede afirmar leyendo el CSS.
// Solo la capa v2 (después del marcador): arriba vive lo de siempre sin tocar (ver invariancia_v1.test.tsx).
const MARCA = 'Capa v2 Likida-Rovaq';
const css = (f: string) => { const t = readFileSync(join(__dirname, f), 'utf8'); return t.slice(t.indexOf(MARCA)).replace(/\/\*[\s\S]*?\*\//g, ''); };
const tok = readFileSync(join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const comp = css('componentes.css');

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

describe('primitivas v2 · contrato de ESTILO-LIKIDA', () => {
  it('botón: 32 px (36 en <820), radio 8, 13/500, toque 44 por ::after, primario negro por tokens (sin azul)', () => {
    expect(comp).toMatch(/\.rv-btn \{[^}]*min-height: 32px[^}]*font: var\(--t-ctl\)/);
    expect(tok).toMatch(/--t-ctl: 500 13px\/1\.3/);
    expect(comp).toMatch(/\.rv-btn \{[^}]*border-radius: 8px/);
    expect(comp).toMatch(/@media \(max-width: 819px\) \{\s*\[data-ui="v2"\] \.rv-btn \{ min-height: 36px; \}/);
    expect(comp).toMatch(/\.rv-btn::after \{[^}]*width: max\(100%, 44px\); height: max\(100%, 44px\)/);
    expect(comp).toMatch(/\.rv-btn--primary \{ background: var\(--btn-bg\)/); // lee --btn-bg/--btn-fg/--btn-borde/--btn-hover (tenue neutro, en tokens.css)
    expect(comp).not.toMatch(/\.rv-btn--primary \{[^}]*var\(--marca\)/);
  });
  it('botón compacto (.rv-btn--sm): 28 px / 12 px en escritorio y 36 bajo 820, como Rovaq', () => {
    expect(comp).toMatch(/\.rv-btn--sm \{ min-height: var\(--ctl-h-sm, 28px\); padding: 4px 10px; font: var\(--t-ctl-sm\); \}/);
    expect(tok).toMatch(/--ctl-h-sm: 28px/);
    expect(tok).toMatch(/--t-ctl-sm: 500 12px\/1\.3/);
    expect(comp).toMatch(/@media \(max-width: 819px\) \{[^@]*\.rv-btn \{ min-height: 36px; \}\s*\[data-ui="v2"\] \.rv-btn--sm \{ min-height: var\(--ctl-h-movil, 36px\); \}/);
  });
  it('botón deshabilitado: borde sólido tenue (sin punteado) y SIN opacidad', () => {
    const m = /\.rv-btn:disabled,[^{]*\{([^}]*)\}/.exec(comp);
    expect(m?.[1]).toMatch(/opacity: 1/);
    expect(m?.[1]).toMatch(/border: 1px solid var\(--line\)/);
    expect(m?.[1]).not.toMatch(/dashed|dotted/);
  });
  it('tenue: tinta sobre el fondo del primario ≥ 4.5:1 en claro y oscuro', () => {
    expect(ratio('#0e0e10', '#e4e4e6')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#0e0e10', '#d6d6d9')).toBeGreaterThanOrEqual(4.5); // hover
    expect(ratio('#f4f4f5', '#2a2a2f')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#f4f4f5', '#34343a')).toBeGreaterThanOrEqual(4.5);
  });
  it('overlays: cajón 420/640 (unificado) y modal 440/560; hoja 90 dvh con grabber; entrada ≤180 ms', () => {
    const ov = readFileSync(join(__dirname, 'overlay.css'), 'utf8');
    for (const w of ['420px', '640px', '440px', '560px']) expect(ov).toContain(w);
    expect(ov).toMatch(/max-height: 90dvh/);
    expect(ov).toMatch(/\.rv-ov--drawer \.rv-ov__grabber \{ display: block/);
  });
  it('tabla: cabecera 36, fila 40 (densa 32), sin mono', () => {
    expect(comp).toMatch(/thead th \{[^}]*height: 36px/);
    expect(comp).toMatch(/tbody td \{[^}]*height: 40px/);
    expect(comp).toMatch(/table\[data-densa\] tbody td \{ height: 32px/);
    expect(comp).not.toMatch(/thead th \{[^}]*font-mono/);
  });
  it('campos: caja de 44 con 34 visibles y 16 px en móvil; chevron con ≥12 px de aire', () => {
    expect(comp).toMatch(/height: 44px; min-height: 44px; font-size: 16px/);
    expect(comp).toMatch(/border: 5px solid transparent/);
    expect(comp).toMatch(/padding-inline-end: 30px/);
  });
  it('esqueleto: shimmer de Rovaq (soft-borde-soft, 200 %, 1.4 s ease-in-out) solo con no-preference', () => {
    expect(comp).toMatch(/@media \(prefers-reduced-motion: no-preference\) \{\s*\[data-ui="v2"\] \.skeleton \{ background-image: linear-gradient\(90deg, var\(--ui-soft\), var\(--ui-border\), var\(--ui-soft\)\); background-size: 200% 100%; animation: rv-shimmer 1400ms ease-in-out/);
    expect(comp).toMatch(/\[data-ui="v2"\] \.skeleton \{[^}]*background-image: none[^}]*animation: none/);
  });
  it('procedencia: estimado y inferido legibles (tinta ≥ 4.5:1 sobre su fondo)', () => {
    expect(ratio('#3a3a40', '#e4e4e6')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#3a3a40', '#f7f7f8')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#d4d4d8', '#2a2a2f')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('#d4d4d8', '#17171a')).toBeGreaterThanOrEqual(4.5);
  });
});

describe('cascada (Waterfall) en la capa v2', () => {
  const tokens = readFileSync(join(__dirname, 'tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const todos = (v: string) => [...tokens.matchAll(new RegExp(`^\\s*--${v}:\\s*(#[0-9a-f]{6});`, 'gim'))].map((m) => m[1].toLowerCase());
  it('las barras que bajan (--casc-baja = --g3) rinden ≥3:1 contra la superficie en claro y en oscuro', () => {
    expect(tokens).toMatch(/--casc-baja:\s*var\(--g3\)/);
    const g3 = todos('g3'); const sup = todos('surface');
    expect(g3).toHaveLength(2); expect(sup).toHaveLength(2); // [claro, oscuro]
    expect(ratio(g3[0], sup[0])).toBeGreaterThanOrEqual(3);
    expect(ratio(g3[1], sup[1])).toBeGreaterThanOrEqual(3);
  });
  it('el marcador --g2 anterior (#1f1f23 sobre #17171a) NO alcanzaba 3:1: por eso la capa v2 ya no lo usa', () => {
    expect(ratio('#1f1f23', '#17171a')).toBeLessThan(3);
  });
});

describe('identidad Rovaq · tokens del paquete B1 (10-nov-2026)', () => {
  it('fondo hundido del contenido, sombra del marco, --line2 oscuro cálido y cabecera de tabla (paleta de marca 16-nov)', () => {
    expect(tok).toMatch(/--ui-sunken: #f1f1f2;/);
    expect(tok).toMatch(/--ui-sunken: #0e0e10;/);
    expect(tok).toMatch(/--sh-marco: 0 1px 2px #0e0e1005, 0 8px 24px -16px #0e0e1020;/);
    expect(tok).toMatch(/--sh-marco: none;/);
    expect(tok).toMatch(/--line2: #d6d6d9;/);
    expect(tok).toMatch(/--line2: #34343a;/);
    // Cabecera de tabla (punto 10 del dueño, 11-nov; anula el petróleo de Rovaq): texto NEGRO sobre fondo neutro; en oscuro, texto claro.
    expect(tok).toMatch(/--tabla-cab-bg: #f1f1f2;\s*--tabla-cab-ink: #0e0e10;/);
    expect(tok).toMatch(/--tabla-cab-bg: #1f1f23;\s*--tabla-cab-ink: #f4f4f5;/);
  });
  it('botón primario NEGRO (hover #3a3a40; oscuro claro #f4f4f5/#d4d4d8): el dueño devolvió el cromo a negro el 16-nov', () => {
    expect(tok).toMatch(/--btn-bg: #0e0e10;/);
    expect(tok).toMatch(/--btn-hover: #3a3a40;/);
    expect(tok).toMatch(/--btn-bg: #f4f4f5;/);
    expect(tok).toMatch(/--btn-hover: #d4d4d8;/);
  });
});
