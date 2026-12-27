import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { camposDeXml, compararReceptor } from '../proveedores';
import { descuadreDeCfdi, fechaDeCfdi, importeGuardable } from '../intake/cfdi_detalle';
import { anotarBitacora } from '../bitacora_escritura';
import type { CfdiXmlData } from '../intake/cfdi_xml';
import { leerCfdiSeguro } from './xml_seguro';
import type { EstadoSat } from '../intake/sat';
import { aBuffer } from './bytes';
import type { DatosPdfFactura } from './pdf_factura';

// ═══════════════════════════════════════════════════════════════════════════
// EL REPOSITORIO DEL BUZÓN (0530) — recepción por archivo, PDF en el bucket
// privado `buzon-facturas`, emparejado PDF↔CFDI y la bitácora para la pantalla.
//
// Toda consulta ancla por `tenant_id` (el tenant sale del token del DESTINATARIO,
// nunca del remitente). Las que atiende el correo devuelven POR VALOR o lanzan
// según lo que el llamador necesite: un fallo de base es TRANSITORIO y hace que
// el correo se reintente (503), no un archivo descartado.
// ═══════════════════════════════════════════════════════════════════════════

export const BUCKET_BUZON = 'buzon-facturas';

/** La base (o el bucket) de este entorno aún no trae la 0530. Lo permanente para ESTE archivo (no se puede
 *  guardar un PDF sin su columna y su bucket), no un fallo transitorio: el correo NO debe reintentarse por esto. */
export class BuzonSinMigrar extends Error {
  constructor(detalle: string) { super(`buzón sin migrar (0530): ${detalle}`); this.name = 'BuzonSinMigrar'; }
}

/** 42P01 tabla inexistente, 42703 columna inexistente; PGRST204/PGRST205 son sus equivalentes de PostgREST. */
const faltaMigracion = (e: { code?: string } | null | undefined): boolean =>
  e?.code === '42P01' || e?.code === '42703' || e?.code === 'PGRST204' || e?.code === 'PGRST205';

export type EstadoRecepcion = 'procesada' | 'duplicada' | 'revision' | 'descartada' | 'ignorada' | 'rechazada' | 'error';
export type TipoRecepcion = 'xml' | 'pdf' | 'zip' | 'otro';

export interface NuevaRecepcion {
  emailId: string;
  nombre: string;
  zipOrigen?: string | null;
  tipo: TipoRecepcion;
  bytes: number;
  sha256: string;
  estado: EstadoRecepcion;
  motivo?: string | null;
  cfdiUuid?: string | null;
  facturaId?: string | null;
  confianza?: number | null;
  storageRuta?: string | null;
}

export interface Recepcion extends Required<Omit<NuevaRecepcion, 'emailId'>> {
  id: string;
  recibidoEn: string;
  decididoPor: string | null;
  decididoEn: string | null;
}

/** Un nombre de archivo del remitente, saneado para guardarlo y mostrarlo. */
export function nombreVisible(nombre: string): string {
  return nombre.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 160) || 'sin nombre';
}

/** Anota (o ACTUALIZA, si el correo se reintenta) la recepción de un archivo. LANZA si no se puede: sin el
 *  rastro, el correo no puede darse por procesado. */
export async function registrarRecepcion(tenantId: string, r: NuevaRecepcion): Promise<void> {
  // Sin la 0530 no hay dónde anotar el rastro: el XML sigue entrando como siempre y el rastro se pierde (se dice en el log).
  const { error } = await acotada(supabaseAdmin()
    .from('buzon_recepcion')
    .upsert({
      tenant_id: tenantId, email_id: r.emailId, nombre: nombreVisible(r.nombre),
      zip_origen: r.zipOrigen ? nombreVisible(r.zipOrigen) : null,
      tipo: r.tipo, bytes: r.bytes, sha256: r.sha256, estado: r.estado,
      motivo: r.motivo ? r.motivo.slice(0, 300) : null,
      cfdi_uuid: r.cfdiUuid ?? null, factura_id: r.facturaId ?? null,
      confianza: r.confianza === null || r.confianza === undefined ? null : Math.round(r.confianza * 100) / 100,
      storage_ruta: r.storageRuta ?? null,
    }, { onConflict: 'tenant_id,email_id,sha256' }), 'buzon.registrar_recepcion');
  if (error) {
    if (faltaMigracion(error)) { logger.warn('buzon.recepcion_sin_migrar', { tenantId, codigo: error.code }); return; }
    throw new Error(`registrarRecepcion: ${error.message}`);
  }
}

/**
 * ¿Ese MISMO archivo ya se procesó antes? Evita volver a pagar la visión. `emailId` dice de QUÉ correo es la fila: si es el
 * mismo correo que se reintenta (A39-S30-01), el llamador NO debe re-registrarla (el `upsert` por correo+sha degradaría su
 * estado a `duplicada` y borraría `storage_ruta`), solo reconocerla.
 */
export async function recepcionPrevia(tenantId: string, sha256: string): Promise<{ estado: EstadoRecepcion; cfdiUuid: string | null; facturaId: string | null; emailId: string | null } | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('buzon_recepcion')
    .select('estado, cfdi_uuid, factura_id, email_id')
    .eq('tenant_id', tenantId)
    .eq('sha256', sha256)
    .in('estado', ['procesada', 'revision'])
    .order('recibido_en', { ascending: false })
    .order('id', { ascending: false })
    .limit(1), 'buzon.recepcion_previa');
  if (error) {
    if (faltaMigracion(error)) return null;
    throw new Error(`recepcionPrevia: ${error.message}`);
  }
  const f = (data ?? [])[0] as { estado: EstadoRecepcion; cfdi_uuid: string | null; factura_id: string | null; email_id: string | null } | undefined;
  return f ? { estado: f.estado, cfdiUuid: f.cfdi_uuid, facturaId: f.factura_id, emailId: f.email_id ?? null } : null;
}

// ── Storage del PDF ─────────────────────────────────────────────────────────

