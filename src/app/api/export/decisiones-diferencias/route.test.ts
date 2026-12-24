import { beforeEach, describe, expect, it, vi } from 'vitest';

let tenant: { ok: true; tenantId: string; rol: string } | { ok: false; status: 401; motivo: string };
const periodo = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/tenant-api', () => ({ resolverTenantApi: async () => tenant }));
vi.mock('@/lib/ratelimit', () => ({ rateLimit: async () => true, clientIp: () => '1.2.3.4' }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('@/lib/likida/diferencia_decision', () => ({ decisionesDelPeriodo: periodo }));

import { GET } from './route';

const pedir = (qs = 'desde=2026-12-01&hasta=2026-12-31') => GET(new Request(`https://x.test/api/export/decisiones-diferencias?${qs}`));

beforeEach(() => { tenant = { ok: true, tenantId: 't-1', rol: 'contador' }; periodo.mockReset().mockResolvedValue([]); });

describe('GET /api/export/decisiones-diferencias', () => {
  it('dice qué se decidió, si sigue en pie y que el descuento es una propuesta; neutraliza fórmulas', async () => {
    periodo.mockResolvedValue([{
      n: 1, decidida_en: '2026-12-02T03:00:00+00:00', folio: 'V-1', operador: 'Operador Uno', accion: 'descuento', tipo: 'sobre_politica', nota: 'Excede, el tope',
      monto: 120, motivo: '=1+1', decidio: 'c@ejemplo.test', estado: 'calculo_anterior', revertida_en: null, revertida_por: null, motivo_reversion: null,
    }]);
    const r = await pedir();
    const [cabeza, fila] = (await r.text()).split('\n');
    expect(cabeza).toBe('fecha_decision,folio_viaje,operador,decision,estado,tipo_diferencia,diferencia,monto,motivo,decidio,fecha_reversion,revirtio,motivo_reversion');
    // 3:00 UTC del 2 es 1 de diciembre en México.
    expect(fila).toBe("2026-12-01,V-1,Operador Uno,propuesta_descuento,calculo_anterior,sobre_politica,\"Excede, el tope\",120,'=1+1,c@ejemplo.test,,,");
    expect(periodo).toHaveBeenCalledWith('t-1', '2026-12-01T00:00:00-06:00', '2027-01-01T00:00:00-06:00');
  });

  it('sin decisiones entrega el encabezado; un fallo es 500, no un archivo vacío', async () => {
    expect(await (await pedir()).text()).toMatch(/^fecha_decision,.*\n$/);
    periodo.mockRejectedValue(new Error('caída'));
    expect((await pedir()).status).toBe(500);
  });

  it('sin sesión, sin área de dinero o sin periodo no lee nada', async () => {
    expect((await pedir('')).status).toBe(400);
    tenant = { ok: true, tenantId: 't-1', rol: 'encargado' };
    expect((await pedir()).status).toBe(403);
    tenant = { ok: false, status: 401, motivo: 'no' };
    expect((await pedir()).status).toBe(401);
    expect(periodo).not.toHaveBeenCalled();
  });
});
