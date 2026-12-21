import { describe, expect, it } from 'vitest';
import { fraseDelDiaPeajes, fraseReclamacion, reclamosAbiertos } from './frase-dia';
import { agentes as agentesEn } from '@/lib/i18n/en/agentes';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { crearTraductor } from '@/lib/i18n/traducir';

// La frase del día de Peajes: sale de conteos ya leídos; `null` (no se pudo leer) nunca se escribe como 0.
const tEn = crearTraductor('en', agentesEn as never, agentesEs as never).t as never;

describe('fraseDelDiaPeajes', () => {
  it('con líneas por revisar: la cifra real, con formato', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 1334, archivos: 4 })).toBe('Hoy hay 1,334 líneas de peaje por revisar.');
    expect(fraseDelDiaPeajes({ porRevisar: 1, archivos: 1 })).toBe('Hoy hay 1 línea de peaje por revisar.');
  });

  it('suma los reclamos abiertos como segunda oración; 0 o sin lectura la omite', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: 2 })).toBe('Hoy hay 3 líneas de peaje por revisar. 2 reclamos siguen abiertos.');
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: 1 })).toBe('Hoy hay 3 líneas de peaje por revisar. 1 reclamo sigue abierto.');
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: 0 })).toBe('Hoy hay 3 líneas de peaje por revisar.');
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: null })).toBe('Hoy hay 3 líneas de peaje por revisar.');
  });

  it('con 0 medido y archivos: nada espera; sin archivos todavía no hay «en orden» que afirmar', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 0, archivos: 5 })).toBe('Ninguna línea de peaje espera revisión hoy.');
    expect(fraseDelDiaPeajes({ porRevisar: 0, archivos: 0 })).toBe('Aún no hay archivos de peaje: sube el primero para empezar.');
  });

  it('sin lectura: lo dice, nunca un 0 ni «en orden»', () => {
    const f = fraseDelDiaPeajes({ porRevisar: null, archivos: null });
    expect(f).toBe('No se pudo leer qué líneas de peaje esperan revisión.');
    expect(f).not.toMatch(/\b0\b/);
  });

  it('en inglés', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 2, archivos: 1, reclamos: 1 }, 'en', tEn)).toBe('Today there are 2 toll lines to review. 1 claim is still open.');
    expect(fraseDelDiaPeajes({ porRevisar: null, archivos: 1 }, 'en', tEn)).toBe('Could not read which toll lines are waiting for review.');
  });
});

describe('fraseReclamacion', () => {
  it('abiertos y por vencer, cada uno con su cifra', () => {
    expect(fraseReclamacion({ abiertos: 4, porVencer: 1 })).toBe('Hay 4 reclamos de peaje abiertos. 1 está por vencer.');
    expect(fraseReclamacion({ abiertos: 1, porVencer: 0 })).toBe('Hay 1 reclamo de peaje abierto.');
    expect(fraseReclamacion({ abiertos: 3, porVencer: 2 })).toBe('Hay 3 reclamos de peaje abiertos. 2 están por vencer.');
  });

  it('ninguno abierto (medido) y sin lectura se dicen distinto', () => {
    expect(fraseReclamacion({ abiertos: 0, porVencer: 0 })).toBe('Ningún reclamo de peaje está abierto.');
    expect(fraseReclamacion({ abiertos: null, porVencer: null })).toBe('No se pudo leer el seguimiento de reclamos.');
  });
});

describe('reclamosAbiertos', () => {
  it('no cuenta los cerrados ni los de un desglose anulado; sin lectura es null, no 0', () => {
    expect(reclamosAbiertos([
      { evaluacion: { alerta: 'ok' } },
      { evaluacion: { alerta: 'por_vencer' } },
      { evaluacion: { alerta: 'cerrado' } },
      { desgloseAnulado: true, evaluacion: { alerta: 'ok' } },
    ])).toBe(2);
    expect(reclamosAbiertos([])).toBe(0);
    expect(reclamosAbiertos(null)).toBeNull();
  });
});
