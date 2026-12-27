import { randomUUID } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from './presupuesto';
import { traerTodo, conteo, IDS_POR_TANDA } from './pg';
import type { CfdiXmlData } from './intake/cfdi_xml';
import { consultarCFDI, type EstadoSat } from './intake/sat';
import { esUuidValido } from './intake/cfdi';
import {
  declaraIva, descuadreDeCfdi, fechaDeCfdi, importeGuardable, leerDescripcionPrimerConcepto, leerEmisorNombre,
} from './intake/cfdi_detalle';
import { anotarBitacora } from './bitacora_escritura';
import { createLlmBudget } from '@/lib/llm/budget';
import type { Gasto } from '@/types/likida';

// ═══════════════════════════════════════════════════════════════════════════
// FACTURAS DE PROVEEDOR (0091 + 0108, F6 del plan) — el ciclo que Transportes
// El cliente de demo captura a mano en su ERP: llega la factura del taller o la
// refaccionaria (XML por correo/panel, o FOTO), un humano la aprueba o
// rechaza, y lo aprobado sale en un layout importable a SAP B1/CONTPAQi.
//
// Las DOS vías de entrada no pesan lo mismo, y la diferencia se guarda:
//   · XML (parseCfdiXml) — dato duro del CFDI. `ocr_confianza` queda NULL.
//   · FOTO (extraerComprobante) — cifra LEÍDA por visión. `ocr_confianza`
//     marca la fila para que la cola la priorice a revisión: una cifra de
//     OCR jamás se enseña como si fuera dato duro.
// El escalón 3 (escritura directa al Service Layer de SAP B1) NO vive aquí:
// espera credenciales de un cliente y está documentado en
// la documentación interna — ninguna función lo afirma.
// ═══════════════════════════════════════════════════════════════════════════

export { leerDescripcionPrimerConcepto, leerEmisorNombre };

export interface FacturaProveedor {
  id: string;
  cfdiUuid: string;
  emisorRfc: string | null;
  emisorNombre: string | null;
  receptorRfc: string | null;
  /** ¿El receptor era el RFC de la flota AL INGERIR? null = la flota no
   *  tenía RFC capturado ese día y no se pudo validar — se dice, no se asume. */
  receptorEsFlota: boolean | null;
  fecha: string | null;
  subTotal: number | null;
  iva: number | null;
  total: number;
  descripcion: string | null;
  conceptos: number;
  estado: 'pendiente' | 'aprobada' | 'rechazada';
  decididoPor: string | null;
  decididoEn: string | null;
  creadoEn: string;
  /** null = fila anterior a la 0108: el origen no se rastreaba y no se adivina. */
  origen: 'correo' | 'subida' | null;
  /** Confianza 0-1 de la extracción por visión. null = entró por XML (dato duro). */
  ocrConfianza: number | null;
  /** ConsultaCFDIService al ingerir. null = no se consultó (filas pre-0108);
   *  'pendiente' = SE INTENTÓ y el SAT no contestó — son cosas distintas. */
  estadoSat: EstadoSat | null;
  /** Primera vez que salió en un export CSV. Marca anti-doble-import. */
  exportadaEn: string | null;
  /** 0530: la lectura (PDF/foto) de baja confianza que una persona debe cotejar. */
  requiereRevision: boolean;
  revisionMotivo: string | null;
  /** 1059: llegó otro XML con el mismo folio fiscal y cifras o RFC distintos. Mientras no se decida, no se aprueba ni sale al ERP. */
  xmlConflicto: string | null;
  /** 0530: xml = dato duro; pdf_texto / pdf_vision / foto = lectura. null = fila anterior, no rastreada. */
  fuenteDatos: 'xml' | 'pdf_texto' | 'pdf_vision' | 'foto' | null;
  /** 0530: hay un PDF emparejado en el bucket del buzón. */
  tienePdf: boolean;
  /** 1059: ese PDF no llegó con su XML; solo cita los mismos datos y nadie lo ha revisado. */
  pdfSinComprobar?: boolean;
  /** 0531: lote de entrega al contador que la reservó, y cuándo salió. */
  entregaId: string | null;
  entregadaEn: string | null;
}

export type ResultadoIngesta =
  | { ok: true; facturaId: string; receptorEsFlota: boolean | null }
  | { ok: false; motivo: 'duplicada' | 'error' | 'no_es_compra' | 'moneda_no_mxn' };

/** A37-S55-09: el IVA trasladado de la factura. `ivaTraslado` vale 0 tanto
 *  cuando el CFDI declara IVA a tasa 0 % (un `Traslado` 002 con `Importe`)
 *  como cuando no trae IVA (exento, no desglosado): se distinguen mirando el
 *  XML. 0 solo si el CFDI lo DECLARA; si no, null (= dato no traído). */
export function ivaDeFactura(ivaTraslado: number | undefined, xmlCrudo: string): number | null {
  if (typeof ivaTraslado === 'number' && ivaTraslado > 0) return ivaTraslado;
  return declaraIva(xmlCrudo) ? 0 : null;
}

/** ¿El receptor del CFDI es el RFC de la flota? `null` cuando falta
 *  cualquiera de los dos: un `false` afirmaría "no es tuya" sin haber
 *  podido comparar. */
