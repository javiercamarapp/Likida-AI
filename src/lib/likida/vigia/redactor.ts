// ═══════════════════════════════════════════════════════════════════════════
// EL REDACTOR DE RESPUESTAS AL CLIENTE — con datos reales o con la verdad: «lo consulto».
//
// Regla que define al producto (CLAUDE.md: «Nunca inventar una cifra»), aplicada
// a un mensaje que sale hacia un cliente de la flota:
//
//   1. El BORRADOR se arma DETERMINISTAMENTE con lo que `ServicioEstatusViaje`
//      devolvió. Cada hora, cada folio y cada coordenada del texto sale de un
//      dato; ninguna frase promete algo que el dato no dice.
//   2. Lo que NO hay (ETA, GPS, documentos sin poder leer) no se rellena: el
//      texto dice «lo consulto con tu ejecutivo» y el borrador sale con
//      `faltantes`, que obliga a ESCALAR al gerente y a pedir aprobación.
//   3. Pulir con un modelo es OPCIONAL (`pulirBorrador`) y está guardado: el texto
//      pulido se acepta solo si (a) no trae NINGUNA cifra que el borrador y el
//      mensaje del cliente no tengan, (b) no trae ligas, correos ni teléfonos
//      nuevos, (c) conserva el folio y (d) no es más largo que el tope. Si falla
//      cualquiera, se manda el determinista. Nunca se manda «media respuesta».
//
// El riesgo (`bajo`/`medio`/`alto`) lo fija este archivo —no el modelo— y es lo
// que la política de envío (politica.ts) usa para decidir si algo puede salir sin
// aprobación humana.
// ═══════════════════════════════════════════════════════════════════════════
import { fechaHoraMx } from '@/lib/formato';
import { cifrasRespaldadas, extraerNumeros } from '@/lib/agents/analista';
import { lineaLigaPortal } from './respuestas_rapidas';
import type { AdjuntoRef, Clasificacion, Intencion, Riesgo } from './tipos';
import type { EstatusViaje, ResumenViaje, TipoHitoViaje } from './estatus_viaje';

export type ViajeParaRedactar =
  | { tipo: 'uno'; estatus: EstatusViaje }
  | { tipo: 'ambiguo'; viajes: ResumenViaje[] }
  | { tipo: 'ninguno' }
  | { tipo: 'folio_no_encontrado' };

export interface EntradaRedaccion {
  clasificacion: Pick<Clasificacion, 'intencion' | 'secundarias' | 'senales'>;
  nombreContacto: string | null;
  nombreFlota: string;
  viaje: ViajeParaRedactar;
  ahora: Date;
  /** Primer mensaje que se le manda a este contacto: lleva el aviso de privacidad y cómo darse de baja. */
  primerContacto: boolean;
  avisoPrivacidadUrl: string | null;
  /** Liga al portal de seguimiento del tenant (T-A4-47). Vacío/ausente = no se añade. Solo en la respuesta de «datos de la unidad». */
  ligaPortalUrl?: string | null;
  /**
   * La respuesta rápida APROBADA por el gerente que se parece al mensaje (0647). Solo se usa cuando el Vigía no entendió el
   * mensaje («otro»); en cualquier otra intención se ignora: un dato del viaje se contesta con el dato de ese viaje.
   */
  respuestaRapida?: { id: string; tema: string; texto: string; similitud: number } | null;
  /** Modo `directo` (1039): la factura la ve una persona en el grupo, así que el saludo no la ofrece. */
  directo?: boolean;
}

export interface Borrador {
  texto: string;
  /** Datos que el cliente pidió y NO existen. No vacío = hay que escalar. */
  faltantes: string[];
  /** Cosas que una PERSONA tiene que hacer aunque el texto sea correcto (p. ej. mandar el archivo de la factura). */
  tareas: string[];
  riesgo: Riesgo;
  /** Archivos que saldrán junto con el texto (si la ventana de 24 h lo permite). Por eso el borrador es de riesgo medio: lo aprueba una persona. */
  adjuntos: Array<AdjuntoRef['clave']>;
  /** Aunque el texto salga bien, este caso lo tiene que ver una persona. */
  requiereHumano: boolean;
  /** Los datos exactos con los que se escribió (para la bitácora y la auditoría). */
  respaldo: Record<string, unknown>;
  origen: 'plantilla' | 'modelo' | 'respuesta_rapida';
}

