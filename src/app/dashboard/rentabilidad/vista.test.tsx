import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VistaRentabilidad } from './vista';
import type { Cobranza, Rentabilidad } from '@/lib/likida/comercial';
import { mxn } from '@/lib/formato';

// Fase 4c (una cifra, un lugar): la cartera por cobrar y lo vencido se ven en Facturación. Rentabilidad mide el margen y solo ENLAZA la
// cartera; las pruebas de la cartera paginada (?p=99 sobre 350 facturas) dejaron de aplicar aquí porque esa tabla ya no se pinta.
const RENTABILIDAD: Rentabilidad = {
  ingreso: 500_000, costoComprobado: 300_000, contribucion: 200_000,
  margenPct: 40, viajesConIngreso: 10, viajesSinIngreso: 0, viajesSinLiquidar: 0,
};
const COBRANZA: Cobranza = { facturas: [], total: 350, pagina: 1, porPagina: 100, porCobrar: 480_000, vencido: 120_000, sinCondiciones: 0 };

describe('VistaRentabilidad — el margen aquí, la cartera en Facturación', () => {
  it('con ingreso: tres cifras de margen, la frase con el margen medido y ni rastro de la cartera', () => {
    const html = renderToStaticMarkup(<VistaRentabilidad rentabilidad={{ ...RENTABILIDAD, viajesSinIngreso: 3 }} cobranza={COBRANZA} sufijo="?vista=demo" />);
    expect(html).toContain('Margen medido de');
    expect(html).toContain('3 viajes sin ingreso quedan fuera.');
    for (const v of [500_000, 300_000, 200_000]) expect(html).toContain(mxn(v));
    expect(html).not.toContain(mxn(480_000));
    expect(html).not.toContain('Cartera por cobrar');
    expect(html).toContain('href="/dashboard/facturacion?vista=demo"');
    expect(html).not.toMatch(/Qué se sabe|Qué no se sabe/);
  });

  it('sin ingreso capturado: sin tira de celdas vacías, la frase dice por qué y nunca $0', () => {
    const html = renderToStaticMarkup(
      <VistaRentabilidad rentabilidad={{ ...RENTABILIDAD, ingreso: 0, costoComprobado: 0, contribucion: 0, margenPct: null, viajesConIngreso: 0 }} cobranza={COBRANZA} sufijo="?vista=demo" />,
    );
    expect(html).not.toContain('rv-kpis');
    expect(html).toContain('Ningún viaje del periodo trae ingreso de flete capturado');
    expect(html).toContain('aria-label="Periodo de los viajes"');
    expect(html).toContain('periodo=30d');
    expect(html).not.toMatch(/\$0(\.00)?/);
  });

});

describe('periodo de Rentabilidad', () => {
  it('un ?periodo= desconocido cae al histórico y la ventana se calcula hacia atrás', async () => {
    const { periodoDe, desdeDelPeriodo } = await import('./periodo');
    expect(periodoDe('zzz')).toBe('todo');
    expect(periodoDe(undefined)).toBe('todo');
    expect(periodoDe('90d')).toBe('90d');
    expect(desdeDelPeriodo('todo')).toBeNull();
    expect(desdeDelPeriodo('30d', new Date('2026-11-11T00:00:00.000Z'))).toBe('2026-10-12T00:00:00.000Z');
  });
});