export function compararReceptor(rfcReceptor: string | null | undefined, rfcFlota: string | null): boolean | null {
  if (!rfcFlota || !rfcReceptor) return null;
  return rfcReceptor.trim().toUpperCase() === rfcFlota.trim().toUpperCase();
}

/** Lo MÍNIMO que un CFDI necesita para entrar a la bandeja: folio fiscal
 *  (la llave del dedup) y total (la cifra que se aprueba). El folio tiene que
 *  tener FORMA de UUID: con cualquier texto como llave, la misma factura
 *  entraría varias veces. PURA para que la prueba fije el contrato sin tocar la base. */
export function cfdiIngresable(xml: Pick<CfdiXmlData, 'uuid' | 'total'>): boolean {
  return esUuidValido(xml.uuid?.trim()) && importeGuardable(xml.total) && xml.total > 0;
}

/** Las columnas de `factura_proveedor` que salen de un XML. Las comparten la entrada nueva, la que completa a un PDF y el reemplazo tras un conflicto. */
export function camposDeXml(xml: CfdiXmlData, xmlCrudo: string, rfcFlota: string | null) {
  return {
    emisor_rfc: xml.rfcEmisor ?? null,
    emisor_nombre: leerEmisorNombre(xmlCrudo),
    receptor_rfc: xml.rfcReceptor ?? null,
    receptor_es_flota: compararReceptor(xml.rfcReceptor, rfcFlota),
    fecha: fechaDeCfdi(xml.fecha),
    // Un importe negativo o fuera de rango no se guarda como cifra: queda vacío y el descuadre manda a revisión.
    sub_total: importeGuardable(xml.subTotal) ? xml.subTotal : null,
    iva: importeGuardable(xml.ivaTraslado ?? 0) ? ivaDeFactura(xml.ivaTraslado, xmlCrudo) : null,
    total: xml.total,
    descripcion: leerDescripcionPrimerConcepto(xmlCrudo),
    conceptos: Math.max(1, xml.conceptos.length),
    xml_crudo: xmlCrudo,
  };
}

/**
 * El estatus del CFDI ante el SAT, para guardarse AL INGERIR. `consultarCFDI`
 * jamás lanza (timeout corto → 'pendiente'), así que esto no puede tumbar ni
 * al webhook del buzón ni a la subida por pantalla. `null` = sin UUID no hay
 * qué consultar — distinto de 'pendiente', que afirma que se intentó.
 */
export async function estadoSatDeCfdi(xml: CfdiXmlData): Promise<EstadoSat | null> {
  if (!xml.uuid) return null;
  const r = await consultarCFDI({ re: xml.rfcEmisor, rr: xml.rfcReceptor, tt: xml.total, id: xml.uuid });
  return r.estado;
}

/**
 * Aterriza un CFDI de proveedor en la bandeja. El dedup vive en la BASE
 * (unique tenant+uuid): la misma factura subida dos veces se dice
 * `duplicada`, nunca dos filas.
 *
 * `rfcFlota` viene del caller (la página ya lo resolvió); null = la flota no
 * tiene RFC capturado y la bandera queda null — un `false` afirmaría que el
 * receptor NO es la flota sin haber podido comparar.
 */
export async function guardarFacturaProveedor(
  tenantId: string,
  xml: CfdiXmlData,
  xmlCrudo: string,
  rfcFlota: string | null,
  /** De dónde vino el XML: 'correo' (buzón) o 'subida' (panel). El caller lo
   *  sabe con certeza; adivinarlo aquí sería inventar un dato. */
  origen: 'correo' | 'subida',
  /** Estatus SAT ya consultado por el caller (`estadoSatDeCfdi`). Va como
   *  parámetro y no como llamada interna para que este escritor siga siendo
   *  solo eso — un escritor — y el caller decida cuándo pagar la consulta. */
  estadoSat: EstadoSat | null = null,
): Promise<ResultadoIngesta> {
  if (!cfdiIngresable(xml)) return { ok: false, motivo: 'error' };
  // A37-S15-01 / A37-S55-01: la bandeja solo recibe FACTURAS DE COMPRA (Ingreso).
  // Una nota de crédito (E) resta, un REP (P) y un traslado (T) no son compras
  // y una nómina (N) no es de un proveedor: entraban como cuenta por pagar
  // POSITIVA y salían así en el CSV de SAP/CONTPAQi. No se guarda `tipo` (no
  // hay columna) ni se adivina un signo: se rechaza con motivo propio.
  if (xml.tipoComprobante !== undefined && xml.tipoComprobante !== 'I') {
    return { ok: false, motivo: 'no_es_compra' };
  }
  // A37-S55-02: la tabla no guarda moneda ni tipo de cambio, y el export no tiene columna de moneda:
  // un CFDI en USD con Total 1,200.00 salía como 1,200 pesos en el CSV a SAP/CONTPAQi. Sin dónde
  // guardarla (cambiar la base queda fuera de este arreglo) se RECHAZA con motivo propio en vez de
  // convertir con un tipo de cambio que nadie confirmó. Sin `Moneda` legible se conserva el camino anterior.
  if (xml.moneda !== undefined && xml.moneda !== 'MXN') {
    return { ok: false, motivo: 'moneda_no_mxn' };
  }

  const campos = camposDeXml(xml, xmlCrudo, rfcFlota);
  const receptorEsFlota = campos.receptor_es_flota;
  const descuadre = descuadreDeCfdi(xml, xmlCrudo);

  const fila = {
    tenant_id: tenantId,
    cfdi_uuid: (xml.uuid as string).trim().toLowerCase(),
    ...campos,
    origen,
    estado_sat: estadoSat,
  };
  const insertar = (f: Record<string, unknown>) => acotada(supabaseAdmin().from('factura_proveedor').insert(f).select('id').single(), 'proveedores.guardar');
  // El XML es el dato duro del CFDI (0530): se rotula `fuente_datos: 'xml'`, no se deja al «NULL = no rastreado» de
  // las filas viejas. Sobre una base SIN migrar (42703, la columna no existe) se guarda sin el rótulo: el buzón
  // sigue recibiendo facturas como antes en vez de rechazar cada correo.
  let { data, error } = await insertar({
    ...fila, fuente_datos: 'xml',
    ...(descuadre ? { requiere_revision: true, revision_motivo: descuadre.slice(0, 300) } : {}),
  });
  if (error?.code === '42703') ({ data, error } = await insertar(fila));

  if (error) {
    if (error.code === '23505') return { ok: false, motivo: 'duplicada' };
    logger.error('proveedores.guardar_fallo', { tenantId, err: error.message });
    return { ok: false, motivo: 'error' };
  }
  return { ok: true, facturaId: (data as { id: string }).id, receptorEsFlota };
}

