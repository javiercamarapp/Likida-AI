import { describe, it, expect } from 'vitest';
import { fraseDespacho, fraseRegistro, fraseHuerfanos, fraseJornada, chipJornada, obligacionJornada } from './frases-operacion';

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

describe('Jornada: la obligación del 1-ene-2027 siempre a la vista', () => {
  const dic21 = Date.UTC(2026, 11, 21, 18); // 21-dic-2026, 12:00 en el centro de México
  const ene2 = Date.UTC(2027, 0, 2, 18);
  it('cuenta los días que faltan y deja de contar al entrar en vigor (medianoche del centro de México)', () => {
    expect(obligacionJornada(dic21)).toEqual({ vigente: false, dias: 11 });
    expect(obligacionJornada(Date.UTC(2027, 0, 1, 5, 59)).vigente).toBe(false);
    expect(obligacionJornada(Date.UTC(2027, 0, 1, 6)).vigente).toBe(true);
  });
  it('la frase dice la fecha, lo que falta y lo registrado; sin lectura no afirma cero', () => {
    expect(fraseJornada({ ahora: dic21, registradas: 0 })).toBe('El registro de jornada es obligatorio desde el 1 de enero de 2027: faltan 11 días. Sin jornadas registradas en el periodo.');
    expect(fraseJornada({ ahora: ene2, registradas: 12 })).toBe('El registro de jornada es obligatorio desde el 1 de enero de 2027. Jornadas registradas en el periodo: 12.');
    expect(fraseJornada({ ahora: ene2, registradas: null })).toContain('No se pudo leer el registro.');
  });
  it('el chip: en vigor sin registro es rojo, con registro verde, antes de la fecha ámbar si no registra; sin lectura, neutro', () => {
    expect(chipJornada({ ahora: ene2, registradas: 0 }).tono).toBe('bad');
    expect(chipJornada({ ahora: ene2, registradas: 3 }).tono).toBe('ok');
    expect(chipJornada({ ahora: dic21, registradas: 0 })).toEqual({ tono: 'warn', texto: 'Obligatorio a partir del 1-ene-2027' });
    expect(chipJornada({ ahora: dic21, registradas: null }).tono).toBe('neutral');
  });
});
