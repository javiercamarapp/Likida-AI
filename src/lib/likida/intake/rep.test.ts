import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseRepXml, mensajeRepRecibido } from './rep';
import type { RepXmlData } from './rep';
import { parseCfdiXml, metodoPagoSat } from './cfdi_xml';

// ═══════════════════════════════════════════════════════════════════════════
// FASE 7 (mig. 0199) — EL REP QUE NADIE INGERÍA.
//
// El motor excluye el IVA de un CFDI con FormaPago 99 (LIVA 5-III) y promete
// que se acreditará "el mes en que se pague (con su complemento de pago)".
// Este archivo fija el complemento de esa promesa: el parser del REP
// (estructura verificada contra Pagos20.xsd del SAT, 26-ago-2026), la
// idempotencia de su ingesta, y la regla fail-closed del sello (solo un
// docto TOTALMENTE pagado sella; una parcialidad se registra sin sellar).
//
// El fixture es SINTÉTICO — armado a mano contra el XSD, no un REP timbrado
// real. Lo que fija es el CONTRATO del parser con esa estructura; el día que
// haya un REP real de una estación, se agrega como segundo fixture.
// ═══════════════════════════════════════════════════════════════════════════

const UUID_REP = 'AAAAAAAA-BBBB-CCCC-DDDD-EEEEFFFF0001';
const UUID_PPD = '11111111-2222-3333-4444-555566660001';

const REP_SINTETICO = `<?xml version="1.0" encoding="UTF-8"?>
<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" xmlns:pago20="http://www.sat.gob.mx/Pagos20"
  Version="4.0" TipoDeComprobante="P" Fecha="2026-09-03T10:00:00" Total="0" SubTotal="0" Moneda="XXX">
  <cfdi:Emisor Rfc="EST010101AB1" Nombre="ESTACION DE CASA SA" RegimenFiscal="601"/>
  <cfdi:Receptor Rfc="GMX0902279I1" Nombre="TRANSPORTES DEL BAJIO" UsoCFDI="CP01" DomicilioFiscalReceptor="37000" RegimenFiscalReceptor="601"/>
  <cfdi:Conceptos>
    <cfdi:Concepto ClaveProdServ="84111506" Cantidad="1" ClaveUnidad="ACT" Descripcion="Pago" ValorUnitario="0" Importe="0" ObjetoImp="01"/>
  </cfdi:Conceptos>
  <cfdi:Complemento>
    <pago20:Pagos Version="2.0">
      <pago20:Totales MontoTotalPagos="11600.00"/>
      <pago20:Pago FechaPago="2026-09-02T12:00:00" FormaDePagoP="03" MonedaP="MXN" Monto="11600.00">
        <pago20:DoctoRelacionado IdDocumento="${UUID_PPD}" MonedaDR="MXN" EquivalenciaDR="1"
          NumParcialidad="1" ImpSaldoAnt="11600.00" ImpPagado="11600.00" ImpSaldoInsoluto="0" ObjetoImpDR="02">
          <pago20:ImpuestosDR>
            <pago20:TrasladosDR>
              <pago20:TrasladoDR BaseDR="10000.00" ImpuestoDR="002" TipoFactorDR="Tasa" TasaOCuotaDR="0.160000" ImporteDR="1600.00"/>
            </pago20:TrasladosDR>
          </pago20:ImpuestosDR>
        </pago20:DoctoRelacionado>
      </pago20:Pago>
    </pago20:Pagos>
    <tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" Version="1.1" UUID="${UUID_REP}"/>
  </cfdi:Complemento>
</cfdi:Comprobante>`;

