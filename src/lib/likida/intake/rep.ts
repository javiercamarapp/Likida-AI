// ═══════════════════════════════════════════════════════════════════════════
// EL REP — Recibo Electrónico de Pagos (CFDI TipoDeComprobante = P) — que
// nadie ingería (Plan maestro 26-ago, Fase 7).
//
// `engine.ts` excluye el IVA de un CFDI con FormaPago 99 (LIVA 5-III:
// "efectivamente pagado en el mes") y promete que se acreditará "el mes en
// que se pague (con su complemento de pago)". Este módulo es ese complemento:
// parsea el nodo `pago20:Pagos` v2.0, registra cada DoctoRelacionado en
// `cfdi_pago`, y sella `gasto.pagado_en` en el CFDI que el pago liquida.
//
// ── LA REGLA FAIL-CLOSED DEL SELLO ─────────────────────────────────────────
// El sello SOLO se escribe cuando el docto quedó TOTALMENTE pagado
// (ImpSaldoInsoluto = 0 en este pago). Un pago en parcialidades acredita el
// IVA proporcionalmente POR PAGO (LIVA 5-III), y ese reparto no se automatiza
// aquí: la fila queda en `cfdi_pago` (el dato no se pierde) y el gasto sigue
// sin sellar — el motor lo sigue excluyendo, que es el comportamiento de
// siempre. El REP solo ABRE; jamás se infiere un pago.
//
// ── ESTRUCTURA VERIFICADA CONTRA EL XSD OFICIAL ────────────────────────────
// http://www.sat.gob.mx/sitio_internet/cfd/Pagos/Pagos20.xsd (consultado
// 26-ago-2026): raíz `Pagos` (ns http://www.sat.gob.mx/Pagos20), `Pago+` con
// FechaPago/FormaDePagoP/MonedaP/Monto; `DoctoRelacionado+` con IdDocumento,
// NumParcialidad, ImpSaldoAnt, ImpPagado, ImpSaldoInsoluto (todos
// requeridos); `ImpuestosDR/TrasladosDR/TrasladoDR` con BaseDR, ImpuestoDR,
// ImporteDR (ImporteDR es CONDICIONAL — puede no venir, y entonces
// `ivaPagado` queda null: no se recalcula con una tasa asumida).
// ═══════════════════════════════════════════════════════════════════════════

import { XMLParser } from 'fast-xml-parser';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { guardarXmlConProcedencia, leerXmlGuardado } from '../repo';
import { esRfcValido, esUuidValido } from './cfdi';
import { comprobarCfdiDeFlota, PROCEDENCIA_SAT, puedeSellarPagos, type OrigenCfdi, type Procedencia } from './procedencia_cfdi';
import { formaPagoSat, xmlDeclaraDtd } from './cfdi_xml';
import { hoyMx } from '@/lib/formato';

export interface RepDoctoRelacionado {
  /** UUID (minúsculas) del CFDI PPD que este pago liquida. */
  idDocumento: string;
  /** En la moneda de la factura (`MonedaDR`). */
  impPagado: number;
  /** `MonedaDR`. Sin ella el importe no se puede comparar con nada. */
  moneda?: string;
  /** `EquivalenciaDR`: cuántas unidades de `moneda` valen una de la moneda del pago. */
  equivalencia?: number;
  /** `undefined` = el atributo no se pudo leer como número (defensivo — el
   *  XSD lo marca requerido, pero un REP mal formado no debe tirar la
   *  ingesta entera). Sin él, el sello NO se escribe. */
  impSaldoInsoluto?: number;
  numParcialidad?: number;
  /** IVA trasladado del docto EN ESTE PAGO (TrasladoDR 002 ImporteDR).
   *  `undefined` = el REP no lo desglosó. */
  ivaPagado?: number;
}

export interface RepPago {
  /** ISO de `FechaPago` (dateTime completo tal cual del XML). */
  fechaPago: string;
  /** c_FormaPago normalizada (dos dígitos) — el medio con el que DE VERDAD
   *  se pagó, contra el "99 por definir" del CFDI original. */
  formaDePagoP?: string;
  /** `MonedaP`, la moneda en que se pagó, y su `TipoCambioP` a pesos. */
  moneda?: string;
  tipoCambio?: number;
  doctos: RepDoctoRelacionado[];
}

