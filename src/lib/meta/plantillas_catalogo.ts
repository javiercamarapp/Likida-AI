// ═══════════════════════════════════════════════════════════════════════════
// CATÁLOGO VERSIONADO DE PLANTILLAS DE WHATSAPP (Meta).
//
// UNA sola fuente de verdad: de aquí salen (a) los nombres que usa el código,
// (b) el documento docs/operacion/plantillas-meta.md (una prueba lo mantiene en
// sincronía), (c) el cuerpo que se manda a aprobación de Meta y (d) la
// verificación del estado de aprobación (plantillas_estado.ts).
//
// ── VERSIONADO ─────────────────────────────────────────────────────────────
// Una plantilla aprobada NO se edita: Meta no deja cambiar el texto de una
// plantilla aprobada sin volver a someterla, y cada nombre+idioma es único. Un
// cambio de texto = nombre nuevo (`..._v2`) y se retira la vieja cuando nadie la
// mande. `version` es el sufijo numérico del nombre, o 1 si no lo trae.
//
// ── HONESTIDAD SOBRE LO YA EXISTENTE ───────────────────────────────────────
// De las plantillas que el código ya manda, el repo conserva el NOMBRE y los
// PARÁMETROS que se envían, pero NO el texto exacto que Meta aprobó (se crearon a
// mano en el panel de Meta: ver docs/auditoria-back-office/CIERRE.md). Las que
// traen `textoVerificado: false` llevan un texto RECONSTRUIDO a partir de lo que
// el código manda y de lo que el aviso dice: hay que cotejarlo contra Meta con
// `scripts/verificar-plantillas-meta.ts` y corregir aquí lo que difiera. Como el
// envío solo manda parámetros, un texto de catálogo distinto del de Meta no rompe
// el envío; sí rompe la prueba de «cuerpo del catálogo = cuerpo en Meta».
//
// ── REGLAS DE META QUE VALIDA `validarCatalogo` ────────────────────────────
// Categoría UTILITY (transaccional/operativo; nunca promocional), nombre en
// minúsculas con guion bajo, variables {{1}}…{{n}} consecutivas, cuerpo ≤ 1,024
// caracteres, sin variable al inicio ni al final del cuerpo (Meta lo rechaza),
// encabezado de texto ≤ 60, botones de texto ≤ 25 caracteres y ≤ 10 botones.
// Fuente: https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/overview
//
// ── POR QUÉ NINGUNA LLEVA «PEDIR UBICACIÓN» ────────────────────────────────
// Meta no ofrece botón de solicitud de ubicación en plantillas (ver
// plantilla_payload.ts). Las plantillas del conductor que necesitan la posición
// traen un botón de respuesta rápida «Compartir ubicación»; al apretarlo el
// chofer abre la ventana y el sistema contesta con `enviarSolicitudUbicacion`.
//
// ── PAYLOAD DE LOS BOTONES DE RESPUESTA RÁPIDA ─────────────────────────────
// Convención: `<payloadPrefijo>:<viaje_id>` (≤ 128 caracteres). El webhook
// entrega ese texto como cuerpo del mensaje del botón (ver route.ts, «BOTÓN
// APRETADO»). Quien interprete el botón (Agente 5) parte por el primer `:`.
// EXCEPCIÓN: los botones de los recordatorios (`recordatorio_registrar`,
// `recordatorio_problema`) llevan además el hito al que se refieren,
// `<prefijo>:<viaje_id>:<hito>`, para que un recordatorio viejo no registre el
// hito que hoy toca (conductor/tipos.ts, `leerBotonConductor`).
// ═══════════════════════════════════════════════════════════════════════════
import type { OpcionesPlantilla, BotonPlantilla } from './plantilla_payload';

export type CategoriaPlantilla = 'UTILITY';

export type BotonCatalogo =
  | { tipo: 'QUICK_REPLY'; texto: string; payloadPrefijo: string }
  /** URL fija (sin variable). */
  | { tipo: 'URL'; texto: string; url: string };

export type EncabezadoCatalogo =
  | { tipo: 'TEXT'; texto: string; ejemplo?: string }
  | { tipo: 'DOCUMENT' }
  | { tipo: 'IMAGE' };

export type AgenteDestino =
  | 'chofer_asignacion' | 'chofer_cobranza' | 'oficina' | 'facturacion' | 'privacidad_arco'
  | 'gps' | 'asistencia' | 'mis_reglas' | 'agente5_conductor' | 'onboarding_operador' | 'vigia_cliente'
  | 'liquidacion_externa' | 'jornada' | 'agente5_ciclo';

export interface PlantillaCatalogo {
  nombre: string;
  version: number;
  /** La categoría que se PIDE al someterla. */
  categoria: CategoriaPlantilla;
  /**
   * Meta la aprobó pero la reclasificó. Se admite SOLO donde está escrito aquí: sale más cara, y WhatsApp puede no entregarla
   * (131049 tope de mercadotecnia por persona, 131050 la persona no acepta mercadotecnia). Una reclasificación que no esté
   * anotada sigue saliendo como desviación.
   */
  categoriaEnMeta?: 'MARKETING';
  /** Idioma con el que se APRUEBA y con el que hay que pedirla al enviar. */
  idioma: 'es_MX' | 'es';
  agente: AgenteDestino;
  proposito: string;
  /** Quién la usa hoy (archivo) o `null` si aún no tiene llamador. */
  llamador: string | null;
  encabezado?: EncabezadoCatalogo;
  /** Texto EXACTO del cuerpo, con {{1}}…{{n}}. */
  cuerpo: string;
  /** Un ejemplo por variable (Meta lo exige al crear la plantilla). */
  ejemplos: string[];
  /** Qué es cada variable, en orden (para el llamador y para el doc). */
  variables: string[];
  botones: BotonCatalogo[];
  /** `false` = el texto es una reconstrucción; cotejar contra Meta. */
  textoVerificado: boolean;
  estado: 'en_uso' | 'nueva_para_aprobacion';
}

const ES_MX = 'es_MX' as const;

