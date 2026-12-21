import { describe, expect, it } from 'vitest';
import { fraseTimbrado } from './frase';
import { dinero as dineroEn } from '@/lib/i18n/en/dinero';
import { dinero as dineroEs } from '@/lib/i18n/es/dinero';
import { crearTraductor } from '@/lib/i18n/traducir';

const tEn = crearTraductor('en', dineroEn as never, dineroEs as never).t as never;

describe('fraseTimbrado', () => {
  it('con pendientes: sin timbre y bloqueados, solo las que no son cero', () => {
    expect(fraseTimbrado({ total: 6, sinTimbre: 4, bloqueados: 1 })).toBe('Hoy hay 6 viajes en la cola: 4 sin timbre y 1 bloqueado.');
    expect(fraseTimbrado({ total: 1, sinTimbre: 1, bloqueados: 0 })).toBe('Hoy hay 1 viaje en la cola: 1 sin timbre.');
  });

  it('todo timbrado: lo dice (se midió)', () => {
    expect(fraseTimbrado({ total: 3, sinTimbre: 0, bloqueados: 0 })).toBe('Hoy hay 3 viajes en la cola y todos están timbrados.');
  });

  it('cola vacía de verdad vs. cola caída: nunca se confunden', () => {
    expect(fraseTimbrado({ total: 0, sinTimbre: 0, bloqueados: 0 })).toBe('No hay viajes en la cola de timbrado.');
    expect(fraseTimbrado(null)).toBe('No se pudo leer la cola de timbrado.');
  });

  it('en inglés', () => {
    expect(fraseTimbrado({ total: 2, sinTimbre: 0, bloqueados: 2 }, 'en', tEn)).toBe('Today there are 2 trips in the queue: 2 blocked.');
  });
});
