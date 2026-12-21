/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio /admin */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// K3 · /admin pasa al sistema fino de controles: carga tokens.css y el marco lleva data-ui="v2" (los campos, chips, tooltips y
// cajones heredan alto 32, radio 8/12, borde 1 px y trazo 1.75). R8 (7-nov-2026): se unifica la fuente con el dashboard (Hanken, fonts.css) y el marco usa `.rv-*` de shell.css.
const leer = (f: string) => readFileSync(join(__dirname, f), 'utf8');

describe('/admin: skin fino (K3)', () => {
  it('el layout carga tokens.css antes que las hojas del kit y SÍ carga fonts.css (decisión de unificar la fuente, 7-nov-2026; reemplaza a D3)', () => {
    const l = leer('layout.tsx');
    expect(l).toContain("import '../ui-v2/tokens.css';");
    expect(l.indexOf('tokens.css')).toBeLessThan(l.indexOf('componentes.css'));
    expect(l).toContain("import '../ui-v2/fonts.css';");
    // El marco es el del prototipo (21-dic-2026): su hoja va al final y el marco viejo (shell.css del riel) ya no se carga.
    expect(l).toMatch(/import '\.\.\/ui-proto\/proto\.css';/);
    expect(l).not.toContain("import '../ui-v2/shell.css';");
  });
  it('las pantallas de /admin que usan piezas ui-v2 cuelgan de data-ui="v2" (envoltura legada) dentro del marco del prototipo', () => {
    const l = leer('layout.tsx');
    expect(l).toMatch(/<MarcoProto[\s\S]*<EnvolturaLegada rutasProto=\{\[\]\}>[\s\S]*<ProveedorMarcoAdmin>\{children\}<\/ProveedorMarcoAdmin>/);
    expect(l).not.toContain('glass-panel');
  });
  it('la pantalla activa se marca con aria-current en la barra, el riel y el dock (el marco del prototipo)', () => {
    const m = leer('../ui-proto/marco/marco.tsx');
    expect(m).toContain("aria-current");
    expect(m).not.toMatch(/style=\{\{/);
  });
  it('«Cerrar sesión» es un formulario con la server action, armado en el servidor', () => {
    expect(leer('layout.tsx')).toMatch(/<SalirMarco accion=\{cerrarSesion\} \/>/);
    expect(leer('../ui-proto/marco/salir.tsx')).toMatch(/<form action=\{accion\}>/);
  });
  it('tokens.css no cambia nada fuera de un marco data-ui="v2" (el fondo global solo con :has)', () => {
    const t = readFileSync(join(__dirname, '../ui-v2/tokens.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const sueltos = [...t.matchAll(/(?:^|\})\s*([^{}@]+)\{/g)].map((m) => m[1].trim()).filter((s) => s && !s.includes('data-ui="v2"'));
    expect(sueltos).toEqual([]);
  });
  it('/login no usa data-ui="v2" ni carga tokens.css', () => {
    const l = readFileSync(join(__dirname, '../login/page.tsx'), 'utf8') + readFileSync(join(__dirname, '../login/vista-login.tsx'), 'utf8');
    expect(l).not.toContain('data-ui="v2"');
    expect(l).not.toContain('tokens.css');
  });
});
