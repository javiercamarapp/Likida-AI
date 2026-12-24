import { describe, it, expect } from 'vitest';
import { AGENTE_DE_ROL, AGENTES_CLIENTE, ROLES_DE_AGENTE, ROTULOS_ROL, agenteDeRol, descargaDeSuAgente, esRolDeAgente, type AgenteCliente } from './roles';
import {
  RUTAS_POR_AGENTE, RUTAS_POR_ROL_DE_AGENTE, INICIO_POR_ROL_DE_AGENTE, agenteDeRuta, agenteProximamenteDeRuta, comoAgentesProximamente,
  inicioDe, puedeOperarAgente, puedeVerRuta,
} from './visibilidad';
import { rolesInvitablesPara, validarInvitacion } from './invitar';
import { hrefsConPestanas, menuPorPerfil } from '@/app/dashboard/shell/menu-por-perfil';

// ═══════════════════════════════════════════════════════════════════════════
// FASE 3 DEL REDISEÑO: UN ROL POR AGENTE (1037) Y «PRÓXIMAMENTE» POR FLOTA (1038).
// Cada rol de agente ve SOLO su agente con todas sus pestañas (más notificaciones y su perfil), su casa es su agente, y opera SOLO su
// agente. Los roles de oficina siguen operando por área, como antes.
// ═══════════════════════════════════════════════════════════════════════════

const ROLES_ESPERADOS: Record<string, AgenteCliente> = {
  nomina: 'liquidacion', finanzas: 'peajes', captura_cp: 'carta_porte',
  servicio_cliente: 'vigia', monitoreo: 'conductor', comprobantes: 'comprobantes',
};
const PERSONALES = ['/dashboard/notificaciones', '/dashboard/mi-perfil'];
/** Pestañas del agente que solo abre quien administra la flota. */
const SOLO_DUENO = ['/dashboard/agentes/carta-porte/configuracion'];
const OFICINA = ['superadmin', 'flota_admin', 'contador', 'encargado'];
const FUERA = ['/dashboard', '/dashboard/viajes', '/dashboard/usuarios', '/dashboard/configuracion', '/dashboard/soporte', '/dashboard/0f8fad5b-d9cb-469f-a165-70867728950e'];

describe('el mapa de roles por agente', () => {
  it('seis roles, uno por agente, y el mapa es exactamente el acordado', () => {
    expect({ ...AGENTE_DE_ROL }).toEqual(ROLES_ESPERADOS);
    expect([...ROLES_DE_AGENTE].sort()).toEqual(Object.keys(ROLES_ESPERADOS).sort());
    expect(new Set(Object.values(AGENTE_DE_ROL))).toEqual(new Set(AGENTES_CLIENTE));
    for (const [rol, agente] of Object.entries(ROLES_ESPERADOS)) {
      expect(agenteDeRol(rol)).toBe(agente);
      expect(esRolDeAgente(rol)).toBe(true);
      expect(ROTULOS_ROL[rol]?.nombre, rol).toBeTruthy();
      expect(ROTULOS_ROL[rol]?.detalle.length, rol).toBeGreaterThan(20);
    }
    for (const rol of [...OFICINA, 'vendedor', '', 'otro']) expect(esRolDeAgente(rol), rol).toBe(false);
  });

  it('cada ruta de un agente es de ese agente y de ningún otro', () => {
    for (const agente of AGENTES_CLIENTE) for (const r of RUTAS_POR_AGENTE[agente]) expect(agenteDeRuta(r), r).toBe(agente);
    expect(agenteDeRuta('/dashboard/notificaciones')).toBeNull();
    expect(agenteDeRuta('/dashboard/viajes')).toBeNull();
  });

  for (const perfil of [null, 'cinco_agentes'] as const) {
    it(`con perfil=${String(perfil)}: cada rol ve SOLO su agente (todas sus pestañas) y lo de la persona; su casa es su agente`, () => {
      for (const [rol, agente] of Object.entries(ROLES_ESPERADOS)) {
        const deSuRol = RUTAS_POR_AGENTE[agente].filter((r) => !SOLO_DUENO.includes(r));
        const propias = new Set([...deSuRol, ...PERSONALES]);
        expect(RUTAS_POR_ROL_DE_AGENTE[rol]).toEqual(propias);
        // El perfil solo resta: lo que ve con perfil es lo suyo que el perfil deja ver.
        for (const r of SOLO_DUENO) expect(puedeVerRuta(rol, r, perfil), `${rol} ${r}`).toBe(false);
        for (const r of deSuRol) if (!perfil) expect(puedeVerRuta(rol, r, perfil), `${rol} ${r}`).toBe(true);
        for (const otro of AGENTES_CLIENTE.filter((a) => a !== agente)) {
          for (const r of RUTAS_POR_AGENTE[otro]) expect(puedeVerRuta(rol, r, perfil), `${rol} ${r}`).toBe(false);
        }
        for (const r of FUERA) expect(puedeVerRuta(rol, r, perfil), `${rol} ${r}`).toBe(false);
        for (const r of PERSONALES) expect(puedeVerRuta(rol, r, perfil), `${rol} ${r}`).toBe(true);
        const casa = inicioDe(rol, perfil);
        expect(casa === INICIO_POR_ROL_DE_AGENTE[rol] || casa === '/dashboard/notificaciones', `${rol} → ${casa}`).toBe(true);
        if (!perfil) expect(casa).toBe(RUTAS_POR_AGENTE[agente][0]);
      }
    });
  }

  it('el menú de un rol de agente enseña solo su agente (con sus pestañas) y lo de la persona', () => {
    for (const [rol, agente] of Object.entries(ROLES_ESPERADOS)) {
      const hrefs = hrefsConPestanas(menuPorPerfil(rol, null));
      const ajenas = hrefs.filter((h) => !RUTAS_POR_ROL_DE_AGENTE[rol].has(h));
      expect(ajenas, rol).toEqual([]);
      expect(hrefs, rol).toContain(RUTAS_POR_AGENTE[agente][0]);
    }
  });
});

