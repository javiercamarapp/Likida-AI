import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { fraseDiaCorreo, fraseDiaWhatsapp, FraseDiaCorreo } from './frase-dia';
import { filasPorCausa, SeccionExcepciones } from './desgloses';

// Fase 4a: la frase del día de Liquidación y las excepciones por causa. Un conteo que no se pudo leer es «—», jamás 0.

describe('frase del día (correo)', () => {
  it('con los tres conteos medidos, en plural', () => {
    expect(fraseDiaCorreo({ recibidosHoy: 12, enviadosRhHoy: 9, esperan: 3 })).toBe('Hoy llegaron 12 desgloses, 9 salieron por correo a RH; 3 esperan tu decisión.');
  });
  it('en singular cuando la cifra es 1', () => {
    expect(fraseDiaCorreo({ recibidosHoy: 1, enviadosRhHoy: 1, esperan: 1 })).toBe('Hoy llegó 1 desglose, 1 salió por correo a RH; 1 espera tu decisión.');
  });
  it('lo que no se pudo contar sale como «—», nunca como 0', () => {
    const f = fraseDiaCorreo({ recibidosHoy: null, enviadosRhHoy: null, esperan: null });
    expect(f).toBe('Hoy llegaron — desgloses, — salieron por correo a RH; — esperan tu decisión.');
    expect(f).not.toMatch(/\b0\b/);
  });
  it('la vista de nómina no mide los envíos a RH: la frase los omite', () => {
    expect(fraseDiaCorreo({ recibidosHoy: 4, esperan: 2 })).toBe('Hoy llegaron 4 desgloses; 2 esperan tu decisión.');
  });
  it('el componente espera sus promesas y una que falla queda en «—»', async () => {
    const html = renderToStaticMarkup(await FraseDiaCorreo({ recibidosHoy: Promise.resolve(5), enviadosRhHoy: Promise.reject(new Error('x')), esperan: Promise.resolve(0) }));
    expect(html).toContain('Hoy llegaron 5 desgloses, — salieron por correo a RH; 0 esperan tu decisión.');
  });
});

describe('frase del día (WhatsApp)', () => {
  it('usa los KPIs medidos y «—» si no hay', () => {
    expect(fraseDiaWhatsapp({ porRevisar: 2, conDiferencias: 1 })).toBe('Ahora hay 2 liquidaciones por revisar y 1 con diferencias.');
    expect(fraseDiaWhatsapp({ porRevisar: 1, conDiferencias: 1 })).toBe('Ahora hay 1 liquidación por revisar y 1 con diferencias.');
    expect(fraseDiaWhatsapp({ porRevisar: null, conDiferencias: null })).toBe('Ahora hay — liquidaciones por revisar y — con diferencias.');
  });
});

describe('excepciones abiertas por causa', () => {
  it('con el conteo de la base: solo las causas con abiertas, de más a menos', () => {
    const r = filasPorCausa({ operador_sin_correo: 279, tipo_sin_regla: 1200, sin_poliza: 0, neto_negativo: 3 }, []);
    expect(r.medido).toBe(true);
    expect(r.filas.map((f) => [f.tipo, f.n])).toEqual([['tipo_sin_regla', 1200], ['operador_sin_correo', 279], ['neto_negativo', 3]]);
  });
  it('sin conteo agrupa las recientes pero no presenta el recorte como total', () => {
    const r = filasPorCausa(null, [{ tipo: 'operador_sin_correo' }, { tipo: 'operador_sin_correo' }, { tipo: 'sin_poliza' }]);
    expect(r.medido).toBe(false);
    expect(r.filas.map((f) => f.n)).toEqual([null, null]);
  });
  it('la tarjeta pinta el total y cada causa con su cifra', async () => {
    const html = renderToStaticMarkup(await SeccionExcepciones({
      excepciones: Promise.resolve([]), contexto: [], porTipo: Promise.resolve({ operador_sin_correo: 279, coordinador_sin_correo: 12 }),
    }));
    expect(html).toContain('Excepciones abiertas por causa');
    expect(html).toContain('291 abiertas en total.');
    expect(html).toContain('Operador sin correo');
    expect(html).toContain('279');
  });
  it('sin excepciones ni conteo: un estado vacío sobrio', async () => {
    const html = renderToStaticMarkup(await SeccionExcepciones({ excepciones: Promise.resolve([]), contexto: [], porTipo: Promise.resolve({ sin_poliza: 0 }) }));
    expect(html).toContain('Todo al corriente');
  });
});
