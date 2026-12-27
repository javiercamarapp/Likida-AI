import { beforeEach, describe, expect, it, vi } from 'vitest';

const consultarCFDI = vi.hoisted(() => vi.fn());
vi.mock('./sat', () => ({ consultarCFDI }));
import {
  comprobarCfdi, desgloseCabeEnTotal, esVerificada, PROCEDENCIA_SAT, puedeLigarFlota, puedeSellarPagos, selloDeGasto, type Procedencia,
} from './procedencia_cfdi';

const CFDI = { uuid: 'a1b2c3d4-e5f6-4a5b-8c9d-0e1f2a3b4c5d', rfcEmisor: 'PEM850101AAA', rfcReceptor: 'TRA850101AB1', total: 1160, subTotal: 1000, ivaTraslado: 160 };
const responde = (estado: string) => consultarCFDI.mockResolvedValue({ estado, efos: false });

beforeEach(() => { consultarCFDI.mockReset(); });

describe('comprobarCfdi', () => {
  it.each([['chofer', 2], ['correo', 2], ['oficina', 3]] as const)('%s con el SAT vigente: verificado, nunca al nivel de la descarga', async (origen, confianza) => {
    responde('vigente');
    const p = await comprobarCfdi(CFDI, origen);
    expect(p.confianza).toBe(confianza);
    expect(esVerificada(p)).toBe(true);
    expect(consultarCFDI.mock.calls[0][0]).toEqual({ re: CFDI.rfcEmisor, rr: CFDI.rfcReceptor, tt: 1160, id: CFDI.uuid });
  });

  it.each(['pendiente', 'cancelado', 'no_encontrado'])('%s: no queda verificado, tampoco si lo sube la oficina', async (estado) => {
    responde(estado);
    for (const origen of ['chofer', 'oficina'] as const) expect(esVerificada(await comprobarCfdi(CFDI, origen))).toBe(false);
  });

  it.each([{ uuid: 'x' }, { rfcEmisor: undefined }, { rfcReceptor: 'NO' }, { total: undefined }, { total: Number.NaN }])('sin un dato no se pregunta por otro comprobante: %o', async (falta) => {
    const p = await comprobarCfdi({ ...CFDI, ...falta }, 'oficina');
    expect(p.noVerificable).toBe(true);
    expect(esVerificada(p)).toBe(false);
    expect(consultarCFDI).not.toHaveBeenCalled();
  });

  it('vigente, pero con un desglose que no cabe en su total: no se verifica', async () => {
    responde('vigente');
    const p = await comprobarCfdi({ ...CFDI, ivaTraslado: 900 }, 'chofer');
    expect(p.incoherente).toBe(true);
    expect(esVerificada(p)).toBe(false);
  });
});

describe('qué autoriza cada procedencia', () => {
  const de = (p: Partial<Procedencia>): Procedencia => ({ origen: 'oficina', confianza: 3, estadoSat: 'vigente', receptorEsFlota: true, ...p });
  it('el chofer no liga gastos de la flota ni marca pagos, aunque el SAT lo confirme', () => {
    const p = de({ origen: 'chofer', confianza: 2 });
    expect([puedeLigarFlota(p), puedeSellarPagos(p)]).toEqual([false, false]);
  });
  it('oficina y SAT sí; a nombre de otra empresa, no', () => {
    expect([puedeLigarFlota(de({})), puedeSellarPagos(de({})), puedeSellarPagos(PROCEDENCIA_SAT)]).toEqual([true, true, true]);
    expect([puedeLigarFlota(de({ receptorEsFlota: false })), puedeSellarPagos(de({ receptorEsFlota: false }))]).toEqual([false, false]);
  });
  it('un cancelado no se da por verificado ni viniendo de la descarga', () => {
    expect(selloDeGasto({ ...PROCEDENCIA_SAT, estadoSat: 'cancelado' })).toMatchObject({ xml_verificado: false, estado_sat: 'cancelado' });
    expect(selloDeGasto(PROCEDENCIA_SAT)).toEqual({ xml_verificado: true });
  });
});

it('un diésel real con IEPS, retención y descuento cabe en su total', () => {
  expect(desgloseCabeEnTotal({ total: 3500, subTotal: 2426.72, ivaTraslado: 388.28, iepsTraslado: 685, ivaRetenido: 0, isrRetenido: 0, descuento: undefined })).toBe(true);
  expect(desgloseCabeEnTotal({ total: 1120, subTotal: 1000, ivaTraslado: 160, iepsTraslado: 0, ivaRetenido: 40, isrRetenido: 0, descuento: undefined })).toBe(true);
  expect(desgloseCabeEnTotal({ total: 1044, subTotal: 1000, ivaTraslado: 144, iepsTraslado: 0, ivaRetenido: 0, isrRetenido: 0, descuento: 100 })).toBe(true);
});
