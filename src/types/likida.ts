// ═══════════════════════════════════════════════════════════════════════════
// Tipos del dominio de Likida (compartidos por los 3 módulos y el frontend)
// ═══════════════════════════════════════════════════════════════════════════

// El viático se parte en tres porque el TOPE FISCAL de $750/día (LISR 28-V) es
// SOLO de alimentación: el hospedaje nacional no tiene tope y el transporte del
// operador tampoco. 'viaticos' se conserva como genérico HEREDADO —es lo que
// emitía el OCR viejo y esos gastos ya guardados no se reclasifican solos—;
// para gastos nuevos hay que usar el concepto específico.
// `flete` existe separado de `transporte` por una razón fiscal, no de orden.
// LISR 28-V condiciona la deducción del viático de alimentos a que un
// comprobante de hospedaje o de transporte lo ampare, y ahí "transporte" es el
// traslado DE LA PERSONA. Una guía de paquetería es el traslado de una caja.
//
// Con los dos en el mismo concepto, tres guías de Paquetexpress silenciaban la
// advertencia sobre una comida de $1,050 —medido el 28-jul-2026 sobre tickets
// reales—: el motor daba por amparado un viático que la ley no ampara, y lo
// hacía callando. Encima trataba un flete de $1,370 como viático, sujeto a
// reglas (RLISR 57, nombre en el comprobante) que no le tocan.
export type ConceptoGasto =
  | 'diesel' | 'caseta' | 'factura'
  | 'alimentacion' | 'hospedaje' | 'transporte'
  | 'flete'     // paquetería y carga: NO es viático, no ampara alimentos
  | 'viaticos'  // heredado: genérico, se le aplica el tope por precaución
  | 'otro';

export type EstadoSat = 'vigente' | 'cancelado' | 'no_encontrado' | 'pendiente';

/** Un comprobante extraído por OCR del Módulo 1 (Intake). */
export interface Gasto {
  id: string;
  concepto: ConceptoGasto;
  monto: number;
  fecha?: string;          // ISO
  folio?: string;          // crudo, tal cual del ticket (con ceros a la izquierda)
  folioNorm?: string;      // normalizado sin padding (lo que piden los portales)
  ocrExtra?: Record<string, unknown>; // datos ricos del ticket (litros, webId, estación, iva leído…)
  rfcEmisor?: string;
  rfcReceptor?: string;    // debe ser el RFC de la empresa (no el chofer)
  cfdiUuid?: string;
  // Qué renglón de ESE CFDI ampara este gasto (migración 0065). 1 = el gasto
  // nació del comprobante, o es el primero; >1 solo lo escribe el reparto de
  // una factura que ampara varios cargos (la consolidada de CAPUFE). Sin él,
  // el dedup por uuid confunde "amparado por" (N:1) con "copia" (1:1).
  cfdiOrden?: number;
  imagenUrl?: string;
  imgHash?: string;        // SHA-256 del contenido de la foto (dedup de reenvíos)
  /**
   * El wamid del mensaje de WhatsApp que dio de alta este gasto (DAT-01).
   *
   * NO es un dato del comprobante: es la llave de idempotencia del REPROCESO.
   * `imgHash` cubre que el OPERADOR reenvíe la misma foto (otro wamid); esto
   * cubre que el reintento seamos NOSOTROS —el `say()` posterior al alta lanza,
   * el claim se suelta y la bandeja durable vuelve a correr el MISMO mensaje,
   * con otro `randomUUID()` de gasto y otro OCR—. `uq_gasto_wa_message_id`
   * (0164) lo hace atómico. `undefined` en toda alta que no venga de WhatsApp.
   */
  waMessageId?: string;
  ocrConfianza?: number;   // 0–1
  cfdiValido?: boolean;
  estadoSat?: EstadoSat;   // resultado de ConsultaCFDIService (o 'pendiente' si SAT no respondió)
  efos?: boolean | null;   // true = emisor en lista negra 69-B (fraude)
  efosRevisar?: boolean;   // SAT devolvió un código EFOS no concluyente → a bandeja (1.9)
  // ── Complemento de hidrocarburos (Bloque 1, NIVEL 2 — solo del XML) ─────────
  claveProdServ?: string;          // c_ClaveProdServ del concepto (del XML)
  claveUnidad?: string;            // c_ClaveUnidad (LTR para combustible)
  tipoComprobante?: string;        // I | E | P | N | T (del XML)
  complementoHidrocarburos?: boolean; // el XML trae el nodo del complemento
  cfdiEsquemaAlterno?: boolean;    // ECC (monedero) o Carta Porte → la regla 2.7.1.48 NO aplica
  xmlVerificado?: boolean;         // true = se recibió y parseó el XML del CFDI
  cfdiEmisionPropia?: boolean;     // true = el folio lo devolvió el portal al facturar Likida por la flota (1065)
  // ── Acreditamiento (del XML) ────────────────────────────────────────────────
  formaPago?: string;              // c_FormaPago (01=efectivo…) — deducibilidad por medio de pago
  metodoPago?: string;             // c_MetodoPago (PUE/PPD) — PPD espera un REP (Fase 7, mig. 0199)
  /** Fecha de pago del REP que liquidó este CFDI POR COMPLETO. NULL = sin REP
   *  o pago parcial: el IVA a crédito sigue excluido (LIVA 5-III). Solo lo
   *  escribe la ingesta del REP (intake/rep.ts) — jamás se infiere. */
  pagadoEn?: string;
  /** FormaDePagoP del REP — el medio con el que DE VERDAD se pagó (el 99 del
   *  CFDI original solo decía "por definir"). */
  pagadoForma?: string;
  subTotal?: number;               // @SubTotal (base BRUTA del estímulo de peaje 50%)
  /** `@Descuento` del CFDI (opcional). La base del estímulo de peaje es
   *  `subTotal - descuento`, no `subTotal` a secas. `undefined` = sin descuento. */
  descuento?: number;
  iepsTraslado?: number;           // IEPS desglosado (Traslado 003) → acreditable vs ISR
  ivaTraslado?: number;            // IVA desglosado (Traslado 002) → acreditable
  /** IVA RETENIDO (Retencion 002). No es gasto: es cuenta POR PAGAR al SAT.
   *  Columnas de la mig. 0063, huérfanas hasta la auditoría 22 (FIS-A1). */
  ivaRetenido?: number;
  /** ISR retenido (Retencion 001). Mismo criterio. */
  isrRetenido?: number;
}

