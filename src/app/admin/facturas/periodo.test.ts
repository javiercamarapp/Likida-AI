import { expect, it, vi } from 'vitest';

const dobles = vi.hoisted(() => ({ hoyMx: vi.fn() }));
vi.mock('@/lib/formato', async (importar) => ({ ...(await importar<typeof import('@/lib/formato')>()), hoyMx: dobles.hoyMx }));

import { aplicarVista } from './filtros';
import { periodoMesActualMx } from './periodo';

it('el periodo es el mes completo de México, también en febrero y en diciembre', () => {
  dobles.hoyMx.mockReturnValue('2026-12-31');
  expect(periodoMesActualMx()).toEqual({ ini: '2026-12-01', fin: '2026-12-31' });
  dobles.hoyMx.mockReturnValue('2028-02-03');
  expect(periodoMesActualMx()).toEqual({ ini: '2028-02-01', fin: '2028-02-29' });
});

it('«Por cobrar» son las pendientes y fallidas; «Vencidas», de esas, las que ya pasaron de su corte', () => {
  const f = (estado: string, periodoInicio: string) => ({ estado, periodoInicio });
  const filas = [f('pendiente', '2026-12-01'), f('fallida', '2026-11-01'), f('pagada', '2026-10-01'), f('cancelada', '2026-10-01'), f('pendiente', '2027-01-01')];
  expect(aplicarVista(filas, 'por_cobrar', '2026-12-15')).toEqual([filas[0], filas[1], filas[4]]);
  expect(aplicarVista(filas, 'vencida', '2026-12-15')).toEqual([filas[0], filas[1]]);
  expect(aplicarVista(filas, undefined, '2026-12-15')).toHaveLength(5);
});
