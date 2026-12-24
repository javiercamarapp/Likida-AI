import { describe, expect, it, vi } from 'vitest';
import type { DepsBuzon } from '../buzon/ingesta';
import type { Acceso } from './repo';
vi.mock('../buzon/servicio', () => ({ depsBuzonReales: () => { throw new Error('la prueba pasa sus dobles'); } }));
import { depsDelProveedor, subirDelProveedor } from './subida';

const MIO = 'AAA010101AAA'; const OTRO = 'CCC010101CCC'; const FLOTA = 'BBB010101BBB';
const U1 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1'; const U2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2';
const acceso = { id: 'acc', tenantId: 't-1', rfc: MIO } as Acceso;
const cod = (s: string) => new TextEncoder().encode(s);
const xml = (uuid: string, rfc = MIO, extra = 'TipoDeComprobante="I"') => cod(`<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-12-01T10:00:00" SubTotal="1000.00" Total="1160.00" ${extra}>
  <cfdi:Emisor Rfc="${rfc}" Nombre="Taller"/><cfdi:Receptor Rfc="${FLOTA}"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="78181500" ClaveUnidad="E48" Cantidad="1" Descripcion="Refacciones" Importe="1000.00"/></cfdi:Conceptos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${uuid}"/></cfdi:Complemento>
</cfdi:Comprobante>`);
const pdf = (texto: string) => cod(`%PDF-1.4\n${texto}`);
const textoPdf = (uuid: string, rfc: string) => `Folio fiscal: ${uuid}\nRFC Emisor: ${rfc}\nRFC Receptor: ${FLOTA}\nSubtotal $1,000.00\nTotal $1,160.00`;

function mundo(existentes: Array<{ uuid: string; rfc: string }> = [], imagenes: string[] = []) {
  const facturas = existentes.map((e, i) => ({ id: `f${i}`, uuid: e.uuid, rfc: e.rfc, pdf: false }));
  const recepciones: Array<{ emailId: string; nombre: string; estado: string }> = [];
  const completar = vi.fn(async () => 'completada' as const);
  const vision = vi.fn(async () => ({ legible: true, uuid: U2, monto: 1160, subTotal: 1000, rfcEmisor: OTRO, rfcReceptor: FLOTA, fecha: '2026-12-01', confianza: 0.9 }));
  const guardar = vi.fn(async (_t: string, c: { uuid?: string; rfcEmisor?: string }) => {
    if (facturas.some((f) => f.uuid === c.uuid)) return { ok: false, motivo: 'duplicada' };
    facturas.push({ id: `f${facturas.length}`, uuid: c.uuid!, rfc: c.rfcEmisor!, pdf: false });
    return { ok: true, facturaId: facturas.at(-1)!.id, receptorEsFlota: true };
  });
  const deps = {
    repo: {
      registrarRecepcion: async (_t: string, r: { emailId: string; nombre: string; estado: string }) => { recepciones.push(r); },
      recepcionPrevia: async () => null,
      subirPdf: async () => 'ruta.pdf',
      facturaPorUuid: async (_t: string, u: string) => {
        const f = facturas.find((x) => x.uuid === u);
        return f ? { id: f.id, estado: 'pendiente', tieneXml: false, tienePdf: f.pdf, total: 1160, emisorRfc: f.rfc } : null;
      },
      adjuntarPdfAFactura: async (_t: string, id: string) => { facturas.find((f) => f.id === id)!.pdf = true; return true; },
      completarFacturaConXml: completar,
      guardarFacturaDePdf: async (_t: string, d: { uuid: string; rfcEmisor: string }) => {
        facturas.push({ id: `f${facturas.length}`, uuid: d.uuid, rfc: d.rfcEmisor, pdf: true });
        return { ok: true, facturaId: 'nueva' };
      },
    },
    pdf: { leerTexto: async (b: Uint8Array) => ({ ok: true, texto: new TextDecoder().decode(b).split('\n').slice(1).join('\n') }), imagenes: async () => imagenes, vision },
    estadoSat: async () => 'vigente', guardarFactura: guardar,
    parseRep: vi.fn(), ingerirRep: vi.fn(), ahoraMs: () => Date.now(),
  } as unknown as DepsBuzon;
  return { deps, facturas, recepciones, completar, guardar, vision };
}
const subir = async (m: ReturnType<typeof mundo>, ...a: Array<[string, Uint8Array]>) =>
  (await subirDelProveedor(acceso, a.map(([nombre, bytes]) => ({ nombre, bytes })), FLOTA, m.deps)).map((x) => x.resultado);