// ── La vía de FOTO (0108) ──────────────────────────────────────────────────

export type MotivoFotoInvalida = 'ilegible' | 'sin_uuid' | 'sin_total';

export type ResultadoIngestaFoto =
  | { ok: true; facturaId: string; receptorEsFlota: boolean | null; ocrConfianza: number }
  | { ok: false; motivo: MotivoFotoInvalida | 'duplicada' | 'error' };

/**
 * ¿Lo que la visión leyó alcanza para entrar a la bandeja? PURA y separada
 * del escritor para que la prueba fije las tres puertas:
 *
 *   · `ilegible` — el modelo mismo dijo que no pudo leer el papel.
 *   · `sin_uuid` — sin folio fiscal no hay llave de dedup NI factura que
 *     importar al ERP. La representación impresa de un CFDI SIEMPRE trae el
 *     QR con el UUID, así que exigirlo no recorta el caso real: recorta las
 *     fotos donde el QR salió movido — y ahí lo honesto es pedir otra foto
 *     o el XML, no inventar una llave.
 *   · `sin_total` — una factura de $0 leída por OCR no es una cifra, es la
 *     ausencia de una.
 */
export function validarFotoParaIngreso(
  g: Pick<Gasto, 'cfdiUuid' | 'monto'>,
  legible: boolean,
): { ok: true } | { ok: false; motivo: MotivoFotoInvalida } {
  if (!legible) return { ok: false, motivo: 'ilegible' };
  if (!esUuidValido(g.cfdiUuid?.trim())) return { ok: false, motivo: 'sin_uuid' };
  if (!(g.monto > 0) || !importeGuardable(g.monto)) return { ok: false, motivo: 'sin_total' };
  return { ok: true };
}

/**
 * Aterriza una factura de proveedor desde su FOTO. Mismo dedup de base que la
 * vía XML (unique tenant+uuid: una foto de la factura cuyo XML ya entró por
 * el buzón rebota como `duplicada`, no como segunda fila).
 *
 * Lo que se guarda es SOLO lo leído — sub_total si la visión lo leyó, `iva`
 * NUNCA (el desglose de impuestos exige el XML; un IVA "leído" de un ticket
 * alimentaría el acreditamiento con una adivinanza) — y `ocr_confianza`
 * marca la fila entera como cifra-por-revisar.
 *
 * `extraerComprobante` entra por import dinámico a propósito: carga el
 * cliente de visión y el decodificador de códigos, que ni la bandeja ni las
 * pruebas de este módulo necesitan.
 */