/** Días sin novedad (alta, último registro del operador o cita) tras los que un viaje «en curso» se da por no cerrado, no por vivo. */
export const DIAS_VIAJE_SIN_CIERRE = 7;
/** Horas de una cita de llegada vencida, sin registro de llegada, tras las que tampoco se afirma dónde va el viaje. */
export const HORAS_CITA_VENCIDA = 24;

const ETAPAS_TERMINADAS: ReadonlySet<string> = new Set(['en_destino', 'descargando', 'entregado', 'regresando', 'cerrado']);

/**
 * ¿El estatus ya no es confiable para decírselo al cliente sin que lo vea una persona? Un viaje cuya fuente no manda el cierre se queda
 * «en curso» para siempre: daría como próxima una cita que ya pasó, o la ubicación de una unidad que ya va con otra carga. PURA.
 *   · `cita_vencida`: preguntó por la llegada y la hora registrada ya pasó, o pasó hace más de `HORAS_CITA_VENCIDA` (cualquier pregunta);
 *   · `viaje_sin_cierre`: más de `DIAS_VIAJE_SIN_CIERRE` días sin nada nuevo.
 * Un viaje que ya reportó su llegada se puede contar tal cual.
 */
export function vigenciaDudosa(e: EstatusViaje, intenciones: readonly Intencion[], ahora: Date): 'cita_vencida' | 'viaje_sin_cierre' | null {
  if (ETAPAS_TERMINADAS.has(e.etapa)) return null;
  const ms = (iso: string | null | undefined) => (iso ? Date.parse(iso) : NaN);
  const cita = ms(e.etaIso);
  const pasada = ahora.getTime() - cita;
  if (pasada > 0 && (intenciones.includes('eta') || pasada > HORAS_CITA_VENCIDA * 3_600_000)) return 'cita_vencida';
  const novedades = [cita, ms(e.citaCarga?.en), ms(e.ultimoHito?.en), ms(e.abiertoDesde)].filter((n) => Number.isFinite(n));
  if (novedades.length > 0 && ahora.getTime() - Math.max(...novedades) > DIAS_VIAJE_SIN_CIERRE * 86_400_000) return 'viaje_sin_cierre';
  return null;
}

export const MAX_RESPUESTA = 700;

const ETAPAS: Record<EstatusViaje['etapa'], string> = {
  en_curso: 'está en curso; el operador todavía no reporta su llegada a destino',
  en_origen: 'el operador reportó que llegó a cargar',
  en_ruta: 'la unidad salió de la carga y va en camino al destino',
  en_destino: 'el operador reportó que llegó a destino',
  descargando: 'el operador reportó que está descargando',
  entregado: 'el operador reportó que terminó de descargar',
  regresando: 'ya se entregó y la unidad va de regreso',
  cerrado: 'el viaje ya está cerrado',
};

const HITOS: Record<TipoHitoViaje, string> = {
  llegada: 'llegada a destino', descarga: 'inicio de descarga', regreso: 'salida de regreso',
  llegada_carga: 'llegada a cargar', salida_carga: 'salida de la carga',
  llegada_descarga: 'llegada a destino', salida_descarga: 'fin de la descarga',
};

/**
 * Texto de WhatsApp que viaja en una plantilla: sin saltos, sin tabuladores, sin 4 espacios seguidos.
 *
 * A60-AGEN-01: el recorte NO parte una liga, por la misma razón que `recortarSinPartirLigas` (abajo) no la parte —
 * una URL de Maps cortada sigue siendo válida y apunta a OTRO LUGAR, así que el cliente tocaría un pin que no es su
 * unidad y lo creería suyo. Antes era un `slice` ciego y este camino (plantilla, fuera de la ventana de 24 h) es
 * justo el que manda la liga de la posición medida.
 */
