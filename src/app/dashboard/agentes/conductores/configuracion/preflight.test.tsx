import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { evaluarPreflight, type DatosPreflight } from '@/lib/likida/conductor/preflight_piloto';
import { plantillasRequeridas } from '@/lib/likida/conductor/plantillas_requeridas';
import { CONFIG_CONDUCTOR_DEFAULT } from '@/lib/likida/conductor/config';
import { BannerPreflight, PanelPreflight, lenguajeLlano } from './preflight';

const verde = (): DatosPreflight => ({
  config: { activo: true, perfilSeguimiento: 'esenciales', solicitudesMin: [0, 15, 30, 45], cohortePiloto: 'sin_tableta_ni_macros' }, zonaDeclarada: 'America/Mexico_City',
  voluntarios: [{ telefono: '3312345678' }], // grep-limpio:ok
  viajes: [1, 2, 3].map((n) => ({ terminalId: 'p1', unidadId: `u${n}`, conSitio: true })),
  posicionesPorUnidad: { u1: { ultimas2h: 9, ultimaHora: 5 }, u2: { ultimas2h: 9, ultimaHora: 5 }, u3: { ultimas2h: 9, ultimaHora: 5 } },
  contactos: [{ nombre: 'Patio', telefono: '523312345678', nivel: 1, terminalId: 'p1' }], // grep-limpio:ok
  aprobadas: plantillasRequeridas({ ...CONFIG_CONDUCTOR_DEFAULT, avisarSenalVida: true }),
});

describe('«¿Está lista la flota?» (pantallas)', () => {
  it('el banner NO aparece con todo en verde ni cuando no se pudo leer', () => {
    expect(renderToStaticMarkup(<BannerPreflight preflight={evaluarPreflight(verde())} />)).toBe('');
    expect(renderToStaticMarkup(<BannerPreflight preflight={null} />)).toBe('');
  });

  it('el banner aparece con un faltante, dice cuántos y lleva a la configuración (conservando la flota elegida)', () => {
    const html = renderToStaticMarkup(<BannerPreflight preflight={evaluarPreflight({ ...verde(), zonaDeclarada: null })} sufijo="?tenant=abc" />);
    expect(html).toContain('falta 1 cosa');
    expect(html).toContain('La flota no tiene zona horaria definida.');
    expect(html).toContain('href="/dashboard/agentes/conductores/configuracion?tenant=abc#cfg-preflight"');
  });

  it('apagado: una flota real lo dice; una cuenta de demostración dice que nada es real', () => {
    const p = evaluarPreflight({ ...verde(), config: { ...verde().config, activo: false } });
    expect(renderToStaticMarkup(<BannerPreflight preflight={p} />)).toContain('El agente está apagado para esta flota');
    const demo = renderToStaticMarkup(<BannerPreflight preflight={p} demo />);
    expect(demo).toContain('Cuenta de demostración: no se envían ni llegan mensajes reales.');
    expect(demo).not.toMatch(/apagado|falta/);
  });

  it('el panel deja a la vista lo que falta y pliega lo hecho con su conteo, sin perder ninguna de las 9', () => {
    const html = renderToStaticMarkup(<PanelPreflight preflight={evaluarPreflight({ ...verde(), contactos: [] })} />);
    expect(html).toContain('¿Está lista la flota?');
    expect((html.match(/<li /g) ?? []).length).toBe(9);
    expect((html.match(/Qué se pide/g) ?? []).length).toBe(1);
    expect(html).toContain('Para revisar');
    const [aLaVista, plegado] = html.split('<details');
    expect(aLaVista.match(/<li /g)).toHaveLength(1);
    expect(plegado.match(/<li /g)).toHaveLength(8);
    expect(plegado).toContain('8 puntos ya hechos');
    expect(plegado).not.toContain('Para revisar');
    expect(html).toContain('Falta 1 cosa');
    const todo = renderToStaticMarkup(<PanelPreflight preflight={evaluarPreflight(verde())} />);
    expect(todo).toContain('Todo en orden');
    expect(todo).not.toContain('Qué se pide');
  });

  it('nunca muestra al cliente identificadores internos ni rutas del repositorio', () => {
    const data = { ...verde(), aprobadas: [], config: { ...verde().config, cohortePiloto: null as never } };
    const html = renderToStaticMarkup(<PanelPreflight preflight={evaluarPreflight(data)} />);
    expect(html).not.toMatch(/[a-z]+_[a-z0-9_]*_v\d/);
    expect(html).not.toContain('docs/');
    expect(html).not.toContain('.md');
    expect(html).toContain('Ir a hacerlo');
    expect(lenguajeLlano('Define la cohorte (criterio en docs/operacion/cohorte-piloto.md); sin cohorte no se enciende.')).toBe('Define la cohorte; sin cohorte no se enciende.');
    expect(lenguajeLlano('Faltan 2 de 5 plantillas (conductor_solicitud_llegada_carga_v1, aviso_jefe_trafico_v1): el agente calla.')).toBe('Faltan 2 de 5 plantillas: el agente calla.');
  });

  it('sin lectura: lo dice, no pinta una lista inventada', () => {
    const html = renderToStaticMarkup(<PanelPreflight preflight={null} />);
    expect(html).toContain('No se pudo revisar');
    expect(html).not.toContain('<li');
  });
});
