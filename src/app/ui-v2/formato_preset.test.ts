import { describe, expect, it } from 'vitest';
import { resolverFormato, type FormatoPreset } from './formato-preset';
import { numero, mxn, usd } from '@/lib/formato';
import * as confirmar from '../admin/ui/confirmar';
import * as resultado from '../admin/ui/aviso-resultado';
import * as notificaciones from '../admin/ui/notificaciones';
import { BotonConfirmar, Confirmar } from '../ui-proto/capas';
import { AvisoResultado } from '../ui-proto/resultado';
import { leerResultado } from '../ui-proto/logica/resultado';
import * as notifProto from '../ui-proto/notificaciones';

describe('ui-v2/formato-preset', () => {
  it('cada preset formatea con lib/formato (una cifra se lee igual en toda pantalla)', () => {
    expect(resolverFormato('mxn')(1234.5)).toBe(mxn(1234.5));
    expect(resolverFormato('usd')(1234.5)).toBe(usd(1234.5));
    expect(resolverFormato('entero')(42350.4)).toBe(numero(42350));
    expect(resolverFormato()(1234)).toBe(numero(1234));
    expect(resolverFormato('porcentaje')(12.4)).toBe('12%');
    expect(resolverFormato('porcentajeSigno')(22)).toBe('+22%');
    expect(resolverFormato('porcentajeSigno')(-8)).toBe('-8%');
  });
  it('un preset desconocido cae en `numero` en vez de romper', () => {
    expect(resolverFormato('zzz' as FormatoPreset)(1234)).toBe(numero(1234));
  });
});

describe('reenvíos delgados de admin/ui: la misma pieza que ui-proto', () => {
  it('confirmar', () => expect({ ...confirmar }).toEqual({ DialogoConfirmar: Confirmar, BotonConfirmar }));
  it('aviso-resultado', () => expect({ ...resultado }).toEqual({ AvisoResultado, leerResultado }));
  it('notificaciones', () => {
    expect(Object.keys(notificaciones)).toContain('ProveedorNotificaciones');
    for (const [k, v] of Object.entries(notificaciones)) expect(v, k).toBe(notifProto[k as keyof typeof notifProto]);
  });
});
