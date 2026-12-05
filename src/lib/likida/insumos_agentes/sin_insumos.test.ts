import { describe, expect, it, vi } from 'vitest';
import { DIAS_SIN_INSUMOS, agentesSinInsumos, lineaSinInsumos } from './sin_insumos';
import { avisarAgentesSinInsumos } from './aviso';

// C14 (re-auditoría 1-dic-2026): alerta a los 7 días sin insumos de los agentes 2 a 5. Datos sintéticos.
const AHORA = new Date('2026-12-01T16:00:00Z');
const haceDias = (d: number) => new Date(AHORA.getTime() - d * 86_400_000).toISOString();

describe('agentes sin insumos', () => {
  it('nunca y 7 días o más se reportan; menos de 7, una lectura fallida o una fecha ilegible no', () => {
    expect(DIAS_SIN_INSUMOS).toBe(7);
    const r = agentesSinInsumos({ peajes: null, carta_porte: haceDias(7), vigia: haceDias(6), conductor: undefined }, AHORA);
    expect(r).toEqual([{ agente: 'peajes', dias: null }, { agente: 'carta_porte', dias: 7 }]);
    expect(agentesSinInsumos({ conductor: 'no es fecha' }, AHORA)).toEqual([]);
    expect(lineaSinInsumos(r)).toBe('Peajes: nunca · Carta Porte: 7 días');
  });

  it('la alerta sale una vez con las flotas que tienen faltantes y nunca lanza', async () => {
    const alertar = vi.fn(async () => true);
    const ultimos = vi.fn(async (t: string) => (t === 'f1' ? { peajes: null, carta_porte: haceDias(1), vigia: haceDias(1), conductor: haceDias(1) } : { peajes: haceDias(1), carta_porte: haceDias(1), vigia: haceDias(1), conductor: haceDias(1) }));
    const r = await avisarAgentesSinInsumos({ flotas: async () => ['f1', 'f2'], ultimos, alertar }, AHORA);
    expect(r.flotasConFaltantes).toBe(1);
    expect(alertar).toHaveBeenCalledTimes(1);
    const [evento, detalle] = alertar.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(evento).toBe('agentes.sin_insumos');
    expect(detalle).toMatchObject({ codigo: 'agentes_sin_insumos', flotas: 1, flota1: 'f1 — Peajes: nunca' });

    alertar.mockClear();
    await avisarAgentesSinInsumos({ flotas: async () => ['f2'], ultimos, alertar }, AHORA);
    expect(alertar).not.toHaveBeenCalled();

    // Nunca llegó nada a ninguno: no ha arrancado, no se avisa a diario.
    const nada = async () => ({ peajes: null, carta_porte: null, vigia: null, conductor: null });
    await expect(avisarAgentesSinInsumos({ flotas: async () => ['f3'], ultimos: nada, alertar }, AHORA)).resolves.toEqual({ flotasConFaltantes: 0 });
    expect(alertar).not.toHaveBeenCalled();

    await expect(avisarAgentesSinInsumos({ flotas: async () => { throw new Error('base caída'); }, ultimos, alertar }, AHORA)).resolves.toEqual({ flotasConFaltantes: 0 });
  });
});