export interface RepXmlData {
  /** UUID del REP mismo (su Timbre), minúsculas. */
  uuid: string;
  fecha?: string;
  rfcEmisor?: string;
  /** RFC del receptor del REP (el cliente que pagó); lo usan quienes cotejan el XML contra la factura. */
  rfcReceptor?: string;
  /** `@Total` del comprobante (0 en un REP). Hace falta para preguntarle al SAT por él. */
  total?: number;
  pagos: RepPago[];
}

/** Lo más que se lee por factura (PostgREST corta ahí igual). Una lista que llega al tope no está completa. */
const TOPE_FILAS_DOCTO = 1000;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  removeNSPrefix: true, // pago20:Pagos → Pagos, cfdi:Comprobante → Comprobante
  isArray: (name) => name === 'Pago' || name === 'DoctoRelacionado' || name === 'TrasladoDR',
  parseAttributeValue: false,
});

function toArr<T>(v: T | T[] | undefined): T[] {
  return v == null ? [] : Array.isArray(v) ? v : [v];
}

/** La misma normalización que el resto del repo (0158: minúsculas en la
 *  escritura, el índice no compara «con criterio»). Local porque la de
 *  `repo.ts` es privada y este módulo solo maneja UUIDs ya validados. */
function uuidCfdi(u: string): string {
  return u.trim().toLowerCase();
}

const num = (v: unknown): number | undefined => {
  if (v == null) return undefined;
  const n = parseFloat(v as string);
  return Number.isFinite(n) ? n : undefined;
};

const monedaIso = (v: unknown): string | undefined => {
  const m = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z]{3}$/.test(m) ? m : undefined;
};

/** El código del SAT para «sin moneda»: el importe quedó registrado y no se puede comparar con el de la factura. */
const SIN_MONEDA = 'XXX';

/** Lo pagado de un documento en pesos, SOLO con lo que declara el propio complemento. `null` = no trae con qué convertirlo. */
export function impPagadoEnPesos(pago: Pick<RepPago, 'moneda' | 'tipoCambio'>, d: Pick<RepDoctoRelacionado, 'impPagado' | 'moneda' | 'equivalencia'>): number | null {
  if (!d.moneda) return null;
  if (d.moneda === 'MXN') return d.impPagado;
  const enLaDelPago = d.moneda === pago.moneda ? d.impPagado : d.equivalencia && d.equivalencia > 0 ? d.impPagado / d.equivalencia : null;
  if (enLaDelPago === null) return null;
  if (pago.moneda === 'MXN') return enLaDelPago;
  return pago.moneda && pago.tipoCambio && pago.tipoCambio > 0 ? enLaDelPago * pago.tipoCambio : null;
}

/**
 * Parsea un CFDI de Pagos (TipoDeComprobante = P). `null` si el documento no
 * es un REP con al menos un pago legible — el llamador decide qué decirle a
 * quien lo mandó. Demo-safe: nunca lanza.
 */