export function aLineaPlantilla(texto: string, tope = 300): string {
  const t = texto.replace(/[\r\n\t]+/g, ' | ').replace(/ {2,}/g, ' ').replace(/ \| (\| )+/g, ' | ').trim();
  if (t.length <= tope) return t;
  let corte = tope - 1;
  for (const m of t.matchAll(new RegExp(LIGA.source, 'g'))) {
    const ini = m.index ?? 0;
    if (ini < corte && ini + m[0].length > corte) { corte = ini; break; }
  }
  const resto = t.slice(0, corte).replace(/[\s|:(]+$/, '');
  // Si lo que queda termina en una liga COMPLETA, la «…» va separada: pegada, pasaría a ser parte de la liga.
  return /https?:\/\/\S*$/.test(resto) ? `${resto} …` : `${resto}…`;
}

function etiquetaViaje(e: Pick<EstatusViaje, 'folio' | 'origen' | 'destino'>): string {
  const ruta = e.origen && e.destino ? ` (${e.origen} → ${e.destino})` : '';
  return e.folio ? `Tu viaje ${e.folio}${ruta}` : `Tu viaje${ruta}`;
}

function minutosDesde(iso: string, ahora: Date): number | null {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.round((ahora.getTime() - t) / 60_000));
}

/** «hace 12 min» / «hace 3 h» — ambos números salen de la medición del GPS. */
function haceCuanto(min: number): string {
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `hace ${h} h` : `hace ${Math.round(h / 24)} días`;
}

/** Antigüedad máxima de la posición para decir «va por…» (T-A4-39). Más vieja: solo se dice cuándo fue y la liga. */
export const VIGENCIA_AVANCE_MIN = 30;

function duracionAprox(min: number): string {
  return min >= 60 ? `~${Math.round(min / 60)} h` : `~${Math.max(1, Math.round(min))} min`;
}

/**
 * T-A4-39: «va por <lugar>, le faltan ~<km> / ~<tiempo>», el mismo mensaje que hoy manda el ejecutivo. Solo con posición
 * vigente, destino conocido y cifras finitas y no negativas; si algo no cuadra devuelve `null` y no se inventa nada.
 * Es una estimación de distancia/tiempo, no una hora de llegada comprometida (esa sigue siendo la cita capturada).
 */
function frasesAvance(e: EstatusViaje, minPosicion: number, respaldo: Record<string, unknown>): string | null {
  const a = e.avance;
  if (!a || !e.destino || minPosicion > VIGENCIA_AVANCE_MIN) return null;
  const lugar = a.cercaDe ? a.cercaDe.replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  const km = typeof a.kmRestantes === 'number' && Number.isFinite(a.kmRestantes) && a.kmRestantes >= 0 ? Math.round(a.kmRestantes) : null;
  const t = typeof a.minRestantes === 'number' && Number.isFinite(a.minRestantes) && a.minRestantes >= 0 ? a.minRestantes : null;
  const falta = [km !== null ? `~${km} km` : null, t !== null ? duracionAprox(t) : null].filter((x): x is string => x !== null);
  if (!lugar && falta.length === 0) return null;
  respaldo.avance = { cercaDe: lugar || null, kmRestantes: km, minRestantes: t };
  const va = lugar ? `Va por ${lugar}` : 'Va en camino';
  const resto = falta.length > 0 ? `, le faltan ${falta.join(' / ')}` : '';
  return `${va}${resto} a ${e.destino} (estimado por GPS, no es hora de llegada).`;
}

/** Etapas en las que la unidad ya descargó: su posición deja de ser información del cliente. */
const ETAPAS_SIN_POSICION: ReadonlySet<string> = new Set(['descargando', 'entregado', 'regresando', 'cerrado']);

