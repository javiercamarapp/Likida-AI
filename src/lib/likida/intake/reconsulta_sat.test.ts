import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResultadoSat } from './sat';

// Lo que el SAT no contestó se vuelve a preguntar solo, con la misma política de la entrada y sin tocar lo ya liquidado.

const { base, consultarCFDI, anotarBitacora } = await vi.hoisted(async () => ({
  base: (await import('./base_falsa')).crearBaseFalsa(),
  consultarCFDI: vi.fn(),
  anotarBitacora: vi.fn(async (..._a: unknown[]) => true),
}));
vi.mock('@/lib/supabase/admin', () => ({ supabaseAdmin: () => base.cliente }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));
vi.mock('./sat', () => ({ consultarCFDI }));
vi.mock('../config', () => ({ getConfig: async () => ({ empresa: { rfc: 'EKU9003173C9' } }) }));
vi.mock('../bitacora_escritura', () => ({ anotarBitacora }));

const { reconsultarPendientesSat, esperaTras, ESPERA_INICIAL_MS, ESPERA_MAXIMA_MS, PLAZO_MS, GRACIA_NO_ENCONTRADO_MS } = await import('./reconsulta_sat');
const { guardarYConciliarConsolidado } = await import('./consolidado');
const { parseCfdiXml } = await import('./cfdi_xml');

const T = 't-1';
const FLOTA = 'EKU9003173C9';
const uuid = (n: number) => `aaaaaaaa-1111-4222-8333-${String(n).padStart(12, '0')}`;
const sat = (estado: ResultadoSat['estado']): ResultadoSat => ({ estado, efos: estado === 'vigente' ? false : null });
const correr = (o: { tope?: number } = {}) => reconsultarPendientesSat({ venceEn: Date.now() + 10_000, ...o });
const g = (id: string) => base.de('gasto').find((x) => x.id === id)!;
const turno = (n: number) => base.de('cfdi_reconsulta').find((x) => x.cfdi_uuid === uuid(n))!;
const poner = (n: number, extra: Record<string, unknown> = {}) => base.de('gasto').push({
  id: `g${n}`, tenant_id: T, viaje_id: `v${n}`, concepto: 'diesel', monto: 1160, fecha: '2026-12-01', cfdi_uuid: uuid(n), cfdi_orden: 1,
  rfc_emisor: 'AAA010101AAA', rfc_receptor: null, estado_sat: null, xml_verificado: null, ocr_extra: null, ...extra,
});
const factura = (n: number) => `<cfdi:Comprobante TipoDeComprobante="I" Fecha="2026-12-01T10:00:00" SubTotal="1000" Total="1160" Moneda="MXN" FormaPago="04" MetodoPago="PUE">
<cfdi:Emisor Rfc="AAA010101AAA"/><cfdi:Receptor Rfc="${FLOTA}"/>
<cfdi:Conceptos><cfdi:Concepto ClaveProdServ="15101505" ClaveUnidad="LTR" Cantidad="50" Importe="1000" Descripcion="Diesel"/></cfdi:Conceptos>
<cfdi:Impuestos TotalImpuestosTrasladados="160"><cfdi:Traslados><cfdi:Traslado Base="1000" Impuesto="002" TipoFactor="Tasa" TasaOCuota="0.160000" Importe="160"/></cfdi:Traslados></cfdi:Impuestos>
<cfdi:Complemento><tfd:TimbreFiscalDigital UUID="${uuid(n)}"/></cfdi:Complemento></cfdi:Comprobante>`;
const archivo = (n: number, extra: Record<string, unknown> = {}) => base.de('cfdi_xml').push({
  id: `x${n}`, tenant_id: T, cfdi_uuid: uuid(n), gasto_id: `g${n}`, xml: factura(n), origen: 'chofer', confianza: 0, estado_sat: 'pendiente', ...extra,
});

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00Z'), toFake: ['Date'] });
  base.vaciar();
  anotarBitacora.mockClear();
  consultarCFDI.mockReset().mockResolvedValue(sat('vigente'));
});
afterEach(() => { vi.useRealTimers(); });

