// ═══════════════════════════════════════════════════════════════════════════
// EMPAREJAR el acercamiento con su comprobante.
//
// El protocolo de dos fotos no le pide al operador que etiquete nada: manda la
// foto del ticket y, si el código no entró, un acercamiento al código. En
// WhatsApp cada foto es su propio mensaje, así que hay que inferir cuál va con
// cuál. La única llave común entre las dos es el TOTAL: el del código es exacto
// y el del ticket lo leyó el OCR.
//
// Esto vive en el camino del dinero. Emparejar mal no deja un hueco visible:
// le cuelga a un comprobante el folio de otro, y ese folio es justo el que la
// oficina teclea en el portal para timbrar. Por eso ante la duda NO se adivina.
// ═══════════════════════════════════════════════════════════════════════════

import type { Gasto } from '@/types/likida';

/** Centavo de tolerancia: el total del código y el del OCR pueden redondear distinto. */
const TOLERANCIA = 0.01;

/**
 * Lo que se tolera EN PROPORCIÓN cuando el centavo no alcanza (AUDITORÍA 24 ·
 * WA-5): la diferencia entre un total leído por el OCR y el del CFDI de esa
 * misma carga. Solo la usa `emparejarXmlConTicket`, y solo con la fecha del
 * XML y un candidato único.
 */
const TOLERANCIA_RELATIVA = 0.02;

/** Días de calendario entre dos fechas ISO (`Infinity` si alguna no se puede leer: ante la duda, no es el mismo día). */
function diasEntre(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return Infinity;
  return Math.abs(ta - tb) / 86_400_000;
}

/**
 * Devuelve el gasto al que pertenece un acercamiento, o `null` si no hay una
 * respuesta única.
 */
export function emparejarPorMonto(monto: number, gastos: Gasto[]): Gasto | null {
  const candidatos = gastos.filter((g) => Math.abs(g.monto - monto) <= TOLERANCIA);
  if (candidatos.length === 0) return null;
  if (candidatos.length === 1) return candidatos[0];
  // Varios con el mismo total (dos casetas de $300 el mismo día es corriente).
  // Los que YA tienen folio de portal ya recibieron su acercamiento; si al
  // descartarlos queda exactamente uno, ese es — y si no, no se adivina.
  const sinEnriquecer = candidatos.filter((g) => !(g.ocrExtra as Record<string, unknown> | undefined)?.folioPortal);
  return sinEnriquecer.length === 1 ? sinEnriquecer[0] : null;
}

/**
 * La SEGUNDA foto del mismo ticket, mandada porque se le pidió al operador que
 * la repitiera: la primera trajo una fecha que no cuadraba con el viaje.
 *
 * Sin esto, pedirle esa foto sería mandarlo a hacer algo que el sistema tira:
 * una foto legible del mismo papel entra como `alta`, el motor la ve como
 * duplicado y la EXCLUYE del total. El operador hace el trabajo, no se rompe
 * nada visible, y la fecha mala sigue exactamente donde estaba.
 *
 * Y NO es solo que se pierda la corrección: `copiasDeComprobante` deduplica por
 * `concepto|folio|monto`, así que un ticket SIN folio no se deduplica. La
 * segunda foto de ése entra como gasto nuevo e INFLA el total. Pedir la foto sin
 * este camino no era neutro: podía cobrar el mismo gasto dos veces.
 *
 * Reglas, todas necesarias para no mover el dinero:
 *
 *   • el candidato tiene que tener la fecha YA marcada como dudosa. No se
 *     re-fecha un comprobante que nadie cuestionó;
 *   • mismo concepto y mismo total;
 *   • si LOS DOS traen folio, tiene que ser el mismo. Es la llave que el motor
 *     usa para deduplicar, y es lo único que distingue dos casetas de $300 del
 *     mismo día —conflatarlas dejaría una con la fecha de la otra y la segunda
 *     sin registrar—. Que a uno le falte se tolera: leer mal el folio es justo
 *     por lo que se pidió la foto otra vez;
 *   • y ÚNICO. Ante dos candidatos no se adivina, misma regla que sus hermanas.
 *
 * Lo que devuelve se usa para ACTUALIZAR la fecha, nunca el monto: si el total
 * cambió, no es el mismo ticket y no hay corrección que hacer.
 */
