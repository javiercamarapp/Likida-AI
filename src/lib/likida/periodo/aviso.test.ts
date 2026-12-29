import { describe, it, expect } from 'vitest';
import { avisoTope15 } from './aviso';
import { evaluarTope15 } from './combustible';

// El aviso es lo único de este contador que el contralor va a leer. Si dice el
// porcentaje pero no qué hacer, no sirve; si sale siempre, deja de leerse.
const ev = (efectivo: number, total: number) => evaluarTope15({ efectivo, totalCombustible: total });

describe('avisoTope15', () => {
  it('en holgado NO dice nada', () => {
    // Un aviso que sale siempre deja de leerse, y con él los que importan.
    expect(avisoTope15(ev(3_000, 100_000), 2026, true)).toBeNull();
  });

  it('cerca del tope, lo PRIMERO es cuánto margen queda', () => {
    const a = avisoTope15(ev(13_000, 100_000), 2026, true)!;
    expect(a).toMatch(/te quedan \$2,000\.00/);
    expect(a).toMatch(/tarjeta o transferencia/);   // qué hacer
  });

  it('excedido, dice el excedente y de quién es la decisión', () => {
    const a = avisoTope15(ev(20_000, 100_000), 2026, true)!;
    expect(a).toMatch(/\$5,000\.00/);
    // No se señala un ticket concreto: cuál pago "es" el excedente no lo
    // resuelve ninguna fuente, y adivinarlo sería culpar a alguien sin base.
    expect(a).toMatch(/lo decide tu contador/i);
  });

  it('siempre cita la norma con su regla, no "la ley" a secas', () => {
    for (const r of [ev(13_000, 100_000), ev(20_000, 100_000)]) {
      expect(avisoTope15(r, 2026, true)).toMatch(/RFA 2026 regla 2\.9/);
    }
  });

  it('sin criterio lo dice, no inventa un veredicto', () => {
    const a = avisoTope15(ev(5_000, 0), 2026, true)!;
    expect(a).toMatch(/no se evaluó|no se pudo/i);
  });

  it('lleva el año: un acumulado sin ejercicio no significa nada', () => {
    expect(avisoTope15(ev(13_000, 100_000), 2026, true)).toContain('2026');
  });

  it('ejercicio 2027: ningún aviso da por vigente la RFA 2026; en 2026 la cita queda limpia', () => {
    const casos = [[ev(13_000, 100_000), true], [ev(40_000, 100_000), true], [ev(5_000, 0), true], [ev(5_000, 100_000), false], [ev(5_000, 100_000), undefined]] as const;
    for (const [r, elegible] of casos) {
      expect(avisoTope15(r, 2027, elegible)).toMatch(/VENCIDA el 2026-12-31/);
      expect(avisoTope15(r, 2026, elegible)).not.toMatch(/VENCIDA/);
    }
  });

  it('A85-FIS-08: en 2027 no promete margen ni excedente con una regla vencida', () => {
    for (const r of [ev(3_000, 100_000), ev(13_000, 100_000), ev(40_000, 100_000)]) {
      const a = avisoTope15(r, 2027, true)!;
      expect(a).toMatch(/por confirmar/);
      expect(a).not.toMatch(/te quedan|te pasaste|\$/);
    }
    expect(avisoTope15(ev(0, 100_000), 2027, true)).toBeNull();
  });
});
