import { describe, expect, it } from 'vitest';
import type { ViajeCcp } from '@/lib/likida/carta_porte_datos';
import { escenaDeViaje, RENGLONES_VISIBLES } from './escena';

const viaje = (pesos: Array<number | null>, over: Record<string, unknown> = {}) => ({
  viajeId: 'v1', folio: 'F-1', origen: 'Mérida', destino: 'Puebla', unidadEconomico: 'T-1', operadorNombre: null,
  mercancias: pesos.map((pesoKg, i) => ({ id: `m${i}`, descripcion: `Bulto ${i}`, pesoKg, materialPeligroso: i === 0 })),
  checklist: { faltanTransportista: 1, faltanCliente: 3 }, datos: { unidad: null }, ...over,
} as unknown as ViajeCcp);
const enlaces = { hrefViaje: '/v', hrefBorrador: '/b' };

describe('el viaje que enseña el protagonista de Carta Porte', () => {
  it('suma el peso solo si todos los renglones lo declaran', () => {
    expect(escenaDeViaje(viaje([1000, 500]), enlaces)).toMatchObject({ pesoTotal: '1,500', sinPeso: 0, totalRenglones: 2 });
  });
  it('con un peso sin capturar no hay total: se cuenta cuántos faltan y ese renglón queda sin dato, no en 0', () => {
    const e = escenaDeViaje(viaje([1000, null]), enlaces);
    expect(e).toMatchObject({ pesoTotal: null, sinPeso: 1 });
    expect(e.carga[1].peso).toBeNull();
  });
  it('sin mercancía no hay peso que afirmar', () => {
    expect(escenaDeViaje(viaje([]), enlaces)).toMatchObject({ pesoTotal: null, totalRenglones: 0, carga: [] });
  });
  it('enseña pocos renglones pero suma y cuenta todos', () => {
    const e = escenaDeViaje(viaje([1, 1, 1, 1, 1]), enlaces);
    expect(e.carga).toHaveLength(RENGLONES_VISIBLES);
    expect(e).toMatchObject({ totalRenglones: 5, pesoTotal: '5', transportista: '17 / 18', cliente: '16 / 19' });
  });
});