export async function subirPdf(tenantId: string, sha256: string, bytes: Uint8Array): Promise<string> {
  const ruta = `${tenantId}/${sha256}.pdf`;
  const res = await acotada(supabaseAdmin().storage.from(BUCKET_BUZON).upload(ruta, aBuffer(bytes), { contentType: 'application/pdf', upsert: true }), 'buzon.subir_pdf');
  if (res.error) {
    // Bucket inexistente («Bucket not found»): el entorno no aplicó la 0530.
    if (/bucket not found/i.test(res.error.message)) throw new BuzonSinMigrar('falta el bucket buzon-facturas');
    throw new Error(`buzon subir: ${res.error.message}`);
  }
  return ruta;
}

export async function descargarPdf(ruta: string): Promise<Uint8Array> {
  const res = await acotada(supabaseAdmin().storage.from(BUCKET_BUZON).download(ruta), 'buzon.descargar_pdf');
  if (res.error || !res.data) throw new Error(`buzon descargar: ${res.error?.message ?? 'sin contenido'}`);
  return new Uint8Array(await res.data.arrayBuffer());
}

export async function firmarPdf(ruta: string, ttlSegundos = 300): Promise<string> {
  const res = await acotada(supabaseAdmin().storage.from(BUCKET_BUZON).createSignedUrl(ruta, ttlSegundos), 'buzon.firmar_pdf');
  if (res.error || !res.data?.signedUrl) throw new Error(`buzon firmar: ${res.error?.message ?? 'sin URL'}`);
  return res.data.signedUrl;
}

export async function borrarPdf(ruta: string): Promise<void> {
  const res = await acotada(supabaseAdmin().storage.from(BUCKET_BUZON).remove([ruta]), 'buzon.borrar_pdf');
  if (res.error) throw new Error(`buzon borrar: ${res.error.message}`);
}

// ── Facturas: emparejar, completar, guardar desde PDF ───────────────────────

export interface FacturaExistente {
  id: string; estado: 'pendiente' | 'aprobada' | 'rechazada'; tieneXml: boolean; tienePdf: boolean;
  /** Para cotejar el PDF que se quiere colgar (A37-S30-05). Opcionales: sin ellos no hay con qué cotejar. */
  total?: number | null; emisorRfc?: string | null;
  /** Ya salió (o está reservada) en un lote de entrega al contador. */
  enEntrega?: boolean;
  /** 1059: llegó otro XML con el mismo folio y datos distintos, sin decidir. */
  xmlConflicto?: string | null;
}

export async function facturaPorUuid(tenantId: string, uuid: string): Promise<FacturaExistente | null> {
  const leer = (columnas: string) => acotada(supabaseAdmin()
    .from('factura_proveedor')
    .select(columnas)
    .eq('tenant_id', tenantId)
    .eq('cfdi_uuid', uuid.toLowerCase())
    // orden-no-importa: (tenant_id, cfdi_uuid) es único en factura_proveedor: a lo más una fila
    .limit(1), 'buzon.factura_por_uuid');
  let { data, error } = await leer('id, estado, xml_crudo, pdf_ruta, total, emisor_rfc, entrega_id, xml_conflicto');
  // Base sin la 0530 (no existe `pdf_ruta`): se lee con las columnas de antes; ninguna fila tiene PDF.
  if (faltaMigracion(error)) ({ data, error } = await leer('id, estado, xml_crudo, total, emisor_rfc'));
  if (error) throw new Error(`facturaPorUuid: ${error.message}`);
  const f = ((data ?? []) as unknown as Array<Record<string, unknown>>)[0] as { id: string; estado: FacturaExistente['estado']; xml_crudo: string | null; pdf_ruta: string | null; total?: unknown; emisor_rfc?: unknown; entrega_id?: unknown; xml_conflicto?: unknown } | undefined;
  if (!f) return null;
  const total = f.total === null || f.total === undefined ? null : Number(f.total);
  return {
    id: f.id, estado: f.estado, tieneXml: f.xml_crudo !== null, tienePdf: typeof f.pdf_ruta === 'string',
    total: total !== null && Number.isFinite(total) ? total : null, emisorRfc: typeof f.emisor_rfc === 'string' ? f.emisor_rfc : null,
    enEntrega: Boolean(f.entrega_id), xmlConflicto: typeof f.xml_conflicto === 'string' ? f.xml_conflicto : null,
  };
}

/**
 * ¿Este PDF, que llegó por correo sin autenticar, puede colgarse SOLO de esta factura? Citar su folio fiscal o llamarse igual que su XML
 * no basta: el total y el RFC del emisor que trae el PDF tienen que coincidir con los guardados, y la factura seguir sin decidir y sin
 * otro PDF. Devuelve `null` si procede, o el motivo para que lo mire una persona. Un dato que falta NO cuenta como coincidencia.
 */
export function motivoParaNoAdjuntar(
  pdf: { totales: readonly number[]; rfcEmisor: string | null; texto?: string }, f: FacturaExistente | null,
): string | null {
  if (!f) return 'no se encontró la factura para cotejarlo';
  if (f.tienePdf) return 'la factura ya tiene otro PDF';
  if (f.enEntrega) return 'la factura ya se entregó al contador';
  if (f.estado !== 'pendiente') return `la factura ya está ${f.estado}`;
  const total = f.total;
  if (typeof total !== 'number' || pdf.totales.length === 0) return 'no se pudo leer un total que cotejar';
  if (!pdf.totales.some((n) => Math.abs(n - total) <= 0.01)) return 'el total del PDF es distinto';
  const rfc = f.emisorRfc?.trim().toUpperCase();
  if (!rfc) return 'la factura no tiene RFC de emisor que cotejar';
  if (pdf.rfcEmisor ? pdf.rfcEmisor.trim().toUpperCase() !== rfc : !(pdf.texto ?? '').toUpperCase().includes(rfc)) {
    return pdf.rfcEmisor ? 'el RFC emisor del PDF es distinto' : 'no se encontró el RFC del emisor en el PDF';
  }
  return null;
}

/** Cuelga el PDF de una factura que aún no lo tiene. `sinComprobar`: no llegó con su XML; citar los mismos datos no prueba que sea suyo.
 *  `false` = ya tenía uno (no se pisa) o ya la decidió una persona. */
