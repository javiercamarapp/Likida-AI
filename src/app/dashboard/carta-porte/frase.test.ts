import { describe, expect, it } from 'vitest';
import { fraseViajesCartaPorte } from './frase';
import { dinero as dineroEn } from '@/lib/i18n/en/dinero';
import { dinero as dineroEs } from '@/lib/i18n/es/dinero';
import { crearTraductor } from '@/lib/i18n/traducir';

const tEn = crearTraductor('en', dineroEn as never, dineroEs as never).t as never;

describe('fraseViajesCartaPorte', () => {
  it('con cifras: solo las cláusulas que no son cero', () => {
    expect(fraseViajesCartaPorte({ total: 8, evaluados: 8, necesitan: 3, faltan: 2 })).toBe('Hoy hay 8 viajes en curso: 2 esperan declaración y 3 necesitan complemento.');
    expect(fraseViajesCartaPorte({ total: 1, evaluados: 1, necesitan: 1, faltan: 0 })).toBe('Hoy hay 1 viaje en curso: 1 necesita complemento.');
  });

  it('todo en cero: «ninguno…», porque se midió', () => {
    expect(fraseViajesCartaPorte({ total: 5, evaluados: 5, necesitan: 0, faltan: 0 })).toBe('Hoy hay 5 viajes en curso y ninguno necesita complemento ni espera declaración.');
  });

  it('con solo una parte evaluada, la frase se acota a los evaluados: no afirma por todos', () => {
    expect(fraseViajesCartaPorte({ total: 300, evaluados: 200, necesitan: 4, faltan: 0 })).toBe('Hoy hay 300 viajes en curso; de los 200 evaluados, 4 necesitan complemento.');
    expect(fraseViajesCartaPorte({ total: 300, evaluados: 200, necesitan: 0, faltan: 0 })).toBe('Hoy hay 300 viajes en curso; de los 200 evaluados, ninguno necesita complemento ni espera declaración.');
  });

  it('sin viajes lo dice; sin lectura no escribe 0', () => {
    expect(fraseViajesCartaPorte({ total: 0, evaluados: 0, necesitan: 0, faltan: 0 })).toBe('No hay viajes en curso hoy.');
    expect(fraseViajesCartaPorte({ total: null, evaluados: 0, necesitan: 0, faltan: 0 })).toBe('No se pudieron leer los viajes en curso.');
  });

  it('en inglés', () => {
    expect(fraseViajesCartaPorte({ total: 2, evaluados: 2, necesitan: 0, faltan: 1 }, 'en', tEn)).toBe('Today there are 2 trips in progress: 1 awaiting a declaration.');
  });
});
