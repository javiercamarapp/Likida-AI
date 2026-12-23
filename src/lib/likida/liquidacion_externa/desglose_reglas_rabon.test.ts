import { describe, expect, it } from 'vitest';
import { guardasPreEnvio } from './desglose_reglas';
import type { DesgloseBitacora } from './desglose_contrato';

// Decisión del dueño (23-dic-2026): con «rabón» marcado en la configuración su desglose sale solo; el neto negativo se retiene SIEMPRE.
const d = (monto: number, tipoOperador: DesgloseBitacora['tipoOperador']) => ({
  percepciones: [{ concepto: 'Sueldo', monto }], deducciones: [{ concepto: 'Préstamo', monto: 500 }], tipoOperador,
}) as unknown as DesgloseBitacora;
const config = { tipos_que_reciben: ['foraneo', 'local', 'rabon'] as const };

describe('rabón con regla de envío', () => {
  it('se envía solo, y sin la regla sigue retenido', () => {
    expect(guardasPreEnvio(d(1500, 'rabon'), config).decision).toBe('enviar');
    expect(guardasPreEnvio(d(1500, 'rabon')).motivos).toEqual(['tipo_sin_regla']);
  });
  it('con neto negativo se retiene, sea rabón, foráneo o local', () => {
    for (const t of ['rabon', 'foraneo', 'local'] as const) expect(guardasPreEnvio(d(100, t), config)).toMatchObject({ decision: 'retener', motivos: ['neto_negativo'] });
  });
});