export async function adjuntarPdfAFactura(
  tenantId: string, facturaId: string, pdf: { ruta: string; sha256: string; nombre: string; sinComprobar: boolean },
): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .update({ pdf_ruta: pdf.ruta, pdf_sha256: pdf.sha256, pdf_nombre: nombreVisible(pdf.nombre), ...(pdf.sinComprobar ? { pdf_sin_comprobar: true } : {}) })
    .eq('tenant_id', tenantId)
    .eq('id', facturaId)
    .eq('estado', 'pendiente')
    .is('pdf_ruta', null)
    .select('id'), 'buzon.adjuntar_pdf');
  // Sin la 1059 no hay dónde marcarlo: no se cuelga como si estuviera comprobado, queda en revisión.
  if (faltaMigracion(error) && pdf.sinComprobar) return false;
  if (faltaMigracion(error)) throw new BuzonSinMigrar('factura_proveedor sin columnas de PDF');
  if (error) throw new Error(`adjuntarPdfAFactura: ${error.message}`);
  return (data ?? []).length > 0;
}

/**
 * 'completada'      — la fila seguía PENDIENTE y sin XML: se completó con el dato duro (caso normal).
 * 'guardado_tardio' — AUDITORÍA ADVERSARIAL ALTO #2 (0845): la factura YA estaba decidida (o ya tenía XML) cuando
 *                     llegó este CFDI; el XML real se guardó en `xml_crudo_tardio` en vez de perderse.
 * 'sin_cambio'      — no hay nada nuevo que guardar (ya tenía un XML tardío de un correo anterior) o el entorno
 *                      aún no trae la 0530/0845 (se dice honestamente, no se inventa un guardado que no ocurrió).
 */
export type ResultadoCompletarXml = 'completada' | 'guardado_tardio' | 'sin_cambio';

/** Qué tan distinto es un monto NUEVO (del XML) de uno que YA se había guardado (de leer el PDF), en forma
 *  relativa — 1% absorbe el redondeo normal entre OCR y el dato duro sin dejar pasar una cifra fabricada.
 *  Sin baseline (el viejo es `null`/`undefined`/0 — una fila sin ese dato aún, no una cifra real que comparar)
 *  no hay discrepancia que declarar: comparar contra cero dividiría por cero y cualquier total la dispararía. */
function difiereMonto(viejo: number | null | undefined, nuevo: number | null | undefined): boolean {
  if (viejo === null || viejo === undefined || viejo === 0) return false;
  if (nuevo === null || nuevo === undefined) return false;
  return Math.abs(nuevo - viejo) / Math.abs(viejo) > 0.01;
}

/** Un RFC distinto nunca es "redondeo de OCR": si YA había uno guardado y el XML trae otro, es una
 *  discrepancia dura, sin umbral. */
function difiereRfc(viejo: string | null | undefined, nuevo: string | null | undefined): boolean {
  if (!viejo || !nuevo) return false;
  return viejo.trim().toUpperCase() !== nuevo.trim().toUpperCase();
}

/**
 * El XML llegó DESPUÉS del PDF: la factura que se había leído de un PDF se completa con el dato duro y deja de
 * pedir revisión. Solo si sigue PENDIENTE y aún sin XML: una factura ya aprobada no cambia de cifras por detrás.
 *
 * AUDITORÍA ADVERSARIAL ALTO #2 (A9, 21-oct-2026) — el único cotejo antes de sobrescribir era el UUID + "sigue
 * pendiente y sin XML": NINGUNA comparación contra las cifras que YA se habían leído del PDF/visión. El buzón
 * es entrada SIN AUTENTICAR, así que un correo hostil puede mandar PRIMERO un PDF con un UUID elegido (cae en
 * revisión por baja confianza de OCR, como cualquier PDF) y DESPUÉS un XML con el MISMO UUID pero
 * total/subtotal/IVA/RFC distintos — y esta función apagaba `requiere_revision` sin que nadie comparara las
 * dos lecturas. Ahora, antes de sobrescribir, se lee lo que la fila YA tenía y se compara contra el XML
 * (`difiereMonto`/`difiereRfc`, 1% en montos, RFC exacto): si algo no cuadra, la fila SIGUE pidiendo revisión
 * — con el motivo exacto de qué no cuadró — en vez de quedar como una factura normal sin aviso. El dato del
 * XML se guarda igual (es evidencia fiscal real, CFF art. 30), pero no se da por bueno sin que una persona lo
 * mire.
 *
 * Si la factura YA NO está pendiente (un humano la aprobó o rechazó mientras el CFDI real seguía en camino —
 * PDF llegó primero, XML llegó después de la decisión), el CFDI es evidencia fiscal (CFF art. 30: 5 años) y NO
 * puede desaparecer solo porque llegó tarde: antes de la 0845 el UPDATE de arriba afectaba 0 filas y la función
 * devolvía sin guardar nada. Ahora, en ese caso, se intenta un SEGUNDO guardado en `xml_crudo_tardio` /
 * `recibido_tardio_en` (0845) — columnas aparte, que NUNCA tocan `estado`, `decidido_por` ni `decidido_en`: no es
 * tarea de este escritor decidir qué hacer con una aprobación o un rechazo ya firmado por una persona, solo
 * asegurar que el dato duro del CFDI quede guardado y recuperable en vez de descartado en silencio.
 */