export function parseRepXml(xml: string): RepXmlData | null {
  if (xmlDeclaraDtd(xml)) return null; // CT-SEG-19: un REP tampoco lleva DTD
  try {
    const doc = parser.parse(xml) as Record<string, unknown>;
    if (!doc?.Comprobante || typeof doc.Comprobante !== 'object') return null;
    const comp = doc.Comprobante as Record<string, unknown>;
    if ((comp['@_TipoDeComprobante'] as string) !== 'P') return null;

    const complemento = (comp.Complemento ?? {}) as Record<string, unknown>;
    const tfd = toArr(complemento.TimbreFiscalDigital as Record<string, string>[] | undefined)[0]
      ?? (complemento.TimbreFiscalDigital as Record<string, string> | undefined);
    const uuidRaw = tfd?.['@_UUID'];
    if (typeof uuidRaw !== 'string' || !esUuidValido(uuidRaw)) return null; // sin timbre no hay REP que registrar

    const pagosNode = (complemento.Pagos ?? {}) as Record<string, unknown>;
    const pagosRaw = toArr(pagosNode.Pago as Record<string, unknown>[] | undefined);

    const pagos: RepPago[] = [];
    for (const p of pagosRaw) {
      const fechaPago = (p['@_FechaPago'] as string) || undefined;
      if (!fechaPago) continue; // requerido por el XSD; sin fecha no hay mes que acreditar
      const doctosRaw = toArr(p.DoctoRelacionado as Record<string, unknown>[] | undefined);
      const doctos: RepDoctoRelacionado[] = [];
      for (const d of doctosRaw) {
        const idDoc = (d['@_IdDocumento'] as string) || '';
        // Solo UUIDs: el XSD también admite el formato viejo 003-02-…, que no
        // corresponde a ningún `gasto.cfdi_uuid` — se ignora sin fallar.
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idDoc)) continue;
        const impPagado = num(d['@_ImpPagado']);
        if (impPagado == null || impPagado <= 0) continue;
        // IVA de ESTE docto en ESTE pago (ImpuestosDR → TrasladosDR → TrasladoDR 002).
        const trasladosDR = toArr(
          ((d.ImpuestosDR as Record<string, unknown> | undefined)?.TrasladosDR as Record<string, unknown> | undefined)
            ?.TrasladoDR as Record<string, string>[] | undefined,
        );
        let ivaPagado: number | undefined;
        for (const t of trasladosDR) {
          if (t['@_ImpuestoDR'] === '002') {
            const imp = num(t['@_ImporteDR']);
            if (imp != null) ivaPagado = (ivaPagado ?? 0) + imp;
          }
        }
        doctos.push({
          idDocumento: idDoc.toLowerCase(),
          impPagado,
          moneda: monedaIso(d['@_MonedaDR']),
          equivalencia: num(d['@_EquivalenciaDR']),
          impSaldoInsoluto: num(d['@_ImpSaldoInsoluto']),
          numParcialidad: num(d['@_NumParcialidad']),
          ivaPagado,
        });
      }
      if (doctos.length > 0) pagos.push({ fechaPago, formaDePagoP: formaPagoSat(p['@_FormaDePagoP'] as string | undefined), moneda: monedaIso(p['@_MonedaP']), tipoCambio: num(p['@_TipoCambioP']), doctos });
    }
    if (pagos.length === 0) return null;

    const emisor = (comp.Emisor ?? {}) as Record<string, string>;
    const receptor = (comp.Receptor ?? {}) as Record<string, string>;
    for (const r of [emisor['@_Rfc'], receptor['@_Rfc']]) if (r && !esRfcValido(r)) return null;
    return {
      uuid: uuidRaw.toLowerCase(),
      fecha: (comp['@_Fecha'] as string) || undefined,
      rfcEmisor: (emisor['@_Rfc'] as string)?.toUpperCase() || undefined,
      rfcReceptor: (receptor['@_Rfc'] as string)?.toUpperCase() || undefined,
      total: num(comp['@_Total']),
      pagos,
    };
  } catch {
    return null;
  }
}

export interface ResumenIngestaRep {
  /** DoctoRelacionado registrados en `cfdi_pago` (los ya existentes cuentan
   *  como registrados: idempotencia, no error). */
  doctos: number;
  /** Gastos de la flota que este REP encontró por UUID. */
  ligados: number;
  /** Gastos SELLADOS con `pagado_en` (docto totalmente pagado). */
  sellados: number;
  /** Doctos con saldo insoluto > 0: registrados pero SIN sellar (parcialidad). */
  parciales: number;
  /**
   * AUDITORÍA 28 (AG-C1/REN-C1, CRÍTICO): doctos que NO se alcanzaron a
   * procesar porque se acabó `venceEn` a la mitad de un REP con muchos
   * documentos (un consolidado real puede traer cientos). Antes el bucle no
   * miraba el reloj: si la invocación moría a la mitad, los doctos restantes
   * se perdían en silencio y su IVA nunca se liberaba — sin registro, sin
   * aviso, sin reintento. El registro en `cfdi_pago` es idempotente
   * (`ignoreDuplicates`), así que reenviar el MISMO REP más tarde retoma
   * justo donde se cortó, sin duplicar lo ya sellado.
   */
  pendientes: number;
  /**
   * A37-S47-05: doctos registrados en `cfdi_pago` pero NO sellados porque el REP no es creíble para sellar: `FechaPago` en el
   * futuro, su emisor no es el de la factura que liquidaría, lo pagado no cubre la factura o está en otra moneda sin equivalencia. Sellar fija el mes en que se acredita el IVA (LIVA 5-III) y el
   * sello no se pisa después, así que ante la duda se registra y se deja a la vista de una persona.
   */
  rechazados?: number;
  /** El complemento ENTERO quedó registrado sin marcar nada como pagado, y por qué. */
  aviso?: 'espera_oficina' | 'sat_pendiente' | 'sat_cancelado' | 'sat_no_encontrado' | 'otro_receptor' | 'contenido_distinto' | 'no_verificable';
}

