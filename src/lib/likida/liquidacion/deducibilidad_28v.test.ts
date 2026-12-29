import { describe, expect, it } from 'vitest';
import { filasDeducibilidad } from './deducibilidad';

type Entrada = Parameters<typeof filasDeducibilidad>[0];
const liq = (...tipos: string[]) => ({
  totalComprobado: 1000, totalDeducible: 1000, totalPorConfirmar: 0, totalNoDeducible: 0, gastos: [],
  diferencias: tipos.map((tipo) => ({ tipo, concepto: 'alimentacion', monto: 0, nota: '' })),
}) as unknown as Entrada;

describe('A57-FIS-02: el renglón deducible no se afirma en verde con LISR 28-V incumplido', () => {
  it.each(['alimentacion_sin_soporte', 'alimentacion_transporte_sin_tarjeta_credito'])('%s lo deja condicionado y dice por qué', (t) => {
    const f = filasDeducibilidad(liq(t))![0];
    expect(f.tono).toBe('condicionado');
    expect(f.pie).toContain('LISR 28-V');
  });
  it('con las dos faltas, el pie trae las dos razones', () => {
    const f = filasDeducibilidad(liq('permiso_cre_no_verificable', 'alimentacion_sin_soporte'))![0];
    expect(f.pie).toContain('LISR 27-III');
    expect(f.pie).toContain('LISR 28-V');
  });
  it('sin faltas sigue en verde', () => expect(filasDeducibilidad(liq())![0]).toMatchObject({ tono: 'bueno', label: 'Deducible para ISR' }));
});
