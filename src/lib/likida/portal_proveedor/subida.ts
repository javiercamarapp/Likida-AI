import { createHash, randomUUID } from 'node:crypto';
import { logger } from '@/lib/logger';
import { procesarCorreoBuzon, type AdjuntoBuzon, type DepsBuzon, type ResultadoDoc } from '../buzon/ingesta';
import { leerCfdiSeguro } from '../buzon/xml_seguro';
import { esPdf, extraerDeTexto, leerPdfFactura, uuidsEnTexto, type PuertosPdf } from '../buzon/pdf_factura';
import { depsBuzonReales } from '../buzon/servicio';
import { prefijoEnvio, type Acceso, type Alcance } from './repo';
import { sha256Hex } from './puro';

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE EL PROVEEDOR SUBE entra por la MISMA ingesta que el correo (`procesarCorreoBuzon`): mismas validaciones, mismo rastro, misma
// bandeja. Lo único que se agrega va ANTES y ALREDEDOR: el emisor del comprobante tiene que ser el RFC de su acceso.
//
//   · ANTES (`revisar`): se lee el archivo y se rechaza lo que no es suyo, sin dejarlo en la bandeja de la flota.
//   · ALREDEDOR (`depsDelProveedor`): aunque algo se colara, las escrituras y búsquedas de la ingesta se niegan sobre una factura de
//     otro emisor. Un XML armado con el folio fiscal de otro proveedor no puede tocar ni confirmar la factura de ese otro.
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoArchivo =
  | 'recibida' | 'en_revision' | 'datos_distintos' | 'ya_estaba' | 'otro_rfc' | 'sin_rfc' | 'no_cfdi' | 'no_factura' | 'moneda' | 'tipo' | 'ilegible' | 'no_registrable' | 'no_disponible';
export interface ArchivoSubido { nombre: string; resultado: ResultadoArchivo }

// La ruta tiene 120 s: la revisión previa (que puede leer imágenes) termina a los 60 y la ingesta a los 105.
const MS_REVISION = 60_000;
const MS_PRESUPUESTO = 105_000;
const MS_VISION = 45_000;
const esDeOtro = (emisor: string | null | undefined, rfc: string) => typeof emisor === 'string' && emisor !== '' && emisor.toUpperCase() !== rfc;

/** Una sola lectura por archivo: la revisión previa y la ingesta comparten el texto, las imágenes y la visión (que se paga). */
function puertosConMemoria(p: PuertosPdf): PuertosPdf {
  const textos = new Map<Uint8Array, ReturnType<PuertosPdf['leerTexto']>>();
  const imgs = new Map<Uint8Array, Promise<string[]>>();
  const vistas = new Map<string, ReturnType<PuertosPdf['vision']>>();
  const una = <K, V>(m: Map<K, V>, k: K, f: () => V): V => { const v = m.get(k) ?? f(); m.set(k, v); return v; };
  return {
    leerTexto: (b) => una(textos, b, () => p.leerTexto(b)),
    imagenes: (b) => una(imgs, b, () => p.imagenes(b)),
    vision: (i, s) => una(vistas, sha256Hex(i.join('|')), () => p.vision(i, s)),
  };
}

