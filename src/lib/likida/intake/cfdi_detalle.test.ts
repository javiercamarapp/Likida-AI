import { describe, it, expect } from 'vitest';
import {
  declaraIva, descuadreDeCfdi, fechaDeCfdi, impuestosLocales, leerDescripcionPrimerConcepto, leerEmisorNombre,
} from './cfdi_detalle';

describe('lectura lineal del XML (F45/F151)', () => {
  it('textos hostiles grandes se leen en tiempo acotado', () => {
    const N = 200_000;
    const casos = ['<Concepto '.repeat(N), '<cfdi:Traslado Impuesto="002" '.repeat(N / 4), '<Emisor'.repeat(N), '<!--'.repeat(N), `<Concepto ${'a '.repeat(N)}>`, '<'.repeat(N)];
    const antes = performance.now();
    for (const x of casos) {
      expect(leerDescripcionPrimerConcepto(x)).toBeNull();
      expect(leerEmisorNombre(x)).toBeNull();
      expect(declaraIva(x)).toBe(false);
      expect(impuestosLocales(x)).toEqual({ traslados: 0, retenciones: 0 });
    }
    expect(performance.now() - antes).toBeLessThan(5_000);
  });

  it('lo que está en un comentario, un CDATA o dentro de un atributo no es un elemento', () => {
    const real = '<cfdi:Concepto Descripcion="Real"/>';
    expect(leerDescripcionPrimerConcepto(`<!-- <Concepto Descripcion="Falsa"/> -->${real}`)).toBe('Real');
    expect(leerDescripcionPrimerConcepto(`<a><![CDATA[<Concepto Descripcion="Falsa"/>]]></a>${real}`)).toBe('Real');
    expect(leerDescripcionPrimerConcepto(`<a x="<Concepto Descripcion='Falsa'/>"/>${real}`)).toBe('Real');
  });

  it('comillas simples, espacios y otros prefijos de espacio de nombres son XML válido', () => {
    expect(leerEmisorNombre("<x:Emisor Rfc='A'\n Nombre = 'Taller  Norte'/>")).toBe('Taller Norte');
  });

  it('los saltos de línea, también como entidad, quedan en una sola línea', () => {
    expect(leerDescripcionPrimerConcepto('<Concepto Descripcion="Flete\r=1+1&#13;&#x0A;fin &amp;lt;"/>')).toBe('Flete =1+1 fin &lt;');
  });
});

describe('descuadreDeCfdi (F125)', () => {
  const base = { subTotal: 1000, descuento: 0, total: 1160, ivaTraslado: 160 };
  it('cuadra al centavo, con descuento, IEPS, retenciones e impuestos locales', () => {
    expect(descuadreDeCfdi(base, '')).toBeNull();
    expect(descuadreDeCfdi({ ...base, total: 1160.01 }, '')).toBeNull();
    expect(descuadreDeCfdi({ subTotal: 1000, descuento: 100, ivaTraslado: 144, iepsTraslado: 10, ivaRetenido: 36, isrRetenido: 9, total: 1009 }, '')).toBeNull();
    expect(descuadreDeCfdi({ ...base, total: 1190 }, '<implocal:ImpuestosLocales TotaldeTraslados="30.00" TotaldeRetenciones="0.00"/>')).toBeNull();
  });
  it('subtotal o IVA cambiados se detectan y se dicen con cifras', () => {
    expect(descuadreDeCfdi({ ...base, subTotal: 500 }, '')).toMatch(/no cuadran.*660\.00.*1160\.00/);
  });
  it('negativos, no finitos o sin subtotal van a revisión', () => {
    expect(descuadreDeCfdi({ ...base, subTotal: -1000 }, '')).toMatch(/negativo/);
    expect(descuadreDeCfdi({ ...base, ivaTraslado: Infinity }, '')).toMatch(/fuera de rango/);
    expect(descuadreDeCfdi({ ...base, subTotal: undefined }, '')).toMatch(/subtotal/);
  });
});

it('fechaDeCfdi solo acepta días que existen', () => {
  expect(fechaDeCfdi('2026-02-28T10:00:00')).toBe('2026-02-28');
  for (const f of ['2026-02-30', '2026-13-01', 'ayer', '', undefined]) expect(fechaDeCfdi(f)).toBeNull();
});
