import { describe, expect, it } from 'vitest';
import { NIVELES_URGENCIA, nivelPuntaje, nivelUrgencia, puntajeDe } from './color';

const p = (urgencia: number, estado = 'contactado', ultimoToque: string | null = null) => ({ urgencia, estado, ultimoToque });

describe('nivel de urgencia (mismos cortes que el atajo «Urgentes» y el filtro de urgencia mínima)', () => {
  it('70 o más es urgente; de 50 a 69, atención', () => {
    expect(nivelUrgencia(p(70))).toBe('urgente');
    expect(nivelUrgencia(p(100))).toBe('urgente');
    expect(nivelUrgencia(p(69))).toBe('atencion');
    expect(nivelUrgencia(p(50))).toBe('atencion');
  });
  it('por debajo de 50: al día si ya se le tocó, frío si no', () => {
    expect(nivelUrgencia(p(49, 'contactado', '2026-11-01T00:00:00.000Z'))).toBe('aldia');
    expect(nivelUrgencia(p(0))).toBe('frio');
  });
  it('un cierre no pide acción y un perdido tampoco, aunque su número sea alto', () => {
    expect(nivelUrgencia(p(95, 'won'))).toBe('aldia');
    expect(nivelUrgencia(p(95, 'cerrado'))).toBe('aldia');
    expect(nivelUrgencia(p(95, 'lost'))).toBe('frio');
    expect(nivelUrgencia(p(95, 'perdido'))).toBe('frio');
  });
  it('los cuatro niveles existen y son distintos', () => {
    expect(new Set(NIVELES_URGENCIA).size).toBe(4);
  });
});

describe('puntaje del anillo y del punto', () => {
  const x = { urgencia: 71, cierre: 62, similitudIcpPct: 53, necesidadPct: 44, completitud: 35 };
  it('es el mismo porcentaje que ordena la lista; «recientes» no tiene uno propio y enseña la urgencia', () => {
    expect((['urgencia', 'cierre', 'similitud', 'necesidad', 'completos', 'recientes'] as const).map((o) => puntajeDe(x, o))).toEqual([71, 62, 53, 44, 35, 71]);
  });
  it('los cortes son los mismos que los de urgencia: 70 y 50', () => {
    expect([100, 70, 69, 50, 49, 0].map(nivelPuntaje)).toEqual(['alto', 'alto', 'medio', 'medio', 'bajo', 'bajo']);
  });
});