/** Las dependencias de la ingesta, encerradas en el RFC del proveedor. */
export function depsDelProveedor(base: DepsBuzon, { rfc }: Alcance): DepsBuzon {
  const { repo } = base;
  const negar = (): never => { throw new Error('portal_proveedor: comprobante de otro emisor'); };
  return {
    ...base,
    pdf: puertosConMemoria(base.pdf),
    guardarFactura: (t, cfdi, texto, rfcFlota, _origen, sat) => (cfdi.rfcEmisor === rfc ? base.guardarFactura(t, cfdi, texto, rfcFlota, 'subida', sat) : negar()),
    parseRep: negar,
    ingerirRep: negar,
    repo: {
      registrarRecepcion: repo.registrarRecepcion,
      recepcionPrevia: repo.recepcionPrevia,
      subirPdf: repo.subirPdf,
      adjuntarPdfAFactura: repo.adjuntarPdfAFactura,
      facturaPorUuid: async (t, uuid) => {
        const f = await repo.facturaPorUuid(t, uuid);
        return f && f.emisorRfc?.toUpperCase() === rfc ? f : null;
      },
      completarFacturaConXml: async (t, uuid, cfdi, texto, rfcFlota, sat) => {
        const f = await repo.facturaPorUuid(t, uuid);
        return cfdi.rfcEmisor !== rfc || esDeOtro(f?.emisorRfc, rfc) ? 'sin_cambio' : repo.completarFacturaConXml(t, uuid, cfdi, texto, rfcFlota, sat);
      },
      guardarFacturaDePdf: (t, d, rfcFlota, o) => (d.rfcEmisor === rfc ? repo.guardarFacturaDePdf(t, d, rfcFlota, o) : negar()),
    },
  };
}

const pareceXml = (b: Uint8Array): boolean => new TextDecoder('latin1').decode(b.subarray(0, 64)).replace(/^\u00ef\u00bb\u00bf/, '').trimStart().startsWith('<');

/** `null` = es suyo y puede pasar a la ingesta. `delEnvio` = folios fiscales de los XML ya aceptados en este mismo envío. */
async function revisar(a: Alcance, f: AdjuntoBuzon, base: DepsBuzon, pdf: PuertosPdf, delEnvio: Set<string>, restanteMs: number): Promise<ResultadoArchivo | null> {
  if (pareceXml(f.bytes)) {
    const x = leerCfdiSeguro(f.bytes);
    if (!x.ok || !x.cfdi.uuid || typeof x.cfdi.total !== 'number') return 'no_cfdi';
    if (x.cfdi.rfcEmisor !== a.rfc) return 'otro_rfc';
    if (x.cfdi.tipoComprobante !== undefined && x.cfdi.tipoComprobante !== 'I') return 'no_factura';
    if (x.cfdi.moneda !== undefined && x.cfdi.moneda !== 'MXN') return 'moneda';
    const uuid = x.cfdi.uuid.toLowerCase();
    if (esDeOtro((await base.repo.facturaPorUuid(a.tenantId, uuid))?.emisorRfc, a.rfc)) return 'no_registrable';
    delEnvio.add(uuid);
    return null;
  }
  if (!esPdf(f.bytes)) return 'tipo';
  const t = await pdf.leerTexto(f.bytes);
  // Lo que no se abrió por peso o por no poder medirse puede ser una factura buena: la ingesta lo guarda para que lo mire una persona.
  if (!t.ok) return t.motivo === 'pesado' || t.motivo === 'sin_medir' ? null : 'ilegible';
  if (esDeOtro(extraerDeTexto(t.texto).rfcEmisor, a.rfc)) return 'otro_rfc';
  const uuids = uuidsEnTexto(t.texto);
  if (uuids.some((u) => delEnvio.has(u))) return null;
  if (uuids.length === 1) {
    const ya = await base.repo.facturaPorUuid(a.tenantId, uuids[0]);
    if (ya?.emisorRfc?.toUpperCase() === a.rfc) return null;
    if (esDeOtro(ya?.emisorRfc, a.rfc)) return 'no_registrable';
  }
  const r = await leerPdfFactura(f.bytes, pdf, { textoYaLeido: t.texto, signal: AbortSignal.timeout(Math.max(1, Math.min(MS_VISION, restanteMs))) });
  // Sin datos legibles pasa a la ingesta, que lo guarda para que lo mire una persona de la flota.
  if (!r.ok) return r.motivo === 'transitorio' ? 'no_disponible' : null;
  if (!r.datos.rfcEmisor) return 'sin_rfc';
  if (esDeOtro(r.datos.rfcEmisor, a.rfc)) return 'otro_rfc';
  return esDeOtro((await base.repo.facturaPorUuid(a.tenantId, r.datos.uuid))?.emisorRfc, a.rfc) ? 'no_registrable' : null;
}