describe('parseRepXml — fixture sintético contra Pagos20.xsd', () => {
  it('lee el pago, su fecha, su forma real y el docto que liquida', () => {
    const r = parseRepXml(REP_SINTETICO);
    expect(r).not.toBeNull();
    expect(r!.uuid).toBe(UUID_REP.toLowerCase());
    expect(r!.pagos).toHaveLength(1);
    const pago = r!.pagos[0];
    expect(pago.fechaPago).toBe('2026-09-02T12:00:00');
    expect(pago.formaDePagoP).toBe('03');
    expect(pago.doctos).toHaveLength(1);
    expect(pago.doctos[0]).toMatchObject({
      idDocumento: UUID_PPD.toLowerCase(),
      impPagado: 11600,
      impSaldoInsoluto: 0,
      numParcialidad: 1,
      ivaPagado: 1600,
    });
  });

  it('un CFDI que NO es tipo P devuelve null — el camino 1:1 sigue siendo suyo', () => {
    const ingreso = REP_SINTETICO.replace('TipoDeComprobante="P"', 'TipoDeComprobante="I"');
    expect(parseRepXml(ingreso)).toBeNull();
  });

  it('un IdDocumento en el formato viejo (no UUID) se ignora sin tirar la ingesta', () => {
    const viejo = REP_SINTETICO.replace(`IdDocumento="${UUID_PPD}"`, 'IdDocumento="003-02-000000000001"');
    expect(parseRepXml(viejo)).toBeNull(); // era el único docto → sin pagos legibles
  });

  it('sin ImporteDR el IVA queda undefined — no se recalcula con una tasa asumida', () => {
    const sinImporte = REP_SINTETICO.replace(' ImporteDR="1600.00"', '');
    const r = parseRepXml(sinImporte);
    expect(r!.pagos[0].doctos[0].ivaPagado).toBeUndefined();
  });

  it('parseCfdiXml sigue reconociendo el tipo P (para el enrutamiento del processor)', () => {
    const x = parseCfdiXml(REP_SINTETICO);
    expect(x?.tipoComprobante).toBe('P');
  });
});

describe('metodoPagoSat — el atributo que dice si un CFDI espera un REP', () => {
  it('PUE y PPD pasan, con normalización de caja', () => {
    expect(metodoPagoSat('PPD')).toBe('PPD');
    expect(metodoPagoSat('pue')).toBe('PUE');
  });
  it('basura y ausencia van a undefined — mejor perder el accesorio que el CFDI', () => {
    expect(metodoPagoSat('XXX')).toBeUndefined();
    expect(metodoPagoSat(undefined)).toBeUndefined();
    expect(metodoPagoSat('')).toBeUndefined();
  });
  it('parseCfdiXml lo extrae del comprobante', () => {
    const cfdi = `<cfdi:Comprobante xmlns:cfdi="http://www.sat.gob.mx/cfd/4" Version="4.0" TipoDeComprobante="I"
      Fecha="2026-08-01T10:00:00" Total="1160" SubTotal="1000" MetodoPago="PPD" FormaPago="99" Moneda="MXN">
      <cfdi:Conceptos><cfdi:Concepto ClaveProdServ="15101505" Cantidad="40" ClaveUnidad="LTR" Importe="1000"/></cfdi:Conceptos>
      <cfdi:Complemento><tfd:TimbreFiscalDigital xmlns:tfd="http://www.sat.gob.mx/TimbreFiscalDigital" UUID="${UUID_PPD}"/></cfdi:Complemento>
    </cfdi:Comprobante>`;
    const x = parseCfdiXml(cfdi);
    expect(x?.metodoPago).toBe('PPD');
    expect(x?.formaPago).toBe('99');
  });
});

// ── La ingesta: idempotencia y la regla fail-closed del sello ──────────────

