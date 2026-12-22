/* eslint-disable security/detect-non-literal-fs-filename -- lee el CSS del propio repo por una ruta fija relativa a este archivo; nada viene de entrada de usuario. */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

describe('paleta de MARCA de Likida: naranja ladrillo, azul marino y crema (decisión de Javier, 16-nov; anula 31-oct y 11-nov)', () => {
  const tokens = readFileSync(fileURLToPath(new URL('../../ui-v2/tokens.css', import.meta.url)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const oscuro = tokens.slice(tokens.indexOf(':root[data-theme="dark"] [data-ui="v2"].tema-neutro'));
  const claro = tokens.slice(0, tokens.indexOf(':root[data-theme="dark"] [data-ui="v2"].tema-neutro'));
  it('cromo NEGRO (primario y barra del activo; claro en oscuro), fondos grises de siempre, info y series en gris (21-dic) y señal burdeos como acento puntual', () => {
    expect(claro).toMatch(/--btn-bg:\s*#0e0e10/); // primario negro (16-nov: el dueño devolvió el negro)
    expect(claro).toMatch(/--btn-fg:\s*#ffffff/);
    expect(claro).toMatch(/--marca:\s*#0e0e10/);
    expect(claro).toMatch(/--info:\s*#3a3a40/); // 21-dic-2026 (estilo Skipper): el marino sale también de info; el tono informativo es gris oscuro
    expect(claro).toMatch(/--bg:\s*#f6f6f7/); // fondos grises de siempre
    expect(claro).toMatch(/--canvas:\s*#f1f1f2/);
    expect(claro).toMatch(/--ui-activo-barra:\s*var\(--nav-activo-barra\)/);
    expect(claro).toMatch(/--nav-activo-barra:\s*#0e0e10/);
    expect(claro).toMatch(/--kpi-filete:\s*#0e0e10/);
    expect(tokens).not.toMatch(/--acento-marca/);
    expect(claro).toMatch(/--senal:\s*#a6264a/);
    expect(oscuro).toMatch(/--btn-bg:\s*#f4f4f5/);
    expect(oscuro).toMatch(/--btn-fg:\s*#0e0e10/);
    expect(oscuro).toMatch(/--nav-activo-barra:\s*#f4f4f5/);
    expect(oscuro).toMatch(/--bg:\s*#0e0e10/);
    expect(oscuro).toMatch(/--marca:\s*#f4f4f5/);
    expect(oscuro).toMatch(/--info:\s*#d6d6d9/);
    expect(oscuro).toMatch(/--senal:\s*#cc4a6c/);
  });
  it('el naranja y el marino de marca ya no están en tokens.css y no hay otros naranjas ni azules fuera de la lista blanca (tokens, shell, componentes, páginas, gráficas, logo)', () => {
    // Lista blanca = valores declarados en tokens.css (marca, estados cálidos y series de datos); un tono nuevo obliga a tocar esta lista a propósito.
    const NARANJAS = new Set(['c2410c', '9a3412', 'fb923c', 'fdba74', 'b45309', '7a2a06', '6b3406', '4a2a12', 'fdd0aa', '86580d', 'f0c987', 'fbe3b0', '4a3a14', '3d352d']);
    // 21-dic-2026: sin azules. El marino de marca y sus tintes salieron de tokens.css (cromo, info y series en escala de grises).
    const AZULES = new Set<string>([]);
    const familia = (h: string) => {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
      const max = Math.max(r, g, b); const min = Math.min(r, g, b);
      if (max === min || (max - min) / max < 0.22 || max <= 0.2) return null;
      let t = max === r ? ((g - b) / (max - min)) % 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4;
      t *= 60; if (t < 0) t += 360;
      return t >= 8 && t <= 48 ? 'naranja' : t >= 180 && t <= 260 ? 'azul' : null;
    };
    // 21-dic-2026: el naranja ladrillo (vivía solo en la serie 2) y el marino salieron de tokens.css: las series son grises.
    for (const h of ['c2410c', 'fb923c', '2a3f5f', '9db8e0']) expect(tokens, h).not.toContain(`#${h}`);
    const dir = new URL('../../ui-v2/', import.meta.url);
    const archivos = ['tokens.css', 'componentes.css', 'overlay.css', 'paginas.css', 'paginas-dominio.css', 'graficas.css', 'movimiento.css'];
    const intrusos: string[] = [];
    for (const a of archivos) {
      const css = readFileSync(fileURLToPath(new URL(a, dir)), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const m of css.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
        const h = m[1].toLowerCase(); const f = familia(h);
        if ((f === 'naranja' && !NARANJAS.has(h)) || (f === 'azul' && !AZULES.has(h))) intrusos.push(`${a}: #${h} (${f})`);
        // Fuera de tokens.css, el color de marca se LEE por token: ningún naranja ni azul literal.
        if (f && a !== 'tokens.css') intrusos.push(`${a}: #${h} literal (${f}); usa el token`);
      }
      // Nombres de token heredados de la marca vieja siguen sin existir.
      expect(css, a).not.toMatch(/--marca-(naranja|marino|crema)|--marino|--crema|#ede4d3|#e4e9f1|#f6f1e7|#17100d|#f7f1e8|#120d0a/i);
    }
    expect(intrusos).toEqual([]);
    const logo = readFileSync(fileURLToPath(new URL('./logo-v2.tsx', import.meta.url)), 'utf8');
    expect(logo).not.toMatch(/marca-naranja|#fb923c|#c2410c/); // el logo sigue en tinta/currentColor, sin naranja propio
  });
});