describe('lo que sube el proveedor entra por la ingesta común', () => {
  it('su XML y su PDF entran, emparejados, con el rastro de su acceso', async () => {
    const m = mundo();
    expect(await subir(m, ['f.pdf', pdf(textoPdf(U1, MIO))], ['f.xml', xml(U1)])).toEqual(['recibida', 'recibida']);
    expect(m.facturas).toEqual([{ id: 'f0', uuid: U1, rfc: MIO, pdf: true }]);
    expect(m.guardar.mock.calls[0]).toContain('subida');
    expect(m.recepciones.every((r) => r.emailId.startsWith('portal:acc:'))).toBe(true);
    expect(m.vision).not.toHaveBeenCalled();
  });
  it('un PDF ilegible queda en revisión de una persona', async () => {
    const m = mundo();
    expect(await subir(m, ['x.pdf', pdf('nada útil')])).toEqual(['en_revision']);
  });
  it('un PDF que no se abrió por peso o por no poder medirse se guarda para una persona; el inseguro no entra', async () => {
    for (const [motivo, esperado, filas] of [['pesado', 'en_revision', 1], ['sin_medir', 'en_revision', 1], ['inseguro', 'ilegible', 0]] as const) {
      const m = mundo();
      m.deps.pdf.leerTexto = (async () => ({ ok: false, motivo })) as never;
      expect(await subir(m, ['x.pdf', pdf('x')]), motivo).toEqual([esperado]);
      expect(m.recepciones, motivo).toHaveLength(filas);
    }
  });
  it('un segundo XML suyo con datos distintos no se cuenta como «ya la teníamos»', async () => {
    const m = mundo([{ uuid: U1, rfc: MIO }]);
    const leer = m.deps.repo.facturaPorUuid;
    m.completar.mockResolvedValue('sin_cambio' as never);
    expect(await subir(m, ['a.xml', xml(U1)])).toEqual(['ya_estaba']);
    m.deps.repo.facturaPorUuid = async (t, u) => { const f = await leer(t, u); return f && { ...f, xmlConflicto: 'NOTA INTERNA' }; };
    expect(await subir(m, ['b.xml', xml(U1, MIO, 'TipoDeComprobante="I" Moneda="MXN"')])).toEqual(['datos_distintos']);
  });
  it('el mismo archivo dos veces en un envío se dice, no se duplica', async () => {
    const m = mundo();
    expect(await subir(m, ['a.xml', xml(U1)], ['b.xml', xml(U1)])).toEqual(['recibida', 'ya_estaba']);
    expect(m.facturas).toHaveLength(1);
  });
});

describe('lo que no es suyo no entra', () => {
  it('XML o PDF de otro emisor: rechazado sin dejar rastro en la bandeja', async () => {
    const m = mundo([], ['data:image/jpeg;base64,AA']);
    expect(await subir(m, ['a.xml', xml(U1, OTRO)], ['b.pdf', pdf(textoPdf(U1, OTRO))], ['escaneado.pdf', pdf('sin texto')])).toEqual(['otro_rfc', 'otro_rfc', 'otro_rfc']);
    expect(m.facturas).toEqual([]);
    expect(m.recepciones).toEqual([]);
  });
  it('un XML propio con el folio fiscal de OTRO proveedor no toca ni confirma esa factura', async () => {
    const m = mundo([{ uuid: U1, rfc: OTRO }]);
    expect(await subir(m, ['falso.xml', xml(U1)], ['falso.pdf', pdf(`Folio fiscal: ${U1}\nTotal $1,160.00`)])).toEqual(['no_registrable', 'no_registrable']);
    expect(m.completar).not.toHaveBeenCalled();
    expect(m.recepciones).toEqual([]);
  });
  it('la segunda barrera aguanta aunque la primera fallara', async () => {
    const m = mundo([{ uuid: U1, rfc: OTRO }]);
    const d = depsDelProveedor(m.deps, acceso);
    expect(await d.repo.facturaPorUuid('t-1', U1)).toBeNull();
    expect(await d.repo.completarFacturaConXml('t-1', U1, { rfcEmisor: MIO } as never, '', FLOTA, null as never)).toBe('sin_cambio');
    expect(() => d.guardarFactura('t-1', { rfcEmisor: OTRO } as never, '', FLOTA, 'subida', null as never)).toThrow();
    expect(() => d.repo.guardarFacturaDePdf('t-1', { rfcEmisor: null } as never, FLOTA, {} as never)).toThrow();
    expect(m.completar).not.toHaveBeenCalled();
  });
  it('complementos, notas, dólares, zip, DTD y archivos de otro tipo', async () => {
    const m = mundo();
    expect(await subir(m,
      ['p.xml', xml(U1, MIO, 'TipoDeComprobante="P"')], ['e.xml', xml(U1, MIO, 'TipoDeComprobante="E"')], ['usd.xml', xml(U1, MIO, 'TipoDeComprobante="I" Moneda="USD"')],
      ['z.zip', cod('PK\u0003\u0004datos')], ['foto.pdf', cod('\u0089PNG')], ['d.xml', cod('<!DOCTYPE a [<!ENTITY x "y">]><a/>')],
    )).toEqual(['no_factura', 'no_factura', 'moneda', 'tipo', 'tipo', 'no_cfdi']);
    expect(m.recepciones).toEqual([]);
  });
  it('un PDF legible sin RFC emisor pide el XML', async () => {
    expect(await subir(mundo(), ['x.pdf', pdf(`Folio fiscal: ${U1}\nTotal $1,160.00`)])).toEqual(['sin_rfc']);
  });
});
