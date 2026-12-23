import { describe, it, expect } from 'vitest';
import { globosQueCaben } from './globos';

describe('globosQueCaben', () => {
  it('si dos chocan se queda el primero (el mayor) y el que no choca sigue', () => {
    expect(globosQueCaben([{ x: 0, y: 0, lado: 60 }, { x: 30, y: 0, lado: 30 }, { x: 200, y: 0, lado: 30 }])).toEqual([true, false, true]);
  });
  it('uno oculto no estorba a los demás', () => {
    expect(globosQueCaben([{ x: 0, y: 0, lado: 40 }, { x: 35, y: 0, lado: 40 }, { x: 70, y: 0, lado: 40 }])).toEqual([true, false, true]);
  });
  it('al acercar (centros separados) caben todos', () => {
    expect(globosQueCaben([{ x: 0, y: 0, lado: 40 }, { x: 80, y: 0, lado: 40 }])).toEqual([true, true]);
  });
});
