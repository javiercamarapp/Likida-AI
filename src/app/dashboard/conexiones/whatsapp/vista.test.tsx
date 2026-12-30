import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { botonesDe, VistaConectarWhatsApp, type NumeroPantalla } from './vista';

const p = (x = {}) => ({ total: 49, listas: 49, enRevision: 0, faltan: 0, rechazadas: [], ...x });
const n = (x: Partial<NumeroPantalla> = {}): NumeroPantalla => ({ id: 'L1', numero: '+52 999 000 0000', nombre: 'Flota', estado: 'pendiente', plantillas: p(), ...x });
const pintar = (numeros: NumeroPantalla[] | null) => renderToStaticMarkup(<VistaConectarWhatsApp numeros={numeros} hrefVolver="/dashboard/conexiones" boton={<b>BOTON</b>} acciones={() => null} />);

describe('botonesDe', () => {
  it('usar solo aparece cuando Meta ya resolvió todas las plantillas', () => {
    expect(botonesDe(n())).toEqual({ usar: true, preparar: false, dejar: false });
    expect(botonesDe(n({ plantillas: p({ listas: 48, enRevision: 1 }) })).usar).toBe(false);
    expect(botonesDe(n({ plantillas: p({ listas: 48, faltan: 1 }) }))).toEqual({ usar: false, preparar: true, dejar: false });
    expect(botonesDe(n({ plantillas: null })).usar).toBe(false);
  });
  it('en uso se puede dejar; con el permiso vencido se deja o se reconecta, no se prepara', () => {
    expect(botonesDe(n({ estado: 'activa' }))).toEqual({ usar: false, preparar: false, dejar: true });
    expect(botonesDe(n({ estado: 'token_vencido', plantillas: null }))).toEqual({ usar: false, preparar: false, dejar: true });
  });
});

describe('VistaConectarWhatsApp', () => {
  it('sin números enseña los pasos y el botón', () => {
    const h = pintar([]);
    expect(h).toContain('Cómo funciona');
    expect(h).toContain('BOTON');
  });
  it('el avance sale de lo medido; si Meta no contestó lo dice en vez de pintar un cero', () => {
    expect(pintar([n({ plantillas: p({ listas: 40, enRevision: 9 }) })])).toContain('40 de 49 avisos aprobados por Meta · 9 en revisión');
    const sin = pintar([n({ plantillas: null })]);
    expect(sin).toContain('No se pudo consultar a Meta');
    expect(sin).not.toContain('0 de');
  });
  it('si no se pudieron leer los números no se finge una lista vacía', () => {
    expect(pintar(null)).toContain('No se pudieron leer tus números');
  });
});