describe('vigente', () => {
  it('capturado a mano, sin receptor: pregunta con el RFC de la flota y lo deja vigente, sin afirmar que hay XML', async () => {
    poner(1);
    expect(await correr()).toMatchObject({ reclamados: 1, vigentes: 1, errores: 0 });
    expect(consultarCFDI).toHaveBeenCalledWith({ re: 'AAA010101AAA', rr: FLOTA, tt: 1160, id: uuid(1) }, expect.any(Number));
    expect(g('g1')).toMatchObject({ estado_sat: 'vigente', rfc_receptor: FLOTA, efos: false, xml_verificado: null, monto: 1160 });
    expect(turno(1).estado).toBe('resuelto');
    expect(anotarBitacora).not.toHaveBeenCalled();
  });

  it('con el XML que mandó un chofer cuando el SAT no contestaba: queda verificado y con su desglose', async () => {
    poner(1, { estado_sat: 'pendiente', xml_verificado: false });
    archivo(1);
    await correr();
    expect(g('g1')).toMatchObject({ estado_sat: 'vigente', xml_verificado: true, sub_total: 1000, iva_traslado: 160, forma_pago: '04' });
    expect(base.de('cfdi_xml')[0]).toMatchObject({ estado_sat: 'vigente', confianza: 2, origen: 'chofer' });
  });

  it('el XML anterior a la 1065 solo recupera su estado: no se reescribe nada más', async () => {
    poner(1, { estado_sat: 'pendiente', xml_verificado: true, sub_total: 999 });
    archivo(1, { origen: null, estado_sat: null });
    await correr();
    expect(g('g1')).toMatchObject({ estado_sat: 'vigente', sub_total: 999 });
    expect(base.de('cfdi_xml')[0]).toMatchObject({ origen: null, confianza: 0 });
  });

  it('varios gastos con el mismo folio: pregunta por la suma', async () => {
    poner(1, { monto: 100 });
    base.de('gasto').push({ ...g('g1'), id: 'g1b', cfdi_orden: 2, monto: 60 });
    await correr();
    expect(consultarCFDI.mock.calls[0][0]).toMatchObject({ tt: 160 });
    expect(g('g1b').estado_sat).toBe('vigente');
  });

  it('un consolidado de la oficina que ligó con el SAT caído: sus gastos pasan a verificados', async () => {
    const xml = factura(1).replace('</cfdi:Conceptos>', '<cfdi:Concepto ClaveProdServ="15101505" Cantidad="1" Importe="160" Descripcion="Otro"/></cfdi:Conceptos>');
    consultarCFDI.mockResolvedValue(sat('pendiente'));
    await guardarYConciliarConsolidado(T, parseCfdiXml(xml)!, xml, 'oficina');
    poner(1, { estado_sat: 'pendiente', xml_verificado: false });
    consultarCFDI.mockResolvedValue(sat('vigente'));
    await correr();
    expect(g('g1')).toMatchObject({ estado_sat: 'vigente', xml_verificado: true, monto: 1160 });
    expect(base.de('cfdi_xml')[0]).toMatchObject({ confianza: 3, estado_sat: 'vigente' });
  });
});

describe('un viaje ya liquidado', () => {
  it('no se pregunta por él, y si comparte folio con otro abierto solo cambia el abierto', async () => {
    poner(1); poner(2);
    base.de('gasto').push({ ...g('g2'), id: 'g2b', viaje_id: 'v9', cfdi_orden: 2 });
    base.de('liquidacion').push({ viaje_id: 'v1' }, { viaje_id: 'v9' });
    const antes = [{ ...g('g1') }, { ...g('g2b') }];
    expect(await correr()).toMatchObject({ reclamados: 1, vigentes: 1 });
    expect([g('g1'), g('g2b')]).toEqual(antes);
    expect(g('g2').estado_sat).toBe('vigente');
  });
});

