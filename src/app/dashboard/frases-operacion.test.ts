import { describe, it, expect } from 'vitest';
import { fraseDespacho, fraseRegistro, fraseHuerfanos } from './frases-operacion';

describe('la frase del día de Operación: null se dice, nunca se escribe 0', () => {
  it('Despacho', () => {
    expect(fraseDespacho({ activos: null, porAsignar: 0, sinUnidad: 0 })).toBe('No se pudo leer el tablero de despacho.');
    expect(fraseDespacho({ activos: 0, porAsignar: 0, sinUnidad: 0 })).toBe('Ningún viaje en curso ni por asignar.');
    expect(fraseDespacho({ activos: 3, porAsignar: 1, sinUnidad: 2 })).toBe('Hoy: 3 en curso, 1 por asignar y 2 sin unidad.');
  });
  it('Registro', () => {
    expect(fraseRegistro({ total: null, enCurso: 1 })).toBe('No se pudo contar el registro de viajes.');
    expect(fraseRegistro({ total: 0, enCurso: 0 })).toBe('Todavía no hay viajes en el registro.');
    expect(fraseRegistro({ total: 1, enCurso: 1 })).toBe('1 viaje en el registro; 1 en curso.');
    expect(fraseRegistro({ total: 1250, enCurso: 3 })).toBe('1,250 viajes en el registro; 3 en curso.');
  });
  it('Sin viaje', () => {
    expect(fraseHuerfanos({ total: null, sinMonto: 0 })).toBe('No se pudo contar los comprobantes sin viaje.');
    expect(fraseHuerfanos({ total: 0, sinMonto: 0 })).toBe('Ningún comprobante espera viaje.');
    expect(fraseHuerfanos({ total: 1, sinMonto: 0 })).toBe('1 comprobante espera viaje.');
    expect(fraseHuerfanos({ total: 5, sinMonto: 2 })).toBe('5 comprobantes esperan viaje. 2 sin monto legible.');
  });
});
