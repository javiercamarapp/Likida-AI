import { describe, expect, it } from 'vitest';
import { AGENTES_CLIENTE } from '@/lib/auth/roles';
import { MODULOS_PROXIMAMENTE_PERFIL, puedeVerRuta, RUTAS_PERFIL_CINCO_AGENTES, rutaProximamente, type AgenteCliente, type PerfilTenant } from '@/lib/auth/visibilidad';
import { destinoActivo } from '@/app/ui-proto/marco/tipos';
import { FUERA_DEL_MENU_CLIENTE } from '../rutas';
import { HREF_AGENTES, HREF_VIVO, menuDashboardProto } from './menu-dashboard';

// ═══════════════════════════════════════════════════════════════════════════
// EL MENÚ QUE SE PINTA (píldora, riel, dock, cuenta y buscador) POR ROL × PERFIL. Hereda la red de seguridad del sidebar y de la barra
// inferior, retirados el 21-dic-2026: ningún enlace rebota, nada fuera de la lista cerrada del perfil, y nunca la consola interna.
// Datos: solo roles y rutas del producto.
// ═══════════════════════════════════════════════════════════════════════════

const ROLES = ['superadmin', 'flota_admin', 'encargado', 'contador', 'nomina', 'vendedor', 'rol_futuro'] as const;
const PERFILES: ReadonlyArray<PerfilTenant | null> = [null, 'cinco_agentes'];
type Menu = ReturnType<typeof menuDashboardProto>;
const destinos = (m: Menu) => [...m.grupos.flatMap((g) => g.items), ...m.rail, ...m.dock, ...m.menuCuenta];
const hrefs = (m: Menu) => [...destinos(m).map((d) => d.href), ...m.buscables.map((b) => b.href), ...(m.preguntale ? [m.preguntale] : [])];
const nombres = (m: Menu) => m.grupos.map((g) => [g.titulo, g.items.map((i) => i.nombre)]);