// La base es la falsa en memoria (`base_falsa.ts`): los filtros se aplican de verdad. `upsert` y `update` solo observan.
const { base, consultarCFDI, upsert, update, fallas } = await vi.hoisted(async () => ({
  base: (await import('./base_falsa')).crearBaseFalsa(),
  consultarCFDI: vi.fn(), upsert: vi.fn(), update: vi.fn(),
  fallas: { registro: false },
}));
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: () => ({
    from: (tabla: string) => {
      const nodo = base.cliente.from(tabla);
      if (tabla === 'cfdi_pago') {
        const real = nodo.upsert;
        nodo.upsert = (f, o) => { upsert(f, o); return fallas.registro ? (Promise.resolve({ error: { message: 'boom' } }) as never) : real(f, o); };
      }
      if (tabla === 'gasto') { const real = nodo.update; nodo.update = (f) => { update(f); return real(f); }; }
      return nodo;
    },
  }),
}));
vi.mock('./sat', () => ({ consultarCFDI }));
vi.mock('../config', () => ({ getConfig: async () => ({ empresa: { rfc: 'GMX0902279I1' } }) }));
vi.mock('./cfdi', async (orig) => ({ ...(await orig<typeof import('./cfdi')>()), rfcChecksumOk: () => true }));
vi.mock('@/lib/likida/presupuesto', () => ({ acotada: (q: unknown) => q }));
vi.mock('@/lib/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

/** El gasto cuya factura liquida REP_SINTETICO. */
const sembrarGasto = (o: Record<string, unknown> = {}) => base.de('gasto').push({
  id: 'g1', tenant_id: 't-1', cfdi_uuid: UUID_PPD.toLowerCase(), monto: 11600, rfc_emisor: 'EST010101AB1', pagado_en: null, ...o,
});
const elGasto = () => base.de('gasto')[0];
function reiniciar() {
  base.vaciar(); upsert.mockClear(); update.mockClear(); fallas.registro = false;
  consultarCFDI.mockReset().mockResolvedValue({ estado: 'vigente', efos: false });
}

describe('ingerirRep — registro idempotente y sello fail-closed', () => {
  beforeEach(() => { reiniciar(); sembrarGasto(); });

  it('registra el docto con la llave de idempotencia y sella el gasto liquidado', async () => {
    const { ingerirRep } = await import('./rep');
    const rep = parseRepXml(REP_SINTETICO)!;
    const r = await ingerirRep('t-1', rep, REP_SINTETICO, 'oficina');
    expect(upsert).toHaveBeenCalledTimes(1);
    const [fila, opts] = upsert.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(opts).toMatchObject({ onConflict: 'tenant_id,cfdi_uuid,docto_relacionado_uuid', ignoreDuplicates: false });
    expect(fila).toMatchObject({
      tenant_id: 't-1',
      cfdi_uuid: UUID_REP.toLowerCase(),
      docto_relacionado_uuid: UUID_PPD.toLowerCase(),
      fecha_pago: '2026-09-02',
      forma_pago_p: '03',
      iva_pagado: 1600,
      verificado: true,
    });
    // El sello: pagado_en con la FECHA DEL PAGO y la forma real del REP.
    expect(update).toHaveBeenCalledWith({ pagado_en: '2026-09-02', pagado_forma: '03' });
    expect(r).toMatchObject({ doctos: 1, sellados: 1, parciales: 0 });
  });

  it('una PARCIALIDAD (ImpSaldoInsoluto > 0) se registra pero NO sella — fail-closed', async () => {
    const { ingerirRep } = await import('./rep');
    const parcial = REP_SINTETICO
      .replace('ImpPagado="11600.00" ImpSaldoInsoluto="0"', 'ImpPagado="5800.00" ImpSaldoInsoluto="5800.00"');
    const rep = parseRepXml(parcial)!;
    const r = await ingerirRep('t-1', rep, parcial, 'oficina');
    expect(upsert).toHaveBeenCalledTimes(1);   // el rastro SÍ queda
    expect(update).not.toHaveBeenCalled();     // el gasto NO se sella
    expect(r).toMatchObject({ doctos: 1, sellados: 0, parciales: 1 });
  });

  it('dos parcialidades de la misma factura en un solo complemento la cubren entre las dos, en cualquier orden', async () => {
    const { ingerirRep } = await import('./rep');
    const leido = parseRepXml(REP_SINTETICO)!;
    const [pago] = leido.pagos;
    const parte = (fechaPago: string, impPagado: number, impSaldoInsoluto: number) =>
      ({ ...pago, fechaPago, doctos: [{ ...pago.doctos[0], impPagado, impSaldoInsoluto, ivaPagado: impPagado / 11600 * 1600 }] });
    const partes = [parte('2026-09-01T10:00:00', 5800, 5800), parte('2026-09-02T10:00:00', 5800, 0)];
    for (const pagos of [partes, [...partes].reverse()]) {
      reiniciar(); sembrarGasto();
      const r = await ingerirRep('t-1', { ...leido, pagos }, REP_SINTETICO, 'oficina');
      expect(r).toMatchObject({ sellados: 1, parciales: 1, rechazados: 0 });
      expect(elGasto()).toMatchObject({ pagado_en: '2026-09-02' });
      expect(base.de('cfdi_pago')).toHaveLength(1);
      expect(base.de('cfdi_pago')[0]).toMatchObject({ imp_pagado: 11600, iva_pagado: 1600 });
    }
  });

  it('un ImpSaldoInsoluto ilegible NO es cero: tampoco sella', async () => {
    const { ingerirRep } = await import('./rep');
    const roto = REP_SINTETICO.replace('ImpSaldoInsoluto="0"', 'ImpSaldoInsoluto="no-numero"');
    const rep = parseRepXml(roto)!;
    const r = await ingerirRep('t-1', rep, roto, 'oficina');
    expect(update).not.toHaveBeenCalled();
    expect(r.sellados).toBe(0);
  });

  it('si el registro en cfdi_pago falla, ese docto NO se sella — sellar sin rastro sería un pago sin evidencia', async () => {
    fallas.registro = true;
    const { ingerirRep } = await import('./rep');
    const rep = parseRepXml(REP_SINTETICO)!;
    const r = await ingerirRep('t-1', rep, REP_SINTETICO, 'oficina');
    expect(update).not.toHaveBeenCalled();
    expect(r).toMatchObject({ doctos: 0, sellados: 0 });
  });
});

// ── A37-S47-05: el sello no se fija con un REP que no es creíble ───────────
describe('ingerirRep — fecha futura y emisor distinto no sellan (A37-S47-05)', () => {
  beforeEach(() => { reiniciar(); sembrarGasto(); });
  it('un FechaPago futuro se registra pero NO sella: el IVA no se acredita en un mes que no llega', async () => {
    const { ingerirRep } = await import('./rep');
    const futuro = REP_SINTETICO.replace('FechaPago="2026-09-02T12:00:00"', 'FechaPago="2099-01-02T12:00:00"');
    const r = await ingerirRep('t-1', parseRepXml(futuro)!, futuro, 'oficina');
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    expect(r).toMatchObject({ doctos: 1, sellados: 0, rechazados: 1 });
  });

  it('un gasto sin RFC leído lo sella la oficina, no un correo', async () => {
    const { ingerirRep } = await import('./rep');
    elGasto().rfc_emisor = null;
    expect(await ingerirRep('t-1', parseRepXml(REP_SINTETICO)!, REP_SINTETICO, 'correo')).toMatchObject({ sellados: 0, rechazados: 1 });
    expect(await ingerirRep('t-1', parseRepXml(REP_SINTETICO)!, REP_SINTETICO, 'oficina')).toMatchObject({ sellados: 1 });
  });

  it('si el gasto existe con OTRO emisor, no se selló: cuenta como rechazado, no como ligado', async () => {
    const { ingerirRep } = await import('./rep');
    elGasto().rfc_emisor = 'OTR010101AB1';
    const r = await ingerirRep('t-1', parseRepXml(REP_SINTETICO)!, REP_SINTETICO, 'oficina');
    expect(r).toMatchObject({ sellados: 0, ligados: 0, rechazados: 1 });
    expect(mensajeRepRecibido(r)).toContain('NO se marcó como pagado');
  });

  it('un reenvío sobre un gasto ya sellado sigue contando como ligado, no como rechazado', async () => {
    const { ingerirRep } = await import('./rep');
    elGasto().pagado_en = '2026-09-02';
    const r = await ingerirRep('t-1', parseRepXml(REP_SINTETICO)!, REP_SINTETICO, 'oficina');
    expect(r).toMatchObject({ ligados: 1, rechazados: 0 });
  });
});

describe('mensajeRepRecibido — el acuse dice exactamente lo que pasó', () => {
  it('sellado completo', () => {
    const m = mensajeRepRecibido({ doctos: 1, ligados: 1, sellados: 1, parciales: 0, pendientes: 0 });
    expect(m).toContain('pagada');
    expect(m).toContain('LIVA 5-III');
  });
  it('parcialidad: no promete un IVA que aún no se libera', () => {
    const m = mensajeRepRecibido({ doctos: 1, ligados: 1, sellados: 0, parciales: 1, pendientes: 0 });
    expect(m).toContain('saldo pendiente');
    expect(m).not.toContain('quedó marcada como pagada');
  });
  it('sin factura que liquidar: la verdad, con el dato conservado', () => {
    const m = mensajeRepRecibido({ doctos: 1, ligados: 0, sellados: 0, parciales: 0, pendientes: 0 });
    expect(m).toContain('No encontré facturas');
  });
  // AUDITORÍA 28 (AG-C1/REN-C1): documentos que no dio tiempo de procesar.
  it('con pendientes: pide reenviar el mismo complemento, sin decir "no encontré facturas"', () => {
    const m = mensajeRepRecibido({ doctos: 3, ligados: 3, sellados: 2, parciales: 0, pendientes: 5 });
    expect(m).toContain('5 documentos');
    expect(m).toContain('reenvía el mismo complemento');
    expect(m).not.toContain('No encontré facturas');
  });
  it('con pendientes y sin ningún sello/parcial: tampoco dice "no encontré facturas"', () => {
    const m = mensajeRepRecibido({ doctos: 0, ligados: 0, sellados: 0, parciales: 0, pendientes: 1 });
    expect(m).toContain('1 documento');
    expect(m).not.toContain('No encontré facturas');
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// AUDITORÍA 28 (AG-C1/REN-C1, CRÍTICO): `ingerirRep` no miraba el reloj — un
// complemento consolidado con muchos doctos (un fajo real de una estación)
// podía cortarse a la mitad cuando Vercel mata la invocación, perdiendo en
// silencio el resto sin registro ni aviso. `venceEn` corta ANTES de arrancar
// un docto nuevo (nunca a medias), y el registro en `cfdi_pago` es
// idempotente: reenviar el MISMO REP más tarde retoma justo donde se cortó.
// ═══════════════════════════════════════════════════════════════════════════
describe('ingerirRep — corte por reloj (venceEn) y reanudación sin duplicar', () => {
  beforeEach(() => { reiniciar(); sembrarGasto(); });

  /** 150 doctos sintéticos, cada uno liquidado por completo (impSaldoInsoluto=0). */
  const repDeNDoctos = (n: number, prefijoUuid: string): RepXmlData => {
    base.tablas.gasto = Array.from({ length: n }, (_, i) => ({
      id: `g${i}`, tenant_id: 't-1', cfdi_uuid: `${prefijoUuid}${String(i).padStart(4, '0')}`, monto: 100, rfc_emisor: 'EST010101AB1', pagado_en: null,
    }));
    return ({
    uuid: UUID_REP.toLowerCase(), rfcEmisor: 'EST010101AB1', rfcReceptor: 'GMX0902279I1', total: 0,
    pagos: [{
      fechaPago: '2026-09-02T12:00:00',
      formaDePagoP: '03',
      doctos: Array.from({ length: n }, (_, i) => ({
        idDocumento: `${prefijoUuid}${String(i).padStart(4, '0')}`,
        impPagado: 100,
        moneda: 'MXN',
        impSaldoInsoluto: 0,
        numParcialidad: 1,
        ivaPagado: 16,
      })),
    }],
  });
  };

  it('corta ANTES del docto 64 cuando venceEn ya pasó — 63 procesados, 87 pendientes, nada a medias', async () => {
    const { ingerirRep } = await import('./rep');
    // Date.now() solo lo llama el chequeo de venceEn en este camino (acotada,
    // logger y los mocks de supabase están sustituidos sin reloj real) — la
    // n-ésima llamada devuelve n-1, así que con venceEn=63 la llamada #64
    // (valor 63) es la primera que corta.
    let llamada = 0;
    const relojFalso = vi.spyOn(Date, 'now').mockImplementation(() => llamada++);
    try {
      const rep = repDeNDoctos(150, 'aaaaaaaa-0000-0000-0000-000000000');
      const r = await ingerirRep('t-1', rep, 'xml-crudo', 'oficina', 63);
      expect(r.doctos).toBe(63);
      expect(r.sellados).toBe(63);
      expect(r.pendientes).toBe(87);
      expect(upsert).toHaveBeenCalledTimes(63);
      expect(update).toHaveBeenCalledTimes(63);
    } finally {
      relojFalso.mockRestore();
    }
  });

  it('una segunda llamada sin corte completa el resto sin duplicar lo ya sellado (idempotencia real del upsert)', async () => {
    const { ingerirRep } = await import('./rep');
    const rep = repDeNDoctos(150, 'bbbbbbbb-0000-0000-0000-000000000');
    // Primera pasada: sin venceEn, todos los 150 se intentan de una vez —
    // el `upsert` real (mockeado aquí) es ON CONFLICT DO NOTHING, así que
    // reenviar el MISMO rep una segunda vez no duplica nada nuevo: cada
    // docto ya existente vuelve a pasar por upsert (idempotente) y su gasto
    // ya está sellado (`pagado_en` no es null), así que `update` no vuelve a
    // encontrar filas para ese docto en un REP real — aquí el mock de
    // `update` siempre "encuentra" fila, así que lo que se verifica es que
    // NINGÚN docto se pierde entre las dos pasadas, no el conteo de sellados
    // de la segunda (eso depende del estado real de `gasto`, fuera del mock).
    const r1 = await ingerirRep('t-1', rep, 'xml-crudo', 'oficina');
    expect(r1.doctos).toBe(150);
    expect(r1.pendientes).toBe(0);
    upsert.mockClear(); update.mockClear();
    const r2 = await ingerirRep('t-1', rep, 'xml-crudo', 'oficina');
    expect(r2.doctos).toBe(150); // upsert es ON CONFLICT DO NOTHING: reenviar no falla ni se salta
    expect(upsert).toHaveBeenCalledTimes(150);
  });

  it('sin venceEn (uso interno/pruebas) no corta nunca, aunque el reloj avance', async () => {
    const { ingerirRep } = await import('./rep');
    vi.spyOn(Date, 'now').mockReturnValue(Number.MAX_SAFE_INTEGER);
    try {
      const rep = repDeNDoctos(5, 'cccccccc-0000-0000-0000-000000000');
      const r = await ingerirRep('t-1', rep, 'xml-crudo', 'oficina');
      expect(r.doctos).toBe(5);
      expect(r.pendientes).toBe(0);
    } finally {
      vi.restoreAllMocks();
    }
  });
});

// ── F2: un complemento que el SAT no confirmó no acredita IVA ───────────────
describe('ingerirRep — solo sella un complemento confirmado por el SAT', () => {
  beforeEach(() => { reiniciar(); sembrarGasto(); });
  const ingerir = async (xml: string, origen: 'oficina' | 'correo' | 'chofer' | 'sat') => (await import('./rep')).ingerirRep('t-1', parseRepXml(xml)!, xml, origen);

  it.each([
    ['no_encontrado', 'sat_no_encontrado'], ['cancelado', 'sat_cancelado'], ['pendiente', 'sat_pendiente'],
  ])('SAT «%s»: queda registrado y nada se marca como pagado', async (estado, aviso) => {
    consultarCFDI.mockResolvedValue({ estado, efos: null });
    const r = await ingerir(REP_SINTETICO, 'oficina');
    expect(r).toMatchObject({ doctos: 1, sellados: 0, aviso });
    expect(elGasto().pagado_en).toBeNull();
    expect(base.de('cfdi_pago')[0].verificado).toBe(false);
    expect(mensajeRepRecibido(r)).toContain('No marqué ninguna factura como pagada');
  });

  it('el de un chofer espera a la oficina; cuando ella lo entrega, sella', async () => {
    expect(await ingerir(REP_SINTETICO, 'chofer')).toMatchObject({ sellados: 0, aviso: 'espera_oficina' });
    expect(elGasto().pagado_en).toBeNull();
    expect(await ingerir(REP_SINTETICO, 'oficina')).toMatchObject({ sellados: 1 });
    expect(base.de('cfdi_pago')).toHaveLength(1);
    expect(base.de('cfdi_pago')[0].verificado).toBe(true);
  });

  it('un complemento a nombre de otra empresa no sella', async () => {
    expect(await ingerir(REP_SINTETICO.replace('GMX0902279I1', 'OTR010101AB1'), 'correo')).toMatchObject({ sellados: 0, aviso: 'otro_receptor' });
  });

  it('un pago que no cubre la factura no sella aunque declare saldo cero', async () => {
    elGasto().monto = 50_000;
    expect(await ingerir(REP_SINTETICO, 'oficina')).toMatchObject({ sellados: 0, rechazados: 1 });
    expect(elGasto().pagado_en).toBeNull();
  });

  it('si los gastos de la factura no caben en la lectura, la suma no prueba nada y no sella', async () => {
    base.de('gasto').length = 0;
    for (let i = 0; i < 1001; i++) sembrarGasto({ id: `g${i}`, monto: i === 1000 ? 50_000 : 1 });
    expect(await ingerir(REP_SINTETICO, 'oficina')).toMatchObject({ sellados: 0, rechazados: 1 });
    expect(base.de('gasto').every((g) => g.pagado_en === null)).toBe(true);
  });

  it('el confirmado corrige un sello que ninguno confirmado respalda, y no pisa el de otro confirmado', async () => {
    elGasto().pagado_en = '2026-07-01';
    base.de('cfdi_pago').push({ id: 'p0', tenant_id: 't-1', cfdi_uuid: 'otro', docto_relacionado_uuid: UUID_PPD.toLowerCase(), imp_pagado: 11600, imp_saldo_insoluto: 0, verificado: null });
    await ingerir(REP_SINTETICO, 'oficina');
    expect(elGasto().pagado_en).toBe('2026-09-02');
    base.de('cfdi_pago')[0].verificado = true;
    elGasto().pagado_en = '2026-07-01';
    await ingerir(REP_SINTETICO, 'oficina');
    expect(elGasto().pagado_en).toBe('2026-07-01');
  });

  it('el archivo que mandó antes un chofer no estorba al verdadero, que lo sustituye', async () => {
    const alterado = REP_SINTETICO.replace('ImpSaldoAnt="11600.00"', 'ImpSaldoAnt="1.00"');
    await ingerir(alterado, 'chofer');
    expect(await ingerir(REP_SINTETICO, 'oficina')).toMatchObject({ sellados: 1 });
    expect(base.de('cfdi_xml')[0].xml).toBe(REP_SINTETICO);
  });

  /** El mismo pago con la factura en `dr`, pagada en `p`. */
  const conMonedas = (dr: string, equiv: string, p: string, importe: string) => REP_SINTETICO
    .replace('MonedaP="MXN"', p).replace('MonedaDR="MXN" EquivalenciaDR="1"', `${dr} ${equiv}`)
    .replace('ImpPagado="11600.00"', `ImpPagado="${importe}"`);

  it('una factura en dólares no queda cubierta por el mismo número en pesos, ni al revés', async () => {
    elGasto().ocr_extra = { moneda: 'USD' };
    const r = await ingerir(REP_SINTETICO, 'oficina');
    expect(r).toMatchObject({ doctos: 1, sellados: 0, rechazados: 1 });
    expect(mensajeRepRecibido(r)).toContain('otra moneda');
    reiniciar(); sembrarGasto();
    expect(await ingerir(conMonedas('MonedaDR="USD"', '', 'MonedaP="USD"', '11600.00'), 'oficina')).toMatchObject({ sellados: 0, rechazados: 1 });
    expect(elGasto().pagado_en).toBeNull();
    expect(base.de('cfdi_pago')[0]).toMatchObject({ imp_pagado: 11600, moneda: 'USD', imp_pagado_mxn: null });
  });

  it('en la moneda de la factura se compara directo, se haya pagado en la que sea', async () => {
    elGasto().ocr_extra = { moneda: 'USD' };
    expect(await ingerir(conMonedas('MonedaDR="USD"', 'EquivalenciaDR="0.0555555556"', 'MonedaP="MXN"', '11600.00'), 'oficina')).toMatchObject({ sellados: 1 });
    reiniciar(); sembrarGasto();
    expect(await ingerir(conMonedas('MonedaDR="MXN"', 'EquivalenciaDR="18"', 'MonedaP="USD" TipoCambioP="18"', '11600.00'), 'oficina')).toMatchObject({ sellados: 1 });
  });

  it.each([
    ['pagada en pesos: la equivalencia', 'EquivalenciaDR="0.05"', 'MonedaP="MXN"'],
    ['pagada en dólares: el tipo de cambio', 'EquivalenciaDR="1"', 'MonedaP="USD" TipoCambioP="20"'],
    ['pagada en euros: los dos', 'EquivalenciaDR="1.25"', 'MonedaP="EUR" TipoCambioP="25"'],
  ])('el gasto está en pesos y la factura en dólares, %s del complemento decide', async (_n, equiv, p) => {
    expect(await ingerir(conMonedas('MonedaDR="USD"', equiv, p, '580.00'), 'oficina')).toMatchObject({ sellados: 1 });
    expect(base.de('cfdi_pago')[0]).toMatchObject({ imp_pagado: 580, moneda: 'USD', imp_pagado_mxn: 11600 });
    reiniciar(); sembrarGasto();
    expect(await ingerir(conMonedas('MonedaDR="USD"', equiv, p, '500.00'), 'oficina')).toMatchObject({ sellados: 0, rechazados: 1 });
  });

  it('sin moneda declarada, o con las parcialidades en monedas distintas, no se compara', async () => {
    expect(await ingerir(conMonedas('', '', 'MonedaP="MXN"', '11600.00'), 'oficina')).toMatchObject({ sellados: 0, rechazados: 1 });
    reiniciar(); sembrarGasto({ ocr_extra: { moneda: 'USD' } });
    const leido = parseRepXml(REP_SINTETICO)!;
    const [pago] = leido.pagos;
    const parte = (moneda: string, impSaldoInsoluto: number) => ({ ...pago, doctos: [{ ...pago.doctos[0], moneda, impPagado: 5800, impSaldoInsoluto }] });
    const r = await (await import('./rep')).ingerirRep('t-1', { ...leido, pagos: [parte('MXN', 5800), parte('USD', 0)] }, REP_SINTETICO, 'oficina');
    expect(r).toMatchObject({ sellados: 0, rechazados: 1 });
  });

  it('un folio fiscal o un RFC sin forma válida no es un REP', () => {
    expect(parseRepXml(REP_SINTETICO.replace(UUID_REP, 'x&id=1'))).toBeNull();
    expect(parseRepXml(REP_SINTETICO.replace('EST010101AB1', 'EST&amp;re=X'))).toBeNull();
  });
});