export type TipoDiferencia =
  | 'sobre_politica'       // monto excede el tope de la política
  | 'sin_comprobante'      // gasto esperado del trayecto sin comprobante
  | 'duplicado'            // mismo UUID/folio/monto repetido (certeza: llave dura)
  // AUDITORÍA ADVERSARIAL (21-oct-2026): un gasto SIN folio Y SIN cfdiUuid
  // (ticket borroso, folio tapado, comprobante informal que no imprime folio)
  // nunca entra a `vistoFolio`/`vistoUuid` de `copiasDeComprobante` — puede
  // repetirse cualquier número de veces sin que el motor lo note, y el
  // operador cobraría el mismo gasto dos o más veces. SIN la certeza del
  // folio/UUID no se puede afirmar "es copia" (eso sería inventar una
  // decisión con un dato ambiguo): solo se declara el PATRÓN sospechoso —
  // mismo concepto+monto+emisor+día, 2 o más veces— y se manda a revisión
  // humana. NO excluye nada del total comprobado (`duplicado` sí lo hace).
  | 'posible_duplicado_sin_folio'
  | 'sin_cfdi'             // requiere CFDI y no lo trae
  | 'anticipo'             // diferencia contra el anticipo entregado
  | 'ocr_baja_confianza'   // extracción dudosa, revisar a mano
  | 'rfc_receptor'         // CFDI timbrado a un RFC distinto al de la empresa
  | 'rfc_receptor_no_verificable' // el RFC de la flota no sirve: no se puede confirmar NI descartar
  | 'cfdi_cancelado'       // CFDI cancelado ante el SAT → no deducible
  | 'cfdi_efos'            // emisor en lista negra 69-B → no deducible
  | 'cfdi_efos_indeterminado' // SAT devolvió código EFOS no concluyente → a bandeja (no fraude)
  | 'cfdi_no_encontrado'   // el SAT no pudo confirmar el UUID (602, AMBIGUO: también un UUID/RFC/total mal leído) → no se toma como deducible hasta confirmarlo
  | 'cfdi_pendiente'       // no se pudo validar con el SAT (continuar, revisar después)
  | 'cfdi_por_confirmar'   // lo emitió Likida en el portal y el SAT aún no contesta: se dice, sin quitar la deducción ni afirmar verificado
  | 'monto_invalido'       // monto ≤ 0 (OCR erróneo / nota de crédito) → revisar a mano
  | 'complemento_hidrocarburos'  // CFDI de combustible SIN el complemento requerido → NO deducible (NIVEL 2, del XML)
  | 'complemento_no_verificable' // factura de combustible sin XML → no se puede verificar el complemento (NIVEL 1, a bandeja)
  | 'combustible_efectivo' // combustible pagado en efectivo → NO deducible (LISR 27-III, sin importar monto)
  | 'efectivo_sobre_tope'  // gasto no-combustible en efectivo > $2,000 → NO deducible (LISR 27-III)
  | 'medio_pago_no_admitido' // > $2,000 con una forma de pago FUERA de la lista cerrada de LISR 27-III (06, 08, 12, 17, 23, 99…) → por confirmar, sin IVA acreditable
  | 'ieps_no_desglosado'   // CFDI de diésel sin IEPS desglosado → no acreditable (se pierde el estímulo)
  | 'viatico_excede_fiscal' // viático de alimentación > tope fiscal $750/día (LISR 28-V) → porción no deducible
  | 'fecha_sospechosa'     // fecha futura o muy anterior al viaje → periodo/plazo/complemento en riesgo
  | 'gasto_otro_ejercicio' // comprobante fechado en un ejercicio fiscal anterior → NO deducible en éste (rescatado de rutina-fiscal-wip, 26-ago-2026)
  | 'iva_mes_del_pago'     // CFDI a crédito liquidado por un REP: el IVA se acredita en el MES DEL PAGO (LIVA 5-III), no en el del comprobante (Fase 7, mig. 0199)
  | 'folio_verificar'      // folio leído con baja confianza en ticket con portal → verificar antes de facturar
  | 'monto_discrepante'    // el total del código y el del OCR no coinciden
  | 'monto_implausible'    // un solo comprobante fuera de escala para el viaje (DAT-18) → revisar
  | 'moneda_extranjera'    // el comprobante no está en MXN (DAT-19) → no se acredita como pesos
  | 'texto_sospechoso'     // el papel traía texto dirigido al extractor
  | 'renglones_ajenos'     // partidas del ticket que no son gasto de viaje (canasta mixta) → a revisión, NUNCA se descuenta solo
  | 'alimentacion_sin_soporte' // comida sin hospedaje ni transporte que la ampare (LISR 28-V)
  | 'alimentacion_transporte_sin_tarjeta_credito' // comida amparada SOLO por transporte, pagada sin tarjeta de crédito (LISR 28-V 3er párrafo)
  | 'viatico_rfc_operador'  // viático a nombre de una persona: válido si es el operador (RLISR 57)
  | 'factura_por_vencer'   // ticket de portal sin timbrar y con la ventana cerrándose
  | 'comprobante_no_fiscal' // el papel dice de sí mismo que no lo es → no ampara deducción (CFF 29-A)
  | 'diesel_desviacion'    // consumo de diésel fuera del rango esperado
  | 'litros_no_coinciden'  // los litros del XML que entregó el chofer (o llegó por correo) no son los del ticket → no cuentan para el estímulo hasta que la oficina los confirme
  | 'tarjeta_no_empresa'   // diésel pagado con tarjeta/monedero y la flota DECLARÓ que no es de la empresa (o que el chofer paga y se le reembolsa) → no acredita litros (LIF 20-A fr. IV)
  | 'tarjeta_sin_declarar'  // lo mismo, pero la flota todavía NO contestó de quién es la tarjeta: se resuelve contestando el perfil, no decidiendo el viaje
  | 'permiso_cre_no_verificable' // CFDI de combustible: el permiso CRE del proveedor no se valida (LISR 27-III / RFA 2026 2.9) → a revisión, no baja la cubeta
  // RFA 2026 regla 2.9 — la facilidad del 15% de combustible en efectivo (deber ser):
  | 'combustible_efectivo_dentro15' // efectivo DENTRO del 15% del ejercicio y flota elegible → deducible, con el contador a la vista
  | 'efectivo_sobre_15'      // efectivo que EXCEDE el 15% del ejercicio → el excedente no deducible
  | 'efectivo_no_elegible'   // flota declaró que NO califica (dedicación o régimen) → el efectivo no se deduce (LISR 27-III)
  | 'consumo_bar'           // la razón social o el producto del ticket de alimentación parece un BAR → LISR 28-XX lo hace 0% deducible — a confirmar, no se afirma
  | 'ticket_monedero'       // foto de bomba de una carga de monedero: evidencia operativa, no factura de estación (RMF 3.3.1.7)
  | 'oposicion_titular';     // el operador ejerció su oposición a la decisión automatizada (LFPDPPP 26-II) → una persona DEBE cerrar esta liquidación