function avisoDe(p: Procedencia): ResumenIngestaRep['aviso'] {
  if (p.estadoSat === 'cancelado') return 'sat_cancelado';
  if (p.estadoSat === 'no_encontrado') return 'sat_no_encontrado';
  if (p.receptorEsFlota === false) return 'otro_receptor';
  if (p.origen === 'chofer') return 'espera_oficina';
  if (p.noVerificable) return 'no_verificable';
  if (p.estadoSat === 'pendiente') return 'sat_pendiente';
  return 'espera_oficina';
}

/**
 * Ingiere un REP para una flota: conserva el XML (CFF 30), registra cada
 * docto en `cfdi_pago` (idempotente por unique) y sella `pagado_en` en el
 * gasto cuyo `cfdi_uuid` coincide — SOLO si el docto quedó totalmente pagado.
 *
 * SELLA SOLO UN REP QUE EL SAT CONFIRMÓ (F2): vigente, a nombre de la flota, del
 * mismo emisor que la factura y con pagos que la cubren. Lo demás se registra con
 * `verificado = false` y espera a una persona. Un sello respaldado por otro REP
 * confirmado no se pisa; uno sin respaldo confirmado sí lo corrige uno que lo tiene.
 *
 * `venceEn` (AUDITORÍA 28, AG-C1/REN-C1): timestamp de `Date.now()` a partir
 * del cual esta función deja de arrancar doctos nuevos y devuelve lo que
 * falta en `resumen.pendientes`, en vez de seguir hasta que Vercel mate la
 * invocación a la mitad de un `upsert`/`update`. Sin `venceEn` no hay corte
 * (uso interno/pruebas).
 */
