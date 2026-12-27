// F73: el primer XML en llegar no es por eso el bueno. Un segundo con el mismo folio se compara, detiene la factura y lo decide una persona.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { crearBaseEnMemoria, type BaseEnMemoria } from '@/lib/pruebas/tablas_en_memoria.fixture';

const estado = vi.hoisted(() => ({ db: null as unknown as BaseEnMemoria }));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => estado.db.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

const { completarFacturaConXml, resolverConflictoXml, adjuntarRecepcionAFactura, adjuntarPdfAFactura, comprobarPdfDeFactura } = await import('./repo');
const { parseCfdiXml } = await import('../intake/cfdi_xml');
const { exportarAprobadas } = await import('../proveedores');

const T = '11111111-1111-4111-8111-111111111111';
const U = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeee1';
const cfdi = (sub: number, iva: number, emisor = 'AAA010101AAA') => `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="4.0" Fecha="2026-09-30T10:00:00" SubTotal="${sub.toFixed(2)}" Total="${(sub + iva).toFixed(2)}" TipoDeComprobante="I">
<cfdi:Emisor Rfc="${emisor}" Nombre="Taller"/><cfdi:Receptor Rfc="BBB010101BBB"/>
<cfdi:Conceptos><cfdi:Concepto Descripcion="Refacciones" Importe="${sub.toFixed(2)}"/></cfdi:Conceptos>
<cfdi:Impuestos><cfdi:Traslados><cfdi:Traslado Impuesto="002" Importe="${iva.toFixed(2)}"/></cfdi:Traslados></cfdi:Impuestos>
<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${U}"/></cfdi:Complemento></cfdi:Comprobante>`;
const FALSO = cfdi(5000, 800);
const BUENO = cfdi(1000, 160);

const fila = (o: Record<string, unknown> = {}) => ({
  id: 'f1', tenant_id: T, cfdi_uuid: U, estado: 'pendiente', xml_crudo: FALSO, total: 5800, sub_total: 5000, iva: 800, emisor_rfc: 'AAA010101AAA',
  receptor_rfc: 'BBB010101BBB', fecha: '2026-09-30', estado_sat: 'no_encontrado', xml_crudo_tardio: null, recibido_tardio_en: null, xml_conflicto: null,
  entrega_id: null, pdf_ruta: null, conceptos: 1, created_at: '2026-10-01T00:00:00Z', ...o,
});
const montar = (o: Record<string, unknown> = {}, recepciones: Record<string, unknown>[] = []) => {
  estado.db = crearBaseEnMemoria({ factura_proveedor: [fila(o)], buzon_recepcion: recepciones, bitacora_auditoria: [] });
};
const f = () => estado.db.tabla('factura_proveedor')[0];
const llega = (crudo: string, sat: 'vigente' | 'no_encontrado' | 'pendiente') => completarFacturaConXml(T, U, parseCfdiXml(crudo)!, crudo, 'BBB010101BBB', sat);

beforeEach(() => montar());