export function emparejarCorreccionDeFecha(
  foto: { monto: number; concepto: string; folio?: string | null },
  gastos: Gasto[],
  esDudosa: (fecha: string | null | undefined) => boolean,
): Gasto | null {
  const candidatos = gastos.filter((g) =>
    Math.abs(g.monto - foto.monto) <= TOLERANCIA &&
    g.concepto === foto.concepto &&
    esDudosa(g.fecha) &&
    (!g.folio || !foto.folio || g.folio === foto.folio));
  return candidatos.length === 1 ? candidatos[0] : null;
}

/**
 * Un acercamiento que llegó ANTES que su ticket y quedó esperando en la bandeja.
 * Solo lleva lo que sacó del código: nada de esto pasó por visión.
 */
/** El UUID de un código y lo que contestó el SAT sobre él: viajan juntos. Un UUID a secas se leería como «con factura». */
export interface VeredictoDeCodigo {
  cfdiUuid?: string;
  estadoSat?: Gasto['estadoSat'];
  efos?: boolean | null;
  efosRevisar?: boolean;
  rfcEmisor?: string;
  rfcReceptor?: string;
}

export interface CodigoPendiente extends VeredictoDeCodigo {
  id: string;
  monto: number;
  folioPortal?: string;
  codigoBarras?: string;
  urlFacturacion?: string;
}

/**
 * El sentido contrario de `emparejarPorMonto`: acaba de entrar un comprobante y
 * hay que ver si alguno de los códigos guardados lo estaba esperando.
 *
 * Misma regla dura: sin candidato ÚNICO no se pega nada. Colgarle a este ticket
 * el folio de otro comprobante es peor que dejarlo sin folio, porque nadie lo
 * nota hasta que el portal rechaza el timbrado.
 */
export function emparejarPendiente(monto: number, bandeja: CodigoPendiente[]): CodigoPendiente | null {
  const candidatos = bandeja.filter((c) => Math.abs(c.monto - monto) <= TOLERANCIA);
  return candidatos.length === 1 ? candidatos[0] : null;
}

/**
 * El XML timbrado que llega DESPUÉS de la foto del ticket.
 *
 * Un ticket de gasolinera no es factura y NO trae UUID. La secuencia normal es:
 * el operador fotografía el ticket (gasto sin UUID) y luego la oficina reenvía el
 * XML. Emparejando solo por UUID no se encuentra nada y se crea un SEGUNDO gasto:
 * el mismo consumo contado dos veces, con su IVA y su IEPS encima.
 *
 * Un `unique(tenant_id, cfdi_uuid)` NO lo arregla: el del ticket es NULL, y NULL
 * no colisiona con nada. Tiene que resolverse aquí, por monto y fecha.
 *
 * Misma regla dura que sus hermanas: sin candidato ÚNICO no se toca nada. Pegarle
 * el XML al ticket equivocado le cambia el emisor, el IVA y el IEPS a un gasto que
 * no era — y encima deja el otro sin factura.
 */
