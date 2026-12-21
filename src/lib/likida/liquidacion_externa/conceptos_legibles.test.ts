import { describe, expect, it } from 'vitest';
import { conceptosLegibles } from './conceptos_legibles';
import { CONFIG_CORREO_POR_DEFECTO, type ConfigCorreo } from './repo_correo';

const CRUDO = [
  { tipo: 'percepcion' as const, descripcion: 'SUELDO FIJO SEM', monto: 1000 },
  { tipo: 'percepcion' as const, descripcion: 'KM CARGADO', monto: 250.5 },
  { tipo: 'percepcion' as const, descripcion: 'KM VACIO', monto: 49.5 },
  { tipo: 'deduccion' as const, descripcion: 'PRESTAMO', monto: 300 },
];
const config: ConfigCorreo = {
  ...CONFIG_CORREO_POR_DEFECTO, agruparViaje: true, etiquetaViaje: 'Pago por viaje', conceptosViaje: ['KM CARGADO', 'KM VACIO'],
  renombres: [{ patron: '^SUELDO FIJO SEM$', a: 'Sueldo de la semana' }],
};
const suma = (r: Array<{ monto: number }>) => r.reduce((s, x) => s + x.monto, 0);

describe('conceptosLegibles', () => {
  it('nombra y agrupa como el Excel del operador, y la suma no cambia', () => {
    const v = conceptosLegibles(CRUDO, 'foraneo', config);
    expect(v.percepciones.map((r) => r.descripcion)).toEqual(expect.arrayContaining(['Sueldo de la semana', 'Pago por viaje']));
    expect(v.percepciones).toHaveLength(2);
    expect(suma(v.percepciones)).toBeCloseTo(1300, 2);
    expect(v.deducciones).toEqual([{ descripcion: 'PRESTAMO', monto: 300 }]);
  });
  it('sin configuración leída los renglones van como llegaron', () => {
    expect(conceptosLegibles(CRUDO, 'foraneo', null).percepciones.map((r) => r.descripcion)).toEqual(['SUELDO FIJO SEM', 'KM CARGADO', 'KM VACIO']);
  });
});
