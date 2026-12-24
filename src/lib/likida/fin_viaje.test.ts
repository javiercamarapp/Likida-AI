import { describe, it, expect } from 'vitest';
import { finEfectivoDelViaje, finParaCobros, ultimaMarcaDelViaje } from './fin_viaje';

const Z = 'America/Mexico_City';
const INI = '2026-03-02';
const v = (o: Record<string, unknown> = {}) => ({ fecha_fin: null, estatus: 'liquidado', ...o });

describe('fin_viaje', () => {
  it('fecha_fin manda sobre cualquier marca', () => {
    expect(finEfectivoDelViaje(v({ fecha_fin: '2026-03-03', regreso_en: '2026-03-09T18:00:00Z' }), INI, Z)).toBe('2026-03-03');
  });
  it('cerrado: la última marca en la zona de la flota; sin marcas, su día de inicio', () => {
    expect(finEfectivoDelViaje(v({ llegada_en: '2026-03-04T18:00:00Z', tms_llegada_en: '2026-03-06T03:00:00Z' }), INI, Z)).toBe('2026-03-05');
    expect(finEfectivoDelViaje(v(), INI, Z)).toBe(INI);
  });
  it('abierto: sin fin para eventos; para cobros cubre hasta su marca si la tiene', () => {
    const abierto = v({ estatus: 'abierto', tms_llegada_en: '2026-03-05T18:00:00Z' });
    expect(finEfectivoDelViaje(abierto, INI, Z)).toBeNull();
    expect(finParaCobros(abierto, INI, Z)).toBe('2026-03-05');
    expect(finParaCobros(v({ estatus: 'en_cuadre' }), INI, Z)).toBeNull();
  });
  it('una marca ilegible o anterior al inicio no cuenta', () => {
    expect(ultimaMarcaDelViaje(v({ llegada_en: 'x', descarga_en: '2026-02-01T18:00:00Z' }), INI, Z)).toBeNull();
  });
});
