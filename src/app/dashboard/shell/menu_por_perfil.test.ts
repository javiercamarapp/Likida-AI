import { RETIRADAS_DEL_CLIENTE } from '@/lib/auth/retiradas_cliente';
import { describe, it, expect } from 'vitest';
import {
  inicioDe, puedeVerRuta, MODULOS_PROXIMAMENTE_PERFIL, RUTAS_PERFIL_CINCO_AGENTES, RUTAS_STAND_BY_PERFIL_CINCO_AGENTES, rutaProximamente, moduloProximamenteDeRuta,
} from '@/lib/auth/visibilidad';
import { OPERACION, DINERO_FISCAL, AUTOMATIZACIONES, SISTEMA, ABAJO, ENTRADAS_DASHBOARD, FUERA_DEL_MENU_CLIENTE } from '../rutas';
import { menuPorPerfil, hrefsDelMenu, hrefsConPestanas, hrefActivo } from './menu-por-perfil';

// Contrato del menú v2: mismas rutas y nombres que hoy, todo enlace abre, nada de stand-by, sin duplicados.
// Datos: solo roles y rutas del producto (ningún dato de cliente).

const ROLES = ['flota_admin', 'encargado', 'contador', 'superadmin'] as const;
// Cada ruta de pestaña responde por el nombre de SU ENTRADA (la entrada se llama como el menú).
const nombrePorHref = new Map(ENTRADAS_DASHBOARD.flatMap((e) => e.pestanas.map((p) => [p.href, e.nombre] as const)));

describe.each(ROLES)('menú v2 de %s bajo cinco_agentes', (rol) => {
  const menu = menuPorPerfil(rol, 'cinco_agentes');
  const hrefs = hrefsDelMenu(menu);

  it('trae enlaces y ninguno repetido', () => {
    expect(hrefs.length).toBeGreaterThan(3);
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });

  it('todo href cae en la lista cerrada del perfil ', () => {
    const cerrada = new Set(Object.keys(RUTAS_PERFIL_CINCO_AGENTES));
    for (const h of hrefs) {
      expect(cerrada.has(h), `${rol} → ${h}`).toBe(true);
    }
  });

  it('ningún href es de stand-by (PROHIBIDAS) y el rol puede ver cada destino', () => {
    for (const h of hrefs) {
      expect(RUTAS_STAND_BY_PERFIL_CINCO_AGENTES, `${rol} → ${h}`).not.toContain(h);
      expect(puedeVerRuta(rol, h, 'cinco_agentes'), `${rol} → ${h}`).toBe(true);
    }
  });

  it('cada entrada se llama como su definición en rutas.ts', () => {
    const todos = [...menu.resumen, ...menu.grupos.flatMap((g) => g.items), ...menu.pie];
    for (const i of todos) {
      expect(i.nombre, i.href).toBe(nombrePorHref.get(i.href));
    }
  });

  it('toda pestaña ofrecida cae en la lista cerrada del perfil y el rol la abre (ninguna rebota)', () => {
    const cerrada = new Set(Object.keys(RUTAS_PERFIL_CINCO_AGENTES));
    for (const h of hrefsConPestanas(menu)) {
      expect(cerrada.has(h), `${rol} → ${h}`).toBe(true);
      expect(puedeVerRuta(rol, h, 'cinco_agentes'), `${rol} → ${h}`).toBe(true);
    }
  });

  it('el Resumen es uno solo', () => {
    expect(menu.resumen.filter((i) => i.nombre === 'Resumen').length).toBe(1);
  });
});

describe('contenido por rol', () => {
  it('el contador entra al Resumen (su panel propio se fusionó) y ninguna pantalla retirada está en su menú', () => {
    for (const perfil of [null, 'cinco_agentes'] as const) {
      const h = hrefsConPestanas(menuPorPerfil('contador', perfil));
      expect(inicioDe('contador', perfil)).toBe('/dashboard');
      expect(h).toContain('/dashboard');
      expect(h).toContain('/dashboard/agentes/liquidacion');
      for (const r of FUERA_DEL_MENU_CLIENTE) expect(h, r).not.toContain(r);
    }
  });

  it('el dueño ve Conexiones, Usuarios y los cinco agentes; el encargado no ve lo de administración', () => {
    const dueno = hrefsConPestanas(menuPorPerfil('flota_admin', 'cinco_agentes'));
    for (const h of ['/dashboard/puesta-en-marcha', '/dashboard/conexiones', '/dashboard/usuarios', '/dashboard/agentes/liquidacion',
      '/dashboard/agentes/peajes', '/dashboard/agentes/carta-porte', '/dashboard/agentes/vigia', '/dashboard/agentes/conductores']) expect(dueno, h).toContain(h);
    const encargado = hrefsConPestanas(menuPorPerfil('encargado', 'cinco_agentes'));
    for (const h of ['/dashboard/puesta-en-marcha', '/dashboard/usuarios', '/dashboard/conexiones']) expect(encargado, h).not.toContain(h);
  });

  it('A4 y A5 están en el menú y, si vuelven a «Próximamente», su enlace va al anuncio', () => {
    const h = hrefsDelMenu(menuPorPerfil('flota_admin', 'cinco_agentes'));
    expect(h).toContain('/dashboard/agentes/vigia');
    expect(h).toContain('/dashboard/agentes/conductores');
    for (const href of h) {
      const m = moduloProximamenteDeRuta('cinco_agentes', href);
      if (m) expect(rutaProximamente(m)).toMatch(/^\/dashboard\/proximamente\//);
    }
    expect(MODULOS_PROXIMAMENTE_PERFIL).toBeDefined();
  });
});

describe('sin perfil', () => {
  it('el dueño alcanza TODA pantalla que el panel ofrecía, salvo las retiradas en las dos listas cerradas', () => {
    const alcanzables = new Set(hrefsConPestanas(menuPorPerfil('flota_admin', null)));
    const antes = [...OPERACION, ...DINERO_FISCAL, ...AUTOMATIZACIONES, ...SISTEMA, ...ABAJO].filter((i) => puedeVerRuta('flota_admin', i.href, null)).map((i) => i.href);
    const fuera = new Set([...RETIRADAS_DEL_CLIENTE, ...FUERA_DEL_MENU_CLIENTE]);
    expect([...antes, '/dashboard', '/dashboard/chat'].filter((h) => !alcanzables.has(h) && !fuera.has(h))).toEqual([]);
  });
});

describe('hrefActivo', () => {
  const menu = menuPorPerfil('flota_admin', 'cinco_agentes');
  it('gana el prefijo más largo, y devuelve el href de la ENTRADA que lo contiene', () => {
    expect(hrefActivo('/dashboard/carta-porte/documentos/abc', menu)).toBe('/dashboard/agentes/carta-porte');
    expect(hrefActivo('/dashboard/agentes/peajes/configuracion', menu)).toBe('/dashboard/agentes/peajes');
    expect(hrefActivo('/dashboard/despacho', menu)).toBe('/dashboard/viajes');
    expect(hrefActivo('/dashboard/llaves-api', menu)).toBeNull();
  });
  it('/dashboard solo es activo en la raíz exacta', () => {
    expect(hrefActivo('/dashboard', menu)).toBe('/dashboard');
    expect(hrefActivo('/dashboard/lo-que-sea', menu)).toBeNull();
  });
});
