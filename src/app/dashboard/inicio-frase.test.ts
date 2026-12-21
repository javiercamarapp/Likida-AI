import { describe, expect, it } from 'vitest';
import { fraseDelDia, lineaSalud } from './inicio-frase';
import { resto as restoEn } from '@/lib/i18n/en/resto';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import { crearTraductor } from '@/lib/i18n/traducir';

const tEn = crearTraductor('en', restoEn as never, restoEs as never).t as never;

describe('fraseDelDia', () => {
  it('con viajes en ruta y pendientes: las dos cifras reales', () => {
    expect(fraseDelDia({ enRuta: 12, porRevisar: 3 })).toBe('Hoy hay 12 viajes en ruta y 3 liquidaciones por revisar.');
    expect(fraseDelDia({ enRuta: 1, porRevisar: 1 })).toBe('Hoy hay 1 viaje en ruta y 1 liquidación por revisar.');
    expect(fraseDelDia({ enRuta: 1250, porRevisar: 2 })).toBe('Hoy hay 1,250 viajes en ruta y 2 liquidaciones por revisar.');
  });

  it('sin viajes en ruta (0 o sin lectura) la parte de los viajes se omite: nunca «0 viajes»', () => {
    expect(fraseDelDia({ enRuta: 0, porRevisar: 5 })).toBe('Hoy hay 5 liquidaciones por revisar.');
    expect(fraseDelDia({ enRuta: null, porRevisar: 5 })).toBe('Hoy hay 5 liquidaciones por revisar.');
  });

  it('con 0 pendientes: todo en orden (se midió), con o sin viajes', () => {
    expect(fraseDelDia({ enRuta: 0, porRevisar: 0 })).toBe('Todo en orden: no hay liquidaciones por revisar.');
    expect(fraseDelDia({ enRuta: 7, porRevisar: 0 })).toBe('Hoy hay 7 viajes en ruta y ninguna liquidación por revisar: todo en orden.');
  });

  it('pendientes sin lectura: dice que no se pudo leer, nunca 0 ni «en orden»', () => {
    expect(fraseDelDia({ enRuta: 3, porRevisar: null })).toBe('Hoy hay 3 viajes en ruta; no se pudo leer cuántas liquidaciones hay por revisar.');
    expect(fraseDelDia({ enRuta: null, porRevisar: null })).toBe('No se pudo leer cuántas liquidaciones hay por revisar.');
  });

  it('flota sin actividad: no afirma «en orden»', () => {
    expect(fraseDelDia({ enRuta: 0, porRevisar: 0, sinActividad: true })).toBe('Tu flota todavía no tiene actividad en Likida.');
  });

  it('en inglés', () => {
    expect(fraseDelDia({ enRuta: 2, porRevisar: 1 }, 'en', tEn)).toBe('Today: 2 trips on the road and 1 settlement to review.');
    expect(fraseDelDia({ enRuta: 0, porRevisar: 0 }, 'en', tEn)).toBe('All in order: no settlements to review.');
  });
});

describe('lineaSalud', () => {
  it('sin corridas que contar: null (no se inventa salud)', () => {
    expect(lineaSalud([])).toBeNull();
  });
  it('todo bien: cuántos agentes activos terminaron bien', () => {
    expect(lineaSalud(['ok', 'ok', 'ok'])).toBe('Los 3 agentes activos terminaron bien su última corrida.');
    expect(lineaSalud(['ok'])).toBe('El agente activo terminó bien su última corrida.');
  });
  it('fallos y parciales mandan: cuántos necesitan revisión', () => {
    expect(lineaSalud(['ok', 'fallo', 'parcial'])).toBe('2 agentes necesitan revisión.');
    expect(lineaSalud(['fallo', 'sin_lectura'])).toBe('1 agente necesita revisión.');
  });
  it('una lectura fallida nunca cuenta como «bien»', () => {
    expect(lineaSalud(['ok', 'sin_lectura'])).toBe('No se pudo leer el estado de 1 agente.');
  });
});
