import { describe, expect, it } from 'vitest';
import { fichasVisiblesInicio, proximamenteDeFicha } from '@/app/dashboard/inicio-agentes-estado';
import { T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { AGENTES_CLIENTE } from './roles';
import { inicioDe, moduloProximamenteDeRuta, puedeVerRuta, RUTAS_PERFIL_CINCO_AGENTES, RUTAS_POR_AGENTE } from './visibilidad';

// ═══════════════════════════════════════════════════════════════════════════
// `/dashboard/agentes` (la lista de agentes, 21-dic-2026) ES PREFIJO de casi todas las rutas de agente. Los permisos comparan por clave
// EXACTA: darla de alta no abre ninguna ficha, ni una ficha abre la lista. Estas pruebas lo fijan en las dos direcciones.
// ═══════════════════════════════════════════════════════════════════════════

const RUTA = '/dashboard/agentes';
const OFICINA = ['superadmin', 'flota_admin', 'encargado', 'contador'] as const;
const PERFILES = [null, 'cinco_agentes'] as const;

describe('/dashboard/agentes', () => {
  it.each(PERFILES)('perfil %s: la abre la oficina', (perfil) => {
    for (const rol of OFICINA) expect(puedeVerRuta(rol, RUTA, perfil), rol).toBe(true);
  });

  it.each(PERFILES)('perfil %s: no la abre un rol de agente, ni el vendedor, ni un rol desconocido', (perfil) => {
    for (const rol of ['nomina', 'comprobantes', 'vendedor', 'operador', 'basura', '']) expect(puedeVerRuta(rol, RUTA, perfil), rol).toBe(false);
  });

  it('no es ruta de ningún agente: ni la abre su rol ni la manda a «Próximamente»', () => {
    for (const a of AGENTES_CLIENTE) expect(RUTAS_POR_AGENTE[a], a).not.toContain(RUTA);
    expect(moduloProximamenteDeRuta('cinco_agentes', RUTA)).toBeNull();
  });

  it('no abre por prefijo: una ficha inventada, y las que el rol o el perfil cierran, siguen cerradas', () => {
    expect(puedeVerRuta('flota_admin', `${RUTA}/inventado`, 'cinco_agentes')).toBe(false);
    expect(puedeVerRuta('encargado', `${RUTA}/liquidacion`, null)).toBe(false);
    expect(puedeVerRuta('encargado', `${RUTA}/peajes`, 'cinco_agentes')).toBe(false);
    expect(puedeVerRuta('flota_admin', `${RUTA}/facturas`, 'cinco_agentes')).toBe(false);
    expect(puedeVerRuta('nomina', `${RUTA}/liquidacion`, null)).toBe(true);
  });

  it('está en la lista cerrada del perfil', () => {
    expect(Object.keys(RUTAS_PERFIL_CINCO_AGENTES)).toContain(RUTA);
  });
});

describe('el inicio del contador', () => {
  it.each(PERFILES)('perfil %s: es el Inicio, que su rol sí abre (sin bucle)', (perfil) => {
    expect(inicioDe('contador', perfil)).toBe('/dashboard');
    expect(puedeVerRuta('contador', '/dashboard', perfil)).toBe(true);
  });

  it('en el Inicio y en Agentes solo ve los agentes de dinero', () => {
    expect(fichasVisiblesInicio('contador', null, T_RESTO_ES).map((f) => f.clave)).toEqual(['liquidacion', 'peajes', 'comprobantes']);
    const conPerfil = fichasVisiblesInicio('contador', 'cinco_agentes', T_RESTO_ES).filter((f) => !proximamenteDeFicha('cinco_agentes', f.href));
    expect(conPerfil.map((f) => f.clave)).toEqual(['liquidacion', 'peajes']);
  });

  it('abrirle el Inicio no le abre la operación', () => {
    for (const r of ['/dashboard/viajes', '/dashboard/despacho', '/dashboard/viajes-en-vivo', '/dashboard/operadores', '/dashboard/usuarios']) expect(puedeVerRuta('contador', r, null), r).toBe(false);
  });
});
