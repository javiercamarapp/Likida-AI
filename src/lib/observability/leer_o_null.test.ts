import { describe, it, expect, vi, afterEach } from 'vitest';
import { logger } from '@/lib/logger';
import { leerONull } from './leer_o_null';

afterEach(() => { vi.restoreAllMocks(); });

describe('leerONull (C28, H16-08)', () => {
  it('devuelve el valor tal cual, incluso uno vacío, sin registrar nada', async () => {
    const spy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    expect(await leerONull('x.ok', Promise.resolve([]))).toEqual([]);
    expect(await leerONull('x.ok', async () => 0)).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('un error de lectura registra el evento con la causa y devuelve null (no «vacío»)', async () => {
    const spy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    expect(await leerONull('admin.prueba.sin_lectura', Promise.reject(new Error('base caída')))).toBeNull();
    expect(spy).toHaveBeenCalledWith('admin.prueba.sin_lectura', { err: 'base caída' });
  });

  it('un lanzamiento síncrono dentro de la función también cae en null con registro', async () => {
    const spy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    expect(await leerONull('admin.prueba.sync', () => { throw 'boom'; })).toBeNull();
    expect(spy).toHaveBeenCalledWith('admin.prueba.sync', { err: 'boom' });
  });

  it('si el propio registro falla, igual devuelve null', async () => {
    vi.spyOn(logger, 'error').mockImplementation(() => { throw new Error('log roto'); });
    expect(await leerONull('x', Promise.reject(new Error('a')))).toBeNull();
  });
});