export async function ingresarFacturaDesdeFoto(
  tenantId: string,
  imagenes: string | string[],
  rfcFlota: string | null,
): Promise<ResultadoIngestaFoto> {
  const { extraerComprobante } = await import('./intake/ocr');
  // ARQ-19C2-2: sin `signal`/`budget`, la visión caía al default del SDK
  // (10 min) y no gastaba contra el tope diario del tenant — mismo patrón
  // que `api/dashboard/ingesta/route.ts:80`.
  const r = await extraerComprobante(imagenes, AbortSignal.timeout(45_000), createLlmBudget(tenantId, randomUUID(), 'interactivo'));
  const puerta = validarFotoParaIngreso(r.gasto, r.legible);
  if (!puerta.ok) return puerta;

  const g = r.gasto;
  const receptorEsFlota = compararReceptor(g.rfcReceptor, rfcFlota);
  // 0 = "el modelo no declaró confianza". Es el piso, no un promedio: deja la
  // fila en lo más urgente de revisar — fallar cerrado, nunca inventar un 0.9.
  const ocrConfianza = typeof g.ocrConfianza === 'number' ? g.ocrConfianza : 0;
  const producto = g.ocrExtra && typeof g.ocrExtra.producto === 'string' ? g.ocrExtra.producto : null;

  const { data, error } = await acotada(supabaseAdmin()
    .from('factura_proveedor')
    .insert({
      tenant_id: tenantId,
      cfdi_uuid: (g.cfdiUuid as string).trim().toLowerCase(),
      emisor_rfc: g.rfcEmisor ?? null,
      emisor_nombre: null,
      receptor_rfc: g.rfcReceptor ?? null,
      receptor_es_flota: receptorEsFlota,
      fecha: fechaDeCfdi(g.fecha),
      sub_total: importeGuardable(g.subTotal) ? g.subTotal : null,
      iva: null,
      total: g.monto,
      descripcion: producto,
      conceptos: 1,
      xml_crudo: null,
      origen: 'subida',
      ocr_confianza: ocrConfianza,
      // `extraerComprobante` ya consultó al SAT con el UUID del QR; si el SAT
      // no contestó viene 'pendiente' — que es la verdad, no un hueco.
      estado_sat: g.estadoSat ?? null,
    })
    .select('id')
    .single(), 'proveedores.guardar_foto');

  if (error) {
    if (error.code === '23505') return { ok: false, motivo: 'duplicada' };
    logger.error('proveedores.guardar_foto_fallo', { tenantId, err: error.message });
    return { ok: false, motivo: 'error' };
  }
  return { ok: true, facturaId: (data as { id: string }).id, receptorEsFlota, ocrConfianza };
}

/** Las columnas que leen la bandeja y el export — UNA lista para que no se
 *  separen. */
export const COLUMNAS_FACTURA = 'id, cfdi_uuid, emisor_rfc, emisor_nombre, receptor_rfc, receptor_es_flota, fecha, sub_total, iva, total, descripcion, conceptos, estado, decidido_por, decidido_en, created_at, origen, ocr_confianza, estado_sat, exportada_en, requiere_revision, revision_motivo, fuente_datos, pdf_ruta, entrega_id, entregada_en, xml_conflicto, pdf_sin_comprobar';

/** La lista de ANTES de la 0530/0531: si la base aún no está migrada (42703 columna inexistente) se lee con
 *  ésta y las marcas nuevas salen en su valor neutro (aFactura las defaultea). */
export const COLUMNAS_FACTURA_ANTERIOR = 'id, cfdi_uuid, emisor_rfc, emisor_nombre, receptor_rfc, receptor_es_flota, fecha, sub_total, iva, total, descripcion, conceptos, estado, decidido_por, decidido_en, created_at, origen, ocr_confianza, estado_sat, exportada_en';

const columnaFaltante = (e: { code?: string } | null): boolean => e?.code === '42703' || e?.code === '42P01';

export function aFactura(f: Record<string, unknown>): FacturaProveedor {
  return {
    id: f.id as string,
    cfdiUuid: f.cfdi_uuid as string,
    emisorRfc: (f.emisor_rfc as string) ?? null,
    emisorNombre: (f.emisor_nombre as string) ?? null,
    receptorRfc: (f.receptor_rfc as string) ?? null,
    receptorEsFlota: typeof f.receptor_es_flota === 'boolean' ? f.receptor_es_flota : null,
    fecha: (f.fecha as string) ?? null,
    subTotal: f.sub_total === null ? null : Number(f.sub_total),
    iva: f.iva === null ? null : Number(f.iva),
    total: Number(f.total),
    descripcion: (f.descripcion as string) ?? null,
    conceptos: Number(f.conceptos ?? 1),
    estado: f.estado as FacturaProveedor['estado'],
    decididoPor: (f.decidido_por as string) ?? null,
    decididoEn: (f.decidido_en as string) ?? null,
    creadoEn: f.created_at as string,
    origen: (f.origen as FacturaProveedor['origen']) ?? null,
    ocrConfianza: f.ocr_confianza === null || f.ocr_confianza === undefined ? null : Number(f.ocr_confianza),
    estadoSat: (f.estado_sat as EstadoSat) ?? null,
    exportadaEn: (f.exportada_en as string) ?? null,
    requiereRevision: f.requiere_revision === true,
    revisionMotivo: (f.revision_motivo as string) ?? null,
    xmlConflicto: (f.xml_conflicto as string) ?? null,
    fuenteDatos: (f.fuente_datos as FacturaProveedor['fuenteDatos']) ?? null,
    tienePdf: typeof f.pdf_ruta === 'string' && f.pdf_ruta !== '',
    pdfSinComprobar: f.pdf_sin_comprobar === true,
    entregaId: (f.entrega_id as string) ?? null,
    entregadaEn: (f.entregada_en as string) ?? null,
  };
}

/** La bandeja, lo más nuevo arriba. `estado` opcional: el export solo quiere
 *  las aprobadas y filtrarlas en la BASE es más honesto que traer todo y
 *  recortar en memoria contra el tope de `limite`. */
