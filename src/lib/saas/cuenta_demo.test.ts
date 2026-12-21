import { describe, it, expect } from 'vitest';
import { esCuentaDemo, PATRON_LIKE_CUENTA_DEMO } from './cuenta_demo';

describe('esCuentaDemo', () => {
  it('reconoce el prefijo «DEMO » sin distinguir mayúsculas', () => {
    expect(esCuentaDemo('DEMO GENERAL')).toBe(true);
    expect(esCuentaDemo('Demo transportes')).toBe(true);
    expect(esCuentaDemo('demo flota regional')).toBe(true);
  });
  it('no confunde flotas reales ni valores que no son texto', () => {
    expect(esCuentaDemo('Demoledora del Norte')).toBe(false);
    expect(esCuentaDemo('Transportes Demo')).toBe(false);
    expect(esCuentaDemo(null)).toBe(false);
  });
  it('el patrón para ilike es el prefijo seguido de %', () => {
    expect(PATRON_LIKE_CUENTA_DEMO).toBe('DEMO %');
  });
});
