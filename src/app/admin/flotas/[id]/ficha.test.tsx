import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/', useSearchParams: () => new URLSearchParams() }));

import { Ficha360, encabezadoFicha, cifrasFicha } from './ficha';
import type { FichaCliente } from '@/lib/admin/ficha-cliente';
import { armarPersonas } from '@/lib/admin/personas';
import { casillasDeArranque } from '@/lib/admin/arranque';

const FICHA: FichaCliente = {
  tenant: { id: 't-1', nombre: 'ACME', plan: 'demo', creadoEn: '2026-08-05T00:00:00Z' },
  origen: null, origenLegible: true,
  operacion: { viajesLiquidados: 3, montoComprobado: 1000, porRevisar: 1 } as FichaCliente['operacion'],
  pmf: null, consumoIa: null, suscripcion: null, suscripcionLegible: true, facturasSaas: [], tickets: [], corridas: [],
};

it('Fase 4f: trae cinco secciones (la baja vive en Equipo, en una línea) y el slot de plan reubicado en "Plan y cobro"', () => {
  const html = renderToStaticMarkup(<Ficha360 f={FICHA} gestionPlan={<span>SLOT-PLAN</span>} />);
  for (const s of ['Resumen', 'Equipo', 'Plan y cobro', 'Arranque y fiscal']) expect(html).toContain(s);
  expect((html.match(/<section id="ficha-/g) ?? []).length).toBe(4); // sin controles que administrar, la sección no se pinta vacía
  expect(html).not.toContain('id="ficha-baja"');
  expect(html).not.toContain('Suspender la flota completa en un paso');
  expect(html).not.toContain('class="adm-eyebrow"');
  expect(html).toContain('Administrar el plan'); // el slot vive en su modal
});

it('el encabezado lleva el nombre de la flota, el volver y el acceso a su panel', () => {
  const e = encabezadoFicha(FICHA);
  const html = renderToStaticMarkup(<>{e.acciones}</>);
  expect(e.titulo).toBe('ACME');
  expect(e.apoyo).toContain('Plan demo');
  expect(html).toContain('href="/admin/flotas"');
  expect(html).toContain('/dashboard?tenant=t-1&amp;rol=flota_admin');
});

it('las cuatro cifras de la ficha dicen «No se pudo leer» cuando la lectura falló, nunca cero', () => {
  const cifras = cifrasFicha({ ...FICHA, operacion: null, consumoIa: null });
  expect(cifras).toHaveLength(4);
  expect(cifras.every((c) => c.valor === null && c.sub === 'No se pudo leer')).toBe(true);
  expect(cifrasFicha(FICHA)[0].valor).toBe(3);
});

it('lo que no se pudo leer lo dice, no pinta cero', () => {
  const html = renderToStaticMarkup(<Ficha360 f={{ ...FICHA, operacion: null, consumoIa: null, tickets: null, corridas: null }} personas={null} arranque={null} />);
  expect(html).toContain('No se pudieron leer los tickets');
  expect(html).toContain('No se pudo leer el equipo');
  expect(html).toContain('No se pudo leer el arranque');
});

it('el equipo de la flota dice nunca entró / sin dato según se haya podido medir', () => {
  const personas = armarPersonas([{ id: 'a', email: 'a@x.mx', nombre: 'Ana', rol: 'flota_admin', tenant_id: 't-1', activo: true, desactivado_en: null, tenant: null }],
    new Map([['a', { lastSignInAt: null }]]));
  expect(renderToStaticMarkup(<Ficha360 f={FICHA} personas={personas} accesoLegible />)).toContain('Nunca entró');
  const ciego = armarPersonas([{ id: 'a', email: 'a@x.mx', nombre: 'Ana', rol: 'flota_admin', tenant_id: 't-1', activo: true, desactivado_en: null, tenant: null }], null);
  const html = renderToStaticMarkup(<Ficha360 f={FICHA} personas={ciego} accesoLegible={false} />);
  expect(html).toContain('Sin dato');
  expect(html).not.toContain('Nunca entró');
  // «Gestionar en equipo» vive UNA vez, en el encabezado de la ficha (ya no se repite en la tarjeta ni en la baja).
  expect(html).not.toContain('/admin/equipo?flota=t-1');
  expect(renderToStaticMarkup(<>{encabezadoFicha(FICHA).acciones}</>)).toContain('/admin/equipo?flota=t-1');
});

it('el arranque pinta las casillas con su enlace de resolución', () => {
  const casillas = casillasDeArranque({ id: 't-1', viajes: 0, politicaPropia: false, telefono: null, telefonosLegibles: true, onboarding: null });
  const html = renderToStaticMarkup(<Ficha360 f={FICHA} arranque={{ casillas }} />);
  expect(html).toContain('/dashboard/politicas?tenant=t-1');
  expect(html).toContain('Sin dato');
});

it('los agentes en «Próximamente»: se nombran, se pueden cambiar, y si no se pudieron leer se dice y no se ofrece el botón', () => {
  const accion = vi.fn();
  const con = renderToStaticMarkup(<Ficha360 f={FICHA} agentesProximamente={['peajes']} accionAgenteProximamente={accion} />);
  expect(con).toContain('Agentes en «Próximamente»');
  expect(con).toContain('Conciliación de peajes');
  expect(con).toContain('Cambiar');
  const ilegible = renderToStaticMarkup(<Ficha360 f={FICHA} agentesProximamente={null} accionAgenteProximamente={accion} />);
  expect(ilegible).toContain('No se pudo leer');
  expect(ilegible).not.toContain('Cambiar');
});
