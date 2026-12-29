import { describe, it, expect } from 'vitest';
import { leerVentana } from './ventana';

/** Una base que recorta a 1,000 filas por respuesta, como PostgREST con `max_rows`. */
function base(total: number, conCount = true) {
  const pedidos: Array<[number, number]> = [];
  const construir = async (desde: number, hasta: number) => {
    pedidos.push([desde, hasta]);
    const n = Math.max(0, Math.min(hasta - desde + 1, 1000, total - desde));
    return { data: Array.from({ length: n }, (_, i) => ({ id: desde + i })), error: null, count: conCount ? total : null };
  };
  return { construir, pedidos };
}

describe('leerVentana', () => {
  it('lee más allá de max_rows: 2,300 filas con tope 5,000 llegan completas y sin rótulo de truncada', async () => {
    const { construir, pedidos } = base(2300);
    const r = await leerVentana(construir, 5000, 'x');
    expect(r.filas).toHaveLength(2300);
    expect(new Set(r.filas.map((f) => f.id)).size).toBe(2300);
    expect(r.truncado).toBe(false);
    expect(pedidos).toHaveLength(3);
  });

  it('con más filas que el tope entrega EXACTAMENTE el tope y lo declara truncado', async () => {
    const r = await leerVentana(base(7000).construir, 5000, 'x');
    expect(r.filas).toHaveLength(5000);
    expect(r.truncado).toBe(true);
  });

  it('sin conteo, llegar llena cuenta como truncada', async () => {
    expect((await leerVentana(base(5000, false).construir, 5000, 'x')).truncado).toBe(true);
    expect((await leerVentana(base(10, false).construir, 5000, 'x')).truncado).toBe(false);
  });

  it('un error de la base LANZA, no se lee como ventana vacía', async () => {
    await expect(leerVentana(async () => ({ data: null, error: { message: 'caída' } }), 5000, 'x')).rejects.toThrow(/caída/);
  });
});
