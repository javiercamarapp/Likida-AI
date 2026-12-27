import { beforeEach, describe, expect, it, vi } from 'vitest';

// La oficina revisa y aplica el estado de cuenta que mandó un chofer desde el XML guardado, sin volver a subirlo.

const { base, consultarCFDI, anotarBitacora } = await vi.hoisted(async () => ({
  base: (await import('./base_falsa')).crearBaseFalsa(), consultarCFDI: vi.fn(), anotarBitacora: vi.fn(async (..._a: unknown[]) => true),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('./sat', () => ({ consultarCFDI }));
vi.mock('../config', () => ({ getConfig: async () => ({ empresa: { rfc: 'EKU9003173C9' } }) }));
vi.mock('../bitacora_escritura', () => ({ anotarBitacora }));

const { parseCfdiXml } = await import('./cfdi_xml');
const { guardarYConciliarConsolidado } = await import('./consolidado');
const { listarConsolidadosEnEspera, aplicarConsolidadoDeChofer, descartarConsolidadoDeChofer } = await import('./consolidados_en_espera');
const { reconsultarPendientesSat } = await import('./reconsulta_sat');

const T = 't-1';
const UUID = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';
const ID = '11111111-1111-4111-8111-111111111111';
const actor = { id: 'u-1' };
const XML = `<cfdi:Comprobante TipoDeComprobante="I" Fecha="2026-10-05T10:00:00" SubTotal="3000" Total="3480" Moneda="MXN">
<cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="EKU9003173C9"/>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84141602" Cantidad="1" Importe="3000" Descripcion="Consumo"/></cfdi:Conceptos>
<cfdi:Complemento><ecc12:EstadoDeCuentaCombustible><ecc12:Conceptos>${[1000, 2000].map((m, i) => `
<ecc12:ConceptoEstadoDeCuentaCombustible Fecha="2026-10-0${i + 1}T08:00:00" Rfc="BBB010101BBB" ClaveEstacion="E1" FolioOperacion="F${i}" Cantidad="50" TipoCombustible="Diesel" Importe="${m}"/>`).join('')}
</ecc12:Conceptos></ecc12:EstadoDeCuentaCombustible><tfd:TimbreFiscalDigital UUID="${UUID}"/></cfdi:Complemento></cfdi:Comprobante>`;
const g = (id: string) => base.de('gasto').find((x) => x.id === id)!;

beforeEach(async () => {
  base.vaciar();
  anotarBitacora.mockClear();
  consultarCFDI.mockReset().mockResolvedValue({ estado: 'vigente', efos: false });
  for (const [id, monto, dia] of [['g1', 1000, '01'], ['g2', 2000, '02']] as const) {
    base.de('gasto').push({ id, tenant_id: T, viaje_id: 'v1', concepto: 'diesel', monto, fecha: `2026-10-${dia}`, cfdi_uuid: null, cfdi_orden: 1, xml_verificado: null, ocr_extra: null });
  }
  await guardarYConciliarConsolidado(T, parseCfdiXml(XML)!, XML, 'chofer');
  base.de('cfdi_xml')[0].id = ID;
  base.de('cfdi_consolidado_linea').forEach((l) => { l.cfdi_xml_id = ID; });
});

describe('consolidados de chofer en espera', () => {
  it('se listan con lo necesario para revisarlos, y solo a su flota', async () => {
    const [a, ...otros] = await listarConsolidadosEnEspera(T);
    expect(otros).toEqual([]);
    expect(a).toMatchObject({ id: ID, estadoSat: 'vigente', rfcEmisor: 'AAA010101AAA', total: 3480, totalLineas: 2 });
    expect(a.lineas.map((l) => [l.fecha, l.monto])).toEqual([['2026-10-01', 1000], ['2026-10-02', 2000]]);
    expect(await listarConsolidadosEnEspera('t-2')).toEqual([]);
  });

  it('aplicarlo liga los gastos desde el XML guardado, deja rastro y sale de la lista', async () => {
    expect(await aplicarConsolidadoDeChofer(T, ID, actor)).toMatchObject({ conciliadas: 2, porConciliar: 0 });
    expect(g('g1')).toMatchObject({ cfdi_uuid: UUID, estado_sat: 'vigente', xml_verificado: true });
    expect(await listarConsolidadosEnEspera(T)).toEqual([]);
    expect(anotarBitacora).toHaveBeenCalledWith(expect.objectContaining({ tenantId: T, actor, accion: 'cfdi.consolidado_de_chofer_aplicado' }));
    expect(await aplicarConsolidadoDeChofer(T, ID, actor)).toBeNull();
  });

  it('aplicarlo con el SAT caído también lo saca de la lista: queda pendiente y se reconsulta', async () => {
    consultarCFDI.mockResolvedValue({ estado: 'pendiente', efos: null });
    expect(await aplicarConsolidadoDeChofer(T, ID, actor)).toMatchObject({ conciliadas: 2, aviso: 'sat_pendiente' });
    expect(g('g1').estado_sat).toBe('pendiente');
    expect(await listarConsolidadosEnEspera(T)).toEqual([]);
    consultarCFDI.mockResolvedValue({ estado: 'vigente', efos: false });
    expect(await reconsultarPendientesSat({ venceEn: Date.now() + 10_000 })).toMatchObject({ vigentes: 1, errores: 0 });
    expect(g('g1')).toMatchObject({ estado_sat: 'vigente', xml_verificado: true });
  });

  it('si el SAT lo da por cancelado no liga nada y sigue en la lista para descartarlo', async () => {
    consultarCFDI.mockResolvedValue({ estado: 'cancelado', efos: null });
    expect(await aplicarConsolidadoDeChofer(T, ID, actor)).toMatchObject({ aviso: 'sat_cancelado' });
    expect(g('g1').cfdi_uuid).toBeNull();
    expect((await listarConsolidadosEnEspera(T))[0]).toMatchObject({ estadoSat: 'cancelado' });
  });

  it('descartarlo lo quita de la lista sin borrarlo, y ya no se puede aplicar', async () => {
    expect(await descartarConsolidadoDeChofer(T, ID, actor)).toBe(true);
    expect(base.de('cfdi_xml')[0]).toMatchObject({ xml: XML, descartado_por: 'u-1' });
    expect(await listarConsolidadosEnEspera(T)).toEqual([]);
    expect(await aplicarConsolidadoDeChofer(T, ID, actor)).toBeNull();
    expect(await descartarConsolidadoDeChofer(T, ID, actor)).toBe(false);
  });

  it('otra flota no puede aplicarlo ni descartarlo', async () => {
    expect(await aplicarConsolidadoDeChofer('t-2', ID, actor)).toBeNull();
    expect(await descartarConsolidadoDeChofer('t-2', ID, actor)).toBe(false);
    expect(g('g1').cfdi_uuid).toBeNull();
  });
});