export async function listarFacturasProveedor(
  tenantId: string,
  limite = 100,
  estado?: FacturaProveedor['estado'],
): Promise<FacturaProveedor[]> {
  const leer = (columnas: string) => {
    let consulta = supabaseAdmin()
      .from('factura_proveedor')
      .select(columnas)
      .eq('tenant_id', tenantId);
    if (estado) consulta = consulta.eq('estado', estado);
    return acotada(consulta.order('created_at', { ascending: false }).order('id', { ascending: false }).limit(limite), 'proveedores.listar');
  };
  let r = await leer(COLUMNAS_FACTURA);
  if (columnaFaltante(r.error)) r = await leer(COLUMNAS_FACTURA_ANTERIOR); // base sin migrar (0530/0531)
  if (r.error) throw new Error(`listarFacturasProveedor: ${r.error.message}`);
  return ((r.data ?? []) as unknown as Record<string, unknown>[]).map(aFactura);
}

/**
 * La bandeja de la pantalla: las `topeRecientes` más recientes MÁS todas las
 * pendientes (hasta `topePendientes`), sin duplicados y de la más nueva a la más
 * vieja. A37-S15-02: con solo las 100 más recientes, una pendiente antigua salía
 * del corte y NINGUNA pantalla permitía aprobarla o rechazarla (y los KPIs
 * subcontaban). LANZA si cualquiera de las dos lecturas falla.
 */
export async function listarBandejaProveedor(
  tenantId: string,
  topeRecientes = 100,
  topePendientes = 500,
): Promise<FacturaProveedor[]> {
  const [recientes, pendientes] = await Promise.all([
    listarFacturasProveedor(tenantId, topeRecientes),
    listarFacturasProveedor(tenantId, topePendientes, 'pendiente'),
  ]);
  const porId = new Map<string, FacturaProveedor>();
  for (const f of [...recientes, ...pendientes]) porId.set(f.id, f);
  return [...porId.values()].sort((a, b) => (a.creadoEn < b.creadoEn ? 1 : a.creadoEn > b.creadoEn ? -1 : (a.id < b.id ? 1 : -1)));
}

/**
 * La decisión del humano. El `.eq('estado', 'pendiente')` es el candado
 * anti-carrera: dos personas decidiendo la misma factura — el segundo clic
 * se entera, no pisa al primero.
 *
 * A37-S55-03: APROBAR comprueba en el servidor lo que la pantalla solo avisaba. El SAT se consulta SIEMPRE en
 * este momento: el estatus guardado es una foto del día en que llegó, y el emisor puede cancelar después. Un CFDI
 * `cancelado` no se aprueba nunca. Todo lo demás que no quedó comprobado (el SAT no contestó, no lo encuentra, el
 * receptor no es la flota, los importes no cuadran o la lectura pide revisión) exige `confirmarAdvertencias`: una
 * persona lo vio, lo aceptó y queda en la bitácora. Rechazar no se condiciona: sacar una factura mala es siempre válido.
 */
