import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Imita a Next: si hay valor guardado lo entrega SIEMPRE, aunque ya haya vencido.
const memo = new Map<string, unknown>();
vi.mock('next/cache', () => ({
  unstable_cache: (fn: (...a: never[]) => Promise<unknown>, llave: string[]) => async (...args: never[]) => {
    const k = JSON.stringify([llave, args]);
    if (!memo.has(k)) memo.set(k, await fn(...args));
    return memo.get(k);
  },
}));
const { cacheFresco, ventanaDe } = await import('./cache_fresco');

beforeEach(() => { memo.clear(); vi.stubEnv('NEXT_RUNTIME', 'nodejs'); vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 }); });
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

describe('cacheFresco', () => {
  it('dentro de la ventana lee una vez; pasada la ventana trae el dato nuevo a la primera', async () => {
    let total = 100;
    const fn = vi.fn(async (_flota: string) => total);
    const leer = cacheFresco(fn, 'k', 60);
    expect(await leer('t-A')).toBe(100);
    total = 150;
    expect(await leer('t-A')).toBe(100);
    vi.setSystemTime(Date.now() + 60_000);
    expect(await leer('t-A')).toBe(150);
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('si el recálculo falla, lanza: no entrega el número viejo', async () => {
    const fn = vi.fn(async (_flota: string) => 1);
    const leer = cacheFresco(fn, 'k', 60);
    await leer('t-A');
    fn.mockRejectedValueOnce(new Error('tiempo agotado'));
    vi.setSystemTime(Date.now() + 60_000);
    await expect(leer('t-A')).rejects.toThrow('tiempo agotado');
  });
  it('no mezcla flotas', async () => {
    const leer = cacheFresco(async (f: string) => f, 'k', 60);
    expect([await leer('t-A'), await leer('t-B')]).toEqual(['t-A', 't-B']);
  });
  it('la ventana cambia justo al cumplirse', () => {
    expect(ventanaDe(59_999, 60)).toBe(0);
    expect(ventanaDe(60_000, 60)).toBe(1);
  });
});