export async function completarFacturaConXml(
  tenantId: string, uuid: string, xml: CfdiXmlData, xmlCrudo: string, rfcFlota: string | null, estadoSat: EstadoSat | null,
): Promise<ResultadoCompletarXml> {
  // Lo que YA se había guardado (de leer el PDF) para ESTA misma fila pendiente-sin-XML — el baseline contra
  // el que se compara el XML que está por llegar. Mismo filtro que el UPDATE de abajo: si cambió entre esta
  // lectura y ese UPDATE (otro proceso la decidió, por ejemplo), el UPDATE simplemente afecta 0 filas, igual
  // que antes de este cambio — no se abre ninguna ventana de carrera nueva.
  const previa = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .select('total, sub_total, iva, emisor_rfc, receptor_rfc, pdf_ruta')
    .eq('tenant_id', tenantId)
    .eq('cfdi_uuid', uuid.toLowerCase())
    .eq('estado', 'pendiente')
    .is('xml_crudo', null)
    // orden-no-importa: tenant_id+cfdi_uuid es único por factura_proveedor_tenant_uuid_key, el filtro ya deja a lo más una fila
    .limit(1), 'buzon.completar_con_xml_previa');
  if (faltaMigracion(previa.error)) return 'sin_cambio';
  if (previa.error) throw new Error(`completarFacturaConXml (previa): ${previa.error.message}`);
  const filaPrevia = ((previa.data ?? []) as unknown as Array<Record<string, unknown>>)[0] as {
    total: number | null; sub_total: number | null; iva: number | null;
    emisor_rfc: string | null; receptor_rfc: string | null; pdf_ruta?: string | null;
  } | undefined;

  const campos = camposDeXml(xml, xmlCrudo, rfcFlota);
  const nuevoSubTotal = campos.sub_total;
  const nuevoIva = campos.iva;
  const discrepancias: string[] = [];
  if (filaPrevia) {
    if (difiereMonto(filaPrevia.total, xml.total)) discrepancias.push(`total leído del PDF ${filaPrevia.total} vs XML ${xml.total}`);
    if (difiereMonto(filaPrevia.sub_total, nuevoSubTotal)) discrepancias.push(`subtotal leído del PDF ${filaPrevia.sub_total} vs XML ${nuevoSubTotal}`);
    if (difiereMonto(filaPrevia.iva, nuevoIva)) discrepancias.push(`IVA leído del PDF ${filaPrevia.iva} vs XML ${nuevoIva}`);
    if (difiereRfc(filaPrevia.emisor_rfc, xml.rfcEmisor ?? null)) discrepancias.push(`RFC emisor leído del PDF ${filaPrevia.emisor_rfc} vs XML ${xml.rfcEmisor}`);
    if (difiereRfc(filaPrevia.receptor_rfc, xml.rfcReceptor ?? null)) discrepancias.push(`RFC receptor leído del PDF ${filaPrevia.receptor_rfc} vs XML ${xml.rfcReceptor}`);
  }
  const descuadre = descuadreDeCfdi(xml, xmlCrudo);
  const motivoRevision = [
    ...(discrepancias.length > 0 ? [`el XML no coincide con lo leído del PDF: ${discrepancias.join('; ')}`] : []),
    ...(descuadre ? [descuadre] : []),
  ].join('. ').slice(0, 300);

  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .update({
      ...campos, fuente_datos: 'xml',
      // Si el PDF y el XML no cuadran, la revisión NO se apaga — se FUERZA, con el motivo exacto, para que un
      // humano compare ambas lecturas antes de tratar esta fila como una factura normal.
      requiere_revision: motivoRevision !== '',
      revision_motivo: motivoRevision || null,
      estado_sat: estadoSat,
      // El PDF llegó antes y por su cuenta: que el XML diga lo mismo no prueba que ese PDF sea el suyo.
      ...(filaPrevia?.pdf_ruta ? { pdf_sin_comprobar: true } : {}),
    })
    .eq('tenant_id', tenantId)
    .eq('cfdi_uuid', uuid.toLowerCase())
    .eq('estado', 'pendiente')
    .is('xml_crudo', null)
    .select('id'), 'buzon.completar_con_xml');
  // Sin la 0530 ninguna fila se leyó de un PDF: no hay nada que completar (el XML duplicado es solo un duplicado).
  if (faltaMigracion(error)) return 'sin_cambio';
  if (error) throw new Error(`completarFacturaConXml: ${error.message}`);
  if ((data ?? []).length > 0) return 'completada';

  const yaEstaba = await cotejarXmlRepetido(tenantId, uuid, xml, xmlCrudo, campos, estadoSat);
  if (yaEstaba) return 'sin_cambio';

  // La fila no era PENDIENTE-sin-XML (ya decidida, o ya tenía XML de otra vía): el CFDI real no se descarta.
  // `.is('xml_crudo_tardio', null)`: solo la PRIMERA llegada tardía se queda con la fecha — un reintento del
  // mismo correo (o el mismo CFDI llegando dos veces) no debe correr el reloj ni pisar lo ya guardado.
  const tardio = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .update({ xml_crudo_tardio: xmlCrudo, recibido_tardio_en: new Date().toISOString() })
    .eq('tenant_id', tenantId)
    .eq('cfdi_uuid', uuid.toLowerCase())
    .is('xml_crudo_tardio', null)
    .select('id'), 'buzon.completar_con_xml_tardio');
  // Entorno sin la 0845: no hay dónde guardarlo. Se dice (false/'sin_cambio'), no se inventa un guardado.
  if (faltaMigracion(tardio.error)) return 'sin_cambio';
  if (tardio.error) throw new Error(`completarFacturaConXml (tardío): ${tardio.error.message}`);
  return (tardio.data ?? []).length > 0 ? 'guardado_tardio' : 'sin_cambio';
}

type CamposXml = ReturnType<typeof camposDeXml>;

/**
 * Otro XML llegó con el folio de una factura que ya tenía datos. El primero en llegar no es por eso el bueno: se comparan, y si no dicen lo
 * mismo la factura queda marcada (`xml_conflicto`, 1059) y no se aprueba ni sale al ERP hasta que una persona elija. No se marca cuando el
 * SAT ya desmintió al que llega (no encuentra esa combinación de RFC, total y folio) y reconoce al guardado: si no, cualquiera que conozca
 * un folio podría detener una factura buena. Devuelve `true` si es exactamente un XML ya guardado: no hay nada que hacer.
 */