/** Una diferencia detectada por el Módulo 2 (Cuadre). */
export interface Diferencia {
  tipo: TipoDiferencia;
  concepto?: ConceptoGasto;
  esperado?: number;
  real?: number;
  monto: number;           // impacto en pesos (+ a favor empresa)
  nota: string;            // explicación legible para el operador/gerente
  gastoId?: string;
}

export type EstatusLiquidacion = 'cuadrada' | 'con_diferencias' | 'revisar';

/**
 * LO QUE FIRMÓ UNA PERSONA — no es lo mismo que `EstatusLiquidacion` (mig.
 * 0299, auditoría 24 · BLOQ-6).
 *
 * `estatus` es el veredicto del MOTOR («cuadró», «hay diferencias», «revísala»);
 * `revision` es el de la PERSONA. Una liquidación puede estar `cuadrada` y
 * seguir `pendiente` de firma, o estar `con_diferencias` y ya `aprobada`
 * porque el contralor las dio por buenas. Quien contabilice por `estatus`
 * asienta cierres que nadie firmó.
 *
 * `pendiente` es el estado de nacimiento (salvo que cuadre sola, que nace
 * `aprobada` con `revisadaPor` vacío = la firmó el motor).
 */
export type RevisionLiquidacion = 'pendiente' | 'aprobada' | 'ajustada' | 'rechazada';

