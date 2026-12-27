import { describe, it, expect } from 'vitest';
import { procesarCorreoBuzon, type DepsBuzon, type ContextoCorreo } from './ingesta';
import { crearZip } from './zip_escribir';
import { construirZipCrudo } from './zip_fixtures.test.util';
import type { PuertosPdf } from './pdf_factura';

// ═══════════════════════════════════════════════════════════════════════════
// E2E del buzón (Agente 9, criterio a–i): el correo entra con sus adjuntos YA
// descargados y sale la bandeja de facturas, con dobles de proveedor para lo
// externo (SAT, texto/visión del PDF, storage) y una base en memoria que respeta
// lo que las constraints de 0530 garantizan (unicidad por UUID y por correo+sha).
// ═══════════════════════════════════════════════════════════════════════════

const U1 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1';
const U2 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee2';
const U3 = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee3';
const TENANT = 't-1';

const cfdi = (uuid: string, total = '1160.00') => `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-09-30T10:00:00" SubTotal="1000.00" Total="${total}" TipoDeComprobante="I">
  <cfdi:Emisor Rfc="AAA010101AAA" Nombre="Taller SA"/>
  <cfdi:Receptor Rfc="BBB010101BBB"/>
  <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="78181500" ClaveUnidad="E48" Cantidad="1" Descripcion="Refacciones" Importe="1000.00"/></cfdi:Conceptos>
  <cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" Importe="160.00"/></cfdi:Traslados></cfdi:Impuestos>
  <cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${uuid}"/></cfdi:Complemento>
</cfdi:Comprobante>`;

const xml = (uuid: string) => new Uint8Array(Buffer.from(cfdi(uuid)));
const pdf = (marca: string) => new Uint8Array(Buffer.from(`%PDF-1.4\n${marca}`));
const textoPdf = (uuid: string) => `FACTURA\nFolio fiscal: ${uuid}\nRFC Emisor: AAA010101AAA\nRFC Receptor: BBB010101BBB\nFecha de emisión: 2026-09-30T10:00:00\nSubtotal $1,000.00\nTotal $1,160.00`;

interface Factura { id: string; uuid: string; xml: boolean; pdf: boolean; revision: boolean; fuente: string }

function mundo(opciones: { textosPdf?: Record<string, string>; visionConfianza?: number } = {}) {
  const facturas: Factura[] = [];
  const recepciones: Array<{ nombre: string; estado: string; sha256: string; emailId: string; zipOrigen: string | null; motivo: string | null }> = [];
  const subidos: string[] = [];
  let visiones = 0;

  const pdfPuertos: PuertosPdf = {
    leerTexto: async (b) => ({ ok: true, texto: opciones.textosPdf?.[Buffer.from(b).toString('latin1').split('\n')[1] ?? ''] ?? '' }),
    imagenes: async () => ['data:image/jpeg;base64,AAAA'],
    vision: async () => {
      visiones++;
      return { legible: true, uuid: U3, monto: 1160, subTotal: 1000, rfcEmisor: 'AAA010101AAA', rfcReceptor: 'BBB010101BBB', fecha: '2026-09-30', confianza: opciones.visionConfianza ?? 0.55 };
    },
  };

  const deps: DepsBuzon = {
    repo: {
      registrarRecepcion: async (_t, r) => {
        const i = recepciones.findIndex((x) => x.emailId === r.emailId && x.sha256 === r.sha256);
        const fila = { nombre: r.nombre, estado: r.estado, sha256: r.sha256, emailId: r.emailId, zipOrigen: r.zipOrigen ?? null, motivo: r.motivo ?? null };
        if (i >= 0) recepciones[i] = fila; else recepciones.push(fila);
      },
      recepcionPrevia: async (_t, sha) => {
        const r = recepciones.find((x) => x.sha256 === sha && (x.estado === 'procesada' || x.estado === 'revision'));
        return r ? { estado: r.estado as 'procesada', cfdiUuid: null, facturaId: null, emailId: r.emailId } : null;
      },
      subirPdf: async (_t, sha) => { subidos.push(sha); return `${TENANT}/${sha}.pdf`; },
      facturaPorUuid: async (_t, uuid) => {
        const f = facturas.find((x) => x.uuid === uuid.toLowerCase());
        return f ? { id: f.id, estado: 'pendiente', tieneXml: f.xml, tienePdf: f.pdf, total: 1160, emisorRfc: 'AAA010101AAA' } : null;
      },
      adjuntarPdfAFactura: async (_t, id) => {
        const f = facturas.find((x) => x.id === id);
        if (!f || f.pdf) return false;
        f.pdf = true; return true;
      },
      completarFacturaConXml: async (_t, uuid) => {
        const f = facturas.find((x) => x.uuid === uuid.toLowerCase());
        if (!f || f.xml) return 'sin_cambio';
        f.xml = true; f.revision = false; f.fuente = 'xml'; return 'completada';
      },
      guardarFacturaDePdf: async (_t, d, _rfc, o) => {
        if (facturas.some((x) => x.uuid === d.uuid.toLowerCase())) return { ok: false, motivo: 'duplicada' };
        const f = { id: `f${facturas.length + 1}`, uuid: d.uuid.toLowerCase(), xml: false, pdf: !!o.pdf, revision: o.requiereRevision, fuente: d.fuente };
        facturas.push(f);
        return { ok: true, facturaId: f.id, receptorEsFlota: null };
      },
    },
    pdf: pdfPuertos,
    estadoSat: async () => 'vigente',
    guardarFactura: async (_t, x) => {
      const uuid = (x.uuid ?? '').toLowerCase();
      if (facturas.some((f) => f.uuid === uuid)) return { ok: false, motivo: 'duplicada' };
      const f = { id: `f${facturas.length + 1}`, uuid, xml: true, pdf: false, revision: false, fuente: 'xml' };
      facturas.push(f);
      return { ok: true, facturaId: f.id, receptorEsFlota: null, ocrConfianza: null } as never;
    },
    parseRep: () => null,
    ingerirRep: async () => ({ pendientes: 0 }) as never,
    ahoraMs: () => 1_000,
  };
  return { deps, facturas, recepciones, subidos, visiones: () => visiones };
}