async function cotejarXmlRepetido(
  tenantId: string, uuid: string, xml: CfdiXmlData, xmlCrudo: string, nuevos: CamposXml, estadoSat: EstadoSat | null,
): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .select('id, total, sub_total, iva, emisor_rfc, receptor_rfc, fecha, estado_sat, xml_crudo, xml_crudo_tardio, xml_conflicto')
    .eq('tenant_id', tenantId)
    .eq('cfdi_uuid', uuid.toLowerCase())
    // orden-no-importa: tenant_id+cfdi_uuid es único: a lo más una fila
    .limit(1), 'buzon.xml_repetido');
  if (faltaMigracion(error)) return false;
  if (error) throw new Error(`cotejarXmlRepetido: ${error.message}`);
  const f = ((data ?? []) as unknown as Array<Record<string, unknown>>)[0];
  if (!f) return false;
  if (f.xml_crudo === xmlCrudo || f.xml_crudo_tardio === xmlCrudo) return true;

  const distinto: string[] = [];
  // Entre dos XML, el dato que solo trae uno también es una diferencia (un IVA ausente vale 0). Lo leído de un PDF o una foto no trae todo.
  const entreXml = typeof f.xml_crudo === 'string';
  const rfcAusente = (viejo: unknown, nuevo: string | null) => entreXml && Boolean(viejo) !== Boolean(nuevo);
  const monto = (rotulo: string, viejoCrudo: unknown, nuevoCrudo: number | null | undefined) => {
    const viejo = entreXml ? viejoCrudo ?? 0 : viejoCrudo;
    const nuevo = entreXml ? nuevoCrudo ?? 0 : nuevoCrudo;
    if (viejo === null || viejo === undefined || nuevo === null || nuevo === undefined) return;
    if (Math.abs(Number(viejo) - nuevo) > 0.01) distinto.push(`${rotulo} ${Number(viejo).toFixed(2)} y ${nuevo.toFixed(2)}`);
  };
  monto('total', f.total, xml.total);
  monto('subtotal', f.sub_total, nuevos.sub_total);
  monto('IVA', f.iva, nuevos.iva);
  if (difiereRfc(f.emisor_rfc as string | null, nuevos.emisor_rfc) || rfcAusente(f.emisor_rfc, nuevos.emisor_rfc)) distinto.push(`RFC emisor ${f.emisor_rfc ?? 'ausente'} y ${nuevos.emisor_rfc ?? 'ausente'}`);
  if (difiereRfc(f.receptor_rfc as string | null, nuevos.receptor_rfc) || rfcAusente(f.receptor_rfc, nuevos.receptor_rfc)) distinto.push(`RFC receptor ${f.receptor_rfc ?? 'ausente'} y ${nuevos.receptor_rfc ?? 'ausente'}`);
  if (f.fecha && nuevos.fecha && String(f.fecha).slice(0, 10) !== nuevos.fecha) distinto.push(`fecha ${String(f.fecha).slice(0, 10)} y ${nuevos.fecha}`);
  if (distinto.length === 0) return false;
  if (estadoSat === 'no_encontrado' && f.estado_sat === 'vigente') return false;

  const sat = estadoSat === 'vigente' ? ' El SAT reconoce el que llegó después.' : '';
  // El hueco del segundo XML puede tenerlo uno que el SAT desmiente: dos con el mismo folio y distinto total o emisor no pueden ser válidos
  // a la vez, así que el que el SAT reconoce ocupa su lugar. Es el que la persona podrá elegir.
  let guardar: Record<string, unknown> = {};
  if (estadoSat === 'vigente' && typeof f.xml_crudo_tardio === 'string') {
    const otro = leerCfdiSeguro(aBuffer(new TextEncoder().encode(f.xml_crudo_tardio)));
    if (otro.ok && (otro.cfdi.total !== xml.total || difiereRfc(otro.cfdi.rfcEmisor, xml.rfcEmisor) || difiereRfc(otro.cfdi.rfcReceptor, xml.rfcReceptor))) {
      guardar = { xml_crudo_tardio: xmlCrudo, recibido_tardio_en: new Date().toISOString() };
    }
  }
  const marca = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .update({ xml_conflicto: `Dos XML con el mismo folio fiscal: ${distinto.join('; ')}.${sat}`.slice(0, 300), ...guardar })
    .eq('tenant_id', tenantId)
    .eq('id', f.id as string)
    .select('id'), 'buzon.marcar_conflicto_xml');
  if (marca.error) throw new Error(`cotejarXmlRepetido (marcar): ${marca.error.message}`);
  logger.warn('buzon.xml_en_conflicto', { tenantId, facturaId: f.id as string, estadoSat });
  return false;
}

/**
 * Una persona decide entre los dos XML. `conservar`: la factura se queda como está. `usar_nuevo`: el XML que llegó después sustituye los datos
 * y la factura vuelve a pendiente para aprobarse con las cifras buenas; el anterior queda guardado como el segundo (evidencia, CFF 30).
 * Una factura que ya está en un lote para el contador no cambia de cifras: primero se cancela el lote.
 */
export async function resolverConflictoXml(
  tenantId: string, facturaId: string, eleccion: 'conservar' | 'usar_nuevo', rfcFlota: string | null, actorId: string,
): Promise<{ error?: string }> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .select('id, cfdi_uuid, xml_crudo, xml_crudo_tardio, xml_conflicto, entrega_id, pdf_ruta')
    .eq('tenant_id', tenantId)
    .eq('id', facturaId)
    .maybeSingle(), 'buzon.conflicto_leer');
  if (error) {
    logger.error('buzon.conflicto_leer_fallo', { tenantId, facturaId, err: error.message });
    return { error: 'No se pudo leer la factura. Inténtalo de nuevo.' };
  }
  const f = data as { cfdi_uuid: string; xml_crudo: string | null; xml_crudo_tardio: string | null; xml_conflicto: string | null; entrega_id: string | null; pdf_ruta?: string | null } | null;
  if (!f?.xml_conflicto) return { error: 'Esa factura ya no tiene XML por decidir. Recarga la página.' };

  let cambio: Record<string, unknown> = { xml_conflicto: null };
  if (eleccion === 'usar_nuevo') {
    if (f.entrega_id) return { error: 'La factura ya está en un envío al contador. Cancela ese envío o corrígela directamente con él.' };
    const leido = f.xml_crudo_tardio ? leerCfdiSeguro(aBuffer(new TextEncoder().encode(f.xml_crudo_tardio))) : null;
    if (!leido?.ok || leido.cfdi.uuid?.toLowerCase() !== f.cfdi_uuid || !importeGuardable(leido.cfdi.total)) {
      return { error: 'No se guardó un segundo XML que se pueda usar. Pide el XML al proveedor y rechaza esta factura si no es la buena.' };
    }
    const descuadre = descuadreDeCfdi(leido.cfdi, leido.texto);
    cambio = {
      ...camposDeXml(leido.cfdi, leido.texto, rfcFlota), fuente_datos: 'xml', ocr_confianza: null, estado_sat: null,
      estado: 'pendiente', decidido_por: null, decidido_en: null, exportada_en: null,
      requiere_revision: descuadre !== null, revision_motivo: descuadre ? descuadre.slice(0, 300) : null, xml_conflicto: null,
      xml_crudo_tardio: f.xml_crudo, recibido_tardio_en: f.xml_crudo ? new Date().toISOString() : null,
      // El PDF que tenía se cotejó contra el XML que se deja.
      ...(f.pdf_ruta ? { pdf_sin_comprobar: true } : {}),
    };
  }
  let q = supabaseAdmin().from('factura_proveedor').update(cambio)
    .eq('tenant_id', tenantId).eq('id', facturaId).eq('xml_conflicto', f.xml_conflicto);
  if (eleccion === 'usar_nuevo') q = q.is('entrega_id', null);
  const r = await acotada(q.select('id'), 'buzon.conflicto_resolver');
  if (r.error) {
    logger.error('buzon.conflicto_resolver_fallo', { tenantId, facturaId, err: r.error.message });
    return { error: 'No se pudo guardar la decisión. Inténtalo de nuevo.' };
  }
  if ((r.data ?? []).length === 0) return { error: 'La factura cambió mientras decidías. Recarga la página.' };
  await anotarBitacora({
    tenantId, actor: { id: actorId }, accion: eleccion === 'conservar' ? 'xml_conservado' : 'xml_reemplazado', entidad: 'factura_proveedor', entidadId: facturaId,
  }, { evento: 'buzon.bitacora_fallo' });
  return {};
}

