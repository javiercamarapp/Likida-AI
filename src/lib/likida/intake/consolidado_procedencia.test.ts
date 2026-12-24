import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResultadoSat } from './sat';

// F3, F16, F39, F43, F47, F154: quién entregó el consolidado decide si puede tocar los gastos de la flota.

const { base, consultarCFDI } = await vi.hoisted(async () => ({
  base: (await import('./base_falsa')).crearBaseFalsa(),
  consultarCFDI: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('./sat', () => ({ consultarCFDI }));
vi.mock('../config', () => ({ getConfig: async () => ({ empresa: { rfc: 'EKU9003173C9' } }) }));

const { parseCfdiXml } = await import('./cfdi_xml');
const { guardarYConciliarConsolidado, barrerPorConciliar, mensajeConsolidadoRecibido, mensajeConsolidadoDeChofer } = await import('./consolidado');

const UUID = 'aaaaaaaa-1111-4222-8333-bbbbbbbbbbbb';
const T = 't-1';
const sat = (estado: ResultadoSat['estado']): ResultadoSat => ({ estado, efos: estado === 'vigente' ? false : null });

const xmlDe = (importes: number[], receptor = 'EKU9003173C9') => `<cfdi:Comprobante TipoDeComprobante="I" Fecha="2026-10-05T10:00:00" SubTotal="900" Total="1044" Moneda="MXN">
<cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="${receptor}"/>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="84141602" Cantidad="1" Importe="900" Descripcion="Consumo"/></cfdi:Conceptos>
<cfdi:Complemento><ecc12:EstadoDeCuentaCombustible><ecc12:Conceptos>${importes.map((m, i) => `
<ecc12:ConceptoEstadoDeCuentaCombustible Fecha="2026-10-0${i + 1}T08:00:00" Rfc="BBB010101BBB" ClaveEstacion="E1" FolioOperacion="F${i}" Cantidad="50" TipoCombustible="Diesel" Importe="${m}"/>`).join('')}
</ecc12:Conceptos></ecc12:EstadoDeCuentaCombustible><tfd:TimbreFiscalDigital UUID="${UUID}"/></cfdi:Complemento></cfdi:Comprobante>`;
const subir = (xml: string, origen: 'sat' | 'oficina' | 'correo' | 'chofer') => guardarYConciliarConsolidado(T, parseCfdiXml(xml)!, xml, origen);

const gasto = (id: string, monto: number, fecha: string) => ({ id, tenant_id: T, concepto: 'diesel', monto, fecha, cfdi_uuid: null, cfdi_orden: 1, xml_verificado: null, ocr_extra: { litros: 48 } });
const g = (id: string) => base.de('gasto').find((x) => x.id === id)!;
const lineas = () => base.de('cfdi_consolidado_linea');

beforeEach(() => {
  base.vaciar();
  consultarCFDI.mockReset().mockResolvedValue(sat('vigente'));
  base.de('gasto').push(gasto('g1', 1000, '2026-10-01'), gasto('g2', 2000, '2026-10-02'));
});

describe('consolidado: quién lo entrega', () => {
  it('el de un chofer se guarda entero pero no toca ni un gasto, aunque el SAT lo dé por vigente', async () => {
    const r = await subir(xmlDe([1000, 2000]), 'chofer');
    expect(r).toMatchObject({ totalLineas: 2, conciliadas: 0, porConciliar: 2, aviso: 'espera_oficina' });
    expect(g('g1')).toMatchObject({ cfdi_uuid: null, xml_verificado: null });
    expect(base.de('cfdi_xml')).toHaveLength(1);
    expect(lineas().every((l) => l.confiable === false && l.estatus === 'por_conciliar')).toBe(true);
    // Lo que coincidiría queda como candidato para una persona.
    expect(lineas()[0].candidatos).toEqual([{ gastoId: 'g1', monto: 1000, fecha: '2026-10-01' }]);
  });

  it('el barrido no liga lo que nadie de la oficina confirmó', async () => {
    await subir(xmlDe([1000, 2000]), 'chofer');
    expect((await barrerPorConciliar(T)).conciliadas).toBe(0);
    expect(g('g1').cfdi_uuid).toBeNull();
  });

  it('cuando la oficina sube el mismo archivo, sus líneas ligan y quedan verificadas', async () => {
    await subir(xmlDe([1000, 2000]), 'chofer');
    const r = await subir(xmlDe([1000, 2000]), 'oficina');
    expect(r).toMatchObject({ conciliadas: 2, porConciliar: 0 });
    expect(g('g1')).toMatchObject({ cfdi_uuid: UUID, xml_verificado: true, estado_sat: 'vigente' });
    expect(g('g1').ocr_extra).toEqual({ litros: 50, litrosTicket: 48 });
  });

  it('la oficina con el SAT caído liga, pero pendiente de verificar; el reenvío lo confirma', async () => {
    consultarCFDI.mockResolvedValue(sat('pendiente'));
    expect(await subir(xmlDe([1000, 2000]), 'oficina')).toMatchObject({ conciliadas: 2, aviso: 'sat_pendiente' });
    expect(g('g1')).toMatchObject({ xml_verificado: false, estado_sat: 'pendiente' });
    consultarCFDI.mockResolvedValue(sat('vigente'));
    await subir(xmlDe([1000, 2000]), 'oficina');
    expect(g('g1')).toMatchObject({ xml_verificado: true, estado_sat: 'vigente' });
  });

  it.each(['cancelado', 'no_encontrado'] as const)('la oficina con un CFDI %s no liga nada', async (estado) => {
    consultarCFDI.mockResolvedValue(sat(estado));
    expect(await subir(xmlDe([1000, 2000]), 'oficina')).toMatchObject({ conciliadas: 0, aviso: `sat_${estado}` });
    expect(g('g1').cfdi_uuid).toBeNull();
  });

  it('un CFDI a nombre de otra empresa no liga nada', async () => {
    expect(await subir(xmlDe([1000, 2000], 'BBB010101BBB'), 'oficina')).toMatchObject({ conciliadas: 0, aviso: 'otro_receptor' });
    expect(g('g1').cfdi_uuid).toBeNull();
  });
});

describe('consolidado: el primero en llegar ya no fija las líneas para siempre', () => {
  it('un archivo de la oficina con otro contenido sustituye al del chofer y conserva el anterior', async () => {
    await subir(xmlDe([1000]), 'chofer');
    const r = await subir(xmlDe([1000, 2000]), 'oficina');
    expect(r).toMatchObject({ totalLineas: 2, conciliadas: 2 });
    expect(base.de('cfdi_xml')[0]).toMatchObject({ origen: 'oficina', confianza: 3 });
    expect(base.de('cfdi_xml_version')).toHaveLength(1);
  });

  it('la descarga del SAT corrige lo que selló un archivo de la oficina con otro contenido', async () => {
    await subir(xmlDe([1000, 2000]), 'oficina');
    expect(g('g2').cfdi_uuid).toBe(UUID);
    const r = await subir(xmlDe([1000, 1500]), 'sat');
    expect(r).toMatchObject({ totalLineas: 2, conciliadas: 1, porConciliar: 1 });
    expect(g('g2').cfdi_uuid).toBeNull();
    expect(lineas().map((l) => l.monto)).toEqual([1000, 1500]);
  });

  it('un chofer no puede sustituir el que bajó del SAT', async () => {
    await subir(xmlDe([1000, 2000]), 'sat');
    const antes = base.de('cfdi_xml')[0].xml;
    expect(await subir(xmlDe([5, 6, 7]), 'chofer')).toMatchObject({ totalLineas: 2, aviso: 'contenido_distinto' });
    expect(base.de('cfdi_xml')[0].xml).toBe(antes);
    expect(lineas()).toHaveLength(2);
    expect(g('g1')).toMatchObject({ cfdi_uuid: UUID, xml_verificado: true });
  });
});

describe('los acuses', () => {
  it('al chofer no se le dice cuántos gastos de la flota coincidieron', () => {
    expect(mensajeConsolidadoDeChofer()).not.toMatch(/\d/);
  });
  it('un CFDI cancelado no se anuncia como ligado', () => {
    expect(mensajeConsolidadoRecibido({ cfdiXmlId: 'x', totalLineas: 2, conciliadas: 0, porConciliar: 2, aviso: 'sat_cancelado' })).toMatch(/cancelado/);
  });
});