function seccionUbicacion(e: EstatusViaje, ahora: Date, faltantes: string[], respaldo: Record<string, unknown>): string {
  const partes: string[] = [`${etiquetaViaje(e)}: ${ETAPAS[e.etapa]}.`];
  if (e.ultimoHito) {
    // La hora es la del reporte del operador (o de la oficina), no una medición del GPS: se dice así.
    partes.push(`Último registro del operador: ${HITOS[e.ultimoHito.tipo]} el ${fechaHoraMx(e.ultimoHito.en)}.`);
    respaldo.ultimoHito = e.ultimoHito;
  }
  if (e.enAnden) {
    const donde = e.enAnden.lugar === 'carga' ? 'la carga' : 'la descarga';
    partes.push(e.enAnden.desde ? `Sigue en ${donde} desde las ${fechaHoraMx(e.enAnden.desde)}.` : `Sigue en ${donde}.`);
    respaldo.enAnden = e.enAnden;
  }
  if (e.posicion && ETAPAS_SIN_POSICION.has(e.etapa)) {
    // A37-S59-07: tras la descarga la unidad ya puede ir con la carga de otro cliente; su posición en vivo ya no es de este viaje.
    partes.push('Como la unidad ya no va en camino con tu carga, no comparto la ubicación de la unidad.');
  } else if (e.posicion) {
    const min = minutosDesde(e.posicion.medidaEn, ahora);
    const liga = `https://maps.google.com/?q=${e.posicion.lat.toFixed(5)},${e.posicion.lng.toFixed(5)}`;
    respaldo.posicion = e.posicion;
    if (min === null) {
      faltantes.push('posicion_sin_hora');
      partes.push('Tengo una posición de la unidad pero no su hora de medición, así que no la comparto.');
    } else if (min > 120) {
      partes.push(`La última posición del GPS es ${haceCuanto(min)}, no es actual: ${liga}`);
    } else {
      const avance = frasesAvance(e, min, respaldo);
      if (avance) partes.push(avance);
      partes.push(`Última posición del GPS (${haceCuanto(min)}): ${liga}`);
    }
  } else {
    faltantes.push('posicion');
    partes.push('Todavía no tengo posición GPS de la unidad.');
  }
  return partes.join(' ');
}

function seccionEta(e: EstatusViaje, faltantes: string[], respaldo: Record<string, unknown>): string {
  if (e.etaIso) {
    respaldo.eta = e.etaIso;
    respaldo.etaFuente = e.etaFuente;
    // La fuente se dice: una cita es lo pactado; una ETA es lo que tu ejecutivo capturó. Ninguna es telemetría de la unidad.
    const cuando = fechaHoraMx(e.etaIso);
    const cabeza = e.etaFuente === 'cita'
      ? `La cita de llegada a destino de ${e.folio ?? 'tu viaje'} es el ${cuando}.`
      : `Hora estimada de llegada de ${e.folio ?? 'tu viaje'}: ${cuando}.`;
    const carga = e.citaCarga && e.etapa === 'en_curso' ? ` La cita de carga es el ${fechaHoraMx(e.citaCarga.en)}.` : '';
    if (carga) respaldo.citaCarga = e.citaCarga;
    return `${cabeza}${carga} Es la que tiene registrada tu ejecutivo, no una medición del GPS.`;
  }
  // Ya llegó a destino: no hay «hora estimada» por decir, y no falta ningún dato.
  if (e.etapa === 'en_destino' || e.etapa === 'descargando' || e.etapa === 'entregado' || e.etapa === 'regresando' || e.etapa === 'cerrado') {
    return `${etiquetaViaje(e)}: ${ETAPAS[e.etapa]}, así que ya no hay hora estimada de llegada por decir.`;
  }
  faltantes.push('eta');
  return `Todavía no tengo registrada una hora estimada de llegada${e.folio ? ` para ${e.folio}` : ''}. La consulto con tu ejecutivo y te confirmo.`;
}

function seccionDocumentos(e: EstatusViaje, faltantes: string[], respaldo: Record<string, unknown>): string {
  if (e.documentos === null) {
    faltantes.push('documentos');
    return 'No pude verificar ahora qué documentos tiene pendientes tu viaje. Lo consulto con tu ejecutivo y te confirmo.';
  }
  respaldo.documentos = e.documentos;
  const pendientes = e.documentos.filter((d) => d.estado === 'pendiente').map((d) => d.nombre);
  if (e.documentos.length === 0) {
    faltantes.push('documentos');
    return 'No tengo documentos registrados para este viaje todavía. Lo consulto con tu ejecutivo.';
  }
  if (pendientes.length === 0) return 'Con lo que tengo registrado, no hay documentos pendientes en este viaje.';
  return `Documentos pendientes del viaje: ${pendientes.join(', ')}.`;
}

