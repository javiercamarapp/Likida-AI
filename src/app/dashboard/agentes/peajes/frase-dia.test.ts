import { describe, expect, it } from 'vitest';
import { fraseDelDiaPeajes, reclamosAbiertos } from './frase-dia';
import { agentes as agentesEn } from '@/lib/i18n/en/agentes';
import { agentes as agentesEs } from '@/lib/i18n/es/agentes';
import { crearTraductor } from '@/lib/i18n/traducir';

// La frase del día de Peajes: sale de conteos ya leídos; `null` (no se pudo leer) nunca se escribe como 0.
const tEn = crearTraductor('en', agentesEn as never, agentesEs as never).t as never;

describe('fraseDelDiaPeajes', () => {
  it('con líneas por revisar: la cifra real, con formato', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 1334, archivos: 4 })).toBe('Hoy hay 1,334 cobros por revisar.');
    expect(fraseDelDiaPeajes({ porRevisar: 1, archivos: 1 })).toBe('Hoy hay 1 cobro por revisar.');
  });

  it('suma los reclamos abiertos como segunda oración; 0 o sin lectura la omite', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: 2 })).toBe('Hoy hay 3 cobros por revisar. 2 reclamos siguen abiertos.');
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: 1 })).toBe('Hoy hay 3 cobros por revisar. 1 reclamo sigue abierto.');
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: 0 })).toBe('Hoy hay 3 cobros por revisar.');
    expect(fraseDelDiaPeajes({ porRevisar: 3, archivos: 2, reclamos: null })).toBe('Hoy hay 3 cobros por revisar.');
  });

  it('con 0 medido y archivos: nada espera; sin archivos todavía no hay «en orden» que afirmar', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 0, archivos: 5 })).toBe('Ningún cobro espera revisión hoy.');
    expect(fraseDelDiaPeajes({ porRevisar: 0, archivos: 0 })).toBe('Aún no hay archivos de peaje: sube el primero para empezar.');
  });

  it('sin lectura: lo dice, nunca un 0 ni «en orden»', () => {
    const f = fraseDelDiaPeajes({ porRevisar: null, archivos: null });
    expect(f).toBe('No se pudo leer qué cobros esperan revisión.');
    expect(f).not.toMatch(/\b0\b/);
  });

  it('dice aparte lo que no concilia con los gastos: son dos cuentas distintas', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 170, archivos: 9, sinConciliar: 19 })).toBe('Las reglas señalan 170 por revisar con el proveedor; aparte, 19 sin conciliar con tus gastos.');
    expect(fraseDelDiaPeajes({ porRevisar: null, archivos: 9, sinConciliar: 19 })).toBe('No se pudo leer qué cobros esperan revisión.');
  });

  it('en inglés', () => {
    expect(fraseDelDiaPeajes({ porRevisar: 2, archivos: 1, reclamos: 1 }, 'en', tEn)).toBe('Today there are 2 charges to review. 1 claim is still open.');
    expect(fraseDelDiaPeajes({ porRevisar: null, archivos: 1 }, 'en', tEn)).toBe('Could not read which charges are waiting for review.');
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
