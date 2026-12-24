import { describe, it, expect, vi, beforeEach } from 'vitest';

const conciliarDesglose = vi.fn();
const revisarAtipicosDeDesglose = vi.fn();
const vincularDesglose = vi.fn();
vi.mock('../intake/desglose_peaje', () => ({ conciliarDesglose }));
vi.mock('./revision_atipicos', () => ({ revisarAtipicosDeDesglose }));
vi.mock('./vinculos_conciliacion', () => ({ vincularDesglose }));
const { conciliarCompleto, PRESUPUESTO_CRUCE_MS } = await import('./conciliar_completo');

const CRUCE = { total: 3, cuadra: 1, noCuadra: 1, sinContraparte: 1, noEscritas: 0 };
beforeEach(() => {
  vi.clearAllMocks();
  conciliarDesglose.mockResolvedValue(CRUCE);
  revisarAtipicosDeDesglose.mockResolvedValue({ estado: 'ok', desglosesRevisados: 2, cruces: 9, hallazgos: 2, nuevos: 1, yaExistian: 1, reglasNoAplicadas: 0 });
  vincularDesglose.mockResolvedValue({ estado: 'ok', lineas: 3, ligados: 2, ambiguos: 0, sinViaje: 1, sinUnidad: 0, conflictos: 0 });
});

describe('B3: «Conciliar» corre los tres pasos sobre el archivo elegido', () => {
  it('cruce, cruces inusuales y vínculo con viajes, con la flota y el archivo pedidos', async () => {
    const r = await conciliarCompleto('t-1', 'd-1');
    expect(conciliarDesglose).toHaveBeenCalledWith('t-1', 'd-1', 'manual');
    expect(revisarAtipicosDeDesglose).toHaveBeenCalledWith('t-1', 'd-1', 'manual');
    expect(vincularDesglose).toHaveBeenCalledWith('t-1', 'd-1');
    expect(r).toEqual({
      cruce: CRUCE, atipicos: { estado: 'ok', hallazgos: 2, nuevos: 1 },
      vinculos: { estado: 'ok', ligados: 2, ambiguos: 0, conflictos: 0, sinViaje: 1, sinUnidad: 0 },
    });
  });
  it('apagado y fallo se distinguen y no tumban el cruce', async () => {
    revisarAtipicosDeDesglose.mockResolvedValue({ estado: 'apagado' });
    vincularDesglose.mockResolvedValue({ estado: 'fallo', motivo: 'x' });
    const r = await conciliarCompleto('t-1', 'd-1');
    expect([r.cruce.total, r.atipicos.estado, r.vinculos.estado]).toEqual([3, 'apagado', 'fallo']);
  });
  it('si el cruce agotó su tiempo, los otros pasos no se empiezan y se dice', async () => {
    const t = [0, PRESUPUESTO_CRUCE_MS + 1];
    const r = await conciliarCompleto('t-1', 'd-1', () => t.shift()!);
    expect([r.atipicos.estado, r.vinculos.estado]).toEqual(['sin_tiempo', 'sin_tiempo']);
    expect(vincularDesglose).not.toHaveBeenCalled();
  });
  it('si el cruce falla (archivo ajeno o anulado), nada más corre', async () => {
    conciliarDesglose.mockRejectedValue(new Error('no existe'));
    await expect(conciliarCompleto('t-1', 'd-x')).rejects.toThrow();
    expect(revisarAtipicosDeDesglose).not.toHaveBeenCalled();
  });
});
