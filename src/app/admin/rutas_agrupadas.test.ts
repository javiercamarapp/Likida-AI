/* eslint-disable security/detect-non-literal-fs-filename -- lee archivos del propio repo */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COPILOTO, BANDEJA, VENTAS, CLIENTES, DINERO, COMPANIA, SISTEMA, SECCIONES, RETIRADAS_DEL_MENU, FUERA_DEL_MENU, TODAS_LAS_RUTAS, entradaDeRuta, pestanaActiva, coincideBusqueda, planoBusqueda } from './rutas';
import { REDIRECCIONES_308 } from './guardas/redirecciones_308';
import { admin_sistema as admin_sistemaEs } from '@/lib/i18n/es/admin_sistema';

// El menú de /admin pasó de 43 a 16 entradas SIN perder pantallas y el 21-dic-2026 se reorganizó por TAREA (propuesta cerrada §3): Resumen, Copiloto y
// Bandeja sueltos y cinco secciones (Ventas, Clientes, Dinero, Compañía de agentes, Sistema). Cada página sigue siendo una ruta propia, entrada o pestaña.
const ENTRADAS = [COPILOTO, BANDEJA, ...VENTAS, ...CLIENTES, ...DINERO, ...COMPANIA, ...SISTEMA];
const paginaExiste = (href: string) => existsSync(join(__dirname, href.replace('/admin', '') || '', 'page.tsx')) || href === '/admin';

