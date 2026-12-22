/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COPILOTO, BANDEJA, HREF_MAPA, NEGOCIO, VENTAS, FINANZAS, SISTEMA, SECCIONES, FUERA_DEL_MENU, OCULTAS_ADMIN, RETIRADAS_ADMIN, TODAS_LAS_RUTAS, entradaDeRuta, pestanaActiva, coincideBusqueda, planoBusqueda } from './rutas';
import { REDIRECCIONES_308 } from './guardas/redirecciones_308';

// El menú del back-office es el del prototipo (21-dic-2026): cuatro grupos y doce pantallas; lo demás son pestañas de esas doce, o está en la
// campana y el menú de la cuenta, o se retiró (lista cerrada `RETIRADAS_ADMIN`, que redirige).
const ENTRADAS = [...NEGOCIO, ...VENTAS, ...FINANZAS, ...SISTEMA];
const limpia = (h: string) => h.split('?')[0];
const paginaExiste = (href: string) => existsSync(join(__dirname, limpia(href).replace('/admin', '') || '', 'page.tsx'));

describe('menú de /admin: cuatro grupos y doce pantallas', () => {
  it('el árbol del prototipo, con sus pestañas', () => {
    expect(SECCIONES.map((s) => s.titulo)).toEqual(['Negocio', 'Ventas', 'Finanzas', 'Sistema']);
    const mapa = Object.fromEntries(ENTRADAS.map((e) => [e.nombre, { href: e.href, pestanas: (e.pestanas ?? []).map((p) => p.nombre) }]));
    expect(mapa).toEqual({
      Flotas: { href: '/admin/flotas', pestanas: [] },
      Aprobaciones: { href: '/admin/aprobaciones', pestanas: ['Aprobaciones', 'Escalaciones', 'Soporte'] },
      Facturas: { href: '/admin/facturas', pestanas: ['Facturas', 'Cobranza', 'Planes y cobro'] },
      'Mapa de prospectos': { href: HREF_MAPA, pestanas: [] },
      'Cerebro de ventas': { href: '/admin/mapa-prospectos', pestanas: [] },
      Vendedores: { href: '/admin/vendedores', pestanas: [] },
      Comisiones: { href: '/admin/back-office/comisiones', pestanas: [] },
      Contabilidad: { href: '/admin/back-office/contabilidad', pestanas: ['Contabilidad', 'Datos fiscales'] },
      Gastos: { href: '/admin/back-office/gastos', pestanas: ['Gastos', 'Contratistas'] },
      Reportes: { href: '/admin/back-office', pestanas: ['Cierre mensual', 'Actualización a inversionistas', 'Adquisición de clientes'] },
      'Costo de IA': { href: '/admin/consumo', pestanas: [] },
      Salud: { href: '/admin/salud-sistema', pestanas: ['Estado', 'Relojes', 'Agentes', 'Corridas', 'Conexiones', 'Privacidad', 'Bitácora'] },
    });
    expect(BANDEJA.nombre).toBe('Aprobaciones');
  });

  it('Pregúntale está fuera de los grupos y sigue en ⌘K', () => {
    expect(SECCIONES.flatMap((s) => s.items).map((i) => i.href)).not.toContain(COPILOTO.href);
    expect(TODAS_LAS_RUTAS.map((r) => r.href)).toContain('/admin/copiloto');
    expect(entradaDeRuta('/admin/copiloto')?.nombre).toBe('Pregúntale');
  });

  it('conserva lo que el dueño pidió que se quede: Pregúntale, Cerebro de ventas, el mapa, los agentes y el costo de IA', () => {
    const todas = TODAS_LAS_RUTAS.map((r) => r.href);
    for (const h of ['/admin/copiloto', '/admin/mapa-prospectos', HREF_MAPA, '/admin/agentes', '/admin/consumo']) expect(todas, h).toContain(h);
  });

  it('cada ruta del menú y de las pestañas es una página que existe (sin enlaces muertos)', () => {
    expect(TODAS_LAS_RUTAS.filter((r) => !paginaExiste(r.href)).map((r) => r.href)).toEqual([]);
  });

  it('ni el menú ni ⌘K ofrecen una pantalla retirada ni un stub 308', () => {
    const hrefs = TODAS_LAS_RUTAS.map((r) => r.href);
    for (const h of [...RETIRADAS_ADMIN, ...OCULTAS_ADMIN, ...Object.keys(REDIRECCIONES_308)]) expect(hrefs, h).not.toContain(h);
    for (const h of ['/admin/dev', '/admin/actividad-codigo', '/admin/whatsapp-infra']) expect(paginaExiste(h), h).toBe(false);
  });

  it('el href de cada entrada con pestañas es el de su primera pestaña (Reportes abre la segunda: el orden lo fijó el diseño)', () => {
    for (const it of ENTRADAS.filter((e) => e.pestanas)) expect(it.href, it.nombre).toBe(it.pestanas![it.nombre === 'Reportes' ? 1 : 0].href);
  });

  it('ninguna ruta aparece en dos entradas distintas', () => {
    const vistas = new Map<string, string>();
    for (const it of ENTRADAS) for (const h of new Set([it.href, ...(it.pestanas ?? []).map((p) => p.href)])) {
      expect(vistas.get(h), `${h} repetida`).toBeUndefined();
      vistas.set(h, it.nombre);
    }
  });

  it('cada pestaña tiene nombre corto y no se repite dentro de su grupo', () => {
    for (const it of ENTRADAS) {
      const nombres = (it.pestanas ?? []).map((p) => p.nombre);
      expect(new Set(nombres).size).toBe(nombres.length);
      for (const n of nombres) expect(n.length).toBeLessThanOrEqual(30);
    }
  });

  it('una ruta pertenece a su entrada aunque sea una pestaña o una ficha', () => {
    const casos: Array<[string, string]> = [
      ['/admin/flotas/xyz', 'Flotas'], ['/admin/escalaciones', 'Aprobaciones'], ['/admin/soporte', 'Aprobaciones'],
      ['/admin/cobranza', 'Facturas'], ['/admin/costos-facturacion', 'Facturas'], ['/admin/mapa-prospectos', 'Cerebro de ventas'], ['/admin/mapa-prospectos/xyz', 'Cerebro de ventas'],
      ['/admin/back-office/entidad', 'Contabilidad'], ['/admin/back-office/contratistas', 'Gastos'], ['/admin/back-office/cierre', 'Reportes'], ['/admin/back-office', 'Reportes'],
      ['/admin/back-office/comisiones', 'Comisiones'], ['/admin/corridas/abc-123', 'Salud'], ['/admin/compliance', 'Salud'],
    ];
    for (const [ruta, nombre] of casos) expect(entradaDeRuta(ruta)?.nombre, ruta).toBe(nombre);
    expect(entradaDeRuta('/admin/mi-perfil')?.nombre).toBe('Mi perfil');
    expect(entradaDeRuta('/admin/notificaciones')?.nombre).toBe('Avisos');
    expect(entradaDeRuta('/admin/notificaciones')?.pestanas).toBeUndefined();
  });

  it('la pestaña activa es la de href más largo que coincide', () => {
    const reportes = entradaDeRuta('/admin/back-office/cierre')!;
    expect(pestanaActiva(reportes, '/admin/back-office/cierre')?.nombre).toBe('Cierre mensual');
    expect(pestanaActiva(reportes, '/admin/back-office')?.nombre).toBe('Actualización a inversionistas');
  });
});