const DE_INGESTA: Record<ResultadoDoc['estado'], ResultadoArchivo> = {
  procesada: 'recibida', duplicada: 'ya_estaba', revision: 'en_revision', descartada: 'ilegible', rechazada: 'ilegible', ignorada: 'no_cfdi', error: 'no_disponible',
};

/** ¿La factura quedó detenida porque hay dos XML con ese folio y datos distintos (1059)? Lo ya registrado no cambia si no se puede leer. */
async function enConflicto(deps: DepsBuzon, a: Acceso, uuid: string): Promise<boolean> {
  try { return Boolean((await deps.repo.facturaPorUuid(a.tenantId, uuid))?.xmlConflicto); }
  catch (e) {
    logger.warn('portal_proveedor.conflicto_ilegible', { tenantId: a.tenantId, acceso: a.id, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

export async function subirDelProveedor(
  a: Acceso, archivos: readonly AdjuntoBuzon[], rfcFlota: string | null, base: DepsBuzon = depsBuzonReales(a.tenantId),
): Promise<ArchivoSubido[]> {
  const deps = depsDelProveedor(base, a);
  const inicio = deps.ahoraMs();
  const salida: ArchivoSubido[] = archivos.map((f) => ({ nombre: f.nombre, resultado: 'no_disponible' }));
  const aceptados: Array<{ i: number; envio: AdjuntoBuzon }> = [];
  const delEnvio = new Set<string>();
  // Los XML primero: con su folio, el PDF que los acompaña se reconoce sin pagar una lectura.
  const orden = archivos.map((_, i) => i).sort((x, y) => Number(pareceXml(archivos[y].bytes)) - Number(pareceXml(archivos[x].bytes)));
  const vistos = new Set<string>();
  for (const i of orden) {
    const restante = inicio + MS_REVISION - deps.ahoraMs();
    if (restante <= 0) break; // lo que falta queda en «no se pudo ahora», nunca a medias
    try {
      const huella = createHash('sha256').update(archivos[i].bytes).digest('hex');
      if (vistos.has(huella)) { salida[i].resultado = 'ya_estaba'; continue; }
      vistos.add(huella);
      const rechazo = await revisar(a, archivos[i], base, deps.pdf, delEnvio, restante);
      if (rechazo) salida[i].resultado = rechazo;
      else aceptados.push({ i, envio: archivos[i] });
    } catch (e) {
      logger.warn('portal_proveedor.revisar', { tenantId: a.tenantId, acceso: a.id, err: e instanceof Error ? e.message : String(e) });
    }
  }
  if (aceptados.length === 0) return salida;

  const r = await procesarCorreoBuzon(
    { tenantId: a.tenantId, emailId: `${prefijoEnvio(a.id)}${randomUUID()}`, rfcFlota, finPresupuesto: inicio + MS_PRESUPUESTO },
    aceptados.map((x) => x.envio), deps,
  );
  // La ingesta contesta por nombre de archivo; con nombres repetidos se reparten en orden.
  const docs = [...r.documentos];
  for (const { i, envio } of aceptados) {
    const k = docs.findIndex((d) => d.nombre === envio.nombre);
    if (k < 0) continue;
    const doc = docs.splice(k, 1)[0];
    salida[i].resultado = DE_INGESTA[doc.estado];
    if (doc.estado === 'duplicada' && doc.cfdiUuid && await enConflicto(deps, a, doc.cfdiUuid)) salida[i].resultado = 'datos_distintos';
  }
  logger.info('portal_proveedor.subida', { tenantId: a.tenantId, acceso: a.id, archivos: archivos.length, guardadas: r.guardadas, caidas: r.caidas });
  return salida;
}
