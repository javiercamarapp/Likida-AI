/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos fuente del propio repo */
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('next/navigation', () => ({ usePathname: () => '/admin/consumo', useSearchParams: () => new URLSearchParams() }));

import NavegacionMovilAdmin, { CabeceraMovilAdmin, MENU_ADMIN, destinosBarraAdmin } from './navegacion-movil-admin';
import { ProveedorRequiereAccion } from './cabecera-admin';
import { SECCIONES } from './rutas';
import { readFileSync } from 'node:fs';
import { PieAdmin } from './sidebar-nav';

// El admin bajo 768 px era un riel de 56 px con 25 iconos SIN etiqueta (revisión visual 10-nov). Ahora usa las piezas del dashboard.
describe('Navegación móvil de /admin: cabecera, barra inferior y hoja «Más» del dashboard con destinos del admin', () => {
  it('la cabecera trae logo, fecha y la campana de Notificaciones con el conteo real (lectura caída = sin dato, sin punto)', () => {
    const con = renderToStaticMarkup(<ProveedorRequiereAccion valor={{ pendientes: 3, hayUrgente: false }}><CabeceraMovilAdmin /></ProveedorRequiereAccion>);
    expect(con).toContain('class="rv-cab-movil"');
    expect(con).toContain('href="/admin/notificaciones"');
    expect(con).toContain('Notificaciones: 3 pendientes');
    expect(con).toContain('rv-campana__punto');
    const sin = renderToStaticMarkup(<ProveedorRequiereAccion valor={{ pendientes: null, hayUrgente: false }}><CabeceraMovilAdmin /></ProveedorRequiereAccion>);
    expect(sin).toContain('Notificaciones: sin dato');
    expect(sin).not.toContain('rv-campana__punto');
  });

  it('la barra inferior lleva 4 destinos CON etiqueta y «Más»; el activo se marca por la entrada de la ruta', () => {
    const html = renderToStaticMarkup(<NavegacionMovilAdmin nombre="Ana" avatarUrl={null} flotas={[]} />);
    expect(html).toContain('class="rv-nav-inf"');
    for (const e of ['Resumen', 'Bandeja', 'Agentes', 'Clientes', 'Más']) expect(html).toContain(`<span class="rv-nav-inf__txt">${e}</span>`);
    // /admin/consumo no es destino de la barra: el activo es «Más».
    expect(html).toMatch(/aria-haspopup="dialog"[^>]*data-activo/);
    expect(destinosBarraAdmin()).toHaveLength(4);
  });

  it('todos los destinos existen en el mapa de rutas y la hoja cubre las cinco secciones completas (más Bandeja, de primer nivel)', () => {
    const hrefs = new Set([...SECCIONES.flatMap((s) => s.items.map((i) => i.href)), '/admin', '/admin/tu-turno']);
    for (const d of destinosBarraAdmin()) expect(hrefs.has(d.href)).toBe(true);
    expect(MENU_ADMIN.grupos.map((g) => g.titulo)).toEqual(SECCIONES.map((s) => s.titulo));
    expect(MENU_ADMIN.grupos.flatMap((g) => g.items).length).toBe(SECCIONES.flatMap((s) => s.items).length);
  });

  it('la hoja «Más» pone Copiloto y Bandeja justo debajo de Resumen, fuera de los grupos', () => {
    expect(MENU_ADMIN.resumen.map((i) => i.nombre)).toEqual(['Resumen', 'Copiloto', 'Bandeja']);
    expect(MENU_ADMIN.grupos.flatMap((g) => g.items).map((i) => i.nombre)).not.toContain('Copiloto');
    expect(MENU_ADMIN.grupos.flatMap((g) => g.items).map((i) => i.nombre)).not.toContain('Bandeja');
    expect(destinosBarraAdmin().map((d) => d.href)).not.toContain('/admin/copiloto');
  });

  it('el CSS ya no deja el riel de 56 px bajo 768 px y el contenido deja aire inferior para la barra flotante (lo pone el shell compartido, no un override de /admin)', () => {
    const admin = readFileSync(new URL('./admin-shell.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const shell = readFileSync(new URL('../ui-v2/shell.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(admin).not.toMatch(/width:\s*56px/);
    expect(admin).not.toMatch(/\.rv-contenido/);
    expect(shell).toMatch(/max-width:\s*767\.98px\)\s*\{[^}]*padding-bottom:\s*calc\(64px/);
  });

  it('«Consumo de IA» aparece UNA sola vez en el menú del admin y el pie compartido no trae un atajo duplicado', () => {
    const entradas = SECCIONES.flatMap((s) => s.items).filter((i) => i.nombre === 'Consumo de IA');
    expect(entradas).toHaveLength(1);
    const pie = renderToStaticMarkup(<PieAdmin nombre="Ana" avatarUrl={null} flotas={[]} />);
    expect(pie).not.toContain('/admin/consumo');
    expect(pie).not.toContain('Consumo de IA');
  });
});