describe('⌘K de /admin', () => {
  const busca = (q: string) => TODAS_LAS_RUTAS.filter((r) => coincideBusqueda(r.nombre, r.alias, planoBusqueda(q))).map((r) => r.href);

  it('cada pestaña se encuentra como «Entrada · Pestaña» y las llaves de la lista son únicas', () => {
    const nombres = TODAS_LAS_RUTAS.map((r) => r.nombre);
    for (const n of ['Facturas · Planes y cobro', 'Contabilidad · Datos fiscales', 'Reportes · Cierre mensual', 'Aprobaciones · Escalaciones', 'Salud · Relojes']) expect(nombres).toContain(n);
    const hrefs = TODAS_LAS_RUTAS.map((r) => r.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    for (const f of FUERA_DEL_MENU) expect(hrefs).toContain(f.href);
  });

  it.each([
    ['kill switch', '/admin/agentes'], ['apagar', '/admin/agentes'], ['ARCO', '/admin/compliance'], ['techo', '/admin/consumo'], ['invitar', '/admin/equipo'],
    ['traza', '/admin/corridas'], ['cierre de mes', '/admin/back-office/cierre'], ['diot', '/admin/back-office/contabilidad'], ['clawback', '/admin/back-office/comisiones'],
    ['nomina', '/admin/back-office/contratistas'], ['back office', '/admin/back-office'], ['mapa de prospectos', HREF_MAPA], ['inversionistas', '/admin/back-office'],
    ['cerebro', '/admin/mapa-prospectos'], ['bitacora', '/admin/bitacora'], ['copiloto', '/admin/copiloto'], ['ver como', '/admin/flotas'],
  ])('«%s» encuentra %s', (q, href) => { expect(busca(q)).toContain(href); });
});

describe('nombres', () => {
  it('ningún nombre de menú lleva «&» (se leía «&amp;» en la pestaña)', () => {
    const dic = readFileSync(join(__dirname, '../../lib/i18n/es/shell.ts'), 'utf8');
    for (const [, valor] of dic.matchAll(/'nav\.n\.[^']+': '([^']*)'/g)) expect(valor, valor).not.toContain('&');
  });
});