describe('puedeOperarAgente: los botones (reenviar, liberar, aprobar, timbrar) solo para quien opera', () => {
  it('un rol de agente opera SU agente y ningún otro', () => {
    for (const [rol, agente] of Object.entries(ROLES_ESPERADOS)) {
      for (const a of AGENTES_CLIENTE) expect(puedeOperarAgente(rol, a), `${rol} ${a}`).toBe(a === agente);
    }
  });

  it('los roles de oficina operan por área, como antes: el dueño todo; el contador el dinero; el encargado la operación', () => {
    for (const a of AGENTES_CLIENTE) {
      expect(puedeOperarAgente('flota_admin', a), a).toBe(true);
      expect(puedeOperarAgente('superadmin', a), a).toBe(true);
    }
    const dinero: AgenteCliente[] = ['liquidacion', 'peajes', 'comprobantes'];
    const operacion: AgenteCliente[] = ['carta_porte', 'vigia', 'conductor'];
    for (const a of dinero) expect(puedeOperarAgente('contador', a), a).toBe(true);
    for (const a of operacion) expect(puedeOperarAgente('encargado', a), a).toBe(true);
    for (const a of AGENTES_CLIENTE) {
      expect(puedeOperarAgente('vendedor', a), a).toBe(false);
      expect(puedeOperarAgente('desconocido', a), a).toBe(false);
    }
  });
});

describe('descargaDeSuAgente: la lista cerrada de descargas de cada rol de agente', () => {
  it('Peajes, Carta Porte y Servicio al cliente bajan lo de SU agente y nada de otro', () => {
    expect(descargaDeSuAgente('finanzas', '/api/export/peajes-reclamacion')).toBe(true);
    expect(descargaDeSuAgente('captura_cp', '/api/export/carta-porte-docs')).toBe(true);
    expect(descargaDeSuAgente('servicio_cliente', '/api/export/vigia-faqs')).toBe(true);
    expect(descargaDeSuAgente('finanzas', '/api/export/carta-porte-docs')).toBe(false);
    expect(descargaDeSuAgente('captura_cp', '/api/export/peajes-reclamacion')).toBe(false);
  });

  it('Nómina no exporta; ninguna otra API entra; los roles de oficina no pasan por esta lista', () => {
    expect(descargaDeSuAgente('nomina', '/api/export/liquidaciones-externas')).toBe(false);
    for (const rol of Object.keys(ROLES_ESPERADOS)) {
      for (const r of ['/api/export/liquidaciones', '/api/export/poliza', '/api/dashboard/chat', '/api/v1/viajes', '/api/export/peajes-revision/otra']) {
        expect(descargaDeSuAgente(rol, r), `${rol} ${r}`).toBe(false);
      }
    }
    for (const rol of [...OFICINA, 'vendedor', '', null]) expect(descargaDeSuAgente(rol, '/api/export/peajes-revision'), String(rol)).toBe(false);
  });
});

