/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio /admin */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// /admin se pinta solo con ui-proto (21-dic-2026): del sistema anterior queda el motor de overlays, sin sus tokens ni su atributo.
const leer = (f: string) => readFileSync(join(__dirname, f), 'utf8');

describe('/admin: solo el sistema del prototipo', () => {
  it('de ui-v2 el layout solo carga overlay.css (el motor), y proto.css va al final', () => {
    const css = [...leer('layout.tsx').matchAll(/^import '([^']+\.css)';/gm)].map((m) => m[1]);
    expect(css).toEqual(['../ui-v2/overlay.css', '../ui-proto/proto.css']);
  });
  it('ninguna pantalla cuelga de data-ui="v2" ni de la envoltura legada', () => {
    const l = leer('layout.tsx');
    expect(l).not.toMatch(/data-ui=|EnvolturaLegada|sk-legado|glass-panel/);
    expect(l).toMatch(/<MarcoProto[\s\S]*\{children\}/);
  });
  it('el layout monta los avisos flotantes: sin el proveedor, `useNotificar` no enseña nada', () => {
    expect(leer('layout.tsx')).toMatch(/<ProveedorNotificaciones>[\s\S]*<MarcoProto[\s\S]*<\/ProveedorNotificaciones>/);
  });
  it('la pantalla activa se marca con aria-current en la barra, el riel y el dock (el marco del prototipo)', () => {
    const m = leer('../ui-proto/marco/marco.tsx');
    expect(m).toContain("aria-current");
    expect(m).not.toMatch(/style=\{\{/);
  });
  it('«Cerrar sesión» es un formulario con la server action, armado en el servidor', () => {
    expect(leer('layout.tsx')).toMatch(/<SalirMarco accion=\{cerrarSesion\}[^>]*\/>/);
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
