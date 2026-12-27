// ═══════════════════════════════════════════════════════════════════════════
// PROCEDENCIA DEL CFDI — la única política sobre qué XML se cree y cuánto.
//
// Un XML llega por cuatro puertas (descarga del SAT, oficina, correo, chofer) y
// parsearlo no prueba nada: es texto. Todas las rutas preguntan AQUÍ.
//
//   confianza 4 · bajó del SAT. El comprobante y su CONTENIDO son auténticos.
//   confianza 3 · lo entregó la oficina y el SAT contestó «vigente» para ese
//                 UUID, RFC emisor, RFC receptor y total. Prueba que ese CFDI
//                 EXISTE; el contenido (litros, conceptos, líneas, desglose)
//                 sigue siendo DECLARADO.
//   confianza 2 · lo mismo, entregado por un chofer o por correo: por eso el
//                 archivo de la oficina puede corregirlo y no al revés.
//   confianza 1 · lo entregó la oficina y el SAT no lo ha confirmado.
//   confianza 0 · sin comprobar: chofer o correo, o el SAT lo desconoce.
//
// Reglas que salen de ahí:
//   · «Verificado» (`gasto.xml_verificado`) solo con confianza 2 o más.
//   · Un XML guardado solo lo sustituye uno de MÁS confianza; la versión
//     anterior se conserva (migración 1065, que lo impone también en la base).
//   · Un consolidado liga gastos de toda la flota solo si lo entregó la oficina
//     o bajó del SAT; el de un chofer se guarda y espera a la oficina.
//   · Si el SAT no contesta se guarda como pendiente. Nunca se pierde el
//     comprobante ni se afirma lo que no se comprobó.
// ═══════════════════════════════════════════════════════════════════════════

import { esRfcValido, esUuidValido, rfcChecksumOk } from './cfdi';
import { consultarCFDI, type EstadoSat } from './sat';
import type { CfdiXmlData } from './cfdi_xml';

export type OrigenCfdi = 'sat' | 'oficina' | 'correo' | 'chofer';
export type ConfianzaCfdi = 0 | 1 | 2 | 3 | 4;

export interface Procedencia {
  origen: OrigenCfdi;
  confianza: ConfianzaCfdi;
  /** Lo que contestó el SAT; `null` = no se le preguntó (la descarga no lo necesita). */
  estadoSat: EstadoSat | null;
  efos?: boolean | null;
  efosRevisar?: boolean;
  /** ¿El receptor es la flota? `null` = no se comprobó o la flota no tiene un RFC utilizable. */
  receptorEsFlota?: boolean | null;
  /** El SAT confirmó el CFDI, pero el desglose del archivo no cabe en su propio total. */
  incoherente?: boolean;
  /** Al archivo le faltan datos para preguntarle al SAT: reintentar no lo resuelve. */
  noVerificable?: boolean;
}

/** El XML que entregó la descarga masiva del SAT. */
export const PROCEDENCIA_SAT: Procedencia = Object.freeze({ origen: 'sat', confianza: 4, estadoSat: null, receptorEsFlota: true });

/** ¿Se puede afirmar que el CFDI existe con esos datos? Lo único que permite escribir `xml_verificado = true`. */
export function esVerificada(p: Procedencia): boolean {
  return p.confianza >= 2 && !rechazadaPorSat(p);
}

/** ¿Lo de ADENTRO del XML (litros, conceptos, líneas) es del SAT, y no lo que alguien escribió en el archivo? */
export function contenidoAutentico(p: Procedencia): boolean {
  return p.confianza === 4;
}

/** El SAT lo desconoce o está cancelado: no respalda nada, venga de quien venga. */
export function rechazadaPorSat(p: Procedencia): boolean {
  return p.estadoSat === 'cancelado' || p.estadoSat === 'no_encontrado';
}

/** ¿Puede ligar gastos de TODA la flota (consolidado, complemento de pago)? Solo oficina o SAT, a nombre de la flota y sin
 *  un no del SAT. Con el SAT caído la oficina sí liga, pero el gasto queda pendiente, no verificado. */
export function puedeLigarFlota(p: Procedencia): boolean {
  return (p.origen === 'sat' || p.origen === 'oficina') && !rechazadaPorSat(p) && !p.incoherente && p.receptorEsFlota !== false;
}

/** ¿Un complemento de pago puede marcar facturas como pagadas? El sello fija el mes en que se acredita el IVA: exige al SAT
 *  siempre, y que venga a nombre de la flota. El del chofer se registra y espera a la oficina; por correo, el RFC de la
 *  flota tiene que estar capturado para poder cotejarlo. */
export function puedeSellarPagos(p: Procedencia): boolean {
  if (p.origen === 'chofer' || !esVerificada(p)) return false;
  return p.receptorEsFlota === true || (p.receptorEsFlota == null && p.origen === 'oficina');
}