describe('«Próximamente» por flota: el filtro puro', () => {
  it('una ruta del agente marcado es «Próximamente»; la de uno encendido o fuera de los agentes, no', () => {
    expect(agenteProximamenteDeRuta('/dashboard/agentes/vigia/bandeja', ['vigia'])).toBe('vigia');
    expect(agenteProximamenteDeRuta('/dashboard/viajes-en-vivo', ['conductor'])).toBe('conductor');
    expect(agenteProximamenteDeRuta('/dashboard/agentes/vigia', ['conductor'])).toBeNull();
    expect(agenteProximamenteDeRuta('/dashboard/notificaciones', [...AGENTES_CLIENTE])).toBeNull();
    expect(agenteProximamenteDeRuta('/dashboard/agentes/liquidacion', [])).toBeNull();
  });

  it('la lista leída se normaliza: solo agentes conocidos, sin repetir, en orden canónico', () => {
    expect(comoAgentesProximamente(['conductor', 'vigia', 'vigia', 'basura', null, 3])).toEqual(['vigia', 'conductor']);
    expect(comoAgentesProximamente([])).toEqual([]);
  });

  it('el menú marca el agente «Próximamente» sin pestañas (sin enlace) y deja los demás como estaban', () => {
    const normal = menuPorPerfil('flota_admin', null);
    const conProx = menuPorPerfil('flota_admin', null, ['vigia', 'conductor']);
    const items = (m: typeof normal) => m.grupos.flatMap((g) => g.items);
    const vigia = items(conProx).find((i) => i.href === '/dashboard/agentes/vigia');
    expect(vigia?.proximamente).toBeTruthy();
    expect(vigia?.pestanas ?? []).toEqual([]);
    const liq = items(conProx).find((i) => i.href === '/dashboard/agentes/liquidacion');
    expect(liq?.proximamente).toBeFalsy();
    expect(items(normal).every((i) => !i.proximamente)).toBe(true);
    expect(hrefsConPestanas(conProx)).not.toContain('/dashboard/agentes/vigia/bandeja');
  });
});

describe('Usuarios: el dueño asigna los roles de agente, cada uno con su descripción corta', () => {
  const dato = { email: 'agente@flota.test', nombre: 'Agente', telefono: '' };

  it('sin perfil el dueño ve los seis; con cinco_agentes, los que el perfil deja ver', () => {
    const sinPerfil = rolesInvitablesPara({ rolInvitador: 'flota_admin', perfil: null });
    for (const rol of Object.keys(ROLES_ESPERADOS)) {
      const o = sinPerfil.find((r) => r.valor === rol);
      expect(o, rol).toBeDefined();
      expect(o!.rotulo).toBe(ROTULOS_ROL[rol].nombre);
      expect(o!.detalle).toBe(ROTULOS_ROL[rol].detalle);
      expect(validarInvitacion({ ...dato, rol }, { rolInvitador: 'flota_admin', perfil: null }).rol).toBe(rol);
    }
    const conPerfil = rolesInvitablesPara({ rolInvitador: 'flota_admin', perfil: 'cinco_agentes' }).map((r) => r.valor);
    for (const [rol, agente] of Object.entries(ROLES_ESPERADOS)) {
      expect(conPerfil.includes(rol as never), rol).toBe(puedeVerRuta('flota_admin', RUTAS_POR_AGENTE[agente][0], 'cinco_agentes'));
    }
  });

  it('nadie más los ofrece ni el servidor los acepta de otro invitador', () => {
    for (const rolInvitador of ['superadmin', 'contador', 'encargado', 'nomina', 'comprobantes', '']) {
      const valores = rolesInvitablesPara({ rolInvitador, perfil: null }).map((r) => r.valor as string);
      for (const rol of Object.keys(ROLES_ESPERADOS)) {
        expect(valores, `${rolInvitador} ${rol}`).not.toContain(rol);
        expect(() => validarInvitacion({ ...dato, rol }, { rolInvitador, perfil: null }), `${rolInvitador} ${rol}`).toThrow();
      }
    }
  });
});
