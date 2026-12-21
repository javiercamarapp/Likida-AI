/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { menuAdminProto } from './marco/menu-admin';
import { SECCIONES } from './rutas';

// El marco de /admin y el del dashboard son EL MISMO componente (`ui-proto/marco/marco.tsx`, el del prototipo, 21-dic-2026) con el
// mismo CSS (`ui-proto/proto.css`); cada panel solo aporta sus datos (`menu-admin.ts` / `menu-dashboard.ts`).
const leer = (f: string) => readFileSync(join(__dirname, f), 'utf8');

describe('marco de /admin = marco del dashboard', () => {
  it('los dos layouts montan el marco del prototipo y cargan su CSS al final', () => {
    expect(leer('layout.tsx')).toMatch(/import MarcoProto from '\.\.\/ui-proto\/marco\/marco'/);
    expect(leer('../dashboard/marco/marco-dashboard.tsx')).toMatch(/import MarcoProto from '@\/app\/ui-proto\/marco\/marco'/);
    for (const f of ['admin/layout.tsx', 'dashboard/layout.tsx']) {
      const s = leer(`../${f}`);
      const imports = [...s.matchAll(/^import '([^']+\.css)';/gm)].map((m) => m[1]);
      expect(imports.at(-1), f).toMatch(/ui-proto\/proto\.css$/);
      // El marco viejo (riel de vidrio, capa de carga) ya no se carga.
      expect(s, f).not.toMatch(/marco-riel\.css|carga\.css|pie-sidebar\.css|shell\.css/);
    }
  });

  it('el menú sale de SECCIONES: cada entrada de cada sección aparece una sola vez en la barra', () => {
    const { grupos } = menuAdminProto();
    const hrefs = grupos.flatMap((g) => g.items.map((d) => d.href));
    for (const s of SECCIONES) for (const it of s.items) expect(hrefs, it.href).toContain(it.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(grupos.map((g) => g.titulo).join(' ')).not.toMatch(/Plataforma/);
  });

  it('el conteo de la Bandeja llega como insignia solo si es positivo (un null o un 0 no se pintan)', () => {
    const bandeja = (c: Record<string, number | null>) => menuAdminProto(c).grupos[0].items.find((d) => d.href === '/admin/tu-turno');
    expect(bandeja({ '/admin/tu-turno': 4 })?.contador).toBe(4);
    expect(bandeja({ '/admin/tu-turno': 0 })?.contador).toBeUndefined();
    expect(bandeja({ '/admin/tu-turno': null })?.contador).toBeUndefined();
  });
});