export async function decidirFacturaProveedor(
  tenantId: string,
  facturaId: string,
  decision: 'aprobada' | 'rechazada',
  decididoPor: string,
  /** `motivoProveedor` lo lee el PROVEEDOR en su portal (1045); solo cuenta al rechazar. */
  opciones: { confirmarAdvertencias?: boolean; motivoProveedor?: string; actorId?: string } = {},
): Promise<{ error?: string; requiereConfirmacion?: boolean }> {
  let avisos: string[] = [];
  let conConflicto = true; // ¿la base ya trae `xml_conflicto` (1059)?
  if (decision === 'aprobada') {
    const BASE = 'cfdi_uuid, emisor_rfc, receptor_rfc, total, estado, estado_sat, receptor_es_flota';
    const leer = (columnas: string) => acotada(supabaseAdmin()
      .from('factura_proveedor')
      .select(columnas)
      .eq('id', facturaId)
      .eq('tenant_id', tenantId)
      .maybeSingle(), 'proveedores.decidir_leer');
    let { data: previa, error: errPrevia } = await leer(`${BASE}, requiere_revision, revision_motivo, xml_conflicto, pdf_sin_comprobar`);
    if (columnaFaltante(errPrevia)) {
      conConflicto = false;
      ({ data: previa, error: errPrevia } = await leer(BASE));
    }
    if (errPrevia) {
      logger.error('proveedores.decidir_leer_fallo', { tenantId, facturaId, err: errPrevia.message });
      return { error: 'No se pudo comprobar la factura antes de aprobarla. Inténtalo de nuevo.' };
    }
    const p = previa as unknown as {
      cfdi_uuid?: string | null; emisor_rfc?: string | null; receptor_rfc?: string | null; total?: number | string | null; estado?: string;
      estado_sat?: EstadoSat | null; receptor_es_flota?: boolean | null; requiere_revision?: boolean | null; revision_motivo?: string | null; xml_conflicto?: string | null;
      pdf_sin_comprobar?: boolean | null;
    } | null;
    if (p && p.estado === 'pendiente') {
      if (p.xml_conflicto) {
        return { error: 'Llegó otro XML con este mismo folio fiscal y datos distintos. Decide primero cuál es el bueno.' };
      }
      let estadoSat: EstadoSat | null = p.estado_sat ?? null;
      let contesto = false;
      const total = Number(p.total);
      const consultable = Boolean(p.cfdi_uuid && p.emisor_rfc && p.receptor_rfc) && p.total !== null && Number.isFinite(total);
      // Cancelado es definitivo: si ya consta, no hay respuesta del SAT que lo reabra.
      if (consultable && estadoSat !== 'cancelado') {
        const r = await consultarCFDI({ re: p.emisor_rfc as string, rr: p.receptor_rfc as string, tt: total, id: p.cfdi_uuid as string });
        if (r.estado !== 'pendiente') {
          contesto = true;
          if (r.estado !== estadoSat) {
            // Best effort: dejar el dato fresco para la bandeja y el export.
            const { error: errSat } = await acotada(supabaseAdmin().from('factura_proveedor').update({ estado_sat: r.estado })
              .eq('id', facturaId).eq('tenant_id', tenantId).eq('estado', 'pendiente').select('id'), 'proveedores.decidir_estado_sat');
            if (errSat) logger.warn('proveedores.decidir_estado_sat_fallo', { tenantId, facturaId, err: errSat.message });
          }
          estadoSat = r.estado;
        }
      }
      if (estadoSat === 'cancelado') {
        return { error: 'El SAT reporta este CFDI como CANCELADO: no se puede aprobar. Recházala.' };
      }
      if (!consultable) avisos.push('faltan datos (folio, RFC o total) para consultarla en el SAT: no está comprobada');
      else if (!contesto) avisos.push('el SAT no contestó ahora: no se pudo comprobar si sigue vigente');
      if (estadoSat === 'no_encontrado') avisos.push('el SAT no encuentra este CFDI');
      if (p.receptor_es_flota === false) avisos.push('el receptor del CFDI NO es el RFC de tu flota');
      if (p.requiere_revision) avisos.push(p.revision_motivo ?? 'la lectura pide cotejarla contra el documento');
      if (p.pdf_sin_comprobar) avisos.push('el PDF adjunto está sin comprobar: no llegó junto con su XML, ábrelo y cotéjalo');
      if (avisos.length > 0 && !opciones.confirmarAdvertencias) {
        return { error: `Ojo: ${avisos.join('; ')}. Confirma si aun así quieres aprobarla.`, requiereConfirmacion: true };
      }
    } else avisos = [];
  }
  const motivo = decision === 'rechazada' ? (opciones.motivoProveedor?.trim().slice(0, 300).trim() ?? '') : '';
  let consulta = supabaseAdmin()
    .from('factura_proveedor')
    .update({
      estado: decision, decidido_por: decididoPor, decidido_en: new Date().toISOString(),
      // Solo viaja si hay motivo: sin él, rechazar funciona igual en una base sin la 1045.
      ...(motivo ? { motivo_rechazo_proveedor: motivo } : {}),
    })
    .eq('id', facturaId)
    .eq('tenant_id', tenantId)
    .eq('estado', 'pendiente');
  // Un XML distinto que haya llegado mientras se consultaba al SAT tampoco se aprueba a ciegas.
  if (decision === 'aprobada' && conConflicto) consulta = consulta.is('xml_conflicto', null);
  const { data, error } = await acotada(consulta.select('id'), 'proveedores.decidir');
  if (error) {
    logger.error('proveedores.decidir_fallo', { tenantId, facturaId, err: error.message });
    return { error: 'No se pudo guardar la decisión. Inténtalo de nuevo.' };
  }
  if (!data || data.length === 0) {
    return { error: 'Esa factura ya no está pendiente — alguien más la decidió. Recarga la página.' };
  }
  if (avisos.length > 0) {
    // `decidido_por` ya firma en la factura; aquí queda QUÉ se le advirtió a quien la aprobó.
    await anotarBitacora({
      tenantId, actor: opciones.actorId ? { id: opciones.actorId } : { email: decididoPor }, accion: 'aprobada_con_advertencias', entidad: 'factura_proveedor', entidadId: facturaId,
      detalle: { advertencias: avisos },
    }, { evento: 'proveedores.bitacora_fallo' });
  }
  return {};
}

// ═══════════════════════════════════════════════════════════════════════════
// EL EXPORT (escalón 2 de F6) — el archivo que TODOS pueden importar.
//
// Tres layouts, los tres PUROS para que la prueba fije el contrato: si una
// columna cambia de nombre, el import del cliente se rompe y eso debe fallar
// aquí primero.
//
// LA REGLA DE HONESTIDAD DE LOS TRES: son el layout ESTÁNDAR de importación,
// no una compatibilidad certificada — el rótulo en pantalla manda a validarlo
// con el contador o el consultor SAP antes del primer import. Y ningún campo
// que viva en el sistema del CLIENTE se adivina: `CardCode` (su catálogo de
// proveedores), `TaxCode` (su catálogo fiscal) y `DocDueDate` (su condición
// de pago) salen VACÍOS a propósito, porque un valor inventado no falla
// ruidosamente — importa mal y ensucia un cierre contable (la misma doctrina
// escrita en `conectores/erp.ts`).
// ═══════════════════════════════════════════════════════════════════════════

export type FormatoExport = 'generico' | 'sap_b1' | 'contpaqi';

/** El layout genérico (Excel / cualquier sistema) — el de la 0091, intacto:
 *  ya hay quien lo descarga y renombrarle una columna rompería su import. */