/** Resultado del cuadre — lo que consume el PDF y el export a ERP. */
export interface Liquidacion {
  id: string;
  viajeId: string;
  totalComprobado: number;
  totalAnticipo: number;
  diferencia: number;      // + a favor empresa, - a favor operador
  estatus: EstatusLiquidacion;
  diferencias: Diferencia[];
  gastos: Gasto[];
  // ── Deducibilidad: las tres cubetas SIEMPRE suman totalComprobado ───────────
  totalDeducible: number;    // lo que sí se puede deducir para ISR
  totalNoDeducible: number;  // lo que se perdió (incluye solo el EXCEDENTE del viático)
  /** Combustible en efectivo: deducible hasta el 15% del ejercicio (RFA 2026
   *  regla 2.9). No es deducible ni perdido hasta que el contador del 15% exista. */
  totalPorConfirmar: number;
  /**
   * DEPRECADO como cifra de venta: se deja en 0. El estímulo del LIF 2026 art.
   * 20-A es cuota semanal disminuida × litros, y sin el acuerdo del DOF no se
   * puede calcular. Ver `litrosDieselAcreditables`.
   */
  iepsAcreditable: number;
  /** Litros de diésel que cumplen clave de producto Y medio de pago (LIF 20-A-IV). */
  litrosDieselAcreditables: number; // Σ IEPS de diésel de CFDI deducibles → estímulo vs ISR (LIF 2026 Art. 20)
  ivaAcreditable: number;  // Σ IVA de CFDI deducibles (LIVA art. 5)
  peajeAcreditable: number; // Σ SubTotal de casetas × factor (0.5) → estímulo de peaje (LIF 2026 Art. 20-A)
  creadaEn: string;        // ISO
  // ── La firma humana (0299). Aditivo: lo que ya leía esta forma sigue igual ──
  /** Ver `RevisionLiquidacion`. Ausente = fila leída antes de la 0299. */
  revision?: RevisionLiquidacion;
  /** Correo de quien firmó. `null` con `revision` ≠ pendiente = la firmó el
   *  motor (cuadró sola), que NO es lo mismo que «la firmó alguien». */
  revisadaPor?: string | null;
  revisadaEn?: string | null;
  /** El motivo escrito al ajustar o rechazar (la base lo exige en esos dos). */
  motivo?: string | null;
}

export interface Viaje {
  /**
   * LFT 263 fr. I: el viaje se prolongó por causa NO imputable al operador.
   * `undefined` = sin determinar, que NO es lo mismo que `false`.
   */
  demoraNoImputable?: boolean;
  id: string;
  folio?: string;
  origen?: string;
  destino?: string;
  anticipo: number;
  fechaInicio?: string;
  fechaFin?: string;
  /** El operador asignado — para resolver su RFC (RLISR 57, mig. 0080). */
  operadorId?: string;
}

export interface Operador {
  id: string;
  nombre: string;
  telefono: string;
  terminal?: string;
  /** RFC del trabajador (mig. 0080) — para la rama buena de RLISR 57. */
  rfc?: string | null;
  /** Cuándo ejerció su oposición a la decisión automatizada (LFPDPPP 26-II,
   *  mig. 0100). `null`/ausente = no ejercida. Con fecha, sus liquidaciones
   *  salen a revisión humana. */
  oposicionAutomatizada?: string | null;
  /** ¿Sigue trabajando en la flota? (auditoría 20, H2). `false` = dado de
   *  baja: no recibe viajes nuevos ni le contesta el bot de WhatsApp como
   *  operador. Opcional porque no todo lector lo pide, y `undefined` quiere
   *  decir "no se preguntó" — que NO es lo mismo que dado de baja. */
  activo?: boolean;
}