describe('menú de /admin agrupado en pestañas', () => {
  it('Copiloto es entrada de primer nivel (justo debajo de Resumen): NO está dentro de ninguna sección', () => {
    expect(COPILOTO.href).toBe('/admin/copiloto');
    expect(SECCIONES.flatMap((s) => s.items).map((i) => i.href)).not.toContain('/admin/copiloto');
    expect(COMPANIA.map((i) => i.nombre)).toEqual(['Agentes', 'Corridas', 'Calidad']);
    // Sigue en ⌘K, segundo tras Inicio, y es la entrada de su ruta.
    expect(TODAS_LAS_RUTAS.map((r) => r.href).slice(0, 2)).toEqual(['/admin', '/admin/copiloto']);
    expect(entradaDeRuta('/admin/copiloto')?.nombre).toBe('Copiloto');
  });

  it('tiene 19 entradas más el Resumen (20 pantallas de primer nivel; antes 43)', () => { expect(ENTRADAS).toHaveLength(19); });

  it('conserva lo que el dueño pidió que se quede: Copiloto, Cerebro de ventas y los paneles de cada agente', () => {
    const todas = TODAS_LAS_RUTAS.map((r) => r.href);
    for (const h of ['/admin/copiloto', '/admin/mapa-prospectos', '/admin/agente-ocr', '/admin/agente-cuadre', '/admin/agente-whatsapp', '/admin/model-ops', '/admin/evals', '/admin/qa', '/admin/agentes']) {
      expect(todas, h).toContain(h);
    }
  });

  it('cada ruta del menú y de las pestañas es una página que existe (sin enlaces muertos)', () => {
    const rotas = TODAS_LAS_RUTAS.filter((r) => !paginaExiste(r.href)).map((r) => r.href);
    expect(rotas).toEqual([]);
  });

  it('el árbol de la propuesta cerrada: cinco secciones por tarea y, por entrada, sus pestañas', () => {
    expect(SECCIONES.map((s) => s.titulo)).toEqual(['Ventas', 'Clientes', 'Dinero', 'Compañía de agentes', 'Sistema']);
    const mapa = Object.fromEntries(ENTRADAS.map((e) => [e.nombre, { href: e.href, pestanas: (e.pestanas ?? []).map((p) => p.nombre) }]));
    expect(mapa).toEqual({
      Copiloto: { href: '/admin/copiloto', pestanas: [] },
      Bandeja: { href: '/admin/tu-turno', pestanas: ['Tu turno', 'Aprobaciones'] },
      'Cerebro de ventas': { href: '/admin/mapa-prospectos', pestanas: [] },
      Vendedores: { href: '/admin/vendedores', pestanas: [] },
      Comisiones: { href: '/admin/back-office/comisiones', pestanas: [] },
      Flotas: { href: '/admin/flotas', pestanas: [] },
      'Soporte y escalaciones': { href: '/admin/soporte', pestanas: ['Soporte', 'Escalaciones'] },
      Equipo: { href: '/admin/equipo', pestanas: ['Personas', 'Nuevo acceso'] },
      Facturación: { href: '/admin/cobranza', pestanas: ['Cobranza', 'Planes y cobro', 'Facturas'] },
      Contabilidad: { href: '/admin/back-office/contabilidad', pestanas: [] },
      Gastos: { href: '/admin/back-office/gastos', pestanas: ['Gastos', 'Contratistas'] },
      Contratos: { href: '/admin/back-office/contratos', pestanas: [] },
      Reportes: { href: '/admin/back-office', pestanas: ['Tablero', 'Cierre mensual', 'Adquisición', 'Estudio'] },
      Agentes: { href: '/admin/agentes', pestanas: ['Panel', 'OCR', 'Cuadre', 'WhatsApp', 'Conversaciones', 'Modelos'] },
      Corridas: { href: '/admin/corridas', pestanas: [] },
      Calidad: { href: '/admin/evals', pestanas: ['Exámenes', 'Pruebas reales', 'Resumen'] },
      'Consumo de IA': { href: '/admin/consumo', pestanas: ['Consumo', 'Techos'] },
      Salud: { href: '/admin/salud-sistema', pestanas: ['Estado', 'Relojes', 'Observabilidad', 'Capacidad', 'Integraciones'] },
      'Seguridad y datos': { href: '/admin/compliance', pestanas: ['Compliance y datos', 'Trust & Safety', 'Clientes MCP', 'Bitácora'] },
    });
  });

  it('lo retirado del producto (Desarrollo, Código y la infraestructura de WhatsApp) no está en el menú ni en ⌘K', () => {
    const hrefs = new Set(TODAS_LAS_RUTAS.map((r) => r.href));
    const enMenu = new Set(ENTRADAS.flatMap((e) => [e.href, ...(e.pestanas ?? []).map((p) => p.href)]));
    expect([...RETIRADAS_DEL_MENU]).toEqual(['/admin/dev', '/admin/actividad-codigo', '/admin/whatsapp-infra']);
    for (const h of RETIRADAS_DEL_MENU) {
      expect(hrefs.has(h), h).toBe(false);
      expect(enMenu.has(h), h).toBe(false);
    }
  });

  it('las secciones viejas (Agentes, Negocio, Control, Back-office, Plataforma) ya no existen', () => {
    for (const vieja of ['Agentes', 'Negocio', 'Control', 'Back-office', 'Plataforma']) expect(SECCIONES.some((s) => s.titulo === vieja), vieja).toBe(false);
    expect(SISTEMA.map((i) => i.nombre)).toEqual(['Consumo de IA', 'Salud', 'Seguridad y datos']);
  });

  it('ninguna entrada pasa de 6 pestañas (criterio de diseño del plan, 3.3 regla 1)', () => {
    for (const it of ENTRADAS) expect((it.pestanas ?? []).length, it.nombre).toBeLessThanOrEqual(6);
  });

  it('el href de cada entrada con pestañas es el de su primera pestaña (la entrada abre lo primero que se ve)', () => {
    for (const it of ENTRADAS.filter((e) => e.pestanas)) expect(it.href, it.nombre).toBe(it.pestanas![0].href);
  });

  it('Corridas es entrada de la Compañía de agentes: /admin/corridas/<id> cuelga de ella', () => {
    expect(entradaDeRuta('/admin/corridas/abc-123')?.nombre).toBe('Corridas');
  });

  it('Equipo agrupa Personas y Nuevo acceso; Bandeja y Cerebro de ventas abren en su primera pestaña', () => {
    expect(entradaDeRuta('/admin/usuarios/nuevo')?.nombre).toBe('Equipo');
    expect(entradaDeRuta('/admin/tu-turno')?.nombre).toBe('Bandeja');
    expect(entradaDeRuta('/admin/escalaciones')?.nombre).toBe('Soporte y escalaciones');
    expect(entradaDeRuta('/admin/mapa-prospectos/xyz')?.nombre).toBe('Cerebro de ventas');
  });

  it('el Back-office se reparte por tarea: Reportes (Tablero y Cierre), Contabilidad, Gastos (con Contratistas), Contratos y Comisiones (Ventas)', () => {
    expect(entradaDeRuta('/admin/back-office/cierre')?.nombre).toBe('Reportes');
    expect(pestanaActiva(entradaDeRuta('/admin/back-office/cierre')!, '/admin/back-office/cierre')?.nombre).toBe('Cierre mensual');
    expect(pestanaActiva(entradaDeRuta('/admin/back-office')!, '/admin/back-office')?.nombre).toBe('Tablero');
    // /admin/back-office/entidad no es pestaña: cuelga de Reportes por prefijo y la barra marca «Tablero».
    expect(entradaDeRuta('/admin/back-office/entidad')?.nombre).toBe('Reportes');
    expect(entradaDeRuta('/admin/back-office/contabilidad')?.nombre).toBe('Contabilidad');
    expect(entradaDeRuta('/admin/back-office/contratistas')?.nombre).toBe('Gastos');
    expect(entradaDeRuta('/admin/back-office/contratos')?.nombre).toBe('Contratos');
    expect(entradaDeRuta('/admin/back-office/comisiones')?.nombre).toBe('Comisiones');
    expect(DINERO.map((i) => i.nombre)).toEqual(['Facturación', 'Contabilidad', 'Gastos', 'Contratos', 'Reportes']);
  });

  it('⌘K lista las tres pantallas fuera del menú y ningún stub 308', () => {
    const hrefs = TODAS_LAS_RUTAS.map((r) => r.href);
    for (const f of FUERA_DEL_MENU) expect(hrefs).toContain(f.href);
    expect(FUERA_DEL_MENU.map((f) => f.href).sort()).toEqual(['/admin/elegir-flota', '/admin/mi-perfil', '/admin/notificaciones']);
    for (const vieja of Object.keys(REDIRECCIONES_308)) expect(hrefs).not.toContain(vieja);
  });

  it('⌘K: cada pestaña se encuentra como «Entrada · Pestaña» y las llaves de la lista son únicas', () => {
    const nombres = TODAS_LAS_RUTAS.map((r) => r.nombre);
    for (const n of ['Agentes · OCR', 'Equipo · Nuevo acceso', 'Facturación · Planes y cobro', 'Facturación · Facturas', 'Consumo de IA · Techos', 'Reportes · Cierre mensual', 'Soporte y escalaciones · Escalaciones']) expect(nombres).toContain(n);
    const hrefs = TODAS_LAS_RUTAS.map((r) => r.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  const busca = (q: string) => TODAS_LAS_RUTAS.filter((r) => coincideBusqueda(r.nombre, r.alias, planoBusqueda(q))).map((r) => r.href);
  it('⌘K: los alias del plan encuentran su pantalla («kill switch», «apagar», ARCO, techo, invitar, traza)', () => {
    expect(busca('kill switch')).toContain('/admin/agentes');
    expect(busca('apagar')).toContain('/admin/agentes');
    expect(busca('ARCO')).toContain('/admin/compliance');
    expect(busca('techo')).toContain('/admin/techo-ia');
    expect(busca('invitar')).toContain('/admin/usuarios/nuevo');
    expect(busca('traza')).toContain('/admin/corridas');
  });
  it('⌘K: los alias del Back-office encuentran su pantalla («cierre de mes», DIOT, clawback, vencimientos, nómina)', () => {
    expect(busca('cierre de mes')).toContain('/admin/back-office/cierre');
    expect(busca('diot')).toContain('/admin/back-office/contabilidad');
    expect(busca('clawback')).toContain('/admin/back-office/comisiones');
    expect(busca('vencimientos')).toContain('/admin/back-office/contratos');
    expect(busca('nomina')).toContain('/admin/back-office/contratistas');
    expect(busca('back office')).toContain('/admin/back-office');
    expect(busca('mapa de prospectos')).toContain('/admin/mapa-prospectos');
  });
  it('⌘K: la primera pestaña se encuentra por su nombre aunque comparta dirección con su entrada, y no importan los acentos', () => {
    expect(busca('tu turno')).toContain('/admin/tu-turno');
    expect(busca('cerebro')).toContain('/admin/mapa-prospectos');
    expect(busca('examenes')).toContain('/admin/evals');
    expect(busca('bitacora')).toEqual(['/admin/bitacora']); // la pestaña Bitácora existe desde la Fase 7.
  });

  it('ninguna ruta aparece en dos entradas distintas', () => {
    const vistas = new Map<string, string>();
    for (const it of ENTRADAS) {
      for (const h of new Set([it.href, ...(it.pestanas ?? []).map((p) => p.href)])) {
        expect(vistas.get(h), `${h} repetida`).toBeUndefined();
        vistas.set(h, it.nombre);
      }
    }
  });

  it('una ruta pertenece a su grupo aunque sea una pestaña o lleve parámetro', () => {
    expect(entradaDeRuta('/admin/agente-ocr')?.nombre).toBe('Agentes');
    expect(entradaDeRuta('/admin/qa/abc-123')?.nombre).toBe('Calidad');
    expect(entradaDeRuta('/admin/flotas/xyz')?.nombre).toBe('Flotas');
    expect(entradaDeRuta('/admin/mapa-prospectos')?.nombre).toBe('Cerebro de ventas');
    expect(entradaDeRuta('/admin')).toBeNull();
    // Las pantallas fuera del menú dan nombre a la cabecera (la miga ya no sale vacía en Avisos), pero no tienen pestañas ni sección.
    expect(entradaDeRuta('/admin/mi-perfil')?.nombre).toBe('Mi perfil');
    expect(entradaDeRuta('/admin/notificaciones')?.nombre).toBe('Avisos');
    expect(entradaDeRuta('/admin/notificaciones')?.pestanas).toBeUndefined();
  });

  it('la pestaña activa es la de href más largo que coincide', () => {
    const calidad = entradaDeRuta('/admin/qa/abc')!;
    expect(pestanaActiva(calidad, '/admin/qa/abc')?.nombre).toBe('Pruebas reales');
    expect(pestanaActiva(calidad, '/admin/evals')?.nombre).toBe('Exámenes');
  });

  it('cada pestaña tiene nombre corto y no se repite dentro de su grupo', () => {
    for (const it of ENTRADAS) {
      const nombres = (it.pestanas ?? []).map((p) => p.nombre);
      expect(new Set(nombres).size).toBe(nombres.length);
      for (const n of nombres) expect(n.length).toBeLessThanOrEqual(18);
    }
  });
});

// Auditoría 11-nov, D17: pestaña, sidebar, miga y h1 dicen lo mismo (en Rovaq siempre coinciden). Se lee el código de cada pantalla.
describe('nombres unificados (pestaña del navegador = menú = h1)', () => {
  const fuente = (r: string) => readFileSync(join(__dirname, r, 'page.tsx'), 'utf8');
  it('Compliance, Cobranza, Cerebro de ventas y Dev usan el nombre de su entrada del menú', () => {
    // Los títulos salen del diccionario (admin_sistema): la clave dice «Seguridad y datos» en es y se comprueba abajo.
    expect(fuente('compliance')).toContain("titulo={t('compliance.seguridad_y_datos')}");
    expect(fuente('compliance')).toContain("title: t('compliance.seguridad_y_datos')");
    expect(admin_sistemaEs['compliance.seguridad_y_datos']).toBe('Seguridad y datos');
    expect(fuente('cobranza')).toContain("title: t('cobranza.facturacion')");
    expect(fuente('mapa-prospectos')).toContain("title: t('mapa_prospectos.cerebro_de_ventas')");
    expect(admin_sistemaEs['mapa_prospectos.cerebro_de_ventas']).toBe('Cerebro de ventas');
    expect(fuente('dev')).toContain("titulo={t('dev.desarrollo')}");
    expect(admin_sistemaEs['dev.desarrollo']).toBe('Desarrollo');
  });
  it('Avisos: el menú, la miga y la pantalla se llaman igual y la pantalla lleva rótulo de área', () => {
    expect(FUERA_DEL_MENU.find((f) => f.href === '/admin/notificaciones')?.nombre).toBe('Avisos');
    expect(fuente('notificaciones')).toContain('area="Sistema"');
  });
  it('ningún título lleva «&» (se leía «&amp;» en la pestaña)', () => {
    const dic = readFileSync(join(__dirname, '../../lib/i18n/es/admin_agentes.ts'), 'utf8');
    expect(dic).toMatch(/'calidad_evals\.calidad_evals': 'Calidad'/);
  });
});
