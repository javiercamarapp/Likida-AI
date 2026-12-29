import { describe, expect, it } from 'vitest';
import { cifraSinMoneda, parsearCoordenadaMx } from './formato';

describe('parsearCoordenadaMx (A38-FE-01)', () => {
  it('lee la longitud de México, que siempre es negativa', () => {
    expect(parsearCoordenadaMx('-99.1332')).toBe(-99.1332);
    expect(parsearCoordenadaMx(' 19.4326 ')).toBe(19.4326);
  });
  it.each(['', '-', '--99.1', 'abc', '-abc'])('«%s» no es una coordenada', (t) => expect(parsearCoordenadaMx(t)).toBeNaN());
});

describe('cifraSinMoneda (A71-PRU-01)', () => {
  it('un cero con signo se imprime como cero', () => {
    expect(cifraSinMoneda(-0)).toBe('0.00');
    expect(cifraSinMoneda(-0.004)).toBe('0.00');
    expect(cifraSinMoneda(-1000.25)).toBe('-1,000.25');
  });
});
