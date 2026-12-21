import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { RETIRADAS_DEL_CLIENTE } from '@/lib/auth/retiradas_cliente';
import { puedeVerRuta, rutasConocidas, RUTAS_NOMINA, type PerfilTenant } from '@/lib/auth/visibilidad';
import { ENTRADAS_DASHBOARD, FUERA_DEL_MENU_CLIENTE } from '../rutas';
import { menuPorPerfil, hrefsDelMenu, hrefsConPestanas, hrefActivo, pestanaActual, rutasDePestana } from './menu-por-perfil';
import { paletaDelDashboard, filtrarPaleta } from './paleta-datos';

// ═══════════════════════════════════════════════════════════════════════════
// LA NAVEGACIÓN DEL DASHBOARD POR ROL × PERFIL (Fase 8, P-DAS-NAV).
//
// Contrato: para cada rol y cada perfil (`cinco_agentes` incluido) el `href` de cada entrada es una pestaña que ESE rol abre
// bajo ESE perfil, ninguna pestaña ofrecida rebota (`puedeVerRuta`), el menú no esconde una pantalla que el rol sí abre, y ⌘K
// ofrece exactamente lo que el menú alcanza. Datos: solo roles y rutas del producto (ningún dato de cliente).
// ═══════════════════════════════════════════════════════════════════════════

const ROLES = ['superadmin', 'flota_admin', 'encargado', 'contador', 'nomina', 'vendedor', 'rol_futuro'] as const;
const PERFILES: ReadonlyArray<PerfilTenant | null> = [null, 'cinco_agentes'];
const APP = join(process.cwd(), 'src', 'app');
/** Retiradas del menú y de ⌘K del cliente (propuesta cerrada del 21-dic-2026, §4): su ruta sigue viva para quien ya la usa por URL. */
const RETIRADAS = new Set([...RETIRADAS_DEL_CLIENTE, ...FUERA_DEL_MENU_CLIENTE]);

describe('el catálogo de entradas', () => {
  it('son 15 (menú del prototipo, 21-dic-2026), con clave única y al menos una pestaña', () => {
    expect(ENTRADAS_DASHBOARD).toHaveLength(15);
    expect(new Set(ENTRADAS_DASHBOARD.map((e) => e.clave)).size).toBe(15);
    for (const e of ENTRADAS_DASHBOARD) expect(e.pestanas.length, e.clave).toBeGreaterThan(0);
    const cuenta = (g: string) => ENTRADAS_DASHBOARD.filter((e) => e.grupo === g).length;
    expect(['inicio', 'operacion', 'agentes', 'cuenta', 'pie'].map(cuenta)).toEqual([2, 5, 3, 2, 3]);
  });

  it('máximo 6 pestañas por entrada (criterio de diseño: la fila cabe y desplaza a 360 px)', () => {
    for (const e of ENTRADAS_DASHBOARD) expect(e.pestanas.length, e.clave).toBeLessThanOrEqual(6);
  });

  it('el href de la entrada es su primera pestaña y ninguna ruta aparece en dos entradas', () => {
    const vistos = new Map<string, string>();
    for (const e of ENTRADAS_DASHBOARD) {
      expect(e.href, e.clave).toBe(e.pestanas[0].href);
      // Cuenta también las pantallas que cuelgan de una pestaña (`incluye`): una ruta tiene UNA sola casa en el menú.
      for (const h of e.pestanas.flatMap(rutasDePestana)) {
        expect(vistos.get(h), `${h} repetida en ${e.clave} y ${vistos.get(h)}`).toBeUndefined();
        vistos.set(h, e.clave);
      }
    }
  });

  it('toda pestaña es una pantalla real (page.tsx) y está clasificada por área (si no, puedeVerRuta la niega a todos)', () => {
    const conocidas = new Set(rutasConocidas());
    for (const e of ENTRADAS_DASHBOARD) {
      for (const h of e.pestanas.flatMap(rutasDePestana)) {
        const archivo = join(APP, ...h.split('/').filter(Boolean), 'page.tsx');
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- la ruta sale del catálogo de rutas del propio repo (sin entrada de usuario).
        expect(existsSync(archivo), `${h} → ${archivo}`).toBe(true);
        expect(conocidas.has(h), `${h} sin área en visibilidad.ts`).toBe(true);
      }
    }
  });

  it('los nombres de pestaña son cortos (≤ 24 caracteres: caben en la fila a 360 px)', () => {
    for (const e of ENTRADAS_DASHBOARD) for (const t of e.pestanas) expect(t.nombre.length, `${e.clave}/${t.nombre}`).toBeLessThanOrEqual(24);
  });
});

