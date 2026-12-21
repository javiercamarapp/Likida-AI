import { describe, expect, it } from 'vitest';
import { FRACCION_VIVOS, PULSO_MAX, PULSO_MIN, deriva, esPuntoVivo, pulsoPunto, ruidoCelda } from './pixeles-ritmo';

// El ritmo del campo de puntos del chat: deriva lenta y pulso leve en una minoría de puntos. Puro y determinista (el cuadro de
// «reducir movimiento» es el de t = 0 y tiene que salir igual cada vez).
const rejilla = () => {
  const celdas: Array<[number, number]> = [];
  for (let x = 0; x < 1440; x += 10) for (let y = 0; y < 900; y += 10) celdas.push([x, y]);
  return celdas;
};

describe('pixeles-ritmo', () => {
  it('el ruido por celda es estable y cae en [0, 1)', () => {
    for (const [x, y] of rejilla().slice(0, 500)) {
      const r = ruidoCelda(x, y, 1);
      expect(r).toBe(ruidoCelda(x, y, 1));
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(1);
    }
  });

  it('solo una minoría de puntos pulsa (cerca del 12 %)', () => {
    const celdas = rejilla();
    const vivos = celdas.filter(([x, y]) => esPuntoVivo(x, y)).length / celdas.length;
    expect(vivos).toBeGreaterThan(FRACCION_VIVOS * 0.6);
    expect(vivos).toBeLessThan(FRACCION_VIVOS * 1.4);
  });

  it('los puntos quietos no cambian nunca; los vivos oscilan dentro de su banda', () => {
    const celdas = rejilla().slice(0, 3000);
    const quieto = celdas.find(([x, y]) => !esPuntoVivo(x, y))!;
    const vivo = celdas.find(([x, y]) => esPuntoVivo(x, y))!;
    const valores = Array.from({ length: 120 }, (_, i) => pulsoPunto(vivo[0], vivo[1], i * 50));
    for (let i = 0; i < 120; i++) expect(pulsoPunto(quieto[0], quieto[1], i * 50)).toBe(1);
    for (const v of valores) { expect(v).toBeGreaterThanOrEqual(PULSO_MIN); expect(v).toBeLessThanOrEqual(PULSO_MAX); }
    expect(Math.max(...valores) - Math.min(...valores)).toBeGreaterThan(0.3); // en 6 s se ve moverse
  });

  it('en t = 0 (el cuadro único de «reducir movimiento») el resultado es determinista', () => {
    const a = rejilla().slice(0, 800).map(([x, y]) => pulsoPunto(x, y, 0));
    const b = rejilla().slice(0, 800).map(([x, y]) => pulsoPunto(x, y, 0));
    expect(a).toEqual(b);
  });

  it('la deriva está acotada por su amplitud y vale 0 en t = 0 sin fase', () => {
    expect(deriva(0, 0.0003, 0.08)).toBe(0);
    for (let t = 0; t < 60_000; t += 997) expect(Math.abs(deriva(t, 0.0003, 0.08, 1))).toBeLessThanOrEqual(0.08);
  });
});