const ctx = (emailId = 'em-1'): ContextoCorreo => ({ tenantId: TENANT, emailId, rfcFlota: 'BBB010101BBB', finPresupuesto: 1_000_000 });

describe('E2E buzón — del correo a la bandeja', () => {
  it('un correo con un zip de dos facturas XML+PDF deja DOS facturas con su PDF y rastro por archivo', async () => {
    const m = mundo({ textosPdf: { 'p1': textoPdf(U1), 'p2': textoPdf(U2) } });
    const zip = crearZip([
      { nombre: 'a.xml', bytes: xml(U1) }, { nombre: 'a.pdf', bytes: pdf('p1') },
      { nombre: 'b.xml', bytes: xml(U2) }, { nombre: 'b.pdf', bytes: pdf('p2') },
    ]);
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'facturas.zip', bytes: zip }], m.deps);
    expect(m.facturas.map((f) => [f.uuid, f.xml, f.pdf, f.revision])).toEqual([[U1, true, true, false], [U2, true, true, false]]);
    expect(r.guardadas).toBe(2);
    expect(r.caidas).toBe(0);
    expect(m.recepciones.filter((x) => x.zipOrigen === 'facturas.zip')).toHaveLength(4);
    expect(m.visiones()).toBe(0);
  });

  it('un PDF solo de baja confianza entra a la bandeja MARCADO para revisión humana, con el PDF guardado', async () => {
    const m = mundo({ visionConfianza: 0.55 });
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'scan.pdf', bytes: pdf('escaneo') }], m.deps);
    expect(r.revision).toBe(1);
    expect(r.guardadas).toBe(0);
    expect(m.facturas).toEqual([{ id: 'f1', uuid: U3, xml: false, pdf: true, revision: true, fuente: 'pdf_vision' }]);
    expect(m.subidos).toHaveLength(1);
    expect(m.visiones()).toBe(1);
  });

  it('el XML que llega DESPUÉS del PDF completa la fila con el dato duro y quita la revisión', async () => {
    const m = mundo({ visionConfianza: 0.55 });
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'scan.pdf', bytes: pdf('escaneo') }], m.deps);
    const r = await procesarCorreoBuzon(ctx('em-2'), [{ nombre: 'f.xml', bytes: xml(U3) }], m.deps);
    expect(m.facturas).toHaveLength(1);
    expect(m.facturas[0]).toMatchObject({ xml: true, revision: false, fuente: 'xml' });
    expect(r.guardadas).toBe(1);
  });

  it.each([['sat_pendiente', 1], ['chofer', 0]] as const)('F2: un complemento de pago con aviso %s se reintenta solo si el SAT no contestó', async (aviso, caidas) => {
    const m = mundo();
    const llamadas: unknown[] = [];
    m.deps.parseRep = () => ({ uuid: U1 }) as never;
    m.deps.ingerirRep = (async (...x: unknown[]) => { llamadas.push(x[3]); return { pendientes: 0, aviso }; }) as never;
    const rep = Buffer.from(Buffer.from(xml(U1)).toString('utf8').replace(/TipoDeComprobante="I"/, 'TipoDeComprobante="P"'));
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'rep.xml', bytes: rep }], m.deps);
    expect(llamadas).toEqual(['correo']);
    expect(r.caidas).toBe(caidas);
  });

  it('el reintento del MISMO correo no duplica nada (idempotente)', async () => {
    const m = mundo();
    const adjuntos = [{ nombre: 'a.xml', bytes: xml(U1) }];
    await procesarCorreoBuzon(ctx(), adjuntos, m.deps);
    const r2 = await procesarCorreoBuzon(ctx(), adjuntos, m.deps);
    expect(m.facturas).toHaveLength(1);
    expect(r2.duplicadas).toBe(1);
    expect(r2.guardadas).toBe(0);
  });

  // A39-S30-01: A (PDF ilegible → `revision`, con su PDF guardado) y B (se queda sin presupuesto de tiempo → 503). Resend reintenta el
  // MISMO correo: A no puede degradarse a `duplicada` (saldría de la cola de revisión) ni gastar visión otra vez.
  it('A39-S30-01: el reintento del mismo correo no reescribe la fila de un PDF en revisión ni vuelve a gastar visión', async () => {
    const m = mundo({ visionConfianza: 0.55 });
    const a = pdf('escaneo-a');
    await procesarCorreoBuzon(ctx('em-9'), [{ nombre: 'a.pdf', bytes: a }], m.deps);
    expect(m.recepciones.find((x) => x.nombre === 'a.pdf')?.estado).toBe('revision');
    expect(m.visiones()).toBe(1);
    const r2 = await procesarCorreoBuzon(ctx('em-9'), [{ nombre: 'a.pdf', bytes: a }, { nombre: 'b.xml', bytes: xml(U1) }], m.deps);
    expect(m.recepciones.find((x) => x.nombre === 'a.pdf')?.estado).toBe('revision'); // sigue en la cola de revisión
    expect(m.visiones()).toBe(1);
    expect(m.subidos).toHaveLength(1);
    expect(r2.guardadas).toBe(1); // B sí entra
  });

  it('ADVERSARIAL: una bomba zip y un XML con DTD se RECHAZAN con rastro, sin tumbar al correo ni reintentar', async () => {
    const m = mundo();
    const bomba = construirZipCrudo([{ nombre: 'x.xml', datos: new Uint8Array(1000), tamanoDeclarado: 5 }]);
    const xxe = new Uint8Array(Buffer.from('<?xml version="1.0"?><!DOCTYPE a [<!ENTITY e SYSTEM "file:///etc/passwd">]><a>&e;</a>'));
    const r = await procesarCorreoBuzon(ctx(), [
      { nombre: 'bomba.zip', bytes: bomba }, { nombre: 'xxe.xml', bytes: xxe }, { nombre: 'ok.xml', bytes: xml(U1) },
    ], m.deps);
    expect(r.rechazadas).toBeGreaterThanOrEqual(2);
    expect(r.caidas).toBe(0);
    expect(r.guardadas).toBe(1);
    expect(m.facturas).toHaveLength(1);
    expect(m.recepciones.filter((x) => x.estado === 'rechazada').map((x) => x.nombre).sort()).toEqual(['bomba.zip', 'xxe.xml']);
  });

  it('un fallo TRANSITORIO de la base cuenta como caída (el correo se reintenta), no como archivo descartado', async () => {
    const m = mundo();
    m.deps.guardarFactura = async () => ({ ok: false, motivo: 'error' }) as never;
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'a.xml', bytes: xml(U1) }], m.deps);
    expect(r.caidas).toBe(1);
    expect(r.ignoradas).toBe(0);
  });

  it('un CFDI en ceros se ignora con motivo: no se reintenta como si la base hubiera fallado', async () => {
    const m = mundo();
    m.deps.guardarFactura = async () => ({ ok: false, motivo: 'error' });
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'cero.xml', bytes: new Uint8Array(Buffer.from(cfdi(U1, '0.00'))) }], m.deps);
    expect(r).toMatchObject({ caidas: 0, ignoradas: 1 });
    expect((await procesarCorreoBuzon(ctx('em-2'), [{ nombre: 'a.xml', bytes: xml(U2) }], m.deps)).caidas).toBe(1);
  });

  it('un archivo que no es XML, PDF ni zip se ignora con motivo', async () => {
    const m = mundo();
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'foto.jpg', bytes: new Uint8Array([0xff, 0xd8, 0xff]) }], m.deps);
    expect(r.ignoradas).toBe(1);
  });
});