export function aFilaExportProveedor(f: FacturaProveedor): Record<string, string | number> {
  return {
    fecha: f.fecha ?? '',
    uuid: f.cfdiUuid,
    rfc_emisor: f.emisorRfc ?? '',
    rfc_receptor: f.receptorRfc ?? '',
    descripcion: f.descripcion ?? '',
    conceptos: f.conceptos,
    subtotal: f.subTotal ?? '',
    iva: f.iva ?? '',
    total: f.total,
    aprobada_por: f.decididoPor ?? '',
    aprobada_en: f.decididoEn ?? '',
  };
}

/**
 * Layout SAP Business One — los nombres de campo del import estándar de
 * facturas de compra (Excel/DTW: cabecera OPCH + línea PCH1), UNA fila por
 * factura porque la bandeja guarda cabecera + primer concepto:
 *
 *   DocDate         fecha del documento, AAAAMMDD (el formato del DTW)
 *   DocDueDate      VACÍO — la define la condición de pago del cliente
 *   CardCode        VACÍO — el código del proveedor vive en SU SAP
 *   CardName        razón social del emisor (si el XML la trajo)
 *   FederalTaxID    RFC del emisor (localización MX)
 *   NumAtCard       referencia del proveedor: el UUID del CFDI
 *   Comments        el concepto de la factura
 *   DocTotal        total con impuestos
 *   ItemDescription descripción de la línea 1
 *   LineTotal       subtotal (sin impuestos) — vacío si el dato no está
 *   TaxCode         VACÍO — catálogo fiscal del cliente
 */
export function aFilaSapB1(f: FacturaProveedor): Record<string, string | number> {
  return {
    DocDate: f.fecha ? f.fecha.replace(/-/g, '') : '',
    DocDueDate: '',
    CardCode: '',
    CardName: f.emisorNombre ?? '',
    FederalTaxID: f.emisorRfc ?? '',
    NumAtCard: f.cfdiUuid,
    Comments: f.descripcion ?? '',
    DocTotal: f.total,
    ItemDescription: f.descripcion ?? '',
    LineTotal: f.subTotal ?? '',
    TaxCode: '',
  };
}

/**
 * Variante CONTPAQi SIMPLE — columnas en español y fecha dd/mm/aaaa, que es
 * como captura el contador mexicano. NO es el TXT de pólizas de CONTPAQi:
 * ese formato lo define el esquema (`CT_EST_Poliza_WIN_*.xls`) que vive en la
 * máquina de CADA contador, y la decisión del repo (`conectores/erp.ts`) es
 * escribirlo contra el archivo de ejemplo de la primera flota que lo pida —
 * nunca adivinado. Esta hoja es el paso previo: todo lo que la póliza
 * necesita, listo para que su esquema lo mapee.
 *
 *   fecha · rfc_proveedor · nombre_proveedor · uuid_fiscal · concepto ·
 *   subtotal · iva · total
 */
export function aFilaContpaqi(f: FacturaProveedor): Record<string, string | number> {
  return {
    fecha: fechaDdMmAaaa(f.fecha),
    rfc_proveedor: f.emisorRfc ?? '',
    nombre_proveedor: f.emisorNombre ?? '',
    uuid_fiscal: f.cfdiUuid,
    concepto: f.descripcion ?? '',
    subtotal: f.subTotal ?? '',
    iva: f.iva ?? '',
    total: f.total,
  };
}

/** `2026-08-10` → `10/08/2026`. Local y no en `lib/formato.ts` a propósito:
 *  aquello formatea para PANTALLA (es-MX, TZ); esto es el contrato de un
 *  archivo de importación y debe ser estable aunque el display cambie. */
function fechaDdMmAaaa(iso: string | null): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return '';
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}

/**
 * TODAS las facturas aprobadas de la flota, demostrado.
 *
 * ESC-8 (escala 50k): el export pedía `listarFacturasProveedor(t, 5000)`, y
 * `.limit(5000)` NO trae 5,000 — PostgREST recorta a `max_rows` (1,000) sin
 * avisar, así que `recortado` (`length === 5000`) no se cumplía jamás y una
 * flota con 1,001+ aprobadas mandaba al ERP un archivo corto con cara de
 * completo. `traerTodo` pagina por `range` (cada página cabe bajo el techo)
 * con `count` exacto en la primera, y si no puede demostrar que trajo todo
 * LANZA `LecturaIncompleta` — el caller la convierte en un error que se dice.
 * Orden `created_at desc, id desc`: el desempate único que el cursor de
 * `range` exige (pg.ts).
 */
