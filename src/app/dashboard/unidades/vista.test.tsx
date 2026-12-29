import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { UnidadRow } from '@/lib/likida/operacion';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), usePathname: () => '/dashboard/unidades', useSearchParams: () => new URLSearchParams() }));
const { VistaUnidades } = await import('./vista');

// La pantalla tiene que servir igual a una flota con todo capturado que a una de la que solo se conoce el número económico.
const soloEconomico = (n: number): UnidadRow => ({
  id: `u${n}`, numeroEconomico: `E-${n}`, placas: null, marca: null, modelo: null, anio: null, estado: 'disponible', kmActual: null,
  diasAlVencimiento: null, queVence: null, polizaVence: null, permisoSictVence: null, verificacionVence: null,
  gpsProveedor: null, gpsDeviceId: null, gpsVistoEn: null, ordenesAbiertas: 0, activo: true,
});
const completa: UnidadRow = {
  ...soloEconomico(1), placas: '11AA1A', marca: 'Volvo', modelo: 'VNL', anio: 2021, kmActual: 344912, diasAlVencimiento: -3, queVence: 'Verificación',
  polizaVence: '2027-06-01', permisoSictVence: '2027-01-08', verificacionVence: '2026-12-24', gpsProveedor: 'demo', gpsDeviceId: 'd1', gpsVistoEn: '2026-12-26T10:00:00Z',
};
const nada = async () => null;

function pintar(filas: UnidadRow[], extra: Partial<ComponentProps<typeof VistaUnidades>> = {}, total = filas.length) {
  return renderToStaticMarkup(
    <VistaUnidades pag={{ filas, pagina: 1, paginas: Math.ceil(total / 25), total, filtrados: total, q: '', editando: null }}
      elegida={filas[0]?.id ?? null} hoy="2026-12-27" bajas={[]} totalBajas={0}
      conteos={{ activas: total, vencidos: 0, porVencer: 0, vigentes: 0, sinDato: total }} totalActivasConocido puedeEditar
      guardar={nada} cambiarEstado={nada} sufijo="" camposOcultos={[]} proveedoresGps={[]} patios={[]} patioDelJefe={null} terminalPorUnidad={{}}
      editablePorUnidad={Object.fromEntries(filas.map((u) => [u.id, true]))} cargarUnidades={nada} plantillaCsv="" hrefPatios="/dashboard/patios" {...extra} />,
  );
}
/** El escenario, sin la lista ni los formularios. */
const escenario = (html: string) => /<section class="vh-esc[\s\S]*?<\/section>/.exec(html)?.[0] ?? '';
const veces = (html: string, texto: string) => html.split(texto).length - 1;

describe('una flota de la que solo se conoce el número económico', () => {
  const html = pintar(Array.from({ length: 25 }, (_, i) => soloEconomico(i + 1)), {}, 265);

  it('dice qué falta capturar una sola vez, sin una pared de «sin dato»', () => {
    const e = escenario(html);
    for (const f of ['Falta capturar', 'Placas', 'Marca y modelo', 'Póliza', 'Permiso SICT', 'Verificación', 'Rastreo GPS']) expect(veces(e, f), f).toBe(1);
    expect(e).toContain('Completar su ficha');
    // El odómetro es lo único que se dice «sin dato»; la lista no lo repite por renglón.
    expect(veces(html, 'sin dato')).toBe(1);
    expect(veces(html, 'Sin papeles capturados')).toBe(0);
    expect(html).toContain('Ninguna unidad de esta página tiene papeles capturados.');
  });

  it('no inventa: ni «0 km», ni «Vigente», ni «En regla» en el escenario', () => {
    expect(escenario(html)).not.toMatch(/\b0 km|Vigente|En regla|Vence/);
  });

  it('declara el total real y pagina', () => {
    expect(html).toContain('25 de 265');
    expect(html).toContain('Siguiente');
  });
});

describe('la unidad elegida', () => {
  it('los tres papeles salen por separado, cada uno con su estado y su fecha', () => {
    const e = escenario(pintar([completa]));
    expect(e).toContain('Venció hace 3 días');
    expect(e).toContain('Vence en 12 días');
    expect(e).toContain('Vigente');
    expect(e).toContain('24 dic 2026');
    expect(e).toContain('344,912 km');
    expect(e).not.toContain('Falta capturar');
  });

  it('elegir otra cambia el escenario y marca su renglón; el enlace conserva el tenant', () => {
    const html = pintar([completa, soloEconomico(2)], { elegida: 'u2', sufijo: '?tenant=t9' });
    expect(escenario(html)).toContain('E-2');
    expect(html).toMatch(/<a[^>]*aria-current="true"[^>]*unidad=u2|<a[^>]*unidad=u2[^>]*aria-current="true"/);
    expect(veces(html, 'aria-current="true"')).toBe(1);
    expect(html).toContain('/dashboard/unidades?tenant=t9&amp;p=1&amp;unidad=u1');
    expect(escenario(html)).toContain('editar=u2');
  });

  it('quien no puede corregirla ve la ficha, no «completar»', () => {
    const e = escenario(pintar([soloEconomico(1)], { editablePorUnidad: { u1: false } }));
    expect(e).toContain('Ver ficha');
    expect(e).not.toContain('Completar su ficha');
  });

  it('una fecha ilegible cuenta como falta, no como «vence hoy»', () => {
    const e = escenario(pintar([{ ...completa, polizaVence: 'x' }]));
    expect(e).toContain('Falta capturar');
    expect(e).not.toContain('Vence hoy');
  });
});

it('la última posición del GPS se fecha en hora de México: 02:00 UTC del 27 es la noche del 26', () => {
  const nocturna = { ...completa, gpsVistoEn: '2026-12-27T02:00:00Z' };
  const html = pintar([nocturna], { pag: { filas: [nocturna], pagina: 1, paginas: 1, total: 1, filtrados: 1, q: '', editando: 'u1' } });
  expect(html).toContain('última posición 26 dic 2026');
  expect(html).toContain('la última posición de esta unidad llegó el 26 dic 2026');
  expect(html).not.toContain('2026-12-27');
});

it('sin unidades no hay escenario: se invita a darlas de alta', () => {
  const html = pintar([], { conteos: { activas: 0, vencidos: 0, porVencer: 0, vigentes: 0, sinDato: 0 } });
  expect(escenario(html)).toBe('');
  expect(html).toContain('Todavía no hay unidades');
});
