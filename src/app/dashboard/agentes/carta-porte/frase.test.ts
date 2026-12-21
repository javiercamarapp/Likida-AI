import { describe, expect, it } from 'vitest';
import { frasePanelCartaPorte } from './frase';
import { agentes as agentesEn } from '@/lib/i18n/en/agentes';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { crearTraductor } from '@/lib/i18n/traducir';

const tEn = crearTraductor('en', agentesEn as never, agentesEs as never).t as never;
const base = { enCurso: 12, esperan: 3, necesitan: 5, armables: 2 };

describe('frasePanelCartaPorte', () => {
  it('con cifras: viajes en curso y solo las cláusulas que no son cero', () => {
    expect(frasePanelCartaPorte(base)).toBe('Hoy hay 12 viajes en curso: 3 esperan declaración, 5 necesitan complemento y 2 borradores sin fallas.');
    expect(frasePanelCartaPorte({ ...base, necesitan: 0, armables: 0 })).toBe('Hoy hay 12 viajes en curso: 3 esperan declaración.');
    expect(frasePanelCartaPorte({ enCurso: 1, esperan: 1, necesitan: 1, armables: 0 })).toBe('Hoy hay 1 viaje en curso: 1 espera declaración y 1 necesita complemento.');
  });

  it('todo en cero con viajes: «ninguno espera declaración» (se midió), nunca «0 esperan»', () => {
    expect(frasePanelCartaPorte({ enCurso: 4, esperan: 0, necesitan: 0, armables: 0 })).toBe('Hoy hay 4 viajes en curso y ninguno espera declaración.');
  });

  it('con veredictos de una muestra no afirma «ninguno» por todos los viajes', () => {
    expect(frasePanelCartaPorte({ enCurso: 900, esperan: 0, necesitan: 0, armables: 0, parcial: true })).toBe('Hoy hay 900 viajes en curso.');
  });

  it('sin viajes en curso lo dice; sin lectura no escribe 0', () => {
    expect(frasePanelCartaPorte({ enCurso: 0, esperan: 0, necesitan: 0, armables: 0 })).toBe('No hay viajes en curso hoy.');
    const ciega = frasePanelCartaPorte({ enCurso: null, esperan: null, necesitan: null, armables: null });
    expect(ciega).toBe('No se pudieron leer los viajes en curso.');
    expect(ciega).not.toMatch(/\b0\b/);
  });

  it('sin viajes del TMS no afirma «0 viajes»: dice que no hay datos', () => {
    expect(frasePanelCartaPorte({ enCurso: 0, esperan: 0, necesitan: 0, armables: 0, sinFuente: true })).toBe('Sin datos del TMS: todavía no hay viajes en curso que contar.');
  });

  it('nunca nombra los grupos de WhatsApp (la única mención es FRASE_SIN_GRUPOS)', () => {
    expect(frasePanelCartaPorte(base)).not.toMatch(/grupo/i);
  });

  it('en inglés', () => {
    expect(frasePanelCartaPorte({ enCurso: 2, esperan: 1, necesitan: 0, armables: 0 }, 'en', tEn)).toBe('Today there are 2 trips in progress: 1 awaiting a declaration.');
  });
});
