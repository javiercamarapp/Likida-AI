// Facturas legítimas de proveedor que NO deben caer a revisión ni rechazarse: el cuadre es una red para importes cambiados, no un filtro.
import { describe, it, expect } from 'vitest';
import { leerCfdiSeguro } from '../buzon/xml_seguro';
import { cfdiIngresable, camposDeXml } from '../proveedores';
import { descuadreDeCfdi } from './cfdi_detalle';

const U = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEE1';
const T = (imp: string, importe?: string, extra = '') => `<cfdi:Traslado Base="1000.00" Impuesto="${imp}" TipoFactor="${importe === undefined ? 'Exento' : 'Tasa'}"${importe === undefined ? '' : ` TasaOCuota="0.160000" Importe="${importe}"`}${extra}/>`;
const R = (imp: string, importe: string) => `<cfdi:Retencion Impuesto="${imp}" Importe="${importe}"/>`;
interface Caso { v?: '3.3' | '4.0'; sub: string; desc?: string; total: string; tras?: string[]; ret?: string[]; comp?: string; addenda?: string; emisor?: string; receptor?: string; conceptos?: string; moneda?: string }
const cfdi = (c: Caso): string => {
  const v = c.v ?? '4.0';
  const imp = c.tras || c.ret
    ? `<cfdi:Impuestos>${c.ret ? `<cfdi:Retenciones>${c.ret.join('')}</cfdi:Retenciones>` : ''}${c.tras ? `<cfdi:Traslados>${c.tras.join('')}</cfdi:Traslados>` : ''}</cfdi:Impuestos>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/${v[0]}" Version="${v}" Fecha="2026-09-30T10:00:00" Moneda="${c.moneda ?? 'MXN'}" SubTotal="${c.sub}"${c.desc ? ` Descuento="${c.desc}"` : ''} Total="${c.total}" TipoDeComprobante="I">
<cfdi:Emisor Rfc="${c.emisor ?? 'AAA010101AAA'}" Nombre="Taller"/><cfdi:Receptor Rfc="${c.receptor ?? 'BBB010101BBB'}"/>
<cfdi:Conceptos>${c.conceptos ?? `<cfdi:Concepto Descripcion="Servicio" Importe="${c.sub}"><cfdi:Impuestos><cfdi:Traslados>${T('002', '999.00')}</cfdi:Traslados><cfdi:Retenciones>${R('003', '999.00')}</cfdi:Retenciones></cfdi:Impuestos></cfdi:Concepto>`}</cfdi:Conceptos>${imp}
<cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="${U}"/>${c.comp ?? ''}</cfdi:Complemento>${c.addenda ?? ''}</cfdi:Comprobante>`;
};

