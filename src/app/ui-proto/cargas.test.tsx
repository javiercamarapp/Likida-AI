import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CargaPagina } from './cargas';
import { formaDeRuta, RUTAS_CON_FORMA } from './logica/forma-carga';
import { esRutaProto } from './marco/rutas-proto';

const pintar = (ruta: string, sinEncabezado?: boolean) => renderToStaticMarkup(<CargaPagina ruta={ruta} sinEncabezado={sinEncabezado} />);

describe('la pantalla mientras carga', () => {
  it('se anuncia una sola vez y lo gris queda oculto a lectores de pantalla', () => {
    const h = pintar('/dashboard/viajes');
    expect(h).toMatch(/^<div role="status" aria-busy="true" aria-label="Cargando"/);
    expect(h.match(/role="status"/g)).toHaveLength(1);
    expect(h).toContain('<div class="sk-carga" aria-hidden="true">');
    expect(h).not.toMatch(/<h1|<a |<button|<input/);
  });
  it('usa las piezas de la pantalla real y nada de ui-v2', () => {
    const h = pintar('/dashboard/viajes');
    for (const c of ['class="ph"', 'class="kpis"', 'class="toolbar"', 'class="card"', 'class="tbl"']) expect(h).toContain(c);
    expect(h).not.toMatch(/\brv-|skeleton/);
  });
  it('cada ruta pide su forma', () => {
    expect(pintar('/dashboard')).toContain('grid g21');
    expect(pintar('/dashboard')).not.toContain('kpis');
    expect(pintar('/dashboard/agentes')).toContain('kpis k3');
    expect(pintar('/dashboard/agentes/conductores')).toContain('class="tabs"');
    expect(formaDeRuta('/dashboard/3f2b')).toMatchObject({ cuerpo: 'columnas', filtros: false });
    expect(formaDeRuta('/admin/conversaciones/a1/5219990000000').cuerpo).toBe('conversacion');
    expect(formaDeRuta('/dashboard/ruta-nueva')).toEqual({ pestanas: 0, cifras: 4, filtros: true, cuerpo: 'tabla' });
  });
  it('sin encabezado deja solo lo que cambia', () => {
    const h = pintar('/dashboard/agentes/conductores', true);
    expect(h).not.toContain('class="ph"');
    expect(h).not.toContain('class="tabs"');
    expect(h).toContain('data-sin-encabezado');
  });
  it('ninguna ruta tiene dos formas y todas existen en el sistema nuevo', () => {
    expect(RUTAS_CON_FORMA.filter((r, i) => RUTAS_CON_FORMA.indexOf(r) !== i)).toEqual([]);
    expect(RUTAS_CON_FORMA.filter((r) => !esRutaProto(r.replace(/\*/g, 'a1')))).toEqual([]);
  });
  it('la respiración solo corre si la persona no pidió reducir el movimiento', () => {
    const css = readFileSync(join(__dirname, 'proto.css'), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion:no-preference\)\{\.sk-carga\{animation:sk-respira/);
    expect(css.match(/animation:sk-respira/g)).toHaveLength(1);
  });
});
