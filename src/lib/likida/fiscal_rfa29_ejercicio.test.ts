import { beforeEach, describe, expect, it, vi } from 'vitest';

// A85-FIS-08: el panel usaba el acumulado del ejercicio 2027 para acreditar IVA con el 15% de una RFA que murió el 31-dic-2026,
// mientras el motor (desde este mismo arreglo) deja ese gasto por confirmar.
const { acumulado } = vi.hoisted(() => ({ acumulado: vi.fn() }));
vi.mock('./repo', async (original) => ({ ...(await original<typeof import('./repo')>()), getAcumuladoCombustible: acumulado }));

import { combustibleEjercicioDe } from './fiscal';

beforeEach(() => { acumulado.mockReset().mockResolvedValue({ efectivo: 100, totalCombustible: 1_000 }); });

describe('el 15% del panel solo existe en un ejercicio que la RFA rige', () => {
  it('2026 sigue midiéndose, aunque se consulte en enero', async () => {
    expect(await combustibleEjercicioDe('t1', { desde: '2026-12-01', hasta: '2026-12-31' }, [])).toEqual({ efectivo: 100, totalCombustible: 1_000 });
  });
  it('2027 no trae base: sin ella la proporción es 0', async () => {
    expect(await combustibleEjercicioDe('t1', { desde: '2027-01-01', hasta: '2027-01-31' }, [])).toBeUndefined();
  });
});