describe.each(ROLES)('rol %s', (rol) => {
  describe.each(PERFILES)('perfil %s', (perfil) => {
    const menu = menuPorPerfil(rol, perfil);
    const entradas = [...menu.resumen, ...menu.grupos.flatMap((g) => g.items), ...menu.pie];

    it('el href de cada entrada es una de sus pestañas visibles y esa pestaña la abre el rol (no rebota)', () => {
      for (const it2 of entradas) {
        const tabs = (it2.pestanas ?? []).map((p) => p.href);
        expect(tabs, it2.nombre).toContain(it2.href);
        expect(puedeVerRuta(rol, it2.href, perfil), `${rol}/${perfil} → ${it2.href}`).toBe(true);
      }
    });

    it('ninguna pestaña ofrecida rebota, y el href de entrada es la PRIMERA visible del catálogo', () => {
      for (const it2 of entradas) {
        for (const p of it2.pestanas ?? []) expect(puedeVerRuta(rol, p.href, perfil), `${rol}/${perfil} → ${p.href}`).toBe(true);
      }
      const hrefs = hrefsDelMenu(menu);
      for (const e of ENTRADAS_DASHBOARD) {
        const primera = e.pestanas.find((t) => (!t.soloConPerfil || perfil) && puedeVerRuta(rol, t.href, perfil));
        if (primera && hrefs.includes(primera.href)) expect(hrefs.filter((h) => h === primera.href)).toHaveLength(1);
      }
    });

    it('sin repetidos: ni entradas ni pestañas', () => {
      expect(new Set(hrefsDelMenu(menu)).size).toBe(hrefsDelMenu(menu).length);
      const todas = entradas.flatMap((i) => (i.pestanas ?? []).map((p) => p.href));
      expect(new Set(todas).size).toBe(todas.length);
    });

    it('el menú no esconde ninguna pantalla que el rol abre (salvo las redirecciones, las retiradas y el asistente de otro perfil)', () => {
      const alcanzables = new Set(hrefsConPestanas(menu));
      // `puesta-en-marcha` (Pasos) es el asistente de las flotas CON perfil; sin perfil la flota usa el Checklist (arranque).
      // `/dashboard/mapa` solo redirige a Viajes en vivo desde la Fase 4c (se fusionó con En vivo): ⌘K lo encuentra por alias.
      const exentas = new Set(['/dashboard/integraciones', '/dashboard/mapa', ...(perfil ? [] : ['/dashboard/puesta-en-marcha'])]);
      // Una pantalla que cuelga de la ruta de una pestaña (`/vigia/sin-atender` bajo `/vigia`) se alcanza desde esa pestaña. Las retiradas A
      // PROPÓSITO del menú del cliente (propuesta cerrada §4) siguen vivas por URL pero ya no se ofrecen; la lista es cerrada y se nombra aquí.
      const cuelga = (h: string) => [...alcanzables].some((a) => a !== '/dashboard' && h.startsWith(`${a}/`));
      const escondidas = rutasConocidas().filter((h) => puedeVerRuta(rol, h, perfil) && !alcanzables.has(h) && !exentas.has(h) && !RETIRADAS.has(h) && !cuelga(h));
      expect(escondidas, `${rol}/${perfil}`).toEqual([]);
    });

    it('⌘K ofrece lo que el menú alcanza y nada que el rol no abra', () => {
      const palette = paletaDelDashboard(rol, perfil);
      const enPaleta = new Set(palette.map((d) => d.href));
      for (const h of hrefsConPestanas(menu)) expect(enPaleta.has(h), `${rol}/${perfil} ⌘K sin ${h}`).toBe(true);
      for (const d of palette) expect(puedeVerRuta(rol, d.href, perfil), `${rol}/${perfil} ⌘K ofrece ${d.href}`).toBe(true);
      expect(new Set(palette.map((d) => d.href)).size).toBe(palette.length);
    });

    it('cada pestaña del menú marca activa a su entrada (la entrada se enciende en todas sus pestañas)', () => {
      for (const it2 of entradas) {
        for (const p of it2.pestanas ?? []) expect(hrefActivo(p.href, menu), `${rol}/${perfil} ${p.href}`).toBe(it2.href);
      }
    });

    it('una pantalla que cuelga de una pestaña (`incluye`) enciende su entrada y ESA pestaña, no la primera', () => {
      for (const it2 of entradas) for (const p of it2.pestanas ?? []) for (const s of p.incluye ?? []) {
        expect(hrefActivo(s.href, menu), `${rol}/${perfil} ${s.href}`).toBe(it2.href);
        expect(pestanaActual(s.href, it2.pestanas ?? [])?.href, `${rol}/${perfil} ${s.href}`).toBe(p.href);
        expect(puedeVerRuta(rol, s.href, perfil), `${rol}/${perfil} ofrece ${s.href}`).toBe(true);
      }
    });
  });
});