export type ResultadoFacturaPdf = { ok: true; facturaId: string; receptorEsFlota: boolean | null } | { ok: false; motivo: 'duplicada' | 'error' };

/** Guarda la factura leída de un PDF: la cifra es LECTURA (ocr_confianza), nunca dato duro, y el IVA no se
 *  guarda (el desglose exige el XML). Marca revisión cuando la confianza no alcanza. */
export async function guardarFacturaDePdf(
  tenantId: string, d: DatosPdfFactura, rfcFlota: string | null,
  opciones: { requiereRevision: boolean; pdf?: { ruta: string; sha256: string; nombre: string } },
): Promise<ResultadoFacturaPdf> {
  const receptorEsFlota = compararReceptor(d.rfcReceptor, rfcFlota);
  const notas = d.notas.length > 0 ? `: ${d.notas.join('; ')}` : '';
  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .insert({
      tenant_id: tenantId, cfdi_uuid: d.uuid.toLowerCase(), emisor_rfc: d.rfcEmisor, emisor_nombre: null,
      receptor_rfc: d.rfcReceptor, receptor_es_flota: receptorEsFlota,
      fecha: fechaDeCfdi(d.fecha), sub_total: importeGuardable(d.subTotal) ? d.subTotal : null, iva: null, total: d.total,
      descripcion: null, conceptos: 1, xml_crudo: null, origen: 'correo',
      ocr_confianza: Math.round(d.confianza * 100) / 100,
      fuente_datos: d.fuente,
      requiere_revision: opciones.requiereRevision,
      revision_motivo: opciones.requiereRevision
        ? `lectura de PDF con confianza ${Math.round(d.confianza * 100) / 100} (umbral 0.8)${notas}`.slice(0, 300)
        : null,
      ...(opciones.pdf ? { pdf_ruta: opciones.pdf.ruta, pdf_sha256: opciones.pdf.sha256, pdf_nombre: nombreVisible(opciones.pdf.nombre) } : {}),
    })
    .select('id')
    .single(), 'buzon.guardar_factura_pdf');
  if (error) {
    if (error.code === '23505') return { ok: false, motivo: 'duplicada' };
    if (faltaMigracion(error)) throw new BuzonSinMigrar('factura_proveedor sin las columnas de lectura de PDF');
    logger.error('buzon.guardar_factura_pdf_fallo', { tenantId, err: error.message });
    return { ok: false, motivo: 'error' };
  }
  return { ok: true, facturaId: (data as { id: string }).id, receptorEsFlota };
}

// ── Para la pantalla de estado ──────────────────────────────────────────────

const COLUMNAS_RECEPCION = 'id, nombre, zip_origen, tipo, bytes, sha256, estado, motivo, cfdi_uuid, factura_id, confianza, storage_ruta, recibido_en, decidido_por, decidido_en';

function aRecepcion(f: Record<string, unknown>): Recepcion {
  return {
    id: f.id as string, nombre: f.nombre as string, zipOrigen: (f.zip_origen as string) ?? null,
    tipo: f.tipo as TipoRecepcion, bytes: Number(f.bytes), sha256: f.sha256 as string,
    estado: f.estado as EstadoRecepcion, motivo: (f.motivo as string) ?? null, cfdiUuid: (f.cfdi_uuid as string) ?? null,
    facturaId: (f.factura_id as string) ?? null,
    confianza: f.confianza === null || f.confianza === undefined ? null : Number(f.confianza),
    storageRuta: (f.storage_ruta as string) ?? null, recibidoEn: f.recibido_en as string,
    decididoPor: (f.decidido_por as string) ?? null, decididoEn: (f.decidido_en as string) ?? null,
  };
}

/** Los últimos archivos recibidos (más nuevo primero). LANZA si no puede leer: un tablero ciego no es «nada llegó». */
export async function listarRecepciones(tenantId: string, limite = 50): Promise<Recepcion[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('buzon_recepcion')
    .select(COLUMNAS_RECEPCION)
    .eq('tenant_id', tenantId)
    .order('recibido_en', { ascending: false })
    .order('id', { ascending: false })
    .limit(limite), 'buzon.listar_recepciones');
  if (error) throw new Error(`listarRecepciones: ${error.message}`);
  return (data ?? []).map(aRecepcion);
}

export interface ConteoBuzon {
  porEstado: Record<EstadoRecepcion, number>;
  total: number;
  ultimaRecepcionEn: string | null;
  /** Facturas leídas de PDF/foto que esperan que una persona las cotejen. */
  facturasPorRevisar: number;
}