function seccionFacturaPod(
  e: EstatusViaje, faltantes: string[], tareas: string[], respaldo: Record<string, unknown>, adjuntos: Array<AdjuntoRef['clave']>,
): string {
  const partes: string[] = [];
  if (e.podRecibido === null) {
    faltantes.push('pod');
    partes.push('No pude verificar ahora el comprobante de entrega.');
  } else {
    respaldo.podRecibido = e.podRecibido;
    partes.push(e.podRecibido ? 'El comprobante de entrega (POD) ya está recibido.' : 'El comprobante de entrega (POD) todavía no está recibido.');
  }
  if (e.facturaEmitida === null) {
    faltantes.push('factura');
    partes.push('No pude verificar ahora el estado de la factura.');
  } else {
    respaldo.facturaEmitida = e.facturaEmitida;
    partes.push(e.facturaEmitida ? 'La factura de este viaje ya está emitida.' : 'La factura de este viaje todavía no está emitida.');
  }
  const hayPod = e.adjuntos.some((a) => a.clave === 'pod');
  if (hayPod) {
    // El archivo sale como adjunto SI la ventana de 24 h lo permite; el texto es verdad en los dos casos.
    adjuntos.push('pod');
    partes.push('Si necesitas el archivo y no te llega por aquí, tu ejecutivo te lo hace llegar.');
  } else {
    partes.push('Si necesitas el archivo, tu ejecutivo te lo hace llegar.');
    // Sin archivo que adjuntar, lo entrega una persona: queda una tarea para el gerente.
    tareas.push('entrega_de_archivo');
  }
  return partes.join(' ');
}

const ESTADO_CAJA: Record<string, string> = {
  vacia: 'vacía', cargada: 'cargada', en_patio: 'en patio', en_transito: 'en tránsito',
};

/**
 * «¿Con qué unidad/caja va? ¿Placas? ¿Quién es el operador?» (41dfb197 00:00). Dice SOLO lo que el estatus trae (y el
 * estatus solo trae lo que pasó la política de privacidad). Si falta la caja, la unidad o el operador NO se rellena: se
 * dice «lo consulto» y sube a faltante, que obliga a escalar (T-A4-27 lo dirige a servicio al cliente). Las placas y el
 * estado de la caja, si no están, se declaran «sin registrar» sin escalar por sí solas.
 */
function seccionDatosUnidad(e: EstatusViaje, faltantes: string[], respaldo: Record<string, unknown>): string {
  const lineas: string[] = [];
  const pendientes: string[] = [];
  const caja = e.caja ?? null;
  const unidad = e.unidad ?? null;
  const operador = e.operador ?? null;

  if (caja) {
    lineas.push(`Caja: ${caja}.`);
    lineas.push(e.placasCaja ? `Placas de la caja: ${e.placasCaja}.` : 'Placas de la caja: sin registrar.');
    const estado = e.estadoCaja ? ESTADO_CAJA[e.estadoCaja] : undefined;
    if (estado) lineas.push(`Estado de la caja: ${estado}.`);
  } else {
    pendientes.push('caja');
    faltantes.push('caja');
  }
  if (unidad) {
    lineas.push(`Unidad: ${unidad}.`);
    lineas.push(e.placasUnidad ? `Placas de la unidad: ${e.placasUnidad}.` : 'Placas de la unidad: sin registrar.');
  } else {
    pendientes.push('unidad');
    faltantes.push('unidad');
  }
  if (operador) lineas.push(`Operador: ${operador}.`);
  else {
    pendientes.push('operador');
    faltantes.push('operador');
  }
  respaldo.datosUnidad = { caja, unidad, conOperador: operador !== null, conPlacasCaja: !!e.placasCaja, conPlacasUnidad: !!e.placasUnidad };

  const cabeza = `${etiquetaViaje(e)}:`;
  if (lineas.length === 0) {
    return `${cabeza} todavía no tengo asignada la caja, la unidad ni el operador. Lo consulto con tu ejecutivo y te confirmo.`;
  }
  const lista = pendientes.join(', ').replace(/, ([^,]*)$/, ' ni $1');
  const cola = pendientes.length > 0 ? ` Aún no tengo registro de ${lista}: lo consulto con tu ejecutivo y te confirmo.` : '';
  return `${cabeza}\n${lineas.join('\n')}${cola}`;
}

const SALUDA = (nombre: string | null) => (nombre ? `Hola ${nombre.split(/\s+/)[0]}` : 'Hola');

function pieDePrimerContacto(nombreFlota: string, url: string | null): string {
  return `\n\nTus mensajes se atienden con apoyo de un asistente automatizado de ${nombreFlota}.${url ? ` Aviso de privacidad: ${url}.` : ''} Para dejar de recibir mensajes escribe BAJA.`;
}