describe('cancelado y no encontrado', () => {
  it('cancelado es definitivo y deja aviso', async () => {
    poner(1);
    consultarCFDI.mockResolvedValue(sat('cancelado'));
    expect(await correr()).toMatchObject({ cancelados: 1 });
    expect(g('g1').estado_sat).toBe('cancelado');
    expect(anotarBitacora).toHaveBeenCalledWith(expect.objectContaining({ accion: 'cfdi.reconsulta_cancelado', entidadId: 'g1', tenantId: T }), { unica: true });
  });

  it('no encontrado, con el XML a la vista, espera 72 h antes de concluirse', async () => {
    poner(1, { estado_sat: 'pendiente', xml_verificado: false });
    archivo(1);
    consultarCFDI.mockResolvedValue(sat('no_encontrado'));
    expect(await correr()).toMatchObject({ enEspera: 1, noEncontrados: 0 });
    expect(g('g1').estado_sat).toBe('pendiente');
    vi.setSystemTime(Date.now() + GRACIA_NO_ENCONTRADO_MS + 1);
    expect(await correr()).toMatchObject({ noEncontrados: 1 });
    expect(g('g1').estado_sat).toBe('no_encontrado');
    expect(anotarBitacora).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['el receptor era supuesto', {}],
    ['no hay archivo y el total puede traer propina', { rfc_receptor: FLOTA, monto: 1276 }],
    ['lo emitió Likida', { rfc_receptor: FLOTA, cfdi_emision_propia: true }],
  ])('no encontrado cuando %s nunca se da por inexistente: vence el plazo y lo ve una persona', async (_n, extra) => {
    poner(1, extra);
    consultarCFDI.mockResolvedValue(sat('no_encontrado'));
    await correr();
    vi.setSystemTime(Date.now() + PLAZO_MS);
    expect(await correr()).toMatchObject({ agotados: 1, noEncontrados: 0 });
    expect(g('g1').estado_sat).toBeNull();
    expect(turno(1).estado).toBe('agotado');
    expect(anotarBitacora).toHaveBeenCalledWith(expect.objectContaining({ accion: 'cfdi.reconsulta_agotado' }), { unica: true });
    vi.setSystemTime(Date.now() + PLAZO_MS);
    expect((await correr()).reclamados).toBe(0);
  });
});

describe('espera, tope y SAT caído', () => {
  it('la espera se duplica hasta un día', () => {
    expect([1, 2, 3].map(esperaTras)).toEqual([1, 2, 4].map((n) => n * ESPERA_INICIAL_MS));
    expect(esperaTras(30)).toBe(ESPERA_MAXIMA_MS);
  });

  it('sin respuesta no cambia nada y no se repite hasta que toca', async () => {
    poner(1, { estado_sat: 'pendiente' });
    consultarCFDI.mockResolvedValue(sat('pendiente'));
    expect(await correr()).toMatchObject({ enEspera: 1 });
    expect(g('g1').estado_sat).toBe('pendiente');
    expect((await correr()).reclamados).toBe(0);
    vi.setSystemTime(Date.now() + ESPERA_INICIAL_MS + 1);
    expect((await correr()).reclamados).toBe(1);
    expect(Date.parse(String(turno(1).proximo_en)) - Date.now()).toBe(2 * ESPERA_INICIAL_MS);
  });

  it('con el SAT caído deja de insistir y devuelve el turno de los demás sin gastarles un intento', async () => {
    for (let n = 1; n <= 30; n++) poner(n, { rfc_receptor: FLOTA });
    consultarCFDI.mockResolvedValue(sat('pendiente'));
    const r = await correr();
    expect(consultarCFDI.mock.calls.length).toBeLessThan(12);
    expect(r.devueltos).toBe(30 - r.enEspera);
    expect(turno(30).intentos).toBe(0);
  });

  it('respeta el tope y el reloj', async () => {
    for (let n = 1; n <= 5; n++) poner(n, { rfc_receptor: FLOTA });
    expect(await correr({ tope: 2 })).toMatchObject({ reclamados: 2 });
    expect(await reconsultarPendientesSat({ venceEn: Date.now() - 1 })).toMatchObject({ reclamados: 3, devueltos: 3, vigentes: 0 });
  });

  it('el fallo de uno no detiene a los demás', async () => {
    poner(1, { rfc_receptor: FLOTA }); poner(2, { rfc_receptor: FLOTA });
    consultarCFDI.mockRejectedValueOnce(new Error('inesperado'));
    expect(await correr()).toMatchObject({ errores: 1, vigentes: 1 });
    // El que falló también espera su turno, no se repite en cada pasada.
    expect(Date.parse(String(turno(1).proximo_en)) - Date.now()).toBe(ESPERA_INICIAL_MS);
  });
});