/**
 * Cuenta TODO lo recibido en los últimos `dias`, con conteos EXACTOS en SQL (no un `.limit()` recortado).
 *
 * RONDA 16 (carga de 250 camiones): antes `traerTodo` paginaba por offset TODAS las
 * recepciones de la ventana (con un correo de facturas por viaje, decenas de miles) para
 * hacer un `for` que sumaba por estado. Ahora son conteos `head: true` (no viaja ninguna fila):
 * uno por estado y el total, en paralelo, más UNA fila para la fecha de la última recepción.
 */
export async function conteoBuzon(tenantId: string, ahora: Date, dias = 30): Promise<ConteoBuzon> {
  const desde = new Date(ahora.getTime() - dias * 86_400_000).toISOString();
  const contar = async (estado?: EstadoRecepcion): Promise<number> => {
    let q = supabaseAdmin()
      .from('buzon_recepcion')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .gte('recibido_en', desde);
    if (estado) q = q.eq('estado', estado);
    const { count, error } = await acotada(q, 'buzon.conteo');
    if (error || typeof count !== 'number') throw new Error(`conteoBuzon: ${error?.message ?? 'sin conteo'}`);
    return count;
  };
  const estados: EstadoRecepcion[] = ['procesada', 'duplicada', 'revision', 'descartada', 'ignorada', 'rechazada', 'error'];
  const [total, porCada, ultima, porRevisar] = await Promise.all([
    contar(),
    Promise.all(estados.map((e) => contar(e))),
    acotada(supabaseAdmin()
      .from('buzon_recepcion')
      .select('recibido_en')
      .eq('tenant_id', tenantId)
      .gte('recibido_en', desde)
      .order('recibido_en', { ascending: false })
      .order('id', { ascending: false })
      .limit(1), 'buzon.conteo_ultima'),
    acotada(supabaseAdmin()
      .from('factura_proveedor')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', tenantId)
      .eq('estado', 'pendiente')
      .eq('requiere_revision', true), 'buzon.facturas_por_revisar'),
  ]);
  if (ultima.error) throw new Error(`conteoBuzon: ${ultima.error.message}`);
  if (porRevisar.error || typeof porRevisar.count !== 'number') throw new Error(`conteoBuzon: ${porRevisar.error?.message ?? 'sin conteo'}`);
  const porEstado = Object.fromEntries(estados.map((e, i) => [e, porCada[i]])) as Record<EstadoRecepcion, number>;
  const ult = (ultima.data ?? [])[0] as { recibido_en: string } | undefined;
  return { porEstado, total, ultimaRecepcionEn: ult?.recibido_en ?? null, facturasPorRevisar: porRevisar.count };
}

/** Una persona descarta un archivo en revisión (no era una factura). Borra el PDF guardado. */
export async function descartarRecepcion(tenantId: string, id: string, por: string): Promise<{ error?: string }> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('buzon_recepcion')
    .update({ estado: 'descartada', decidido_por: por, decidido_en: new Date().toISOString() })
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .eq('estado', 'revision')
    .is('factura_id', null)
    .select('id, storage_ruta'), 'buzon.descartar');
  if (error) {
    logger.error('buzon.descartar_fallo', { tenantId, id, err: error.message });
    return { error: 'No se pudo descartar el archivo. Inténtalo de nuevo.' };
  }
  const fila = (data ?? [])[0] as { storage_ruta: string | null } | undefined;
  if (!fila) return { error: 'Ese archivo ya no está esperando revisión.' };
  if (fila.storage_ruta) {
    // La ruta depende del CONTENIDO: si el mismo PDF ya cuelga de una factura (reentró por otro correo), el objeto es SUYO
    // (evidencia fiscal, CFF 30) y no se borra. Si la lectura de «¿en uso?» falla, tampoco: mejor un PDF de más que uno de menos.
    let borrado = false;
    const enUso = await rutaPdfEnUso(tenantId, fila.storage_ruta, id).catch((e) => {
      logger.warn('buzon.pdf_en_uso_ilegible', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return null; // se ignora: ni se borra ni se suelta la ruta
    });
    if (enUso === false) {
      // Best-effort: un PDF que se descartó y no se pudo borrar ahora lo barre la retención.
      borrado = await borrarPdf(fila.storage_ruta).then(() => true, (e) => {
        logger.warn('buzon.pdf_descartado_no_borrado', { tenantId, err: e instanceof Error ? e.message : String(e) });
        return false;
      });
    }
    // La recepción descartada deja de apuntar al archivo (borrado, o ajeno): así ninguna purga posterior lo confunde con suyo.
    // Si el borrado falló, la ruta se conserva para que la retención lo reintente (la purga ya respeta las facturas).
    if (borrado || enUso === true) {
      const { error: errRuta } = await acotada(supabaseAdmin()
        .from('buzon_recepcion').update({ storage_ruta: null }).eq('tenant_id', tenantId).eq('id', id), 'buzon.descartar_ruta');
      if (errRuta) logger.warn('buzon.descartar_ruta_fallo', { tenantId, id, err: errRuta.message });
    }
  }
  return {};
}

/**
 * Una persona, con el PDF a la vista, lo cuelga de la factura cuyo folio cita. Es la salida de lo que la ingesta no quiso adjuntar sola.
 * Si la factura ya tenía otro PDF, pide confirmación antes de sustituirlo (el anterior sigue en su recepción).
 */