export function emparejarXmlConTicket(
  xml: { total?: number; fecha?: string },
  gastos: Gasto[],
  opciones: {
    /** true = el candidato único por monto NO se descarta por día lejano. Solo para quien decide la liga con su propia evidencia
     *  adicional (el barrido del SAT, `decidirCruce`: RFC igual o fecha ±1, y si no, solo SUGIERE — no escribe nada). */
    diaLibre?: boolean;
  } = {},
): Gasto | null {
  if (!(xml.total != null && xml.total > 0)) return null; // sin monto no se adivina
  // Solo tickets SIN timbrar: los que ya tienen UUID son facturas y se emparejan
  // por UUID antes de llegar aquí.
  const sinTimbrar = gastos.filter((g) => !g.cfdiUuid);
  const candidatos = sinTimbrar.filter((g) => Math.abs(g.monto - xml.total!) <= TOLERANCIA);
  const dia = xml.fecha ? xml.fecha.slice(0, 10) : null;
  if (candidatos.length === 1) {
    // A37-S47-04: el monto exacto NO basta aunque el candidato sea único. `updateGastoCfdiXml` reescribe monto, fecha, UUID y
    // RFC del gasto con los del XML: pegarle una llanta de $1,160.00 a una caseta de $1,160.00 de OTRO día deja un gasto
    // «xml_verificado» con datos de otra compra, en silencio. Si AMBOS traen día, deben distar a lo más un día (huso/corte
    // de la noche); si no, no se empareja y el XML queda como gasto aparte, visible y corregible. Un gasto sin fecha (la
    // lectura se descartó) sí puede emparejar: el XML llena ese hueco.
    const unico = candidatos[0];
    if (!opciones.diaLibre && dia && unico.fecha && diasEntre(dia, unico.fecha.slice(0, 10)) > 1) return null;
    return unico;
  }
  if (candidatos.length > 1) {
    // Varios del mismo monto: la fecha desempata (dos cargas iguales en días
    // distintos es plausible en un viaje largo).
    if (!dia) return null;
    const mismoDia = candidatos.filter((g) => g.fecha?.slice(0, 10) === dia);
    return mismoDia.length === 1 ? mismoDia[0] : null;
  }

  // ── AUDITORÍA 24 · WA-5 (MEDIO): EL CENTAVO NO ALCANZA ───────────────────
  //
  // Ninguno cuadra AL CENTAVO. Con el acuse sin botón a partir de 0.9 de
  // confianza (`acuse_ticket.ts`), un ticket de $2,890.50 leído como
  // $2,890.00 es un caso corriente y no lo cuestiona nadie: el XML de esa
  // misma carga entraba como gasto NUEVO `xml_verificado` y el motor no los
  // unía —llaves disjuntas: el ticket tiene folio y no UUID, el XML al revés—.
  // Los litros y el IVA se cuentan una vez (bien), pero el reembolso al chofer
  // sale DOBLE. Es el caso «gasolinera que manda el XML por correo», que el
  // piloto va a tener con sus monederos.
  //
  // Segunda pasada con tolerancia RELATIVA y dos candados que la hacen segura:
  //
  //   • el mismo DÍA, obligatorio. Sin fecha del XML no se intenta: adivinar
  //     por monto parecido a lo largo de un viaje de cinco días es justo lo
  //     que el resto de este archivo se niega a hacer.
  //   • candidato ÚNICO, la regla dura de siempre. Dos tickets dentro del 2 %
  //     del mismo total y del mismo día no se desempatan: se deja el XML como
  //     gasto aparte, que es visible y corregible, en vez de pegarle el CFDI
  //     al ticket equivocado, que no lo nota nadie.
  //
  // El 2 % es lo que separa una lectura mal redondeada de otra carga: sobre
  // $2,890 son $58, y dos cargas de diésel del mismo día que difieren en menos
  // de eso no existen en la práctica (el mínimo de una pipa es mucho mayor).
  // Cuando pega, el XML manda: `updateGastoCfdiXml` escribe su `total` y su
  // `fecha`, que vienen de un comprobante timbrado y no del OCR.
  if (!dia) return null;
  const parecidos = sinTimbrar.filter((g) =>
    g.fecha?.slice(0, 10) === dia &&
    g.monto > 0 &&
    Math.abs(g.monto - xml.total!) / xml.total! <= TOLERANCIA_RELATIVA);
  return parecidos.length === 1 ? parecidos[0] : null;
}