describe('contenido por rol y perfil', () => {
  it('nómina: SOLO sus tres rutas, con o sin perfil (lista cerrada)', () => {
    for (const perfil of PERFILES) {
      expect(hrefsConPestanas(menuPorPerfil('nomina', perfil)).sort()).toEqual([...RUTAS_NOMINA].sort());
      expect(paletaDelDashboard('nomina', perfil).map((d) => d.href).sort()).toEqual([...RUTAS_NOMINA].sort());
    }
  });

  it('el vendedor y un rol desconocido no ven ninguna pantalla del dashboard (fail closed)', () => {
    for (const rol of ['vendedor', 'rol_futuro']) for (const perfil of PERFILES) {
      const menu = menuPorPerfil(rol, perfil);
      expect(hrefsDelMenu(menu)).toEqual([]);
      expect(paletaDelDashboard(rol, perfil)).toEqual([]);
    }
  });

  it('el jefe de tráfico no ve dinero ni administración: ni Sin viaje, ni Rentabilidad, ni Usuarios, ni Llaves, ni Facturación', () => {
    for (const perfil of PERFILES) {
      const h = new Set(hrefsConPestanas(menuPorPerfil('encargado', perfil)));
      for (const prohibida of ['/dashboard/huerfanos', '/dashboard/rentabilidad', '/dashboard/facturacion', '/dashboard/usuarios', '/dashboard/llaves-api',
        '/dashboard/sesiones-mcp', '/dashboard/conversaciones', '/dashboard/timbrado', '/dashboard/legal', '/dashboard/politicas', '/dashboard/configuracion']) {
        expect(h.has(prohibida), prohibida).toBe(false);
      }
    }
  });

  it('el contador no ve operación ni administración, y su Carta Porte es el Timbrado', () => {
    const menu = menuPorPerfil('contador', null);
    const h = new Set(hrefsConPestanas(menu));
    for (const prohibida of ['/dashboard/despacho', '/dashboard/viajes', '/dashboard/operadores', '/dashboard/usuarios', '/dashboard/llaves-api', '/dashboard/arco']) expect(h.has(prohibida), prohibida).toBe(false);
    expect(h.has('/dashboard/huerfanos')).toBe(true);
    expect(menu.grupos.flatMap((g) => g.items).find((i) => i.nombre === 'Carta Porte')?.href).toBe('/dashboard/timbrado');
    expect(menu.resumen[0]).toMatchObject({ href: '/dashboard', nombre: 'Resumen' });
  });

  it('ARCO (plazo legal de 20 días hábiles) lo abre el jefe de tráfico, no solo el dueño', () => {
    for (const rol of ['flota_admin', 'encargado']) expect(hrefsConPestanas(menuPorPerfil(rol, null)), rol).toContain('/dashboard/arco');
  });
});

describe('las fichas de agente', () => {
  const entradaDe = (rol: string, perfil: PerfilTenant | null, nombre: string) => menuPorPerfil(rol, perfil).grupos.flatMap((g) => g.items).find((i) => i.nombre === nombre);

  it('Servicio al cliente: «Programa» cuelga de Avisos; la importación y Sin atender no se ofrecen', () => {
    for (const perfil of PERFILES) {
      const vigia = entradaDe('flota_admin', perfil, 'Servicio al cliente');
      expect(vigia?.pestanas?.map((p) => p.nombre)).toEqual(['Panel', 'Bandeja', 'Avisos', 'Histórico']);
      expect(pestanaActual('/dashboard/agentes/vigia/programa', vigia?.pestanas ?? [])?.nombre).toBe('Avisos');
      const paleta = paletaDelDashboard('flota_admin', perfil).map((d) => d.href);
      for (const h of ['/dashboard/agentes/vigia/importacion', '/dashboard/agentes/vigia/sin-atender']) expect(paleta, h).not.toContain(h);
    }
  });

  it('Apoyo a conductores: «Ayuda en ruta» está en stand-by bajo cinco_agentes', () => {
    expect(entradaDe('flota_admin', null, 'Apoyo a conductores')?.pestanas?.map((p) => p.nombre)).toEqual(['Panel', 'Conversaciones', 'Estadías', 'Ayuda en ruta', 'Configuración']);
    expect(entradaDe('flota_admin', 'cinco_agentes', 'Apoyo a conductores')?.pestanas?.map((p) => p.nombre)).toEqual(['Panel', 'Conversaciones', 'Estadías', 'Configuración']);
  });

  it('Comprobantes y facturas no existe bajo cinco_agentes', () => {
    expect(entradaDe('flota_admin', 'cinco_agentes', 'Comprobantes y facturas')).toBeUndefined();
    expect(entradaDe('flota_admin', null, 'Comprobantes y facturas')).toBeDefined();
  });

  it('⌘K encuentra por alias lo que cambió de lugar', () => {
    const busca = (q: string) => filtrarPaleta(paletaDelDashboard('flota_admin', null), q).map((d) => d.href);
    expect(busca('grúa')).toContain('/dashboard/asistencia');
    expect(busca('mapa')).toContain('/dashboard/viajes-en-vivo');
    expect(busca('rfc')).toContain('/dashboard/configuracion');
  });
});
