import { describe, expect, it } from 'vitest';
import { corpusContador } from './contador';

describe('A70-AGE-01: la tabla semanal de cuotas dice hasta dónde llega', () => {
  it('pasada la última semana capturada, la ficha viaja marcada', () => {
    expect(corpusContador(new Date('2027-06-01T18:00:00Z'))).toMatch(/DATOS SOLO HASTA EL \d{4}-\d{2}-\d{2}/);
  });
  it('dentro de las semanas capturadas no se marca', () => {
    expect(corpusContador(new Date('2026-08-01T18:00:00Z'))).not.toContain('DATOS SOLO HASTA');
  });
});