export async function ingerirRep(tenantId: string, entregado: RepXmlData, xmlCrudo: string, origen: OrigenCfdi, venceEn?: number): Promise<ResumenIngestaRep> {
  let rep = entregado;
  let p = origen === 'sat' ? PROCEDENCIA_SAT : await comprobarCfdiDeFlota(tenantId, rep, origen);
  // CFF 30: el REP es un CFDI y se conserva igual que los demás. gasto_id null
  // a propósito — un REP puede liquidar varios gastos.
  const guardado = await guardarXmlConProcedencia(tenantId, rep.uuid, null, xmlCrudo, p);
  if (guardado.resultado === 'error') throw new Error('ingerirRep: no se pudo guardar el XML del complemento');
  // El mismo complemento puede llegar con otra forma (el proveedor le agrega su addenda al que bajó del SAT). Si ya había uno
  // de igual o más confianza, el que vale es ése, con SU procedencia.
  let distinto = guardado.resultado === 'conservado';
  if (distinto) {
    const previo = await leerXmlGuardado(tenantId, rep.uuid);
    const leido = previo ? parseRepXml(previo.xml) : null;
    if (previo && leido?.uuid === rep.uuid) {
      const mismoReceptor = leido.rfcReceptor === rep.rfcReceptor;
      p = { ...previo.procedencia, receptorEsFlota: previo.procedencia.origen === 'sat' ? true : mismoReceptor ? p.receptorEsFlota : null };
      rep = leido;
      distinto = !puedeSellarPagos(p);
    }
  }
  const sella = puedeSellarPagos(p) && !distinto;

  const resumen: ResumenIngestaRep = { doctos: 0, ligados: 0, sellados: 0, parciales: 0, pendientes: 0, rechazados: 0 };
  if (!sella) resumen.aviso = distinto ? 'contenido_distinto' : avisoDe(p);
  const hoy = hoyMx();
  const admin = supabaseAdmin();

  // `cfdi_pago` guarda UNA fila por complemento y factura, y un complemento puede traer dos parcialidades de la misma: la fila
  // lleva la suma. Con solo la última, lo pagado no cubriría la factura.
  const suyo = (pago: RepPago, d: RepDoctoRelacionado) =>
    ({ pagado: d.impPagado, iva: d.ivaPagado ?? null, moneda: d.moneda ?? SIN_MONEDA, pesos: impPagadoEnPesos(pago, d) });
  const porDocto = new Map<string, ReturnType<typeof suyo>>();
  for (const pago of rep.pagos.filter((x) => x.fechaPago.slice(0, 10) <= hoy)) {
    for (const d of pago.doctos) {
      const n = suyo(pago, d);
      const previo = porDocto.get(uuidCfdi(d.idDocumento));
      porDocto.set(uuidCfdi(d.idDocumento), !previo ? n : {
        pagado: previo.pagado + n.pagado, iva: previo.iva === null || n.iva === null ? null : previo.iva + n.iva,
        moneda: previo.moneda === n.moneda ? n.moneda : SIN_MONEDA, pesos: previo.pesos === null || n.pesos === null ? null : previo.pesos + n.pesos,
      });
    }
  }

  agotarPagos: for (const pago of rep.pagos) {
    const fechaPago = pago.fechaPago.slice(0, 10);
    for (const d of pago.doctos) {
      const suma = porDocto.get(uuidCfdi(d.idDocumento)) ?? suyo(pago, d);
      if (venceEn !== undefined && Date.now() >= venceEn) {
        // No se arrancó ESTE docto ni ninguno después: nada a medias, nada
        // sellado sin registro. `pendientes` cuenta lo que falta en TODOS los
        // pagos restantes, no solo el actual.
        resumen.pendientes += pago.doctos.length - pago.doctos.indexOf(d);
        for (const otro of rep.pagos.slice(rep.pagos.indexOf(pago) + 1)) resumen.pendientes += otro.doctos.length;
        break agotarPagos;
      }
      // Registro idempotente: el mismo (tenant, REP, docto) reenviado no
      // duplica. `ignoreDuplicates` = ON CONFLICT DO NOTHING sobre la unique.
      const { error: errReg } = await acotada(admin.from('cfdi_pago').upsert({
        tenant_id: tenantId,
        cfdi_uuid: uuidCfdi(rep.uuid),
        fecha_pago: fechaPago,
        forma_pago_p: pago.formaDePagoP ?? null,
        docto_relacionado_uuid: uuidCfdi(d.idDocumento),
        imp_pagado: Math.round(suma.pagado * 100) / 100,
        moneda: suma.moneda,
        imp_pagado_mxn: suma.pesos === null ? null : Math.round(suma.pesos * 100) / 100,
        imp_saldo_insoluto: d.impSaldoInsoluto ?? null,
        num_parcialidad: d.numParcialidad ?? null,
        iva_pagado: suma.iva === null ? null : Math.round(suma.iva * 100) / 100,
        verificado: sella,
        // El confirmado corrige lo que se hubiera registrado sin confirmar; el que no lo está nunca pisa.
      }, { onConflict: 'tenant_id,cfdi_uuid,docto_relacionado_uuid', ignoreDuplicates: !sella }), 'rep.registrar');
      if (errReg) {
        // Un docto que no se pudo registrar no tira los demás — pero tampoco
        // se cuenta como registrado ni se intenta sellar su gasto: sellar sin
        // rastro sería un pago sin evidencia.
        logger.error('rep.registro_fallo', { tenant: tenantId, rep: rep.uuid, docto: d.idDocumento, err: errReg.message });
        continue;
      }
      resumen.doctos++;

      // ¿Totalmente pagado? Solo entonces se sella (ver cabecera). Un
      // ImpSaldoInsoluto ilegible NO es cero: defensivo, no se sella.
      const liquidado = d.impSaldoInsoluto != null && d.impSaldoInsoluto === 0;
      if (!liquidado) { resumen.parciales++; continue; }

      // Registrado, y hasta ahí: el porqué va una sola vez, en `resumen.aviso`.
      if (!sella) continue;

      // A37-S47-05: un pago «de mañana» no acredita IVA hoy. Se registra (arriba) y no se sella.
      if (fechaPago > hoy) {
        logger.warn('rep.fecha_futura_no_sella', { tenant: tenantId, rep: rep.uuid, docto: d.idDocumento });
        resumen.rechazados = (resumen.rechazados ?? 0) + 1;
        continue;
      }

      const rechazar = (motivo: string): void => {
        logger.warn(motivo, { tenant: tenantId, rep: rep.uuid, docto: d.idDocumento });
        resumen.rechazados = (resumen.rechazados ?? 0) + 1;
      };
      const docto = uuidCfdi(d.idDocumento);
      const [rGastos, rPagos] = await Promise.all([
        acotada(admin.from('gasto').select('id, monto, rfc_emisor, pagado_en, ocr_extra').eq('tenant_id', tenantId).eq('cfdi_uuid', docto).order('id').limit(TOPE_FILAS_DOCTO), 'rep.buscarGasto'),
        acotada(admin.from('cfdi_pago').select('cfdi_uuid, imp_pagado, imp_pagado_mxn, moneda, imp_saldo_insoluto, verificado')
          .eq('tenant_id', tenantId).eq('docto_relacionado_uuid', docto).order('id').limit(TOPE_FILAS_DOCTO), 'rep.pagosDelDocto'),
      ]);
      const err = rGastos.error ?? rPagos.error;
      if (err) {
        logger.error('rep.sello_fallo', { tenant: tenantId, docto: d.idDocumento, err: err.message });
        continue;
      }
      const gastos = (rGastos.data ?? []) as Array<{ monto: unknown; rfc_emisor: string | null; pagado_en: string | null; ocr_extra?: { moneda?: unknown } | null }>;
      const pagos = (rPagos.data ?? []) as Array<{ cfdi_uuid: string; imp_pagado: unknown; imp_pagado_mxn?: unknown; moneda?: string | null; imp_saldo_insoluto: unknown; verificado: boolean | null }>;
      // Sin gasto que sellar: el CFDI PPD aún no está en la base (el REP llegó
      // antes que la factura). El registro en cfdi_pago queda.
      if (gastos.length === 0) continue;
      // Con la lista cortada la suma de abajo saldría corta y daría por cubierta una factura que no lo está.
      if (gastos.length >= TOPE_FILAS_DOCTO) { rechazar('rep.demasiados_gastos_no_sella'); continue; }

      // A37-S47-05: el REP lo emite el proveedor de la factura. Un gasto sin RFC leído solo lo sella la oficina o el SAT.
      const rfcAjeno = gastos.some((g) => {
        const rfc = g.rfc_emisor?.trim().toUpperCase() ?? '';
        return rfc === '' ? origen === 'correo' : rfc !== rep.rfcEmisor;
      });
      if (rfcAjeno) { rechazar('rep.emisor_distinto_no_sella'); continue; }

      // Otro complemento confirmado ya la liquidó: ése manda.
      if (gastos.every((g) => g.pagado_en !== null) && pagos.some((x) =>
        x.verificado === true && x.cfdi_uuid !== uuidCfdi(rep.uuid) && x.imp_saldo_insoluto != null && Number(x.imp_saldo_insoluto) === 0)) {
        resumen.ligados += gastos.length;
        continue;
      }

      // «Saldo 0» lo escribe el archivo; lo pagado tiene que cubrir la factura. Cuentan los pagos confirmados y los anteriores a la 1065.
      // Y en la misma moneda: la de la factura, o pesos con la equivalencia que trae el complemento. Si no se puede, lo ve una persona.
      const monedas = new Set(gastos.map((g) => monedaIso(g.ocr_extra?.moneda) ?? 'MXN'));
      const [moneda] = monedas;
      const cuentan = pagos.filter((x) => x.verificado !== false).map((x) => {
        if ((x.moneda ?? 'MXN') === moneda) return Number(x.imp_pagado);
        return moneda === 'MXN' && x.imp_pagado_mxn != null ? Number(x.imp_pagado_mxn) : null;
      });
      if (monedas.size !== 1 || cuentan.includes(null)) { rechazar('rep.otra_moneda_no_sella'); continue; }
      const pagado = cuentan.reduce<number>((t, n) => t + (n ?? 0), 0);
      const facturado = gastos.reduce((t, g) => t + Number(g.monto), 0);
      if (!(pagado >= facturado - 1)) { rechazar('rep.pago_no_cubre_no_sella'); continue; }

      if (gastos.every((g) => g.pagado_en === fechaPago)) { resumen.ligados += gastos.length; continue; } // reenvío
      const { data: sellados, error: errSello } = await acotada(admin.from('gasto')
        .update({ pagado_en: fechaPago, pagado_forma: pago.formaDePagoP ?? null })
        .eq('tenant_id', tenantId).eq('cfdi_uuid', docto).select('id'), 'rep.sellar');
      if (errSello) {
        logger.error('rep.sello_fallo', { tenant: tenantId, docto: d.idDocumento, err: errSello.message });
        continue;
      }
      const n = (sellados ?? []).length;
      resumen.ligados += n;
      resumen.sellados += n;
    }
  }
  logger.info('rep.ingerido', { tenant: tenantId, rep: rep.uuid, ...resumen });
  return resumen;
}

