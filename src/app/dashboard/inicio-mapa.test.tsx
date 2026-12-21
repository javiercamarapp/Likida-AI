import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

// Datos 100 % sintéticos.
vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard', useSearchParams: () => new URLSearchParams(''), useRouter: () => ({ refresh() {}, replace() {}, push() {} }) }));
const leer = vi.hoisted(() => vi.fn());
vi.mock('./inicio-mapa-datos', async (o) => ({ ...(await o<Record<string, unknown>>()), leerMapaInicio: (...a: unknown[]) => leer(...a) }));
vi.mock('@/app/ui-v2/mapa/mapa-seguimiento', () => ({
  MapaSeguimiento: ({ nota, camiones }: { nota: string; camiones: unknown[] }) => <div data-mapa={camiones.length}>{nota}</div>,
}));

const { InicioMapa, rolVeMapa } = await import('./inicio-mapa');

const pintar = async (rol: string) => {
  const el = (await InicioMapa({ tenantId: 't-1', rol, perfil: null, sufijo: '', ahora: 0, idioma: 'es' })) as ReactElement | null;
  return el ? renderToStaticMarkup(el) : '';
};
const CAMION = { id: 'a', etiqueta: 'U-1', lat: 19.4, lng: -99.1, detalle: 'V-1 · hace 3 min' };

beforeEach(() => leer.mockReset());

describe('InicioMapa', () => {
  it('quien no ve rutas (contador, nómina) no recibe mapa ni se consulta nada', async () => {
    expect(rolVeMapa('contador')).toBe(false);
    expect(await pintar('contador')).toBe('');
    expect(await pintar('nomina')).toBe('');
    expect(leer).not.toHaveBeenCalled();
  });
  it('sin unidades en ruta con posición: nada (ni un mapa vacío)', async () => {
    leer.mockResolvedValue({ estado: 'ok', camiones: [], rutas: [], conUnidad: 4 });
    expect(await pintar('flota_admin')).toBe('');
  });
  it('con camiones: el mapa, la píldora «N con GPS» (no «en ruta»: la frase del día cuenta todos los viajes en ruta, la píldora solo los que reportan posición) y el pie que dice cuántos reportaron y qué es la línea', async () => {
    leer.mockResolvedValue({ estado: 'ok', camiones: [CAMION], rutas: [{ id: 'r', puntos: [[-100, 25], [-99.1, 19.4]] }], conUnidad: 3 });
    const h = await pintar('flota_admin');
    expect(h).toContain('Unidades en ruta');
    expect(h).toContain('data-mapa="1"');
    expect(h).toContain('1 con GPS');
    expect(h).not.toContain('1 en ruta');
    expect(h).toContain('1 de 3 unidades con viaje abierto reportaron posición en las últimas 24 h.');
    expect(h).toContain('no son el recorrido medido');
    // El enlace va directo a En vivo (donde vive el mapa completo), no al redirect de /dashboard/mapa.
    expect(h).toContain('/dashboard/viajes-en-vivo');
    expect(h).not.toContain('/dashboard/mapa');
  });
  it('lectura caída: lo dice, nunca afirma que no hay nadie en ruta', async () => {
    leer.mockResolvedValue({ estado: 'error' });
    const h = await pintar('flota_admin');
    expect(h).toContain('No se pudo leer la posición de las unidades.');
    expect(h).not.toContain('data-mapa');
    expect(h).not.toContain('reportaron posición');
  });
});