describe('A37-S30-05 — el PDF se coteja contra la factura antes de colgarse', () => {
  const conCotejo = (m: ReturnType<typeof mundo>, total: number, emisorRfc: string) => {
    m.deps.repo.facturaPorUuid = async (_t, uuid) => {
      const f = m.facturas.find((x) => x.uuid === uuid.toLowerCase());
      return f ? { id: f.id, estado: 'pendiente', tieneXml: f.xml, tienePdf: f.pdf, total, emisorRfc } : null;
    };
  };
  it('un PDF con otro TOTAL que cita el UUID de la factura NO se adjunta: va a revisión', async () => {
    const m = mundo({ textosPdf: { p1: textoPdf(U1).replace('Total $1,160.00', 'Total $9,999.00') } });
    conCotejo(m, 1160, 'AAA010101AAA');
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'a.xml', bytes: xml(U1) }, { nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(m.facturas[0].pdf).toBe(false);
    expect(r.revision).toBe(1);
    expect(r.documentos.find((d) => d.nombre === 'a.pdf')?.motivo).toMatch(/no cuadra/);
  });
  it('un PDF con otro RFC emisor tampoco', async () => {
    const m = mundo({ textosPdf: { p1: textoPdf(U1).replace('AAA010101AAA', 'ZZZ010101ZZZ') } });
    conCotejo(m, 1160, 'AAA010101AAA');
    await procesarCorreoBuzon(ctx(), [{ nombre: 'a.xml', bytes: xml(U1) }, { nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(m.facturas[0].pdf).toBe(false);
  });
  it('el PDF que sí cuadra se adjunta como siempre', async () => {
    const m = mundo({ textosPdf: { p1: textoPdf(U1) } });
    conCotejo(m, 1160, 'AAA010101AAA');
    await procesarCorreoBuzon(ctx(), [{ nombre: 'a.xml', bytes: xml(U1) }, { nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(m.facturas[0].pdf).toBe(true);
  });
});

describe('F74/F126 — el PDF solo se cuelga si total y RFC coinciden de verdad; si no, espera a una persona', () => {
  it.each([
    ['sin total legible', (t: string) => t.replace('Total $1,160.00', '')],
    ['sin RFC legible', (t: string) => t.replace(/AAA010101AAA/g, '')],
  ])('un PDF %s no se adjunta solo', async (_n, quitar) => {
    const m = mundo({ textosPdf: { p1: quitar(textoPdf(U1)) } });
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'a.xml', bytes: xml(U1) }, { nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(m.facturas[0].pdf).toBe(false);
    expect(r.revision).toBe(1);
    expect(m.subidos).toHaveLength(1); // no se pierde
  });

  it('una factura ya aprobada no recibe PDF sola', async () => {
    const m = mundo({ textosPdf: { p1: textoPdf(U1) } });
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'a.xml', bytes: xml(U1) }], m.deps);
    m.deps.repo.facturaPorUuid = async () => ({ id: 'f1', estado: 'aprobada', tieneXml: true, tienePdf: false, total: 1160, emisorRfc: 'AAA010101AAA' });
    const r = await procesarCorreoBuzon(ctx('em-2'), [{ nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(m.facturas[0].pdf).toBe(false);
    expect(r.documentos[0].motivo).toMatch(/ya está aprobada/);
  });

  it('por la vía de visión se coteja igual: otro total no entra', async () => {
    const m = mundo();
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'a.xml', bytes: xml(U3) }], m.deps);
    m.deps.pdf.vision = async () => ({ legible: true, uuid: U3, monto: 9999, subTotal: null, rfcEmisor: 'AAA010101AAA', rfcReceptor: null, fecha: null, confianza: 0.95 });
    const r = await procesarCorreoBuzon(ctx('em-2'), [{ nombre: 'otro.pdf', bytes: pdf('escaneo') }], m.deps);
    expect(m.facturas[0].pdf).toBe(false);
    expect(r.revision).toBe(1);
  });
});

describe('F58/F131 — lo que no se pudo medir espera revisión; lo que pasa del tope deja rastro', () => {
  it.each([['sin_medir', 'revision'], ['pesado', 'revision'], ['inseguro', 'rechazada']] as const)('PDF %s → %s', async (motivo, estado) => {
    const m = mundo();
    m.deps.pdf.leerTexto = async () => ({ ok: false, motivo });
    const r = await procesarCorreoBuzon(ctx(), [{ nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(r.documentos[0].estado).toBe(estado);
    expect(m.subidos).toHaveLength(estado === 'revision' ? 1 : 0);
    expect(m.visiones()).toBe(0);
  });

  it('más de 60 archivos: los que sobran no se leen y se dice cuántos', async () => {
    const m = mundo();
    const muchos = Array.from({ length: 63 }, (_, i) => ({ nombre: `${i}.txt`, bytes: new Uint8Array(Buffer.from(`hoja ${i}`)) }));
    const r = await procesarCorreoBuzon(ctx(), muchos, m.deps);
    expect(r.rechazadas).toBe(1);
    expect(m.recepciones.find((x) => x.estado === 'rechazada')?.motivo).toMatch(/3 no se leyeron/);
  });
});

describe('F74 — un PDF que solo cita los datos de una factura no queda como comprobado', () => {
  const conMarcas = (m: ReturnType<typeof mundo>) => {
    const marcas: boolean[] = [];
    const real = m.deps.repo.adjuntarPdfAFactura;
    m.deps.repo.adjuntarPdfAFactura = async (t, id, p) => { marcas.push(p.sinComprobar); return real(t, id, p); };
    return marcas;
  };
  const conPdf = () => mundo({ textosPdf: { p1: textoPdf(U1) } });

  it('en el mismo correo que su XML se adjunta normal', async () => {
    const m = conPdf(); const marcas = conMarcas(m);
    await procesarCorreoBuzon(ctx(), [{ nombre: 'a.pdf', bytes: pdf('p1') }, { nombre: 'a.xml', bytes: xml(U1) }], m.deps);
    expect(marcas).toEqual([false]);
    expect(m.recepciones.find((x) => x.nombre === 'a.pdf')?.motivo).toBe('PDF emparejado con su CFDI');
  });

  it('en otro correo se adjunta marcado', async () => {
    const m = conPdf(); const marcas = conMarcas(m);
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'a.xml', bytes: xml(U1) }], m.deps);
    await procesarCorreoBuzon(ctx('em-2'), [{ nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(marcas).toEqual([true]);
    expect(m.recepciones.find((x) => x.nombre === 'a.pdf')?.motivo).toMatch(/SIN COMPROBAR/);
  });

  it.each([
    ['el mismo archivo', xml(U1)],
    ['el mismo folio con otros bytes', new Uint8Array(Buffer.from(`${cfdi(U1)}\n`))],
  ])('reenviar un XML ya recibido (%s) junto con el PDF no lo comprueba', async (_n, repetido) => {
    const m = conPdf(); const marcas = conMarcas(m);
    const previa = m.deps.repo.recepcionPrevia;
    m.deps.repo.recepcionPrevia = async (t, sha) => { const p = await previa(t, sha); return p ? { ...p, cfdiUuid: U1, facturaId: 'f1' } : null; };
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'a.xml', bytes: xml(U1) }], m.deps);
    await procesarCorreoBuzon(ctx('em-2'), [{ nombre: 'b.xml', bytes: repetido }, { nombre: 'b.pdf', bytes: pdf('p1') }], m.deps);
    expect(marcas).toEqual([true]);
  });

  it('el reintento del MISMO correo sigue siendo el mismo correo', async () => {
    const m = conPdf(); const marcas = conMarcas(m);
    const previa = m.deps.repo.recepcionPrevia;
    m.deps.repo.recepcionPrevia = async (t, sha) => { const p = await previa(t, sha); return p ? { ...p, cfdiUuid: U1, facturaId: 'f1' } : null; };
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'a.xml', bytes: xml(U1) }], m.deps);
    await procesarCorreoBuzon(ctx('em-1'), [{ nombre: 'a.xml', bytes: xml(U1) }, { nombre: 'a.pdf', bytes: pdf('p1') }], m.deps);
    expect(marcas).toEqual([false]);
  });
});