export async function adjuntarRecepcionAFactura(
  tenantId: string, id: string, por: string, actorId: string, reemplazar: boolean,
): Promise<{ error?: string; requiereConfirmacion?: boolean }> {
  const leida = await acotada(supabaseAdmin().from('buzon_recepcion')
    .select('id, nombre, sha256, storage_ruta, cfdi_uuid')
    .eq('tenant_id', tenantId).eq('id', id).eq('estado', 'revision').is('factura_id', null).maybeSingle(), 'buzon.adjuntar_leer');
  if (leida.error) {
    logger.error('buzon.adjuntar_leer_fallo', { tenantId, id, err: leida.error.message });
    return { error: 'No se pudo leer el archivo. Inténtalo de nuevo.' };
  }
  const r = leida.data as { nombre: string; sha256: string; storage_ruta: string | null; cfdi_uuid: string | null } | null;
  if (!r?.storage_ruta || !r.cfdi_uuid) return { error: 'Ese archivo ya no está esperando revisión o no cita una factura.' };
  const f = await facturaPorUuid(tenantId, r.cfdi_uuid).catch(() => undefined);
  if (f === undefined) return { error: 'No se pudo leer la factura. Inténtalo de nuevo.' };
  if (f === null) return { error: 'No hay una factura con ese folio fiscal en la bandeja.' };
  if (f.enEntrega) return { error: 'La factura ya está en un envío al contador: su PDF no se puede cambiar.' };
  if (f.tienePdf && !reemplazar) return { error: 'La factura ya tiene otro PDF. Confirma si quieres sustituirlo por este.', requiereConfirmacion: true };
  let q = supabaseAdmin().from('factura_proveedor')
    .update({ pdf_ruta: r.storage_ruta, pdf_sha256: r.sha256, pdf_nombre: nombreVisible(r.nombre), pdf_sin_comprobar: false })
    .eq('tenant_id', tenantId).eq('id', f.id).is('entrega_id', null);
  if (!reemplazar) q = q.is('pdf_ruta', null);
  const u = await acotada(q.select('id'), 'buzon.adjuntar_a_mano');
  if (u.error || (u.data ?? []).length === 0) {
    if (u.error) logger.error('buzon.adjuntar_a_mano_fallo', { tenantId, id, err: u.error.message });
    return { error: 'No se pudo adjuntar el PDF. Recarga la página e inténtalo de nuevo.' };
  }
  const c = await acotada(supabaseAdmin().from('buzon_recepcion')
    .update({ estado: 'procesada', factura_id: f.id, decidido_por: por, decidido_en: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('id', id), 'buzon.adjuntar_cerrar');
  if (c.error) logger.warn('buzon.adjuntar_cerrar_fallo', { tenantId, id, err: c.error.message });
  await anotarBitacora({
    tenantId, actor: { id: actorId }, accion: f.tienePdf ? 'pdf_sustituido' : 'pdf_adjuntado', entidad: 'factura_proveedor', entidadId: f.id,
  }, { evento: 'buzon.bitacora_fallo' });
  return {};
}

/** Una persona abrió el PDF y dice que es el de esa factura: deja de salir como «sin comprobar». */
export async function comprobarPdfDeFactura(tenantId: string, facturaId: string, actorId: string): Promise<{ error?: string }> {
  const { data, error } = await acotada(supabaseAdmin().from('factura_proveedor')
    .update({ pdf_sin_comprobar: false })
    .eq('tenant_id', tenantId).eq('id', facturaId).eq('pdf_sin_comprobar', true).is('entrega_id', null).select('id'), 'buzon.comprobar_pdf');
  if (error) {
    logger.error('buzon.comprobar_pdf_fallo', { tenantId, facturaId, err: error.message });
    return { error: 'No se pudo guardar. Inténtalo de nuevo.' };
  }
  if ((data ?? []).length === 0) return { error: 'Ese PDF ya no espera revisión. Recarga la página.' };
  await anotarBitacora({ tenantId, actor: { id: actorId }, accion: 'pdf_comprobado', entidad: 'factura_proveedor', entidadId: facturaId }, { evento: 'buzon.bitacora_fallo' });
  return {};
}

/** ¿Alguna factura —o otra recepción ligada a una— cuelga de esta ruta de PDF? LANZA si la base falla. */
async function rutaPdfEnUso(tenantId: string, ruta: string, exceptoRecepcionId: string): Promise<boolean> {
  const f = await acotada(supabaseAdmin().from('factura_proveedor').select('id').eq('tenant_id', tenantId).eq('pdf_ruta', ruta).order('id').limit(1), 'buzon.ruta_en_factura');
  if (f.error) { if (faltaMigracion(f.error)) return false; throw new Error(`rutaPdfEnUso: ${f.error.message}`); }
  if ((f.data ?? []).length > 0) return true;
  const r = await acotada(supabaseAdmin().from('buzon_recepcion').select('id').eq('tenant_id', tenantId).eq('storage_ruta', ruta)
    .not('factura_id', 'is', null).neq('id', exceptoRecepcionId).order('id').limit(1), 'buzon.ruta_en_recepcion');
  if (r.error) { if (faltaMigracion(r.error)) return false; throw new Error(`rutaPdfEnUso: ${r.error.message}`); }
  return (r.data ?? []).length > 0;
}

/** La URL firmada (5 min) del PDF de una recepción, anclada por tenant. */
export async function urlPdfDeRecepcion(tenantId: string, id: string): Promise<string | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('buzon_recepcion')
    .select('storage_ruta')
    .eq('tenant_id', tenantId)
    .eq('id', id)
    .maybeSingle(), 'buzon.url_pdf');
  if (error) throw new Error(`urlPdfDeRecepcion: ${error.message}`);
  const ruta = (data as { storage_ruta: string | null } | null)?.storage_ruta;
  return ruta ? firmarPdf(ruta) : null;
}

/** La retención de la bitácora de archivos que no cuelgan de una factura (365 días; los PDF se encolan para
 *  borrarse de Storage). `null` = la base aún no trae la 0530 (42883): se dice, no se inventa un 0. */
export async function purgarRecepcionesVencidas(ahora: Date): Promise<number | null> {
  const r = await acotada(supabaseAdmin().rpc('purgar_buzon_recepcion', { p_ahora: ahora.toISOString(), p_dias: 365 }), 'buzon.purgar');
  if (r.error) {
    if (r.error.code === '42883' || r.error.code === 'PGRST202') return null;
    throw new Error(`purgarRecepcionesVencidas: ${r.error.message}`);
  }
  return typeof r.data === 'number' ? r.data : Number(r.data) || 0;
}

/** La URL firmada (5 min) del PDF de una FACTURA de la bandeja, anclada por tenant. `null` si no tiene PDF. */
export async function urlPdfDeFactura(tenantId: string, facturaId: string): Promise<string | null> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .select('pdf_ruta')
    .eq('tenant_id', tenantId)
    .eq('id', facturaId)
    .maybeSingle(), 'buzon.url_pdf_factura');
  if (error) throw new Error(`urlPdfDeFactura: ${error.message}`);
  const ruta = (data as { pdf_ruta: string | null } | null)?.pdf_ruta;
  return ruta ? firmarPdf(ruta) : null;
}