describe('segundo XML con el mismo folio', () => {
  it('distinto: se guarda, la factura queda detenida con las cifras a la vista', async () => {
    expect(await llega(BUENO, 'vigente')).toBe('guardado_tardio');
    expect(f().xml_crudo_tardio).toBe(BUENO);
    expect(f().xml_conflicto).toMatch(/total 5800\.00 y 1160\.00/);
    expect(f().xml_conflicto).toMatch(/El SAT reconoce/);
    expect(f().total).toBe(5800); // no se cambia solo
  });

  it('exactamente el mismo archivo es un duplicado simple', async () => {
    expect(await llega(FALSO, 'vigente')).toBe('sin_cambio');
    expect(f().xml_conflicto).toBeNull();
    expect(f().xml_crudo_tardio).toBeNull();
  });

  it('solo el IVA y el subtotal cambiados (mismo total) también se detecta', async () => {
    montar({ xml_crudo: BUENO, total: 1160, sub_total: 1000, iva: 160, estado_sat: 'vigente' });
    await llega(cfdi(1100, 60), 'vigente');
    expect(f().xml_conflicto).toMatch(/subtotal 1000\.00 y 1100\.00; IVA 160\.00 y 60\.00/);
  });

  it('uno que el SAT desmiente no detiene a una factura vigente', async () => {
    montar({ xml_crudo: BUENO, total: 1160, sub_total: 1000, iva: 160, estado_sat: 'vigente' });
    await llega(FALSO, 'no_encontrado');
    expect(f().xml_conflicto).toBeNull();
  });

  it('el que el SAT reconoce ocupa el lugar de otro segundo XML que lo contradice', async () => {
    montar({ xml_crudo_tardio: cfdi(9000, 1440), recibido_tardio_en: '2026-10-01T00:00:00Z' });
    await llega(BUENO, 'vigente');
    expect(f().xml_crudo_tardio).toBe(BUENO);
  });

  it('una aprobada en conflicto no sale en el export', async () => {
    montar({ estado: 'aprobada' });
    expect((await exportarAprobadas(T, 'generico')).ids).toEqual(['f1']);
    await llega(BUENO, 'vigente');
    expect((await exportarAprobadas(T, 'generico')).ids).toEqual([]);
  });
});

describe('resolverConflictoXml', () => {
  it('usar el nuevo: cambia los datos, vuelve a pendiente y conserva el anterior', async () => {
    montar({ estado: 'aprobada', decidido_por: 'ana' });
    await llega(BUENO, 'vigente');
    expect(await resolverConflictoXml(T, 'f1', 'usar_nuevo', 'BBB010101BBB', 'u1')).toEqual({});
    expect(f()).toMatchObject({ estado: 'pendiente', decidido_por: null, total: 1160, sub_total: 1000, iva: 160, xml_crudo: BUENO, xml_crudo_tardio: FALSO, xml_conflicto: null, estado_sat: null });
    expect(estado.db.tabla('bitacora_auditoria')[0]).toMatchObject({ accion: 'xml_reemplazado', entidad_id: 'f1', actor_id: 'u1' });
  });

  it('conservar: solo quita la marca', async () => {
    await llega(BUENO, 'vigente');
    expect(await resolverConflictoXml(T, 'f1', 'conservar', null, 'u1')).toEqual({});
    expect(f()).toMatchObject({ total: 5800, xml_conflicto: null, xml_crudo_tardio: BUENO });
  });

  it('una factura que ya va en un envío al contador no cambia de cifras, y otra flota no la toca', async () => {
    montar({ estado: 'aprobada', entrega_id: 'e1' });
    await llega(BUENO, 'vigente');
    expect((await resolverConflictoXml(T, 'f1', 'usar_nuevo', null, 'u1')).error).toMatch(/envío al contador/);
    expect((await resolverConflictoXml('otra', 'f1', 'conservar', null, 'u1')).error).toBeTruthy();
    expect(f().total).toBe(5800);
  });
});

describe('adjuntarRecepcionAFactura — la salida humana de un PDF que no se colgó solo', () => {
  const rec = { id: 'r1', tenant_id: T, nombre: 'a.pdf', sha256: 's', storage_ruta: `${T}/s.pdf`, cfdi_uuid: U, estado: 'revision', factura_id: null };
  it('lo adjunta y cierra la recepción', async () => {
    montar({}, [rec]);
    expect(await adjuntarRecepcionAFactura(T, 'r1', 'Ana', 'u1', false)).toEqual({});
    expect(f().pdf_ruta).toBe(rec.storage_ruta);
    expect(estado.db.tabla('buzon_recepcion')[0]).toMatchObject({ estado: 'procesada', factura_id: 'f1', decidido_por: 'Ana' });
  });
  it('si ya hay otro PDF pide confirmar antes de sustituirlo', async () => {
    montar({ pdf_ruta: 'viejo.pdf' }, [rec]);
    expect(await adjuntarRecepcionAFactura(T, 'r1', 'Ana', 'u1', false)).toMatchObject({ requiereConfirmacion: true });
    expect(f().pdf_ruta).toBe('viejo.pdf');
    expect(await adjuntarRecepcionAFactura(T, 'r1', 'Ana', 'u1', true)).toEqual({});
    expect(f().pdf_ruta).toBe(rec.storage_ruta);
  });
});

