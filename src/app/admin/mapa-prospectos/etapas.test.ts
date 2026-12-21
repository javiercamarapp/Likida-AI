import { describe, expect, it } from 'vitest';
import { COLOR_EMBUDO } from '@/lib/admin/prospectos-mapa-client';
import { TRANSICIONES_PROSPECTO } from '@/lib/likida/vendedores';
import { ORDEN_EMBUDO, PASOS, PASO_PERDIDO, esPaso, etapaVisible, siguienteEtapa } from './etapas';

describe('etapas del embudo', () => {
  it('toda etapa que puede guardar la base tiene su lugar en el filtro', () => {
    for (const e of Object.keys(COLOR_EMBUDO)) expect(ORDEN_EMBUDO as readonly string[], e).toContain(etapaVisible(e));
  });
  it('ninguna etapa cuenta en dos pasos del embudo', () => {
    const todas = [...PASOS, PASO_PERDIDO].flatMap((p) => [...p.estados]);
    expect(new Set(todas).size).toBe(todas.length);
  });
  it('un chip está encendido solo si el filtro es exactamente el suyo', () => {
    expect(esPaso(new Set(['won', 'cerrado']), ['won', 'cerrado'])).toBe(true);
    expect(esPaso(new Set(['won']), ['won', 'cerrado'])).toBe(false);
    expect(esPaso(null, ['won'])).toBe(false);
  });
  it('«avanzar» solo propone un cambio que el servidor permite, nunca perder ni retroceder', () => {
    for (const [de, destinos] of Object.entries(TRANSICIONES_PROSPECTO)) {
      const a = siguienteEtapa(de, TRANSICIONES_PROSPECTO);
      if (a === null) continue;
      expect(destinos as readonly string[], de).toContain(a);
      expect(a).not.toBe('lost');
    }
    expect(siguienteEtapa('nuevo', TRANSICIONES_PROSPECTO)).toBe('contactado');
    expect(siguienteEtapa('won', TRANSICIONES_PROSPECTO)).toBeNull();
    expect(siguienteEtapa('lost', TRANSICIONES_PROSPECTO)).toBeNull();
  });
});
