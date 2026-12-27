import { describe, it, expect, vi } from 'vitest';
import { montarTurnstile, type ApiTurnstile } from './turnstile-ciclo';

const caja = {} as HTMLElement;
function doble() {
  let n = 0;
  return { render: vi.fn(() => `w${++n}`), reset: vi.fn(), remove: vi.fn() } satisfies ApiTurnstile;
}

describe('ciclo del widget de Turnstile', () => {
  it('con el script ya cargado (segunda pantalla sin recargar) dibuja al montar', () => {
    const api = doble(); const alCargar = vi.fn();
    montarTurnstile({ caja, llave: 'k', api: () => api, alCargar });
    expect(api.render).toHaveBeenCalledWith(caja, expect.objectContaining({ sitekey: 'k' }));
    expect(alCargar).not.toHaveBeenCalled();
  });

  it('sin el script espera a que cargue y dibuja una sola vez', () => {
    const api = doble(); let hay = false; let listo = () => {};
    montarTurnstile({ caja, llave: 'k', api: () => (hay ? api : undefined), alCargar: (f) => { listo = f; } });
    expect(api.render).not.toHaveBeenCalled();
    hay = true; listo(); listo();
    expect(api.render).toHaveBeenCalledTimes(1);
  });

  it('renueva el token del widget dibujado y lo quita al desmontar', () => {
    const api = doble();
    const c = montarTurnstile({ caja, llave: 'k', api: () => api, alCargar: () => {} });
    c.renovar(); expect(api.reset).toHaveBeenCalledWith('w1');
    c.desmontar(); expect(api.remove).toHaveBeenCalledWith('w1');
    c.renovar(); expect(api.reset).toHaveBeenCalledTimes(1);
  });

  it('desmontado antes de que cargue el script no dibuja en un hueco que ya no existe', () => {
    const api = doble(); let hay = false; let listo = () => {};
    const c = montarTurnstile({ caja, llave: 'k', api: () => (hay ? api : undefined), alCargar: (f) => { listo = f; } });
    c.desmontar(); hay = true; listo();
    expect(api.render).not.toHaveBeenCalled();
  });
});