const CASOS: Array<[string, Caso]> = [
  ['IVA 16 %', { sub: '1000.00', total: '1160.00', tras: [T('002', '160.00')] }],
  ['CFDI 3.3', { v: '3.3', sub: '1000.00', total: '1160.00', tras: [T('002', '160.00')] }],
  ['descuento', { sub: '1000.00', desc: '100.00', total: '1044.00', tras: [T('002', '144.00')] }],
  ['diésel con IEPS e IVA', { sub: '1000.00', total: '1187.40', tras: [T('002', '160.00'), T('003', '27.40')] }],
  ['dos tasas de IVA (16 y 8)', { sub: '2000.00', total: '2240.00', tras: [T('002', '160.00'), T('002', '80.00')] }],
  ['tasa cero', { sub: '1000.00', total: '1000.00', tras: [T('002', '0.00')] }],
  ['exento, sin importe', { sub: '1000.00', total: '1000.00', tras: [T('002')] }],
  ['sin nodo de impuestos', { sub: '1000.00', total: '1000.00' }],
  ['flete con 4 % de IVA retenido', { sub: '1000.00', total: '1120.00', tras: [T('002', '160.00')], ret: [R('002', '40.00')] }],
  ['honorarios con ISR e IVA retenidos', { sub: '1000.00', total: '953.33', tras: [T('002', '160.00')], ret: [R('001', '100.00'), R('002', '106.67')] }],
  ['IEPS retenido', { sub: '1000.00', total: '1130.00', tras: [T('002', '160.00')], ret: [R('003', '30.00')] }],
  ['hospedaje con impuesto local', { sub: '1000.00', total: '1190.00', tras: [T('002', '160.00')], comp: '<implocal:ImpuestosLocales version="1.0" TotaldeRetenciones="0.00" TotaldeTraslados="30.00"><implocal:TrasladosLocales ImpLocTrasladado="ISH" TasadeTraslado="3.00" Importe="30.00"/></implocal:ImpuestosLocales>' }],
  ['retención local (5 al millar)', { sub: '1000.00', total: '1155.00', tras: [T('002', '160.00')], comp: '<implocal:ImpuestosLocales version="1.0" TotaldeRetenciones="5.00" TotaldeTraslados="0.00"/>' }],
  ['un centavo de redondeo', { sub: '333.33', total: '386.67', tras: [T('002', '53.33')] }],
  ['seis decimales en conceptos e impuestos', { sub: '1234.565', total: '1432.09', tras: [T('002', '197.5304')] }],
  ['muchos conceptos', { sub: '0.30', total: '0.35', tras: [T('002', '0.05')], conceptos: '<cfdi:Concepto Descripcion="a" Importe="0.10"/><cfdi:Concepto Descripcion="b" Importe="0.20"/>' }],
  ['RFC con & y Ñ', { sub: '1000.00', total: '1160.00', tras: [T('002', '160.00')], emisor: 'A&amp;Ñ010101AB1' }],
  ['RFC genéricos', { sub: '1000.00', total: '1160.00', tras: [T('002', '160.00')], emisor: 'XEXX010101000', receptor: 'XAXX010101000' }],
  ['addenda del emisor', { sub: '1000.00', total: '1160.00', tras: [T('002', '160.00')], addenda: '<cfdi:Addenda><x:Doc xmlns:x="urn:x"><x:Emisor Nombre="Otro"/><x:Concepto Descripcion="Otro"/><x:Total>5</x:Total></x:Doc></cfdi:Addenda>' }],
  ['complemento carta porte', { sub: '1000.00', total: '1120.00', tras: [T('002', '160.00')], ret: [R('002', '40.00')], comp: '<cartaporte31:CartaPorte xmlns:cartaporte31="http://www.sat.gob.mx/CartaPorte31" Version="3.1" TranspInternac="No"><cartaporte31:Mercancias PesoBrutoTotal="1"/></cartaporte31:CartaPorte>' }],
];

describe('facturas legítimas', () => {
  it.each(CASOS)('%s: se lee, entra y cuadra', (_n, caso) => {
    const crudo = cfdi(caso);
    const r = leerCfdiSeguro(new Uint8Array(Buffer.from(crudo)));
    if (!r.ok) throw new Error(r.motivo);
    expect(cfdiIngresable(r.cfdi)).toBe(true);
    expect(descuadreDeCfdi(r.cfdi, r.texto)).toBeNull();
    const c = camposDeXml(r.cfdi, r.texto, null);
    expect(c).toMatchObject({ total: Number(caso.total), sub_total: Number(caso.sub), emisor_nombre: 'Taller', fecha: '2026-09-30' });
    expect(c.descripcion).toBe(caso.conceptos ? 'a' : 'Servicio');
  });
  it('moneda extranjera se lee con su moneda: la bandeja la rechaza con motivo propio, no como descuadre', () => {
    const r = leerCfdiSeguro(new Uint8Array(Buffer.from(cfdi({ sub: '1000.00', total: '1160.00', tras: [T('002', '160.00')], moneda: 'USD' }))));
    expect(r.ok && r.cfdi.moneda).toBe('USD');
    expect(r.ok && descuadreDeCfdi(r.cfdi, r.texto)).toBeNull();
  });
});