/** Los campos de veredicto que se escriben en `gasto` junto con el UUID. Una descarga del SAT no trae consulta: no toca el estado. */
export function selloDeGasto(p: Procedencia): Record<string, unknown> {
  const sello: Record<string, unknown> = { xml_verificado: esVerificada(p) };
  if (contenidoAutentico(p) && p.estadoSat === null) return sello;
  sello.estado_sat = p.estadoSat ?? 'pendiente';
  if (p.efos !== undefined) sello.efos = p.efos;
  if (p.efosRevisar !== undefined) sello.efos_revisar = p.efosRevisar;
  return sello;
}

const RFC_GENERICOS = new Set(['XAXX010101000', 'XEXX010101000']);

/** Los RFC con los que la flota recibe facturas. Vacío = ninguno utilizable (sin capturar, genérico o mal escrito). */
export async function rfcsDeFlota(tenantId: string): Promise<string[]> {
  // Al momento y no arriba: `config` llega a `repo`, que importa este módulo.
  const { getConfig } = await import('../config');
  const { empresa } = await getConfig(tenantId);
  return [empresa.rfc, ...(empresa.rfcsAdicionales ?? [])]
    .map((r) => String(r ?? '').trim().toUpperCase())
    .filter((r) => esRfcValido(r) && rfcChecksumOk(r) && !RFC_GENERICOS.has(r));
}

/**
 * El SAT confirma el total, no el desglose. Lo que sí se puede exigir es que quepa: el IVA no pasa del 16 % de la base y la
 * base no pasa de lo cobrado más lo retenido. Son cotas, no igualdades: hay impuestos locales que no están en estos campos.
 */
export function desgloseCabeEnTotal(
  x: Pick<CfdiXmlData, 'total' | 'subTotal' | 'descuento' | 'ivaTraslado' | 'iepsTraslado' | 'ivaRetenido' | 'isrRetenido'>,
): boolean {
  if (x.total == null || x.subTotal == null) return true;
  const holgura = Math.max(1, x.total * 0.001);
  const montos = [x.ivaTraslado, x.iepsTraslado, x.ivaRetenido, x.isrRetenido, x.descuento ?? 0].map((n) => n ?? 0);
  if (x.subTotal < 0 || montos.some((n) => n < 0)) return false;
  const [iva, ieps, ivaRet, isrRet, descuento] = montos;
  const base = x.subTotal - descuento;
  return iva <= (base + ieps) * 0.16 + holgura && base <= x.total + ivaRet + isrRet + holgura && iva + ieps <= x.total + holgura;
}

type DatosCfdi = Pick<CfdiXmlData, 'uuid' | 'rfcEmisor' | 'rfcReceptor' | 'total'> & Partial<CfdiXmlData>;

/**
 * Pregunta al SAT por el CFDI de un archivo y dice cuánto se le puede creer. Nunca lanza por el SAT: si no contesta, la
 * confianza es la de quien lo entregó. Un archivo sin UUID, RFC o total con forma válida nunca pasa de ahí.
 */
export async function comprobarCfdi(c: DatosCfdi, origen: Exclude<OrigenCfdi, 'sat'>, timeoutMs?: number): Promise<Procedencia> {
  const sinComprobar: ConfianzaCfdi = origen === 'oficina' ? 1 : 0;
  // Los cuatro datos hacen falta: con uno en blanco el SAT contestaría por OTRO comprobante distinto del que trae el archivo.
  if (!esUuidValido(c.uuid) || !esRfcValido(c.rfcEmisor) || !esRfcValido(c.rfcReceptor)
      || c.total == null || !Number.isFinite(c.total) || c.total < 0) {
    return { origen, confianza: sinComprobar, estadoSat: 'pendiente', noVerificable: true };
  }
  const r = await consultarCFDI({ re: c.rfcEmisor, rr: c.rfcReceptor, tt: c.total, id: c.uuid }, timeoutMs);
  const base = { origen, estadoSat: r.estado, efos: r.efos, ...(r.efosDesconocido ? { efosRevisar: true } : {}) };
  if (r.estado === 'cancelado' || r.estado === 'no_encontrado') return { ...base, confianza: 0 };
  if (r.estado !== 'vigente') return { ...base, confianza: sinComprobar };
  const cabe = desgloseCabeEnTotal({
    total: c.total, subTotal: c.subTotal, descuento: c.descuento, ivaTraslado: c.ivaTraslado ?? 0, iepsTraslado: c.iepsTraslado ?? 0,
    ivaRetenido: c.ivaRetenido ?? 0, isrRetenido: c.isrRetenido ?? 0,
  });
  return cabe ? { ...base, confianza: origen === 'oficina' ? 3 : 2 } : { ...base, confianza: sinComprobar, incoherente: true };
}

/** Como `comprobarCfdi`, y además coteja que el receptor sea la flota. Para lo que toca gastos de toda la flota. */
export async function comprobarCfdiDeFlota(
  tenantId: string, c: DatosCfdi, origen: Exclude<OrigenCfdi, 'sat'>, timeoutMs?: number,
): Promise<Procedencia> {
  const [p, rfcs] = await Promise.all([comprobarCfdi(c, origen, timeoutMs), rfcsDeFlota(tenantId)]);
  const receptor = c.rfcReceptor?.trim().toUpperCase() ?? '';
  return { ...p, receptorEsFlota: rfcs.length === 0 ? null : rfcs.includes(receptor) };
}
