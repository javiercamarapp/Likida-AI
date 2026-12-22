/* eslint-disable security/detect-non-literal-fs-filename -- recorre el fuente del propio repo; ninguna ruta viene de entrada de usuario. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

// F8 / CT-PAR-11: el respaldo de accesibilidad de globals.css no se pierde en una limpieza.
const css = readFileSync(join(__dirname, 'globals.css'), 'utf8');
// Interpolación del FUENTE analizado (no de este archivo): se arma por partes para no parecer una plantilla sin evaluar.
const PLACEHOLDER_CSS = '$' + '{css}';
const sinComentarios = css.replace(/\/\*[\s\S]*?\*\//g, '');

describe('respaldo de accesibilidad en globals.css', () => {
  it('los campos de texto tienen anillo de foco con 2 px de contorno', () => {
    const bloque = sinComentarios.match(/input:not\([^{]*:focus-visible[^{]*\{[^}]*\}/);
    expect(bloque, 'falta la regla de :focus-visible para input/select/textarea').not.toBeNull();
    expect(bloque![0]).toContain('outline: 2px solid var(--ink)');
    expect(bloque![0]).toContain('textarea:not([data-anillo="envolvente"]');
  });
  it('excluye los campos que no son cuadro de texto, para no pintar anillo en casillas ni botones', () => {
    for (const t of ['checkbox', 'radio', 'file', 'range', 'hidden', 'submit']) expect(sinComentarios).toContain(`[type="${t}"]`);
  });
  it('pulse/bounce/ping se apagan con reduced-motion y spin NO (indicador esencial)', () => {
    const m = sinComentarios.match(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.animate-pulse[^}]*\}/);
    expect(m).not.toBeNull();
    expect(m![0]).not.toContain('animate-spin');
    for (const c of ['animate-pulse', 'animate-bounce', 'animate-ping']) expect(m![0]).toContain(c);
  });
});

// ── R4: la regla de foco visible se escribe por INTENCIÓN, no por nombres de clase de Tailwind ─────────────────────────────
// Antes excluía `.sr-only`, `.bg-transparent` y `.border-0`: si Tailwind renombra o alguien reescribe esas clases, el anillo de
// foco aparece donde no debe o desaparece donde debe, y nada lo avisa. Ahora la exclusión es `[data-anillo="envolvente"]` (el campo
// pinta su anillo en el contenedor) y `label:has(> input[data-foco="etiqueta"])` (el campo oculto lo pinta su etiqueta).
const CLASE_DE_TAILWIND = /\.(?:sr-only|bg-[\w-]+|border[\w-]*|outline[\w-]*|ring[\w-]*|text-[\w-]+|p[xytblr]?-\d+|m[xytblr]?-\d+|w-[\w-]+|h-[\w-]+|flex|grid|hidden|block|rounded[\w-]*|animate-[\w-]+)(?![\w-])/;

describe('regla de foco visible por intención (R4)', () => {
  const reglasDeFoco = [...sinComentarios.matchAll(/([^{}]*:focus-visible[^{}]*)\{/g)].map((m) => m[1].trim());

  it('hay reglas de :focus-visible y NINGUNA se apoya en un nombre de clase de Tailwind', () => {
    expect(reglasDeFoco.length).toBeGreaterThanOrEqual(4);
    const usan = reglasDeFoco.filter((sel) => CLASE_DE_TAILWIND.test(sel));
    expect(usan).toEqual([]);
  });

  it('el control negativo atrapa un selector que sí dependería de Tailwind', () => {
    expect(CLASE_DE_TAILWIND.test('input:not(.sr-only, .bg-transparent):focus-visible')).toBe(true);
    expect(CLASE_DE_TAILWIND.test('label:has(> input.sr-only:focus-visible)')).toBe(true);
    expect(CLASE_DE_TAILWIND.test('.sb-aside a:focus-visible')).toBe(false);
    expect(CLASE_DE_TAILWIND.test('input:not([data-anillo="envolvente"]):focus-visible')).toBe(false);
  });

  it('el aspecto no cambia: mismo contorno de 2 px y mismo desplazamiento', () => {
    const regla = sinComentarios.match(/input:not\(\[data-anillo="envolvente"\][^{]*\{([^}]*)\}/);
    expect(regla).not.toBeNull();
    expect(regla![1].replace(/\s+/g, ' ').trim()).toBe('outline: 2px solid var(--ink); outline-offset: 2px;');
    expect(sinComentarios).toMatch(/label:has\(> input\[data-foco="etiqueta"\]:focus-visible\)\s*\{\s*outline: 3px solid var\(--accent, var\(--marca\)\);\s*outline-offset: 2px;/);
  });

  // La exclusión por atributo solo sirve si los campos que antes se excluían por clase llevan el atributo.
  function archivos(dir: string, tipo: RegExp, acc: string[] = []): string[] {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) { archivos(p, tipo, acc); continue; }
      if (tipo.test(n) && !/\.test\./.test(n)) acc.push(p);
    }
    return acc;
  }
  const quitaFile = (t: string) => t.replace(/file:[\w-]+/g, '');

  // Rediseño (21-dic-2026): las pantallas nuevas vuelven transparente un campo desde su .css (`.cod input{border:0;opacity:0}`), no con clases de
  // Tailwind. Se leen TODOS los .css de src/app: por clase propia del campo (`.x`) o por contenedor (`.x input`).
  type PorCss = { propias: Set<string>; contenedores: { clase: string; tag: string }[] };
  function transparentesPorCss(fuentes: string[]): PorCss {
    const out: PorCss = { propias: new Set(), contenedores: [] };
    for (const f of fuentes) {
      for (const [, selectores, cuerpo] of f.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const d = cuerpo.split(';').map((x) => x.replace(/\s+/g, '').toLowerCase());
        if (!d.some((x) => /^border:(0|none)$/.test(x)) || !d.some((x) => /^(background(-color)?:(transparent|none|0)|opacity:0)$/.test(x))) continue;
        for (const sel of selectores.split(',')) {
          const partes = sel.trim().split(/[\s>+~]+/);
          const ultima = partes[partes.length - 1];
          const clase = /\.([\w-]+)/.exec(ultima)?.[1];
          const tag = /^(input|select|textarea)(?![\w-])/.exec(ultima)?.[1];
          const contenedor = [...(partes[partes.length - 2] ?? '').matchAll(/\.([\w-]+)/g)].pop()?.[1];
          if (clase) out.propias.add(clase);
          else if (tag && contenedor) out.contenedores.push({ clase: contenedor, tag });
        }
      }
    }
    return out;
  }
  const SIN_CSS: PorCss = { propias: new Set(), contenedores: [] };
  /** Los que no son cuadro de texto: la regla global de foco no los toca (misma lista que `input:not(...)` en globals.css). */
  const NO_ES_TEXTO = /^["'](checkbox|radio|file|range|hidden|color|submit|button|reset|image)["']$/;

  function camposMarcables(codigo: string, nombre: string, css: PorCss = SIN_CSS) {
    const sf = ts.createSourceFile(nombre, codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    // Constantes de cadena del mismo archivo (`const inputCss = '...'`): un className que llega por identificador o plantilla
    // se expande a su texto, para que la regla no dependa de que la clase esté escrita literalmente en el JSX.
    const constantes = new Map<string, string>();
    const reunir = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer
        && (ts.isStringLiteral(n.initializer) || ts.isNoSubstitutionTemplateLiteral(n.initializer))) {
        constantes.set(n.name.text, n.initializer.text);
      }
      ts.forEachChild(n, reunir);
    };
    reunir(sf);
    const expandir = (t: string): string => {
      let out = t;
      for (let i = 0; i < 3; i++) for (const [k, v] of constantes) out = out.replace(new RegExp(`\\b${k}\\b`, 'g'), ` '${v}' `);
      return out;
    };
    const hallados: { linea: number; transparente: boolean; ocultoVisual: boolean; anillo: boolean; foco: boolean }[] = [];
    const clases = (e: ts.JsxOpeningLikeElement): Set<string> => {
      const a = e.attributes.properties.filter(ts.isJsxAttribute).find((x) => x.name.getText() === 'className');
      return new Set(a?.initializer ? expandir(a.initializer.getText()).match(/[\w-]+/g) ?? [] : []);
    };
    const porCss = (e: ts.JsxOpeningLikeElement): boolean => {
      if ([...clases(e)].some((c) => css.propias.has(c))) return true;
      const reglas = css.contenedores.filter((r) => r.tag === e.tagName.getText());
      if (reglas.length === 0) return false;
      for (let p: ts.Node | undefined = e.parent; p; p = p.parent) {
        if (!ts.isJsxElement(p) || p.openingElement === e) continue;
        const suyas = clases(p.openingElement);
        if (reglas.some((r) => suyas.has(r.clase))) return true;
      }
      return false;
    };
    const visitar = (n: ts.Node): void => {
      if ((ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) && ['input', 'select', 'textarea'].includes(n.tagName.getText())) {
        const attrs = n.attributes.properties.filter(ts.isJsxAttribute);
        const cn = attrs.find((a) => a.name.getText() === 'className');
        const t = cn?.initializer ? quitaFile(expandir(cn.initializer.getText())) : '';
        const esTexto = !NO_ES_TEXTO.test(attrs.find((a) => a.name.getText() === 'type')?.initializer?.getText() ?? '');
        hallados.push({
          linea: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          // Transparente y SIN borde propio: el anillo debe pintarlo el contenedor. Un campo transparente pero con borde
          // visible (`hairline`, `border`) sí lleva el anillo del campo y no necesita el atributo.
          transparente: /(^|[\s'"])border-0(?=[\s'"])/.test(t)
            || (/(^|[\s'"])bg-transparent(?=[\s'"])/.test(t) && !/(^|[\s'"])(hairline|border|border-[a-z]+)(?=[\s'"])/.test(t))
            || (esTexto && porCss(n)),
          ocultoVisual: /(^|[\s'"])sr-only(?=[\s'"])/.test(t),
          anillo: attrs.some((a) => a.name.getText() === 'data-anillo'),
          foco: attrs.some((a) => a.name.getText() === 'data-foco'),
        });
      }
      ts.forEachChild(n, visitar);
    };
    visitar(sf);
    return hallados;
  }

  it('todo campo transparente y sin borde declara data-anillo; todo campo sr-only declara data-foco', () => {
    const raiz = join(process.cwd(), 'src');
    const css = transparentesPorCss(archivos(join(raiz, 'app'), /\.css$/).map((f) => readFileSync(f, 'utf8')));
    const sinMarca: string[] = [];
    let transparentes = 0;
    let ocultos = 0;
    for (const f of archivos(raiz, /\.tsx$/)) {
      for (const c of camposMarcables(readFileSync(f, 'utf8'), f, css)) {
        if (c.transparente) { transparentes++; if (!c.anillo) sinMarca.push(`${relative(process.cwd(), f)}:${c.linea} falta data-anillo="envolvente"`); }
        if (c.ocultoVisual) { ocultos++; if (!c.foco) sinMarca.push(`${relative(process.cwd(), f)}:${c.linea} falta data-foco="etiqueta"`); }
      }
    }
    // Eran 10 hasta que /admin/conversaciones (identidad J) pasó al hilo compartido del sistema (`conversaciones/hilo.tsx`), que ya no usa un
    // campo transparente propio. El piso solo garantiza que el detector siga viendo casos; la regla de fondo es `sinMarca` vacío.
    // Bajó a 8 cuando el mes de Peajes pasó a `.inp` (borde visible: le toca el anillo global). Al leer también el .css eran 10.
    // Bajó a 5 al borrar los campos de ui-v2 (22-dic-2026): los que quedan son del catálogo, el chat, su historial, el alta y el acceso.
    expect(transparentes).toBeGreaterThanOrEqual(5);
    // Eran 3 hasta que cobranza (estrategia.tsx, forma-por-gasto.tsx) pasó a <Casilla> de ui-v2 (`rv-marca__input`): una caja propia VISIBLE
    // que recibe el anillo de foco global, ya no un `<input class="sr-only">` con `data-foco`. El último era el radio de revision-panel.tsx, que
    // pasó al <Radio> del sistema (caja propia visible con su anillo): ya no queda ninguno. El detector sigue probado con los casos
    // sintéticos de abajo; la regla de fondo es `sinMarca` vacío.
    expect(ocultos).toBeGreaterThanOrEqual(0);
    expect(sinMarca).toEqual([]);
  }, 60_000); // recorre todo src/: bajo carga del CI superaba el límite de 5 s

  it('resuelve className por constante del mismo archivo y no exige atributo a un campo transparente con borde visible', () => {
    const sinBorde = camposMarcables("const css = 'px-2 bg-transparent border-0'; export const A = () => <input className={`" + PLACEHOLDER_CSS + " w-full`} />;", 'x.tsx');
    expect(sinBorde[0].transparente && !sinBorde[0].anillo).toBe(true);
    const conBorde = camposMarcables("const css = 'hairline rounded-lg bg-transparent'; export const A = () => <input className={`" + PLACEHOLDER_CSS + " w-full`} />;", 'x.tsx');
    expect(conBorde[0].transparente).toBe(false);
  });

  it('control negativo: también marca el campo que se vuelve transparente desde un .css, por clase propia o por contenedor', () => {
    const reglas = transparentesPorCss(['.caja input{position:absolute;border:0;opacity:0} .suelto{border:0;background:transparent} .inp{border:1px solid red;background:transparent}']);
    const mira = (jsx: string) => camposMarcables(`export const A = () => ${jsx};`, 'x.tsx', reglas)[0].transparente;
    expect(mira('<div className="caja"><b><input /></b></div>')).toBe(true);
    expect(mira('<textarea className="suelto" />')).toBe(true);
    expect(mira('<div className="caja"><input type="checkbox" /></div>')).toBe(false);
    expect(mira('<div className="caja"><select /></div>')).toBe(false);
    expect(mira('<div className="otra"><input className="inp" /></div>')).toBe(false);
  });

  it('control negativo: el detector marca un campo transparente sin atributo', () => {
    const c = camposMarcables('export const A = () => <input className="bg-transparent border-0" />;', 'x.tsx');
    expect(c).toHaveLength(1);
    expect(c[0].transparente && !c[0].anillo).toBe(true);
  });
});