/** `directo` (1039): lo que no se puede contestar aquí. No repite lo que pidió ni promete plazo; «ya le avisé» solo si el aviso salió. */
export function textoDerivacion(e: Pick<EntradaRedaccion, 'nombreContacto' | 'nombreFlota' | 'primerContacto' | 'avisoPrivacidadUrl'>, avisado: boolean): string {
  const pie = e.primerContacto ? pieDePrimerContacto(e.nombreFlota, e.avisoPrivacidadUrl) : '';
  return `${SALUDA(e.nombreContacto)}, eso no lo puedo resolver por este medio. Por favor solicítalo en tu grupo de servicio al cliente de ${e.nombreFlota}.${avisado ? ' Ya le avisé a tu coordinador.' : ''}${pie}`;
}

const DATO: readonly Intencion[] = ['ubicacion', 'eta', 'documentos', 'factura_pod', 'datos_unidad'];

/**
 * Arma el borrador determinista. PURA: mismos datos, mismo texto.
 */
export function redactarBorrador(e: EntradaRedaccion): Borrador {
  const { intencion } = e.clasificacion;
  const faltantes: string[] = [];
  const tareas: string[] = [];
  const adjuntos: Array<AdjuntoRef['clave']> = [];
  const respaldo: Record<string, unknown> = { intencion };
  const saludo = SALUDA(e.nombreContacto);
  let cuerpo: string;
  let riesgo: Riesgo = 'bajo';
  let requiereHumano = false;
  let origen: Borrador['origen'] = 'plantilla';
  let ligaPortal = '';

  const pie = e.primerContacto ? pieDePrimerContacto(e.nombreFlota, e.avisoPrivacidadUrl) : '';

  if (intencion === 'queja' || intencion === 'pide_humano') {
    cuerpo = intencion === 'queja'
      ? `${saludo}, lamento la molestia. Ya avisé a tu ejecutivo en ${e.nombreFlota} para que te atienda personalmente.`
      : `${saludo}, claro. Ya avisé a tu ejecutivo en ${e.nombreFlota} para que se comunique contigo.`;
    riesgo = 'alto'; requiereHumano = true;
  } else if (intencion === 'saludo') {
    cuerpo = `${saludo}, soy el asistente de ${e.nombreFlota}. Puedo decirte ${e.directo ? 'dónde va tu viaje, su cita de llegada o qué documentos tiene pendientes' : 'dónde va tu viaje, qué documentos tiene pendientes o el estado de tu factura'}. ¿Qué necesitas?`;
  } else if (intencion === 'otro' && e.respuestaRapida && !e.clasificacion.senales.includes('inyeccion') && !e.clasificacion.senales.includes('no_texto')) {
    // Lo que el Vigía no entendió, pero el gerente ya aprobó una respuesta para una pregunta que se le parece: va ese texto,
    // tal cual, y SIEMPRE a aprobación (riesgo medio, nunca autoenviable): el gerente ve si de verdad contesta lo que se preguntó.
    cuerpo = `${saludo}. ${e.respuestaRapida.texto}`;
    riesgo = 'medio';
    respaldo.respuestaRapidaId = e.respuestaRapida.id;
    respaldo.respuestaRapidaTema = e.respuestaRapida.tema;
    respaldo.similitud = e.respuestaRapida.similitud;
    origen = 'respuesta_rapida';
  } else if (!DATO.includes(intencion)) {
    // «otro»: no se entendió. Nada que consultar; una persona decide.
    cuerpo = `${saludo}, gracias por escribir. No logré entender tu mensaje con certeza, así que lo paso a tu ejecutivo en ${e.nombreFlota} para que te responda.`;
    riesgo = 'medio'; requiereHumano = true; faltantes.push('intencion');
  } else if (e.viaje.tipo === 'ambiguo') {
    const lista = e.viaje.viajes.map((v) => v.folio ?? 'sin folio').join(', ');
    respaldo.viajes = e.viaje.viajes.map((v) => v.folio);
    cuerpo = `${saludo}, tienes varios viajes en curso con nosotros: ${lista}. ¿De cuál quieres saber?`;
    riesgo = 'medio';
  } else if (e.viaje.tipo === 'ninguno') {
    cuerpo = `${saludo}, no encuentro un viaje en curso a tu nombre. Le pido a tu ejecutivo en ${e.nombreFlota} que lo revise y te confirme.`;
    riesgo = 'medio'; requiereHumano = true; faltantes.push('viaje');
  } else if (e.viaje.tipo === 'folio_no_encontrado') {
    // NO se dice si el folio existe en otro lado: ni confirmar ni negar lo ajeno.
    cuerpo = `${saludo}, no encuentro ese folio entre tus viajes en curso. Si me confirmas el folio o la ruta, lo reviso; también aviso a tu ejecutivo.`;
    riesgo = 'medio'; requiereHumano = true; faltantes.push('folio');
  } else {
    const estatus = e.viaje.estatus;
    respaldo.viajeId = estatus.viajeId;
    respaldo.folio = estatus.folio;
    const dudosa = vigenciaDudosa(estatus, [intencion, ...e.clasificacion.secundarias], e.ahora);
    if (dudosa) respaldo.vigenciaDudosa = dudosa;
    const secciones: string[] = [];
    for (const i of [intencion, ...e.clasificacion.secundarias]) {
      if (i === 'ubicacion') secciones.push(seccionUbicacion(estatus, e.ahora, faltantes, respaldo));
      else if (i === 'eta') secciones.push(seccionEta(estatus, faltantes, respaldo));
      else if (i === 'documentos') secciones.push(seccionDocumentos(estatus, faltantes, respaldo));
      else if (i === 'factura_pod') secciones.push(seccionFacturaPod(estatus, faltantes, tareas, respaldo, adjuntos));
      else if (i === 'datos_unidad') secciones.push(seccionDatosUnidad(estatus, faltantes, respaldo));
    }
    // Nombres, placas y números de la unidad salen tal cual del dato: siempre a aprobación de una persona.
    if (respaldo.datosUnidad) riesgo = 'medio';
    // El ETA usa la etapa como contexto cuando no hay sección de ubicación.
    if (!secciones.some((s) => s.startsWith(etiquetaViaje(estatus))) && intencion === 'eta') {
      secciones.unshift(`${etiquetaViaje(estatus)}: ${ETAPAS[estatus.etapa]}.`);
    }
    cuerpo = `${saludo}. ${secciones.join('\n\n')}`;
    if (respaldo.datosUnidad) {
      ligaPortal = lineaLigaPortal(e.ligaPortalUrl);
      if (ligaPortal) respaldo.ligaPortal = true;
    }
    // Lo que falta, o lo que una persona debe entregar, baja de «bajo»: no sale sin aprobación.
    if (faltantes.length > 0 || tareas.length > 0 || adjuntos.length > 0) riesgo = 'medio';
    // Lo que se guarda para el envío: el archivo se busca por (flota, cliente, viaje), nunca por una ruta del respaldo.
    if (adjuntos.length > 0) respaldo.adjuntos = adjuntos;
  }

  // El riesgo también sube por lo que el cliente intentó (la política lo repite: defensa en capas).
  if (e.clasificacion.senales.includes('inyeccion')) riesgo = 'alto';

  // La liga no se corta: el tope se aplica al cuerpo y la liga se agrega entera (igual que el pie).
  const cola = ligaPortal + pie;
  let texto = `${cuerpo}${cola}`;
  if (texto.length > MAX_RESPUESTA + cola.length) {
    // A37-S59-06: el recorte es por secciones completas y nunca parte una liga (una URL de Maps cortada sigue siendo válida pero
    // apunta a otro lugar). Y un borrador recortado ya no es de riesgo bajo: no sale sin que una persona lo vea.
    texto = `${recortarSinPartirLigas(cuerpo, MAX_RESPUESTA)}${cola}`;
    if (riesgo === 'bajo') riesgo = 'medio';
    respaldo.recortada = true;
  }
  return { texto, faltantes, tareas, riesgo, adjuntos, requiereHumano, respaldo, origen };
}

