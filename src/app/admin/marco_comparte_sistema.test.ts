/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// El marco de /admin y el del dashboard comparten el riel flotante oscuro, la barra en píldora y el CSS (`ui-v2/marco-riel.css`).
const leer = (f: string) => readFileSync(join(__dirname, f), 'utf8');

describe('marco de /admin = marco del dashboard (mismas clases del sistema)', () => {
  const admin = leer('sidebar-nav.tsx') + leer('cabecera-admin.tsx') + leer('chrome.tsx');
  const dash = leer('../dashboard/shell/riel-v2.tsx') + leer('../dashboard/shell/barra-superior.tsx') + leer('../dashboard/shell/chrome-v2.tsx');
  it.each(['rv-riel', 'rv-riel__marca', 'rv-riel__logo', 'rv-riel__pie', 'rv-cab-esc__centro', 'BarraGrupos', 'BotonBuscar', 'ALTO_LOGO_PX', 'filaRiel'])('ambos usan %s', (c) => {
    expect(admin).toContain(c);
    expect(dash).toContain(c);
  });
  it('los dos importan el CSS del marco y /admin no trae un ancho propio', () => {
    for (const f of ['admin/layout.tsx', 'dashboard/layout.tsx']) expect(leer(`../${f}`)).toContain("ui-v2/marco-riel.css");
    expect(admin).not.toMatch(/w-\[232px\]|w-\[72px\]|glass-panel/);
  });
  it('las secciones salen de SECCIONES (Ventas, Clientes, Dinero, Compañía de agentes, Sistema; sin «Plataforma»)', () => {
    const s = leer('cabecera-admin.tsx');
    expect(s).toContain('SECCIONES');
    expect(s).not.toMatch(/PLATAFORMA|Plataforma/);
  });
});