describe('segundo XML al que le falta un dato', () => {
  it('sin IVA o sin RFC receptor, con el mismo total y subtotal, también es distinto', async () => {
    montar({ xml_crudo: 'x', total: 1160, sub_total: 1000, iva: null });
    await llega(BUENO, 'vigente');
    expect(f().xml_conflicto).toMatch(/IVA 0\.00 y 160\.00/);
    montar({ xml_crudo: 'x', total: 1160, sub_total: 1000, iva: 160, receptor_rfc: null });
    await llega(BUENO, 'vigente');
    expect(f().xml_conflicto).toMatch(/RFC receptor ausente y BBB010101BBB/);
  });
  it('una factura leída de foto no trae el IVA: su XML real no es un conflicto', async () => {
    montar({ xml_crudo: null, estado: 'aprobada', total: 1160, sub_total: null, iva: null });
    expect(await llega(BUENO, 'vigente')).toBe('guardado_tardio');
    expect(f().xml_conflicto).toBeNull();
  });
});

describe('F74 — la marca «sin comprobar» del PDF', () => {
  const PDF = { ruta: `${T}/p.pdf`, sha256: 's', nombre: 'p.pdf' };
  it('se guarda al adjuntarlo sin su XML y no al adjuntarlo con él', async () => {
    expect(await adjuntarPdfAFactura(T, 'f1', { ...PDF, sinComprobar: true })).toBe(true);
    expect(f()).toMatchObject({ pdf_ruta: PDF.ruta, pdf_sin_comprobar: true });
    montar();
    await adjuntarPdfAFactura(T, 'f1', { ...PDF, sinComprobar: false });
    expect(f().pdf_sin_comprobar).not.toBe(true);
  });
  it('el PDF que llegó antes que el XML queda marcado cuando el XML completa la factura', async () => {
    montar({ xml_crudo: null, total: 1160, sub_total: 1000, iva: null, pdf_ruta: PDF.ruta });
    expect(await llega(BUENO, 'vigente')).toBe('completada');
    expect(f()).toMatchObject({ pdf_sin_comprobar: true, requiere_revision: false });
  });
  it('al cambiar de XML, el PDF que tenía vuelve a estar sin comprobar', async () => {
    montar({ pdf_ruta: PDF.ruta, pdf_sin_comprobar: false });
    await llega(BUENO, 'vigente');
    await resolverConflictoXml(T, 'f1', 'usar_nuevo', null, 'u1');
    expect(f().pdf_sin_comprobar).toBe(true);
  });
  it('una persona lo confirma (con bitácora) y otra flota no puede', async () => {
    montar({ pdf_ruta: PDF.ruta, pdf_sin_comprobar: true });
    expect((await comprobarPdfDeFactura('otra', 'f1', 'u1')).error).toBeTruthy();
    expect(f().pdf_sin_comprobar).toBe(true);
    expect(await comprobarPdfDeFactura(T, 'f1', 'u1')).toEqual({});
    expect(f().pdf_sin_comprobar).toBe(false);
    expect(estado.db.tabla('bitacora_auditoria')[0]).toMatchObject({ accion: 'pdf_comprobado', actor_id: 'u1' });
  });
  it('sustituirlo a mano también lo comprueba', async () => {
    montar({ pdf_ruta: PDF.ruta, pdf_sin_comprobar: true }, [{ id: 'r1', tenant_id: T, nombre: 'a.pdf', sha256: 'z', storage_ruta: `${T}/z.pdf`, cfdi_uuid: U, estado: 'revision', factura_id: null }]);
    expect(await adjuntarRecepcionAFactura(T, 'r1', 'Ana', 'u1', true)).toEqual({});
    expect(f()).toMatchObject({ pdf_ruta: `${T}/z.pdf`, pdf_sin_comprobar: false });
  });
});