/**
 * Recorta `cuerpo` a `max` caracteres: primero quita secciones completas del final (separadas por línea en blanco); si aun así una
 * sola sección pasa del tope, corta ahí pero NUNCA dentro de una URL (se corta antes de ella). Termina con «…».
 */
export function recortarSinPartirLigas(cuerpo: string, max: number): string {
  if (cuerpo.length <= max) return cuerpo;
  const secciones = cuerpo.split('\n\n');
  while (secciones.length > 1 && secciones.join('\n\n').length + 2 > max) secciones.pop();
  const resto = secciones.join('\n\n');
  // Si el texto termina en una URL, la «…» va separada: pegada, pasaría a ser parte de la liga.
  const cierra = (t: string) => (/https?:\/\/\S*$/.test(t) ? `${t} …` : `${t}…`);
  if (resto.length + 2 <= max) return cierra(resto);
  let corte = max - 2;
  for (const m of resto.matchAll(new RegExp(LIGA.source, 'g'))) {
    const ini = m.index ?? 0;
    if (ini < corte && ini + m[0].length > corte) { corte = ini; break; }
  }
  return cierra(resto.slice(0, corte).replace(/[\s:(]+$/, ''));
}

// ── PULIR CON MODELO: opcional, y guardado ───────────────────────────────────

export interface PuertoPulir {
  /** Devuelve el texto reescrito o `null`. Puede lanzar. */
  pulir(borrador: string, ctx: { tenantId: string }): Promise<string | null>;
}

const LIGA = /https?:\/\/[^\s)]+/g;