export async function listarAprobadasCompletas(tenantId: string): Promise<FacturaProveedor[]> {
  const traer = (columnas: string) => traerTodo<Record<string, unknown>>(
    // `columnas` es una cadena dinámica (la lista nueva o la de antes de la 0530): supabase-js no puede inferir
    // el tipo de fila de un select dinámico, así que se afirma el contrato de `traerTodo`.
    (d, h) => acotada(supabaseAdmin()
      .from('factura_proveedor')
      .select(columnas, conteo(d))
      .eq('tenant_id', tenantId)
      .eq('estado', 'aprobada')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(d, h) as unknown as PromiseLike<{ data: Record<string, unknown>[] | null; error: { message: string } | null; count?: number | null }>, 'proveedores.aprobadas'),
    'proveedores.aprobadas',
  );
  try {
    return (await traer(COLUMNAS_FACTURA)).map(aFactura);
  } catch (e) {
    // Base sin migrar (0530/0531): la lista de antes, con las marcas nuevas en su valor neutro.
    if (/42703|42P01|does not exist/i.test(e instanceof Error ? e.message : String(e))) return (await traer(COLUMNAS_FACTURA_ANTERIOR)).map(aFactura);
    throw e;
  }
}

/** El mapeo de una factura a su fila, según el layout. Lo comparten el export manual y la entrega al contador. */
export function mapaDeFormato(formato: FormatoExport): (f: FacturaProveedor) => Record<string, string | number> {
  return formato === 'sap_b1' ? aFilaSapB1 : formato === 'contpaqi' ? aFilaContpaqi : aFilaExportProveedor;
}

/** Una aprobada cancelada ante el SAT, o con otro XML del mismo folio sin resolver, no sale ni al ERP ni al contador. */
export const sePuedeEntregar = (f: FacturaProveedor): boolean => f.estadoSat !== 'cancelado' && f.xmlConflicto === null;

/**
 * Las filas del export en el layout pedido, con los ids para poder marcarlas
 * después. Trae TODAS las aprobadas — también las ya exportadas, porque el
 * archivo se pierde, el contador lo vuelve a pedir, y negárselo lo mandaría
 * a recapturar a mano. El anti-doble-import no es ocultarlas: es la marca
 * `exportada_en` visible en la bandeja.
 *
 * Lanza `LecturaIncompleta` (pg.ts) si no puede demostrar que trajo todas:
 * no existe la salida "archivo corto".
 */
export async function exportarAprobadas(
  tenantId: string,
  formato: FormatoExport,
): Promise<{ filas: Record<string, string | number>[]; ids: string[] }> {
  // A37-S55-03: una aprobada cuyo estatus SAT guardado es `cancelado` (aprobada antes de este
  // candado, o cancelada y refrescada después) NO sale al ERP.
  const aprobadas = (await listarAprobadasCompletas(tenantId)).filter(sePuedeEntregar);
  const mapa = mapaDeFormato(formato);
  return {
    filas: aprobadas.map(mapa),
    ids: aprobadas.map((f) => f.id),
  };
}

/**
 * Marca `exportada_en` en las que salieron por primera vez. Solo donde está
 * NULL: la fecha que importa es la del PRIMER export (después de esa, la
 * factura ya pudo entrar al ERP y re-marcar taparía cuándo). Reporta POR
 * VALOR: si el marcado falla, el CSV ya se generó y el caller decide cómo
 * decirlo — nunca se tumba una descarga por no poder anotar.
 */
export async function marcarExportadas(tenantId: string, ids: string[]): Promise<{ error?: string; marcadas: number }> {
  if (ids.length === 0) return { marcadas: 0 };
  // AUDITORÍA 24, BE-8: la lista entera viajaba EN LA URL de un solo
  // `.in('id', ids)`. `exportarAprobadas` trae también las ya exportadas, así
  // que `ids` solo crece: 400 facturas × 37 B ≈ 15 KB de query string ⇒ 414
  // del proxy ⇒ NINGUNA quedaba marcada y el CSV salía con 200. El contador
  // reimportaba el mismo archivo al ERP. Se parte en tandas del mismo tamaño
  // que `traerPorIds` (`IDS_POR_TANDA`), en serie: son escrituras y no hay
  // prisa —el archivo ya se generó—; y se cuenta lo que SÍ se marcó, para que
  // un fallo a media lista se pueda nombrar en vez de decir "todo o nada".
  const sello = new Date().toISOString();
  let marcadas = 0;
  for (let i = 0; i < ids.length; i += IDS_POR_TANDA) {
    const tanda = ids.slice(i, i + IDS_POR_TANDA);
    // BAJO-290 (auditoría 25, REINCIDENTE): se cuenta lo que el `update`
    // DEVOLVIÓ (`.select('id')`), no el tamaño de la tanda — el mismo
    // contraejemplo que `importarViajes`. Sin esto, una tanda con ids que ya
    // traían `exportada_en` (el `.is(...,null)` de arriba las excluye del
    // update pero no del conteo) reportaba «marcadas: 400» habiendo marcado
    // 280, y el aviso «no se pudo marcar N de M» del CSV mide una resta que
    // nunca ocurrió.
    const { data, error } = await acotada(supabaseAdmin()
      .from('factura_proveedor')
      .update({ exportada_en: sello })
      .eq('tenant_id', tenantId)
      .eq('estado', 'aprobada')
      .is('exportada_en', null)
      .in('id', tanda)
      .select('id'), 'proveedores.marcar_exportadas');
    if (error) {
      logger.error('proveedores.marcar_exportadas_fallo', { tenantId, err: error.message, marcadas, pendientes: ids.length - marcadas });
      return { error: error.message, marcadas };
    }
    marcadas += (data ?? []).length;
  }
  return { marcadas };
}
