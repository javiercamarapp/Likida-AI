import { beforeEach, describe, expect, it, vi } from 'vitest';

const d = vi.hoisted(() => ({ vigia: vi.fn(), conductor: vi.fn(), nombre: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: { warn: vi.fn() } }));
vi.mock('../vigia/repo', () => ({ crearRepoVigia: () => ({ config: d.vigia }) }));
vi.mock('../conductor/repo', () => ({ leerConfigConductor: d.conductor }));
vi.mock('../repo', () => ({ getNombreTenant: d.nombre }));

import { esFlotaDemo, leerEncendidos } from './encendido';

const CLAVES = ['liquidacion', 'vigia', 'conductor'];
beforeEach(() => {
  d.vigia.mockReset().mockResolvedValue({ habilitado: false });
  d.conductor.mockReset().mockResolvedValue({ activo: false });
  d.nombre.mockReset().mockResolvedValue('Transportes sintéticos');
});

describe('leerEncendidos: el mismo interruptor que lee la página del agente', () => {
  it('flota real con el interruptor apagado: «apagado»; el que no tiene interruptor sigue activo', async () => {
    expect(await leerEncendidos('t-1', CLAVES)).toEqual({ liquidacion: 'activo', vigia: 'apagado', conductor: 'apagado' });
    expect(d.vigia).toHaveBeenCalledWith('t-1'); expect(d.conductor).toHaveBeenCalledWith('t-1');
  });
  it('flota real encendida: «activo»; una lectura caída no afirma nada', async () => {
    d.vigia.mockResolvedValue({ habilitado: true }); d.conductor.mockRejectedValue(new Error('base'));
    expect(await leerEncendidos('t-1', CLAVES)).toMatchObject({ vigia: 'activo', conductor: 'sin_lectura' });
  });
  it('cuenta de demostración: activos, sin preguntar por el interruptor', async () => {
    expect(await leerEncendidos('t-1', CLAVES, 'Demo transportes')).toEqual({ liquidacion: 'activo', vigia: 'activo', conductor: 'activo' });
    expect(d.vigia).not.toHaveBeenCalled();
  });
  it('si no se pudo leer el nombre no se asume demostración', async () => {
    d.nombre.mockRejectedValue(new Error('base'));
    expect(await esFlotaDemo('t-1')).toBe(false);
  });
});