export interface ResultadoGuardia { ok: boolean; motivo: string | null }

/**
 * La guardia anti-invención del texto pulido. PURA.
 *   · cifras: todas las del texto salen del borrador o del mensaje del cliente;
 *   · ligas/correos: ninguna que el borrador no traiga;
 *   · folio conservado; · largo acotado; · no vacío.
 */
export function guardiaDePulido(pulido: string, borrador: Borrador, mensajeCliente: string, folio: string | null): ResultadoGuardia {
  const t = pulido.trim();
  if (!t) return { ok: false, motivo: 'vacio' };
  if (t.length > MAX_RESPUESTA * 1.3) return { ok: false, motivo: 'muy_largo' };

  const respaldo = new Set<number>();
  extraerNumeros(borrador.texto, respaldo);
  extraerNumeros(mensajeCliente, respaldo);
  extraerNumeros(borrador.respaldo, respaldo);
  if (!cifrasRespaldadas([{ tipo: 'texto', texto: t }], respaldo)) return { ok: false, motivo: 'cifra_sin_respaldo' };

  const ligasBorrador = new Set(borrador.texto.match(LIGA) ?? []);
  for (const l of t.match(LIGA) ?? []) {
    if (!ligasBorrador.has(l.replace(/[.,;]+$/, '')) && !ligasBorrador.has(l)) return { ok: false, motivo: 'liga_nueva' };
  }
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(t) && !/[\w.+-]+@[\w-]+\.[\w.-]+/.test(borrador.texto)) return { ok: false, motivo: 'correo_nuevo' };
  if (folio && !t.toUpperCase().includes(folio.toUpperCase()) && borrador.texto.toUpperCase().includes(folio.toUpperCase())) {
    return { ok: false, motivo: 'folio_perdido' };
  }
  return { ok: true, motivo: null };
}

/** Pule el borrador con el modelo SI pasa la guardia; si no, devuelve el original. Nunca lanza. */
export async function pulirBorrador(
  borrador: Borrador, mensajeCliente: string, folio: string | null, modelo: PuertoPulir | null | undefined, tenantId: string = '',
): Promise<{ borrador: Borrador; motivoDescartado: string | null }> {
  // Un borrador que pide humano, trae faltantes o responde una queja no se «embellece»: se manda como está.
  if (!modelo || !tenantId || borrador.requiereHumano || borrador.riesgo === 'alto' || borrador.origen === 'respuesta_rapida' || borrador.respaldo.datosUnidad) return { borrador, motivoDescartado: null };
  let pulido: string | null;
  try {
    pulido = await modelo.pulir(borrador.texto, { tenantId });
  } catch {
    return { borrador, motivoDescartado: 'modelo_caido' };
  }
  if (pulido === null) return { borrador, motivoDescartado: 'modelo_sin_respuesta' };
  const g = guardiaDePulido(pulido, borrador, mensajeCliente, folio);
  if (!g.ok) return { borrador, motivoDescartado: g.motivo };
  return { borrador: { ...borrador, texto: pulido.trim(), origen: 'modelo' }, motivoDescartado: null };
}