export const CATALOGO_PLANTILLAS: readonly PlantillaCatalogo[] = [
  // ── Existentes (el código ya las manda) ─────────────────────────────────
  {
    nombre: 'viaje_asignado', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'chofer_asignacion',
    proposito: 'Avisar al chofer que le asignaron un viaje (inicia la conversación).',
    llamador: 'src/lib/likida/notificar.ts',
    cuerpo: 'Te asignaron un viaje en Likida.\n{{1}}\n{{2}}\n{{3}}\n{{4}}\nManda por aquí la foto de cada ticket. Al cerrar el viaje te llega tu liquidación.',
    ejemplos: ['Viaje F-1042', 'Ruta: Guadalajara → Monterrey', 'Salida: 02/10/2026', 'Unidad ECO-114, anticipo $3,000.00'],
    variables: ['folio', 'ruta', 'salida', 'unidad y anticipo'],
    botones: [], textoVerificado: false, estado: 'en_uso',
  },
  {
    nombre: 'viaje_asignado_confirmar_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'chofer_asignacion',
    proposito: 'N01 · Avisar al chofer que le asignaron un viaje y pedirle que lo acepte o no con un botón (sustituye a `viaje_asignado` solo en el perfil piloto).',
    llamador: 'src/lib/likida/notificar.ts',
    cuerpo: 'Hola {{1}}, tienes un viaje asignado: {{2}}, servicio de {{3}}, de {{4}} a {{5}}, con cita el {{6}}. Confirma por aquí si lo aceptas.',
    ejemplos: ['Juan', 'F-1042', 'importación', 'Nuevo Laredo', 'Monterrey', '16/10 a las 08:00'],
    variables: ['nombre del chofer', 'folio', 'tipo de servicio', 'origen', 'destino', 'cita'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Acepto el viaje', payloadPrefijo: 'viaje_acepto' },
      { tipo: 'QUICK_REPLY', texto: 'No puedo tomarlo', payloadPrefijo: 'viaje_rechazo' },
    ],
    textoVerificado: true, estado: 'en_uso',
  },
  {
    nombre: 'viaje_instrucciones_ruta_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'chofer_asignacion',
    proposito: 'N02 · Instrucciones completas del viaje (caja, cita, patio de entrega y rutas) cuando el chofer acepta y su ventana de 24 h ya cerró.',
    llamador: 'src/lib/likida/conductor/asignacion.ts',
    cuerpo: 'Instrucciones del viaje {{1}} para {{2}}: caja {{3}}, cita en {{4}} a las {{5}}, entrega en el patio {{6}}.\nRuta al punto de carga: {{7}}\nRuta al patio de entrega: {{8}}\nSi tienes dudas, responde por aquí.',
    ejemplos: ['F-1042', 'Juan', 'CJ-5521', 'Planta Zapopan', '08:00', 'Patio Norte 2', 'https://maps.app.goo.gl/abc123', 'https://maps.app.goo.gl/def456'],
    variables: ['folio', 'nombre del chofer', 'caja', 'lugar de la cita', 'hora de la cita', 'patio de entrega', 'ruta al punto de carga (o «consulta con tu supervisor»)', 'ruta al patio de entrega (o «consulta con tu supervisor»)'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Entendido', payloadPrefijo: 'instr_ok' }],
    textoVerificado: true, estado: 'en_uso',
  },
  {
    nombre: 'recordatorio_cierre', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'chofer_cobranza',
    proposito: 'Recordar al chofer que cierre su viaje (cobranza de comprobantes y recordatorio de aceptación) cuando su ventana de 24 h está cerrada.',
    llamador: 'src/lib/likida/agentes/cobranza.ts, src/lib/likida/escalar_viaje.ts',
    cuerpo: 'Recordatorio de Likida: {{1}}, tienes pendiente cerrar el viaje {{2}}. Manda por aquí los tickets que falten y escribe LISTO para recibir tu liquidación.',
    ejemplos: ['Juan Pérez', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [], textoVerificado: false, estado: 'en_uso',
  },
  {
    nombre: 'cobranza_gastos_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'chofer_cobranza',
    proposito: 'Cobranza por GASTO (Agente 7): avisar al chofer, con un solo mensaje fusionado, cuántos gastos suyos siguen sin comprobante y cuál es el primero, cuando su ventana de 24 h está cerrada.',
    llamador: 'src/lib/likida/agentes/cobranza_gasto.ts',
    cuerpo: 'Recordatorio de Likida: {{1}}, tienes pendientes los comprobantes de {{2}} de tus gastos. El primero: {{3}}. Manda por aquí la foto del ticket o el XML de la factura.',
    ejemplos: ['Juan Pérez', '2', 'Diésel $1,200.00 del 29 sept: falta la factura (CFDI)'],
    variables: ['nombre del chofer', 'cuántos gastos', 'el gasto más atrasado y qué comprobante le falta (una sola línea)'],
    botones: [], textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'aviso_operacion_v1', version: 1, categoria: 'UTILITY', categoriaEnMeta: 'MARKETING', idioma: ES_MX, agente: 'oficina',
    proposito: 'Aviso genérico de operación al jefe/oficina cuando su ventana está cerrada (asistencia, cierre de liquidación).',
    llamador: 'src/lib/meta/aviso_oficina.ts',
    cuerpo: 'Aviso de operación de {{1}}: {{2}}. Detalle en {{3}}. Likida.',
    ejemplos: ['Juan Pérez', 'sigue reportando lesionados', 'https://app.likida.ai/dashboard/asistencia'],
    variables: ['chofer', 'resumen (≤ 60 caracteres)', 'liga al panel o al mapa'],
    botones: [], textoVerificado: false, estado: 'en_uso',
  },
  {
    nombre: 'plazo_factura', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'facturacion',
    proposito: 'Avisar que hay tickets con plazo de facturación por vencer (respaldo fuera de ventana).',
    llamador: 'src/lib/likida/facturacion/avisar.ts',
    cuerpo: 'Tienes {{1}} ticket(s) con plazo de facturación por vencer. Entra a tu panel de Likida para revisarlos.',
    ejemplos: ['3'],
    variables: ['cuántos tickets'],
    botones: [], textoVerificado: false, estado: 'en_uso',
  },
  {
    nombre: 'respuesta_arco_v2', version: 2, categoria: 'UTILITY', idioma: 'es', agente: 'privacidad_arco',
    proposito: 'Entregar la respuesta a una solicitud ARCO cuando el titular está fuera de la ventana. OJO: se aprobó en idioma `es`, no `es_MX` (client.ts).',
    llamador: 'src/lib/meta/client.ts (enviarRespuestaArco)',
    cuerpo: 'Respuesta a tu solicitud de derechos ARCO de parte de {{1}}: {{2}} Si tienes dudas, responde a este mensaje.',
    ejemplos: ['Transportes del Norte SA de CV', 'tu solicitud fue atendida'],
    variables: ['razón social de la flota', 'resolución'],
    botones: [], textoVerificado: false, estado: 'en_uso',
  },
  {
    nombre: 'gps_alerta_critica', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'gps',
    proposito: 'Alerta GPS crítica con botón de acuse (se encola en wa_outbox con llave de idempotencia).',
    llamador: 'src/lib/meta/client.ts (encolarBotonesWhatsApp)',
    cuerpo: 'Alerta GPS de Likida: {{1}} Responde con el botón para acusar de recibido.',
    ejemplos: ['La unidad ECO-114 salió de su geocerca a las 02:10.'],
    variables: ['texto de la alerta'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Enterado', payloadPrefijo: 'gps_ack' }],
    textoVerificado: false, estado: 'en_uso',
  },
  {
    nombre: 'siniestro_reportado_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'asistencia',
    proposito: 'Avisar de una incidencia en carretera al jefe (fase 0 de asistencia).',
    llamador: 'src/lib/likida/asistencia_wa.ts',
    cuerpo: 'Incidencia en carretera: {{1}} reportó una incidencia. Tipo: {{2}}. Última ubicación conocida: {{3}}. Responde este mensaje para coordinar la atención.',
    ejemplos: ['Juan Pérez', 'choque', 'Carretera 180, km 45, cerca de Valladolid'],
    variables: ['chofer', 'tipo de incidencia', 'última ubicación'],
    botones: [], textoVerificado: true, estado: 'en_uso',
  },
  {
    nombre: 'siniestro_sin_atender_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'asistencia',
    proposito: 'Escalar una incidencia que lleva tiempo sin atenderse.',
    llamador: 'src/lib/likida/asistencia_escalamiento.ts',
    cuerpo: 'La incidencia de {{1}} sigue sin atenderse desde hace {{2}}. Último estado: {{3}}. Responde este mensaje ahora para tomar el caso.',
    ejemplos: ['Juan Pérez', '10 minutos', 'N2, sin respuesta del jefe'],
    variables: ['chofer', 'tiempo sin atender', 'último estado'],
    botones: [], textoVerificado: true, estado: 'en_uso',
  },

  // ── Nuevas ──────────────────────────────────────────────────────────────
  {
    nombre: 'regla_aviso_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'mis_reglas',
    proposito: 'Respaldo de «Mis reglas»: la regla que la flota confirmó encontró casos nuevos y su ventana de 24 h está cerrada.',
    llamador: 'src/lib/likida/reglas/vigilante.ts',
    cuerpo: 'Tu regla de Likida encontró {{1}} caso(s) nuevo(s): {{2}} Revisa el detalle de cada caso en «Mis reglas» ({{3}}).',
    ejemplos: ['2', 'avisarte cuando entre un comprobante de casetas por más de $3,000.00.', 'https://app.likida.ai/dashboard/reglas'],
    variables: ['número de casos nuevos', 'frase que la persona confirmó (≤ 120 caracteres)', 'liga a «Mis reglas»'],
    botones: [], textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_solicitud_llegada_carga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Pedir al chofer que reporte su llegada a cargar (cita de carga próxima).',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, tu viaje {{2}} tiene cita de carga en {{3}} a las {{4}}. Cuando llegues, toca «Ya llegué» para registrar tu llegada.',
    ejemplos: ['Juan', 'F-1042', 'Planta Zapopan', '08:00'],
    variables: ['nombre del chofer', 'folio', 'lugar de carga', 'hora de la cita'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya llegué', payloadPrefijo: 'hito_llegada_carga' },
      { tipo: 'QUICK_REPLY', texto: 'Voy con retraso', payloadPrefijo: 'hito_retraso_carga' },
      { tipo: 'QUICK_REPLY', texto: 'Compartir ubicación', payloadPrefijo: 'pedir_ubicacion' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_contacto_anden_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Pedir al chofer el contacto en andén una vez que llegó a cargar.',
    llamador: 'src/lib/likida/conductor/alertas_llegada.ts',
    cuerpo: 'Hola {{1}}, ya registramos tu llegada a {{2}} del viaje {{3}}. Responde con el nombre y teléfono de la persona que te recibe en el andén, o toca «Aún no tengo contacto».',
    ejemplos: ['Juan', 'Planta Zapopan', 'F-1042'],
    variables: ['nombre del chofer', 'lugar', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Aún no tengo contacto', payloadPrefijo: 'hito_sin_contacto_anden' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_rampa_descarga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'Preguntar al llegar a descargar si ya le asignaron rampa (respaldo fuera de la ventana de 24 h).',
    llamador: 'src/lib/likida/conductor/alertas_llegada.ts',
    cuerpo: 'Hola {{1}}, sobre la entrega del viaje {{2}}: ¿ya te asignaron rampa de descarga? Toca una opción.',
    ejemplos: ['Juan', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Sí, me dieron rampa', payloadPrefijo: 'rampa_estado_si' },
      { tipo: 'QUICK_REPLY', texto: 'No', payloadPrefijo: 'rampa_estado_no' },
      { tipo: 'QUICK_REPLY', texto: 'Más opciones', payloadPrefijo: 'rampa_mas' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_como_descarga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'Pregunta opcional de cómo descarga cuando no hay rampa (respaldo fuera de la ventana de 24 h).',
    llamador: 'src/lib/likida/conductor/alertas_llegada.ts',
    cuerpo: 'Hola {{1}}, en el viaje {{2}} anotamos una entrega sin rampa. Si quieres, responde cómo descargas, por ejemplo a pie de calle o a granel. Es opcional.',
    ejemplos: ['Juan', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Omitir', payloadPrefijo: 'rampa_como_omitir' }],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_salida_carga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Confirmar la salida de la carga (y pedir la foto de la carta porte o remisión).',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, ¿ya saliste de la carga del viaje {{2}}? Toca «Ya salí» para registrar tu salida y manda por aquí la foto de tu carta porte o remisión.',
    ejemplos: ['Juan', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya salí', payloadPrefijo: 'hito_salida_carga' },
      { tipo: 'QUICK_REPLY', texto: 'Sigo cargando', payloadPrefijo: 'hito_sigue_cargando' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_llegada_descarga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Pedir que reporte su llegada al destino de descarga.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, tu viaje {{2}} descarga en {{3}}. Cuando llegues, toca «Ya llegué» para registrar tu llegada.',
    ejemplos: ['Juan', 'F-1042', 'CEDIS Monterrey'],
    variables: ['nombre del chofer', 'folio', 'lugar de descarga'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya llegué', payloadPrefijo: 'hito_llegada_descarga' },
      { tipo: 'QUICK_REPLY', texto: 'Compartir ubicación', payloadPrefijo: 'pedir_ubicacion' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_salida_descarga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Confirmar el fin de la descarga y pedir la foto del comprobante de entrega (POD).',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, ¿ya terminaste de descargar el viaje {{2}}? Toca «Ya salí» para registrar tu salida y manda por aquí la foto del comprobante de entrega.',
    ejemplos: ['Juan', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya salí', payloadPrefijo: 'hito_salida_descarga' },
      { tipo: 'QUICK_REPLY', texto: 'Sigo descargando', payloadPrefijo: 'hito_sigue_descargando' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_recordatorio_1_v1', version: 1, categoria: 'UTILITY', categoriaEnMeta: 'MARKETING', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Recordatorio escalonado 1 de 3: un hito del viaje sigue sin registrarse.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, todavía no tenemos registrado «{{2}}» del viaje {{3}}. Toca «Registrar ahora» o responde por aquí.',
    ejemplos: ['Juan', 'tu llegada a cargar', 'F-1042'],
    variables: ['nombre del chofer', 'hito pendiente', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Registrar ahora', payloadPrefijo: 'recordatorio_registrar' },
      { tipo: 'QUICK_REPLY', texto: 'Tengo un problema', payloadPrefijo: 'recordatorio_problema' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_recordatorio_2_v1', version: 1, categoria: 'UTILITY', categoriaEnMeta: 'MARKETING', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Recordatorio escalonado 2 de 3.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, segundo aviso: sigue pendiente «{{2}}» del viaje {{3}} desde hace {{4}}. Si ya lo hiciste, toca «Registrar ahora»; si tienes un problema, dinos qué pasó.',
    ejemplos: ['Juan', 'tu salida de la carga', 'F-1042', '30 minutos'],
    variables: ['nombre del chofer', 'hito pendiente', 'folio', 'tiempo pendiente'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Registrar ahora', payloadPrefijo: 'recordatorio_registrar' },
      { tipo: 'QUICK_REPLY', texto: 'Tengo un problema', payloadPrefijo: 'recordatorio_problema' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_recordatorio_3_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Recordatorio escalonado 3 de 3: último aviso antes de escalar al jefe de tráfico.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, último aviso antes de avisar a tu jefe de tráfico: «{{2}}» del viaje {{3}} sigue pendiente desde hace {{4}}. Responde ahora para evitar la escalación.',
    ejemplos: ['Juan', 'tu llegada a descarga', 'F-1042', '1 hora'],
    variables: ['nombre del chofer', 'hito pendiente', 'folio', 'tiempo pendiente'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Registrar ahora', payloadPrefijo: 'recordatorio_registrar' },
      { tipo: 'QUICK_REPLY', texto: 'Tengo un problema', payloadPrefijo: 'recordatorio_problema' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_llegada_carga_sin_cita_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Pedir al chofer que reporte su llegada a cargar cuando el viaje NO trae cita de carga capturada.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, tu viaje {{2}} carga en {{3}}. Cuando llegues, toca «Ya llegué» para registrar tu llegada.',
    ejemplos: ['Juan', 'F-1042', 'Planta Zapopan'],
    variables: ['nombre del chofer', 'folio', 'lugar de carga'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya llegué', payloadPrefijo: 'hito_llegada_carga' },
      { tipo: 'QUICK_REPLY', texto: 'Voy con retraso', payloadPrefijo: 'hito_retraso_carga' },
      { tipo: 'QUICK_REPLY', texto: 'Compartir ubicación', payloadPrefijo: 'pedir_ubicacion' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_solicitud_regreso_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Preguntar al chofer si ya va de regreso (hito de regreso) después de la descarga.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Hola {{1}}, ya registramos tu salida de la descarga del viaje {{2}}. Cuando vayas de regreso, toca «Voy de regreso» para avisarnos.',
    ejemplos: ['Juan', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Voy de regreso', payloadPrefijo: 'hito_regreso' },
      { tipo: 'QUICK_REPLY', texto: 'Aún no', payloadPrefijo: 'hito_aun_no_regreso' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'convenio_instrucciones_despacho_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Al despachar el viaje: las instrucciones de operación del convenio del cliente (puerta, con quién reportarse, documentos, peculiaridades), una sola línea.',
    llamador: 'src/lib/likida/convenios/envio.ts',
    cuerpo: 'Hola {{1}}, estas son las instrucciones de tu viaje {{2}} ({{3}}): {{4}} Si tienes dudas, escríbeme «¿por dónde entro?» o avisa a tu jefe de tráfico.',
    ejemplos: ['Juan', 'F-1042', 'Planta Zapopan → CEDIS Tlaquepaque', 'Por dónde entras: puerta 3, lado poniente · Con quién te reportas: caseta de vigilancia'],
    variables: ['nombre del chofer', 'folio', 'ruta origen → destino', 'instrucciones en una línea'],
    botones: [],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'convenio_instrucciones_acercamiento_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Al acercarse a la planta (geocerca): recordar al chofer las instrucciones de ESA planta, una sola línea.',
    llamador: 'src/lib/likida/convenios/acercamiento.ts',
    cuerpo: 'Hola {{1}}, ya vas llegando a {{2}} (viaje {{3}}). Recuerda: {{4}} Cualquier duda, avisa a tu jefe de tráfico.',
    ejemplos: ['Juan', 'Planta Zapopan', 'F-1042', 'Por dónde entras: puerta 3, lado poniente · Documentos que llevas: carta porte y orden de compra'],
    variables: ['nombre del chofer', 'planta', 'folio', 'instrucciones en una línea'],
    botones: [],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'aviso_jefe_trafico_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Escalación al jefe de tráfico: un chofer no registró un hito tras los tres recordatorios.',
    llamador: 'src/lib/likida/conductor/ejecutor.ts',
    cuerpo: 'Atención, jefe de tráfico: {{1}} no ha registrado «{{2}}» del viaje {{3}} ({{4}}). Última ubicación conocida: {{5}}. Revísalo en el tablero o llámale.',
    ejemplos: ['Juan Pérez', 'su llegada a descarga', 'F-1042', 'sin respuesta a 3 recordatorios', 'Carretera 15D km 120'],
    variables: ['chofer', 'hito pendiente', 'folio', 'motivo de la escalación', 'última ubicación conocida'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya lo atiendo', payloadPrefijo: 'jefe_atiendo' },
      { tipo: 'URL', texto: 'Abrir tablero', url: 'https://app.likida.ai/dashboard/despacho' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_llegada_sin_confirmar_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Avisar al jefe de tráfico que un chofer dijo «ya llegué» y ninguna posición lo respalda (o el viaje no tiene sitio contra el cual compararlo). Apagado por omisión: lo enciende cada flota en la configuración del Conductor.',
    llamador: 'src/lib/likida/conductor/alertas_llegada.ts',
    cuerpo: 'Aviso para el jefe de tráfico: {{1}} avisó que llegó a {{2}} (viaje {{3}}) y {{4}}. Revísalo en el tablero de hitos de Likida antes de darlo por bueno.',
    ejemplos: ['Juan Pérez', 'la carga de Planta Zapopan', 'F-1042', 'ninguna posición la respalda todavía'],
    variables: ['chofer', 'carga o descarga, con el sitio', 'folio', 'por qué quedó sin confirmar (una línea)'],
    botones: [],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_senal_vida_v1', version: 1, categoria: 'UTILITY', categoriaEnMeta: 'MARKETING', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Preguntarle al chofer «¿sigues bien?» cuando el GPS de su tractor en tránsito queda sin reportar o detenido fuera de un sitio (primer y segundo aviso). Apagado por omisión: lo enciende cada flota en la configuración del Conductor.',
    llamador: 'src/lib/likida/conductor/senal_vida.ts',
    cuerpo: 'Hola {{1}}, sobre tu viaje {{2}}: {{3}}. ¿Sigues bien? Toca un botón para avisarnos.',
    ejemplos: ['Juan', 'F-1042', 'no recibimos la señal del GPS de tu unidad desde hace 1 hora'],
    variables: ['nombre del chofer', 'folio', 'qué se ve (una línea; en el segundo aviso empieza con «segundo aviso:» y termina con «Si no contestas, aviso al jefe de tráfico»)'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Sí, estoy', payloadPrefijo: 'senal_vida_estoy' },
      { tipo: 'QUICK_REPLY', texto: 'Voy a cargar', payloadPrefijo: 'senal_vida_cargar' },
      { tipo: 'QUICK_REPLY', texto: 'Estoy bien', payloadPrefijo: 'senal_vida_bien' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'aviso_jefe_senal_vida_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_conductor',
    proposito: 'Escalación al jefe de tráfico: el chofer de un tractor en tránsito no contestó los dos avisos de «sin señal de vida». Apagado por omisión (misma perilla que el aviso al chofer).',
    llamador: 'src/lib/likida/conductor/senal_vida.ts',
    cuerpo: 'Atención, jefe de tráfico: no hay señal de vida de {{1}} en el viaje {{2}} ({{3}}). Última ubicación conocida: {{4}}. Llámale o revisa el tablero.',
    ejemplos: ['Juan Pérez', 'F-1042', 'el GPS no reporta desde hace 1 hora; se le avisó dos veces sin respuesta', 'hace 52 min: https://maps.google.com/?q=20.67000,-103.35000'],
    variables: ['chofer', 'folio', 'qué se ve y qué pasó con los avisos al chofer', 'última ubicación conocida'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya lo atiendo', payloadPrefijo: 'jefe_atiendo' },
      { tipo: 'URL', texto: 'Abrir tablero', url: 'https://app.likida.ai/dashboard/despacho' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  // ── Agente 5 — ciclo del conductor con botones (T-A5-59, N03–N12 de la reunión del 15-oct) ──
  // N01 y N02 ya están arriba (`viaje_asignado_confirmar_v1`, `viaje_instrucciones_ruta_v1`). Estas no tienen llamador todavía:
  // las cablea cada tarea de su ficha (T-A5-39, 44, 45, 46, 51, 53…). Meta: ver `ESTADO_PROVEEDOR_CICLO`.
  {
    nombre: 'viaje_gastos_etc_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N03 · Preguntar antes de iniciar el viaje si el chofer requiere gastos de viaje o ETC para generar su vale. Solo flotas con la perilla (requiere definir qué es ETC).',
    llamador: 'src/lib/likida/conductor/gastos_etc.ts',
    cuerpo: 'Hola {{1}}, antes de iniciar el viaje {{2}} necesitamos saber si requieres gastos de viaje o ETC para generar tu vale. Elige una opción.',
    ejemplos: ['Juan', 'F-1042'],
    variables: ['nombre del chofer', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Sí, necesito gastos', payloadPrefijo: 'gastos_si' },
      { tipo: 'QUICK_REPLY', texto: 'No necesito', payloadPrefijo: 'gastos_no' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_foto_sello_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N04 · Pedir la foto del sello de la caja antes de salir y el botón «Ya salí» que registra el inicio del viaje; se manda con la unidad detenida en el patio.',
    llamador: null,
    cuerpo: 'Hola {{1}}, antes de salir con el viaje {{2}} envía por aquí una foto clara del sello de la caja {{3}}. Después toca «Ya salí» para registrar el inicio de tu viaje.',
    ejemplos: ['Juan', 'F-1042', 'CJ-5521'],
    variables: ['nombre del chofer', 'folio', 'caja'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya salí', payloadPrefijo: 'inicio_viaje' },
      { tipo: 'QUICK_REPLY', texto: 'Tengo un problema', payloadPrefijo: 'inicio_problema' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_detencion_sin_aviso_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N05 · Preguntar por una detención sin parada registrada; solo si el GPS confirma detención por encima del umbral, nunca en movimiento.',
    llamador: 'src/lib/likida/conductor/deteccion_parada.ts',
    cuerpo: 'Hola {{1}}, tu unidad del viaje {{2}} lleva {{3}} minutos detenida y no registramos una parada. ¿Todo bien? Elige una opción.',
    ejemplos: ['Juan', 'F-1042', '15'],
    variables: ['nombre del chofer', 'folio', 'minutos detenida'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Todo bien', payloadPrefijo: 'parada_ok' },
      { tipo: 'QUICK_REPLY', texto: 'Registrar motivo', payloadPrefijo: 'parada_motivo' },
      { tipo: 'QUICK_REPLY', texto: 'Necesito apoyo', payloadPrefijo: 'parada_apoyo' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_confirma_patio_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N06 · Pedir al chofer que confirme que está en el patio de entrega asignado antes de descargar; «otro» abre la lista de patios dentro de la ventana de 24 h.',
    llamador: null,
    cuerpo: 'Hola {{1}}, tu viaje {{2}} se entrega en el patio {{3}}. Antes de descargar, confirma si estás en ese patio.',
    ejemplos: ['Juan', 'F-1042', 'Patio Norte 2'],
    variables: ['nombre del chofer', 'folio', 'patio de entrega asignado'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Sí, es ese patio', payloadPrefijo: 'patio_ok' },
      { tipo: 'QUICK_REPLY', texto: 'Estoy en otro patio', payloadPrefijo: 'patio_otro' },
      { tipo: 'QUICK_REPLY', texto: 'Compartir ubicación', payloadPrefijo: 'pedir_ubicacion' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_estadia_descarga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N07 · Preguntar a las 2 h de la llegada si ya inició la descarga (respaldo cuando la ventana de 24 h está cerrada).',
    llamador: 'src/lib/likida/conductor/alertas_estadia.ts',
    cuerpo: 'Hola {{1}}, llevas {{2}} desde tu llegada a {{3}} con el viaje {{4}}. ¿Ya inició la descarga?',
    ejemplos: ['Juan', '2 horas', 'Planta Escobedo', 'F-1042'],
    variables: ['nombre del chofer', 'tiempo transcurrido', 'sitio de descarga', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya inició', payloadPrefijo: 'descarga_inicio' },
      { tipo: 'QUICK_REPLY', texto: 'Aún no inicia', payloadPrefijo: 'descarga_no_inicia' },
      { tipo: 'QUICK_REPLY', texto: 'Tengo un problema', payloadPrefijo: 'descarga_problema' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'aviso_supervisor_patio_distinto_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N08 · Avisar al supervisor que el operador declaró un patio distinto del asignado para la entrega.',
    llamador: 'src/lib/likida/conductor/patio_regla.ts',
    cuerpo: 'Atención, supervisor: {{1}} indica estar en el patio {{2}} con el viaje {{3}}, pero la entrega está asignada al patio {{4}}. Última ubicación conocida: {{5}}. Confirma con el operador antes de que descargue.',
    ejemplos: ['Juan Pérez', 'Patio Sur 1', 'F-1042', 'Patio Norte 2', 'Carretera 85D km 40'],
    variables: ['chofer', 'patio declarado', 'folio', 'patio asignado', 'última ubicación conocida'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya lo atiendo', payloadPrefijo: 'jefe_atiendo' },
      { tipo: 'URL', texto: 'Abrir tablero', url: 'https://app.likida.ai/dashboard/despacho' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'aviso_supervisor_estadia_descarga_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N09 · Avisar al supervisor que la descarga lleva la estadía de la pregunta de 2 h sin iniciar o sin respuesta del chofer.',
    llamador: 'src/lib/likida/conductor/alertas_estadia.ts',
    cuerpo: 'Atención, supervisor: {{1}} lleva {{2}} en {{3}} con el viaje {{4}}. Estado de la descarga: {{5}}. Se reportó con: {{6}}. Revisa la situación con el cliente.',
    ejemplos: ['Juan Pérez', '2 horas 10 minutos', 'Planta Escobedo', 'F-1042', 'el operador indica que no ha iniciado', 'Ana, andén 4'],
    variables: ['chofer', 'tiempo en el sitio', 'sitio de descarga', 'folio', 'estado de la descarga', 'contacto con quien se reportó (o «sin dato»)'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya lo atiendo', payloadPrefijo: 'jefe_atiendo' },
      { tipo: 'URL', texto: 'Abrir tablero', url: 'https://app.likida.ai/dashboard/despacho' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'aviso_supervisor_caja_cargada_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N10 · Avisar al supervisor que no recibieron la carga o que la caja regresa cargada.',
    llamador: null,
    cuerpo: 'Atención, supervisor: {{1}} reporta que en {{2}} no recibieron la carga del viaje {{3}}. Motivo indicado: {{4}}. La caja regresa cargada a {{5}}. Confirma el siguiente paso.',
    ejemplos: ['Juan Pérez', 'Planta Escobedo', 'F-1042', 'sin cita de descarga', 'Patio Norte 2'],
    variables: ['chofer', 'sitio de descarga', 'folio', 'motivo indicado', 'patio de regreso'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya lo atiendo', payloadPrefijo: 'jefe_atiendo' },
      { tipo: 'URL', texto: 'Abrir tablero', url: 'https://app.likida.ai/dashboard/despacho' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_pedir_evidencia_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N11 · Pedir al cierre los documentos que faltan según el catálogo de documentos del cliente, con la unidad detenida.',
    llamador: null,
    cuerpo: 'Hola {{1}}, para cerrar el viaje {{2}} faltan estos documentos: {{3}}. Envíalos por aquí en fotos legibles y completas. Cuando termines, toca «Ya los envié».',
    ejemplos: ['Juan', 'F-1042', 'carta porte firmada y sellada, pedimento'],
    variables: ['nombre del chofer', 'folio', 'documentos que faltan (una línea)'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Ya los envié', payloadPrefijo: 'evid_listo' },
      { tipo: 'QUICK_REPLY', texto: 'Me falta uno', payloadPrefijo: 'evid_falta' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'conductor_llegada_detectada_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'agente5_ciclo',
    proposito: 'N12 · Cortesía por geocerca: confirmar la llegada detectada con la unidad ya detenida dentro del sitio (alternativa a insistir cada cierto tiempo).',
    llamador: null,
    cuerpo: 'Hola {{1}}, detectamos que tu unidad llegó a {{2}} con el viaje {{3}}. Confirma si es correcto para registrar tu llegada.',
    ejemplos: ['Juan', 'Planta Escobedo', 'F-1042'],
    variables: ['nombre del chofer', 'sitio detectado', 'folio'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Sí, es correcto', payloadPrefijo: 'llegada_det_ok' },
      { tipo: 'QUICK_REPLY', texto: 'No es correcto', payloadPrefijo: 'llegada_det_no' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'operador_invitacion_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'onboarding_operador',
    proposito: 'Invitar al chofer recién dado de alta (alta masiva o ficha) a escribirle a Likida: inicia su conversación y abre la ventana de 24 h. Solo se manda si la flota lo confirma.',
    llamador: 'src/lib/likida/invitacion_operador.ts',
    cuerpo: 'Hola {{1}}, {{2}} te dio de alta en Likida para que mandes por WhatsApp las fotos de tus tickets y comprobantes de viaje. Responde a este mensaje con un «Hola» para empezar; aquí mismo te llegan tus viajes y tu liquidación.',
    ejemplos: ['Juan Pérez', 'Transportes del Norte'],
    variables: ['nombre del chofer', 'nombre de la flota'],
    botones: [], textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  // ── Agente 4 — Vigía de servicio al cliente (mig. 0400) ─────────────────
  {
    nombre: 'vigia_respuesta_cliente_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'vigia_cliente',
    proposito: 'Respuesta de la flota a un CLIENTE (ya aprobada por el gerente) cuando su ventana de 24 h está cerrada. Solo sale a clientes con consentimiento y sin baja.',
    llamador: 'src/lib/likida/vigia/enviar.ts',
    cuerpo: 'Respuesta de {{1}} sobre tu servicio de transporte: {{2}} Si ya no quieres recibir mensajes por este medio, responde BAJA.',
    ejemplos: ['Transportes del Norte', 'Tu viaje F-1042 va en curso; la última posición del GPS es de hace 12 minutos.'],
    variables: ['razón social de la flota', 'texto de la respuesta (≤ 300 caracteres, sin saltos de línea)'],
    botones: [], textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'vigia_aprobacion_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'vigia_cliente',
    proposito: 'Pedir al gerente, con un toque, que apruebe la respuesta que el Vigía redactó para un cliente (respaldo fuera de su ventana de 24 h).',
    llamador: 'src/lib/likida/vigia/avisos.ts',
    cuerpo: 'Vigía de servicio: {{1}} escribió «{{2}}». Respuesta propuesta: «{{3}}». ¿La envío?',
    ejemplos: ['Compras Acme', '¿Dónde va mi viaje F-1042?', 'Tu viaje F-1042 va en curso; última posición hace 12 minutos.'],
    variables: ['cliente', 'mensaje del cliente (≤ 160 caracteres)', 'respuesta propuesta (≤ 280 caracteres)'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Enviar', payloadPrefijo: 'vig_ok' },
      { tipo: 'QUICK_REPLY', texto: 'No enviar', payloadPrefijo: 'vig_no' },
      { tipo: 'QUICK_REPLY', texto: 'Yo me encargo', payloadPrefijo: 'vig_tomo' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'vigia_escalamiento_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'vigia_cliente',
    proposito: 'Escalar al gerente responsable (nivel 1) o al dueño (nivel 2) un cliente molesto, que pide un humano o que lleva más del SLA sin respuesta.',
    llamador: 'src/lib/likida/vigia/avisos.ts',
    cuerpo: 'Vigía de servicio: el cliente {{1}} necesita atención, {{2}}. Nivel {{3}} de escalamiento. Revísalo en {{4}} o toca «Yo me encargo».',
    ejemplos: ['Compras Acme', 'lleva 45 minutos sin respuesta', '1', 'https://app.likida.ai/dashboard/agentes/vigia'],
    variables: ['cliente', 'motivo (sin respuesta, molestia, pide un humano…)', 'nivel (1 o 2)', 'liga al tablero del Vigía'],
    botones: [{ tipo: 'QUICK_REPLY', texto: 'Yo me encargo', payloadPrefijo: 'vig_tomo' }],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'vigia_aviso_viaje_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'vigia_cliente',
    proposito: 'Aviso proactivo al CLIENTE de la caja, la unidad y el operador asignados a su servicio (canal 1:1 fuera de su ventana de 24 h). La licencia y el teléfono NUNCA van en la plantilla: solo como texto dentro de la ventana y con la política habilitada.',
    llamador: 'src/lib/likida/vigia/aviso/entrega.ts',
    cuerpo: 'Aviso de viaje de {{1}}: asignamos {{2}} (caja) con {{3}} (unidad) y {{4}} (operador) para tu cita del {{5}}. Responde a este mensaje si algo no coincide.',
    ejemplos: ['Transportes del Norte', 'caja CJ-101, placas 11AA22', 'unidad U-101, placas 33BB44', 'Operador Demo', '02/10/2026 07:00'],
    variables: ['razón social de la flota', 'caja y placas (una sola línea)', 'unidad y placas (una sola línea)', 'nombre del operador', 'hora de la cita'],
    botones: [], textoVerificado: false, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'vigia_aviso_cambio_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'vigia_cliente',
    proposito: 'Actualización al CLIENTE cuando cambió la caja, la unidad o el operador de un servicio ya avisado (canal 1:1 fuera de su ventana de 24 h). Mismas variables que el aviso de viaje; sin licencia ni teléfono.',
    llamador: 'src/lib/likida/vigia/aviso/entrega.ts',
    cuerpo: 'Actualización del aviso de viaje de {{1}}: la asignación quedó con {{2}} (caja), {{3}} (unidad) y {{4}} (operador) para tu cita del {{5}}. Responde a este mensaje si algo no coincide.',
    ejemplos: ['Transportes del Norte', 'caja CJ-101, placas 11AA22', 'unidad U-205, placas 55CC66', 'Operador Demo', '02/10/2026 07:00'],
    variables: ['razón social de la flota', 'caja y placas (una sola línea)', 'unidad y placas (una sola línea)', 'nombre del operador', 'hora de la cita'],
    botones: [], textoVerificado: false, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'liquidacion_externa_v1', version: 1, categoria: 'UTILITY', idioma: ES_MX, agente: 'liquidacion_externa',
    proposito: 'Entregar al chofer la liquidación que calculó el SAP/TMS de la flota (PDF en el encabezado) cuando su ventana de 24 h está cerrada.',
    llamador: 'src/lib/likida/liquidacion_externa/entrega.ts',
    encabezado: { tipo: 'DOCUMENT' },
    cuerpo: 'Hola {{1}}, esta es tu liquidación de {{2}}. Periodo: {{3}}. Total: {{4}}. El detalle va en el PDF. ¿Te cuadra? Responde con un botón.',
    ejemplos: ['Juan', 'SAP', '01/09/2026 al 07/09/2026', '$2,499.75 MXN'],
    variables: ['primer nombre del chofer', 'sistema de origen de la liquidación (o «tu empresa»)', 'periodo', 'total con moneda'],
    botones: [
      { tipo: 'QUICK_REPLY', texto: 'Recibida', payloadPrefijo: 'liqext_ok' },
      { tipo: 'QUICK_REPLY', texto: 'No coincide', payloadPrefijo: 'liqext_no' },
    ],
    textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'jornada_aviso_encargado_v1', version: 1, categoria: 'UTILITY', categoriaEnMeta: 'MARKETING', idioma: ES_MX, agente: 'jornada',
    proposito: 'Avisar al encargado que la jornada en curso de un operador llegó al umbral de aviso, al umbral crítico o rebasó el tope que la flota configuró (LFT 132 fr. XXXIV, 68).',
    llamador: 'src/lib/likida/jornada/alerta_tope.ts',
    cuerpo: 'Aviso de jornada (LFT) de {{1}}: {{2}}. Horas registradas: {{3}} de un tope de {{4}}. Revísalo en {{5}}. Likida.',
    ejemplos: ['Juan Pérez', 'va al 80 % del tope', '9.6 h (al menos)', '12 h', 'https://app.likida.ai/dashboard/jornada'],
    variables: ['operador', 'frase del nivel (≤ 60 caracteres)', 'horas registradas (con «al menos» si el inicio es derivado)', 'tope en horas', 'liga al tablero de jornada'],
    botones: [], textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
  {
    nombre: 'jornada_aviso_operador_v1', version: 1, categoria: 'UTILITY', categoriaEnMeta: 'MARKETING', idioma: ES_MX, agente: 'jornada',
    proposito: 'Avisar al operador que su jornada de hoy se acerca o rebasó el tope, e indicarle cómo marcar su fin o su descanso por WhatsApp.',
    llamador: 'src/lib/likida/jornada/alerta_tope.ts',
    cuerpo: 'Hola {{1}}, tu jornada de hoy registra {{2}} de un máximo de {{3}}. Si ya terminaste, escribe «fin de mi jornada»; si vas a descansar, «voy a descansar». Aviso informativo de Likida.',
    ejemplos: ['Juan', '9.6 h', '12 h'],
    variables: ['nombre del operador', 'horas registradas', 'tope en horas'],
    botones: [], textoVerificado: true, estado: 'nueva_para_aprobacion',
  },
];

/** Nombres que usa el código (evita literales sueltos). */
/** Tope de la frase de la regla dentro de `regla_aviso_v1` ({{2}}). */
export const MAX_FRASE_REGLA_PLANTILLA = 120;

/** Los tres parámetros de `regla_aviso_v1`: casos, frase confirmada (recortada) y liga. */
export function parametrosReglaAviso(casos: number, frase: string, liga: string): [string, string, string] {
  const f = frase.replace(/\s+/g, ' ').trim();
  const corta = f.length > MAX_FRASE_REGLA_PLANTILLA ? `${f.slice(0, MAX_FRASE_REGLA_PLANTILLA - 1)}…` : f;
  return [String(Math.max(0, Math.trunc(casos))), corta || 'una de tus reglas', liga];
}

export const PLANTILLA = {
  viajeAsignado: 'viaje_asignado',
  viajeAsignadoConfirmar: 'viaje_asignado_confirmar_v1',
  viajeInstruccionesRuta: 'viaje_instrucciones_ruta_v1',
  recordatorioCierre: 'recordatorio_cierre',
  cobranzaGastos: 'cobranza_gastos_v1',
  avisoOperacion: 'aviso_operacion_v1',
  plazoFactura: 'plazo_factura',
  respuestaArco: 'respuesta_arco_v2',
  reglaAviso: 'regla_aviso_v1',
  operadorInvitacion: 'operador_invitacion_v1',
  vigiaRespuestaCliente: 'vigia_respuesta_cliente_v1',
  vigiaAprobacion: 'vigia_aprobacion_v1',
  vigiaEscalamiento: 'vigia_escalamiento_v1',
  vigiaAvisoViaje: 'vigia_aviso_viaje_v1',
  vigiaAvisoCambio: 'vigia_aviso_cambio_v1',
  liquidacionExterna: 'liquidacion_externa_v1',
  jornadaAvisoEncargado: 'jornada_aviso_encargado_v1',
  jornadaAvisoOperador: 'jornada_aviso_operador_v1',
} as const;

export function plantillaDeCatalogo(nombre: string): PlantillaCatalogo | undefined {
  return CATALOGO_PLANTILLAS.find((p) => p.nombre === nombre);
}

/** Las variables {{n}} que aparecen en un texto, en orden de aparición. */
export function variablesDeTexto(texto: string): number[] {
  return [...texto.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1]));
}

const MAX_CUERPO = 1024;
const MAX_TEXTO_BOTON = 25;
const MAX_PAYLOAD = 128;

/** Errores del catálogo contra las reglas de Meta que podemos comprobar sin red. */
export function validarCatalogo(catalogo: readonly PlantillaCatalogo[] = CATALOGO_PLANTILLAS): string[] {
  const errores: string[] = [];
  const vistos = new Set<string>();
  for (const p of catalogo) {
    const e = (m: string) => errores.push(`${p.nombre}: ${m}`);
    const clave = `${p.nombre}/${p.idioma}`;
    if (vistos.has(clave)) e('nombre+idioma repetido');
    vistos.add(clave);
    if (!/^[a-z0-9_]{1,512}$/.test(p.nombre)) e('el nombre debe ser minúsculas, dígitos y guion bajo');
    if (p.categoria !== 'UTILITY') e('solo se usan plantillas UTILITY');
    if (p.cuerpo.length === 0 || p.cuerpo.length > MAX_CUERPO) e(`el cuerpo mide ${p.cuerpo.length} (máx. ${MAX_CUERPO})`);
    const vars = variablesDeTexto(p.cuerpo);
    if (vars.some((v, i) => v !== i + 1)) e('las variables deben ser {{1}}…{{n}} consecutivas y sin repetir');
    if (vars.length !== p.ejemplos.length) e(`hay ${vars.length} variables y ${p.ejemplos.length} ejemplos`);
    if (vars.length !== p.variables.length) e(`hay ${vars.length} variables y ${p.variables.length} descripciones`);
    if (p.ejemplos.some((x) => !x.trim())) e('un ejemplo está vacío');
    if (/^\s*\{\{/.test(p.cuerpo) || /\}\}\s*$/.test(p.cuerpo)) e('Meta rechaza un cuerpo que empieza o termina con una variable');
    if (p.encabezado?.tipo === 'TEXT') {
      if (p.encabezado.texto.length > 60) e('encabezado de texto > 60');
    }
    if (p.botones.length > 10) e('más de 10 botones');
    const textos = new Set<string>();
    for (const b of p.botones) {
      if (!b.texto.trim() || b.texto.length > MAX_TEXTO_BOTON) e(`texto de botón inválido «${b.texto}»`);
      if (textos.has(b.texto)) e(`botón repetido «${b.texto}»`);
      textos.add(b.texto);
      if (b.tipo === 'QUICK_REPLY' && (!/^[a-z0-9_]+$/.test(b.payloadPrefijo) || b.payloadPrefijo.length > MAX_PAYLOAD - 38)) {
        e(`payloadPrefijo inválido «${b.payloadPrefijo}»`);
      }
      if (b.tipo === 'URL' && !/^https:\/\/[^\s{}]+$/.test(b.url)) e(`URL de botón inválida «${b.url}»`);
    }
    // Meta exige agrupar: respuestas rápidas juntas, luego CTA (URL).
    const tipos = p.botones.map((b) => b.tipo);
    const primeraUrl = tipos.indexOf('URL');
    if (primeraUrl !== -1 && tipos.slice(primeraUrl).includes('QUICK_REPLY')) e('los botones de respuesta rápida van antes que los de URL');
    if (p.nombre.endsWith(`_v${p.version}`) === false && p.version !== 1) e('la versión no coincide con el sufijo del nombre');
  }
  return errores;
}

export type ValoresEnvio = {
  /** Valores de {{1}}…{{n}} del cuerpo, en orden. */
  cuerpo?: string[];
  /** Ids a anexar a cada botón QUICK_REPLY (típicamente el id del viaje). */
  idsBotones?: string;
  /** Link o id del medio del encabezado, si la plantilla lo lleva. */
  medio?: { link: string; nombreArchivo?: string } | { id: string; nombreArchivo?: string };
};

/**
 * Convierte los valores de una plantilla del catálogo en las opciones de
 * `sendTemplate`, comprobando que el número de variables y el encabezado
 * coincidan con lo aprobado. Lanza (error de programación) si la plantilla no
 * existe o las variables no cuadran: es mejor fallar en la prueba del llamador
 * que gastar una llamada que Meta rechazará con 132000.
 */
export function opcionesDeEnvio(nombre: string, v: ValoresEnvio = {}): OpcionesPlantilla & { idioma: string } {
  const p = plantillaDeCatalogo(nombre);
  if (!p) throw new Error(`plantilla fuera del catálogo: ${nombre}`);
  const esperadas = variablesDeTexto(p.cuerpo).length;
  const dadas = v.cuerpo?.length ?? 0;
  if (esperadas !== dadas) throw new Error(`${nombre} lleva ${esperadas} variable(s) y se dieron ${dadas}`);
  const botones: BotonPlantilla[] = [];
  p.botones.forEach((b, indice) => {
    if (b.tipo !== 'QUICK_REPLY') return;
    if (!v.idsBotones) throw new Error(`${nombre}: falta idsBotones para los botones de respuesta rápida`);
    botones.push({ tipo: 'respuesta_rapida', indice, payload: `${b.payloadPrefijo}:${v.idsBotones}` });
  });
  const salida: OpcionesPlantilla & { idioma: string } = { idioma: p.idioma, parametros: v.cuerpo ?? [], botones };
  if (p.encabezado && p.encabezado.tipo !== 'TEXT') {
    if (!v.medio) throw new Error(`${nombre}: falta el medio del encabezado`);
    const m = v.medio;
    salida.encabezado = p.encabezado.tipo === 'DOCUMENT'
      ? ('link' in m ? { tipo: 'documento', link: m.link, nombreArchivo: m.nombreArchivo } : { tipo: 'documento', id: m.id, nombreArchivo: m.nombreArchivo })
      : ('link' in m ? { tipo: 'imagen', link: m.link } : { tipo: 'imagen', id: m.id });
  }
  return salida;
}

/** El texto tal como lo leería el chofer (sin botones), para vista previa y pruebas. */
export function textoRenderizado(nombre: string, cuerpo: string[]): string {
  const p = plantillaDeCatalogo(nombre);
  if (!p) throw new Error(`plantilla fuera del catálogo: ${nombre}`);
  return p.cuerpo.replace(/\{\{(\d+)\}\}/g, (_m, n: string) => cuerpo[Number(n) - 1] ?? '');
}

/** Cuerpo del POST /{waba}/message_templates para someter la plantilla a Meta. */
export function cuerpoCreacionMeta(p: PlantillaCatalogo, opciones: { headerHandle?: string } = {}): Record<string, unknown> {
  const componentes: Record<string, unknown>[] = [];
  if (p.encabezado?.tipo === 'TEXT') {
    componentes.push({ type: 'HEADER', format: 'TEXT', text: p.encabezado.texto });
  } else if (p.encabezado) {
    // A37-S61-09: Meta EXIGE `example.header_handle` (un handle de Resumable
    // Upload) en los encabezados de medios (documento, imagen, video).
    componentes.push({
      type: 'HEADER', format: p.encabezado.tipo,
      ...(opciones.headerHandle ? { example: { header_handle: [opciones.headerHandle] } } : {}),
    });
  }
  componentes.push({
    type: 'BODY', text: p.cuerpo,
    ...(p.ejemplos.length > 0 ? { example: { body_text: [p.ejemplos] } } : {}),
  });
  if (p.botones.length > 0) {
    componentes.push({
      type: 'BUTTONS',
      buttons: p.botones.map((b) => (b.tipo === 'QUICK_REPLY'
        ? { type: 'QUICK_REPLY', text: b.texto }
        : { type: 'URL', text: b.texto, url: b.url })),
    });
  }
  return { name: p.nombre, language: p.idioma, category: p.categoria, components: componentes };
}