describe.each(ROLES)('rol %s', (rol) => {
  it.each(PERFILES)('perfil %s: todo enlace lo abre el rol (o es un anuncio), sin repetidos por grupo y nunca de otra consola', (perfil) => {
    const m = menuDashboardProto({ rol, perfil });
    const anuncios = MODULOS_PROXIMAMENTE_PERFIL.map((x) => rutaProximamente(x));
    for (const h of hrefs(m)) {
      expect(h.startsWith('/dashboard'), h).toBe(true);
      if (anuncios.includes(h)) continue;
      expect(puedeVerRuta(rol, h, perfil), `${rol}/${perfil} → ${h}`).toBe(true);
      if (perfil) expect(Object.keys(RUTAS_PERFIL_CINCO_AGENTES), h).toContain(h);
      expect(FUERA_DEL_MENU_CLIENTE, h).not.toContain(h);
    }
    const barra = m.grupos.flatMap((g) => g.items.map((d) => d.href));
    expect(new Set(barra).size).toBe(barra.length);
    expect(new Set(m.buscables.map((b) => b.href)).size).toBe(m.buscables.length);
    expect(m.dock.length).toBeLessThanOrEqual(4);
  });

  it('con TODOS los agentes en «Próximamente» ningún enlace lleva a la pantalla de un agente', () => {
    const m = menuDashboardProto({ rol, proximos: AGENTES_CLIENTE });
    const vivos = [...destinos(m).filter((d) => !d.proximamente).map((d) => d.href), ...m.buscables.map((b) => b.href)];
    for (const h of vivos) expect(h, h).not.toMatch(/^\/dashboard\/agentes\//);
    for (const d of m.dock) expect(d.proximamente, d.href).toBeUndefined();
  });
});

describe('la composición del prototipo', () => {
  it('el dueño: Inicio (2), Operación (5), Cuenta (2); riel y dock de la imagen', () => {
    for (const perfil of PERFILES) {
      const m = menuDashboardProto({ rol: 'flota_admin', perfil });
      expect(nombres(m)).toEqual([
        ['Inicio', ['Resumen', 'Agentes']], ['Operación', ['Liquidaciones', 'Peajes', 'Carta Porte', 'Viajes', 'Viajes en vivo']], ['Cuenta', ['Conexiones', 'Equipo y usuarios']],
      ]);
      // El riel son los cinco agentes, cada uno con su ícono; el inicio es el logo.
      expect(m.rail).toHaveLength(5);
      expect(m.rail.map((d) => d.icono)).toEqual(['receipt', 'toll', 'doc', 'phone', 'wa']);
      expect(m.rail.map((d) => d.href)).not.toContain(m.inicio);
      expect(m.dock.map((d) => d.nombre)).toEqual(['Resumen', 'Agentes', 'Liquidaciones', 'Viajes en vivo']);
      expect(m.menuCuenta.map((d) => d.nombre)).toEqual(['Mi perfil y seguridad', 'Equipo y usuarios', 'Soporte', 'Pregúntale']);
      expect(m.inicio).toBe('/dashboard');
    }
  });

  it('el jefe de tráfico: sin dinero ni administración; su Liquidaciones entra por Operadores', () => {
    const m = menuDashboardProto({ rol: 'encargado' });
    expect(nombres(m)).toEqual([['Inicio', ['Resumen', 'Agentes']], ['Operación', ['Liquidaciones', 'Carta Porte', 'Viajes', 'Viajes en vivo']]]);
    expect(m.grupos[1].items[0].href).toBe('/dashboard/operadores');
    for (const h of ['/dashboard/agentes/liquidacion', '/dashboard/agentes/peajes', '/dashboard/conexiones', '/dashboard/usuarios', '/dashboard/llaves-api', '/dashboard/huerfanos', '/dashboard/politicas']) expect(hrefs(m), h).not.toContain(h);
  });

  it('el contador entra al Inicio y no ve despacho ni usuarios', () => {
    const m = menuDashboardProto({ rol: 'contador' });
    expect(m.inicio).toBe('/dashboard');
    expect(nombres(m)[1]).toEqual(['Operación', ['Liquidaciones', 'Peajes', 'Carta Porte']]);
    for (const h of ['/dashboard/despacho', '/dashboard/viajes', HREF_VIVO, '/dashboard/usuarios', '/dashboard/operadores']) expect(hrefs(m), h).not.toContain(h);
  });

  it('nómina: solo su agente y lo suyo, sin Resumen, sin Agentes y sin Cuenta', () => {
    const m = menuDashboardProto({ rol: 'nomina' });
    expect(nombres(m)).toEqual([['Operación', ['Liquidaciones']]]);
    expect(m.inicio).toBe('/dashboard/agentes/liquidacion');
    expect(m.preguntale).toBeNull();
    expect(hrefs(m)).not.toContain(HREF_AGENTES);
  });

  it('un rol sin pantallas en el panel no recibe ninguna', () => {
    for (const rol of ['vendedor', 'rol_futuro']) expect(hrefs(menuDashboardProto({ rol })), rol).toEqual([]);
  });

  it('Viajes en vivo es del agente de conductores: si la flota lo tiene en «Próximamente» se ve sin enlace y sale del buscador; en el riel, sus agentes quedan apagados', () => {
    const m = menuDashboardProto({ rol: 'flota_admin', perfil: 'cinco_agentes', proximos: ['vigia', 'conductor', 'comprobantes'] as AgenteCliente[] });
    expect(m.grupos[1].items.find((d) => d.nombre === 'Viajes en vivo')?.proximamente).toBe(true);
    expect(m.rail.map((d) => Boolean(d.proximamente))).toEqual([false, false, false, true, true]);
    expect(m.buscables.map((b) => b.href)).not.toContain(HREF_VIVO);
  });
});

describe('qué se enciende', () => {
  const barra = menuDashboardProto({ rol: 'flota_admin' }).grupos.flatMap((g) => g.items);
  it.each([
    ['/dashboard', '/dashboard'], ['/dashboard/agentes', HREF_AGENTES], ['/dashboard/agentes/vigia/bandeja', HREF_AGENTES], ['/dashboard/agentes/facturas', HREF_AGENTES],
    ['/dashboard/agentes/liquidacion/atencion', '/dashboard/agentes/liquidacion'], ['/dashboard/operadores/9', '/dashboard/agentes/liquidacion'],
    ['/dashboard/11111111-2222-4333-8444-555555555555', '/dashboard/agentes/liquidacion'], ['/dashboard/agentes/peajes/configuracion', '/dashboard/agentes/peajes'],
    ['/dashboard/carta-porte/documentos/abc', '/dashboard/agentes/carta-porte'], ['/dashboard/despacho', '/dashboard/viajes'], ['/dashboard/viajes-en-vivo', HREF_VIVO],
  ])('%s enciende %s', (ruta, esperado) => { expect(destinoActivo(ruta, barra)).toBe(esperado); });
});

describe('el sufijo que arrastra el menú (H1, auditoría 24)', () => {
  it('viaja en cada enlace y, sin él, los enlaces van limpios (la cookie firmada decide, como en el servidor)', () => {
    for (const h of hrefs(menuDashboardProto({ rol: 'superadmin', sufijo: '?tenant=t-1&rol=contador' }))) expect(h, h).toMatch(/\?tenant=t-1&rol=contador$/);
    for (const h of hrefs(menuDashboardProto({ rol: 'superadmin' }))) expect(h, h).not.toContain('?');
  });
});