/** El acuse por WhatsApp — dice exactamente qué pasó, sin prometer de más. */
export function mensajeRepRecibido(r: ResumenIngestaRep): string {
  const partes = [`Recibí el complemento de pago (${r.doctos} documento${r.doctos === 1 ? '' : 's'} de pago registrado${r.doctos === 1 ? '' : 's'}).`];
  if (r.aviso) {
    const porque: Record<NonNullable<ResumenIngestaRep['aviso']>, string> = {
      espera_oficina: 'tu oficina tiene que confirmarlo: reenvíale este mismo archivo',
      sat_pendiente: 'el SAT no contestó. Reenvíame el mismo archivo más tarde para confirmarlo',
      sat_cancelado: 'el SAT reporta este complemento *cancelado*',
      sat_no_encontrado: 'el SAT *no encuentra* este complemento con esos datos. Si se acaba de timbrar, reenvíalo más tarde',
      otro_receptor: 'está a nombre de *otro RFC*, no del de tu empresa',
      contenido_distinto: 'ya tenía guardado otro archivo con ese mismo folio fiscal y conservé el primero',
      no_verificable: 'le faltan datos para comprobarlo ante el SAT',
    };
    partes.push(`No marqué ninguna factura como pagada: ${porque[r.aviso]}.`);
  }
  if (r.sellados > 0) {
    partes.push(`${r.sellados} factura${r.sellados === 1 ? ' quedó marcada' : 's quedaron marcadas'} como pagada${r.sellados === 1 ? '' : 's'}: su IVA se acredita en el mes del pago (LIVA 5-III).`);
  }
  if (r.parciales > 0) {
    partes.push(`${r.parciales} con saldo pendiente: el IVA se libera hasta la última parcialidad.`);
  }
  const rechazados = r.rechazados ?? 0;
  if (rechazados > 0) {
    partes.push(`${rechazados} documento${rechazados === 1 ? '' : 's'} NO se marcó como pagado: la fecha de pago es futura, el emisor del complemento no es el de la factura, lo pagado no la cubre o viene en otra moneda y no se puede comparar. Quedó registrado; revísalo con tu proveedor.`);
  }
  if (!r.aviso && r.ligados === 0 && r.sellados === 0 && r.parciales === 0 && r.pendientes === 0 && rechazados === 0) {
    partes.push('No encontré facturas de esta flota que ese pago liquide — si la factura llega después, el pago ya quedó registrado.');
  }
  if (r.pendientes > 0) {
    // AUDITORÍA 28 (AG-C1/REN-C1): el complemento traía más documentos de los
    // que dio tiempo de procesar en esta invocación. Registrar es idempotente
    // (`ignoreDuplicates`), así que reenviar EL MISMO complemento retoma
    // justo donde se cortó — no hay que fabricar uno nuevo.
    partes.push(`${r.pendientes} documento${r.pendientes === 1 ? '' : 's'} de este complemento no me dio tiempo de procesar — reenvía el mismo complemento para que termine.`);
  }
  return partes.join(' ');
}
