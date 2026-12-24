// ═══════════════════════════════════════════════════════════════════════════
// CORREO FIRMADO POR FLOTA — el segundo canal de ingesta.
//
// Cada flota tiene su dirección `cp-<token>@<dominio de correo>` (el mismo dominio
// y el mismo webhook de Resend que el buzón de facturas). «Firmado» significa dos
// cosas, y las dos pasan ANTES de leer una línea del correo:
//
//   1. el webhook de Resend va firmado (Svix/HMAC: lo verifica la ruta
//      `/api/correo/entrante` antes de llegar aquí; sin firma válida no hay
//      lectura);
//   2. la FLOTA sale del token del DESTINATARIO —24 caracteres al azar— y nunca del
//      remitente: el `from` se falsifica en dos líneas; el token no se adivina.
//
// Además, la flota declara los remitentes que usan sus clientes. Un correo de fuera
// de esa lista, o de una dirección de la lista que el proveedor no pudo AUTENTICAR
// (cualquiera escribe un `from`), entra igual a revisión, con aviso y sin asignarle
// cliente: no se descarta en silencio, pero tampoco pasa por un cliente conocido.
//
// Los correos se reintentan (Resend ante cualquier no-2xx): el claim por email_id y
// la huella del documento vuelven inocuo el «al menos una vez».
// ═══════════════════════════════════════════════════════════════════════════

import { logger } from '@/lib/logger';
import { esTokenValido, generarToken } from '@/lib/correo/buzon';
import { evaluarRemitente } from '@/lib/correo/autenticacion_entrante';
import { remitenteReconocido, contenidoEntreAngulos, SIN_REMITENTES_AUTORIZADOS } from '@/lib/correo/remitente';
import { estaApagado } from '../interruptores';
import { anotarBitacora } from '../bitacora_escritura';
import { aceptableSinExtension } from './contenido';
import { ETIQUETA_HTML, quitarScriptYEstilo } from './html_quitar';
import { nombreArchivoSeguro, procesarDocumento, recibirDocumento, type DepsServicio } from './servicio';
import * as repo from './repo';

export const PREFIJO_CP = 'cp-';
/** El adjunto más grande que se descarga (el tope de lectura de un documento es 12 MB). */
export const MAX_ADJUNTO_BYTES = 8 * 1024 * 1024;
export const MAX_ADJUNTOS = 10;
/** El cuerpo solo cuenta como documento si tiene algo más que «gracias». */
export const MIN_CUERPO_CHARS = 80;
const EXT_ADJUNTO = /\.(pdf|xlsx|xls|csv|xml|json|png|jpe?g|webp|eml|txt)$/i;
/** Una extensión de verdad: punto + letra + hasta 5 caracteres al final. «CCP v3.0» o «CCP EJEMPLO (3)» NO la tienen. */
const EXT_CUALQUIERA = /\.[a-z][a-z0-9]{0,5}$/i;

/** CT-A345-09: por qué un adjunto o un correo NO se leyó. Cada uno deja rastro; ninguno se pierde en silencio. */
export type MotivoDescarte = 'extension_no_admitida' | 'sin_identificador' | 'descarga_fallida' | 'demasiado_grande' | 'contenido_no_reconocido' | 'formato_no_legible' | 'cuerpo_corto';
const extensionDe = (nombre: string | null | undefined): string => (/\.([a-z][a-z0-9]{0,5})$/i.exec((nombre ?? '').trim())?.[1] ?? '').toLowerCase();

/** Un adjunto sin nombre o sin extensión: el portal de un cliente manda su JSON así. Se decide por los bytes después de bajarlo. */
export const sinExtension = (nombre: string | null | undefined): boolean => !EXT_CUALQUIERA.test((nombre ?? '').trim());

export const generarTokenCp = generarToken;
/** Reexportada: vive en `lib/correo/remitente.ts` para que otros buzones la usen sin arrastrar este módulo. */
export { remitenteReconocido };

export function direccionCp(token: string, dominio: string | null | undefined): string | null {
  if (!dominio || !esTokenValido(token)) return null;
  return `${PREFIJO_CP}${token}@${dominio}`;
}

/** El token de una dirección `cp-<token>@<dominio>`; `null` si el dominio no es el nuestro o la forma no es. */
export function tokenCpDeDireccion(direccion: string, dominio: string | null | undefined): string | null {
  if (!dominio) return null;
  const entreAngulos = contenidoEntreAngulos(direccion); // N-1: lineal (la expresión `/<([^>]+)>/` era cuadrática con muchos «<»)
  const limpia = (entreAngulos ?? direccion).trim().toLowerCase();
  const arroba = limpia.lastIndexOf('@');
  if (arroba === -1 || limpia.slice(arroba + 1) !== dominio.toLowerCase()) return null;
  const local = limpia.slice(0, arroba);
  if (!local.startsWith(PREFIJO_CP)) return null;
  const token = local.slice(PREFIJO_CP.length).split('+')[0];
  return esTokenValido(token) ? token : null;
}

/** Un buzón de carta porte entre los destinatarios; dos buzones distintos = ninguno (no se adivina a cuál iba). */
export function tokenCpDeDestinatarios(direcciones: readonly string[], dominio: string | null | undefined): string | null {
  const t = new Set<string>();
  for (const d of direcciones) { const x = tokenCpDeDireccion(d, dominio); if (x) t.add(x); }
  return t.size === 1 ? [...t][0] : null;
}

export interface AdjuntoEntrante { id?: string; filename?: string; content_type?: string; content_disposition?: string }
export interface CorreoEntrante {
  emailId: string;
  from?: string;
  subject?: string;
  text?: string;
  html?: string;
  attachments?: AdjuntoEntrante[];
  /** Cabeceras del mensaje cuando el proveedor las entrega (para `Authentication-Results`). */
  headers?: unknown;
  /** `{ spf, dkim, dmarc }` del servidor receptor, si llegó con el evento. Hoy el webhook no lo trae: se pide con `leerCuerpo`. */
  authentication?: unknown;
}

/** El cuerpo de un correo recibido. `ok: false` = no se pudo consultar: el correo se vuelve a pedir, nunca se da por vacío. */
export type LecturaCuerpo = { ok: true; text: string; html: string; authentication?: unknown } | { ok: false };

/** Una imagen incrustada (logo de la firma): no cuenta como «el documento viene adjunto». */
const esImagenIncrustada = (a: AdjuntoEntrante): boolean => a.content_disposition === 'inline' && /^image\//i.test(a.content_type ?? '');

export type DescargaAdjunto = { ok: true; bytes: Uint8Array } | { ok: false; transitorio: boolean };

export interface DepsCorreo extends DepsServicio {
  /** Baja un adjunto de Resend (con su timeout). El real vive en la ruta; las pruebas pasan un doble. */
  descargar: (emailId: string, adjuntoId: string) => Promise<DescargaAdjunto>;
  /**
   * Pide a Resend el cuerpo del correo. El webhook `email.received` trae solo metadatos: sin esto, un embarque escrito en el cuerpo se
   * descartaba como «sin contenido». Opcional: un doble sin él decide con lo que traiga el correo.
   */
  leerCuerpo?: (emailId: string) => Promise<LecturaCuerpo>;
  /** Milisegundos de reloj que quedan para procesar documentos (después de recibirlos todos). */
  restanteMs: () => number;
  /** Tiempo mínimo que debe quedar para intentar extraer un documento más. */
  margenProcesoMs?: number;
}

export interface RespuestaCorreo { status: 200 | 503; cuerpo: Record<string, unknown> }

function htmlATexto(html: string): string {
  return quitarScriptYEstilo(html).replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, '\n').replace(ETIQUETA_HTML, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

/** 503 si el agente está apagado o si hay que hablar con Resend y no hay llave; `null` = adelante. */
async function frenoDelCanal(tenantId: string, emailId: string, deps: DepsCorreo, usaResend: boolean): Promise<RespuestaCorreo | null> {
  if (await (deps.apagado ?? (() => estaApagado('agente:carta_porte')))()) {
    logger.warn('cp_correo.agente_apagado', { emailId, tenantId });
    return { status: 503, cuerpo: { error: 'el agente de Carta Porte está apagado' } };
  }
  if (usaResend && !process.env.RESEND_API_KEY) {
    logger.error('cp_correo.sin_llave', { emailId });
    return { status: 503, cuerpo: { error: 'canal no configurado' } };
  }
  return null;
}

/**
 * Atiende un correo YA verificado (firma Svix) cuyo destinatario es un buzón de carta porte.
 * Devuelve el status y el cuerpo; la ruta solo los envuelve en una respuesta HTTP.
 *   200 = terminado (o nada que hacer: reintentar no cambia nada)
 *   503 = reintentable (Resend lo vuelve a mandar): descarga o cuerpo que no se pudo consultar, claim ocupado, canal sin configurar o agente apagado.
 */
export async function atenderCorreoCartaPorte(token: string, correo: CorreoEntrante, deps: DepsCorreo): Promise<RespuestaCorreo> {
  const buzon = await repo.buzonPorToken(token);
  if (!buzon) { logger.warn('cp_correo.buzon_desconocido', { emailId: correo.emailId }); return { status: 200, cuerpo: { ok: true, ignorado: 'buzon_desconocido' } }; }
  if (!buzon.activo) return { status: 200, cuerpo: { ok: true, ignorado: 'buzon_apagado' } };
  const tenantId = buzon.tenantId;

  // S-06 / CT-SEG-06: SIN lista de remitentes no se acepta a nadie (antes entraba cualquiera con la dirección, todo a revisión).
  // Falla cerrado ANTES de bajar adjuntos o reclamar el correo; 200 porque reintentar no lo arregla (lo arregla la flota en el panel).
  if (buzon.remitentesPermitidos.length === 0) {
    logger.warn('cp_correo.sin_remitentes_autorizados', { emailId: correo.emailId, tenantId });
    return { status: 200, cuerpo: { ok: true, ignorado: SIN_REMITENTES_AUTORIZADOS } };
  }

  // Con extensión conocida, entra; sin extensión, entra como CANDIDATO y se decide por los bytes al bajarlo (T-A3-58);
  // con una extensión que no es de documento (.exe, .zip, .docx) no se descarga.
  // CT-A345-09: lo que se deja fuera se CUENTA por motivo (y por extensión) y queda en la bitácora; nada se pierde sin rastro.
  const descartes: Array<{ motivo: MotivoDescarte; ext: string }> = [];
  const candidatos = (correo.attachments ?? []).filter((a) => {
    if (!a.id) { descartes.push({ motivo: 'sin_identificador', ext: extensionDe(a.filename) }); return false; }
    if (EXT_ADJUNTO.test(a.filename ?? '') || sinExtension(a.filename)) return true;
    descartes.push({ motivo: 'extension_no_admitida', ext: extensionDe(a.filename) });
    return false;
  });
  const adjuntos = candidatos.slice(0, MAX_ADJUNTOS);
  // A37-S31-03: lo que pasa de MAX_ADJUNTOS o de MAX_ADJUNTO_BYTES no se lee; eso se DICE (evento a la oficina), no se calla.
  const sobrantes = candidatos.length - adjuntos.length;
  // El cuerpo se pide cuando es lo único que puede traer el embarque: sin adjuntos, o con puras imágenes incrustadas de la firma. Con un
  // documento adjunto se lee el adjunto, como siempre. Lo que no se pudo consultar NO es «sin contenido»: 503 y Resend lo reintenta.
  let { text, html, authentication } = correo;
  let consultado = authentication !== undefined;
  if (deps.leerCuerpo && !text?.trim() && !html?.trim() && adjuntos.every(esImagenIncrustada)) {
    const freno = await frenoDelCanal(tenantId, correo.emailId, deps, true);
    if (freno) return freno;
    const c = await deps.leerCuerpo(correo.emailId);
    if (!c.ok) {
      logger.warn('cp_correo.cuerpo_no_consultado', { emailId: correo.emailId, tenantId });
      return { status: 503, cuerpo: { error: 'no se pudo consultar el cuerpo del correo' } };
    }
    ({ text, html } = c);
    authentication = c.authentication ?? authentication;
    consultado = true;
  }
  const cuerpoTexto = (text && text.trim().length > 0 ? text : htmlATexto(html ?? '')).trim();
  const hayCuerpo = cuerpoTexto.length >= MIN_CUERPO_CHARS;
  if (adjuntos.length === 0 && !hayCuerpo) {
    // Un cuerpo de menos de 80 caracteres no es documento, pero tampoco desaparece sin rastro.
    if (cuerpoTexto.length > 0) descartes.push({ motivo: 'cuerpo_corto', ext: '' });
    await anotarDescartes(tenantId, correo.emailId, descartes);
    return { status: 200, cuerpo: { ok: true, ignorado: 'sin_contenido', descartados: descartes.length } };
  }

  // El interruptor ANTES de consumir el correo: 503 para que vuelva cuando lo enciendan (un 200 lo perdería).
  const freno = await frenoDelCanal(tenantId, correo.emailId, deps, adjuntos.length > 0);
  if (freno) return freno;

  const claim = await repo.reclamarCorreo(correo.emailId);
  if (claim.resultado === 'applied') return { status: 200, cuerpo: { ok: true, ignorado: 'ya_procesado' } };
  if (claim.resultado === 'busy') return { status: 503, cuerpo: { error: 'correo en proceso' } };

  // F85: el From se escribe a mano; lo que prueba de quién es el correo lo calcula el proveedor y no viaja en el webhook. Si no se pudo
  // consultar, el documento NO se pierde ni se retrasa: entra como «remitente sin verificar».
  if (!consultado && deps.leerCuerpo && remitenteReconocido(correo.from, buzon.remitentesPermitidos)) {
    const c = await deps.leerCuerpo(correo.emailId);
    if (c.ok) authentication = c.authentication;
  }
  const veredicto = evaluarRemitente(correo.from, authentication, buzon.remitentesPermitidos);
  if (veredicto.enLista && !veredicto.reconocido) logger.warn('cp_correo.remitente_sin_verificar', { emailId: correo.emailId, tenantId, autenticacion: veredicto.autenticacion });
  let caidas = 0; let ignorados = 0; let recibidos = 0; let duplicados = 0; let demasiadoGrandes = 0;
  const ref: { documentoId: string | null } = { documentoId: null };
  const porProcesar: string[] = [];
  const recibir = async (nombre: string, bytes: Uint8Array, forzado?: 'correo'): Promise<void> => {
    const r = await recibirDocumento(tenantId, {
      canal: 'correo', nombre, bytes, remitente: correo.from ?? null, asunto: correo.subject ?? null, remitenteReconocido: veredicto.reconocido, autenticacionRemitente: veredicto.autenticacion, formatoForzado: forzado,
    }, deps);
    if (!r.ok) {
      // Un formato ilegible o un agente apagado entre medias: permanente, no se reintenta.
      ignorados++;
      descartes.push({ motivo: 'formato_no_legible', ext: extensionDe(nombre) });
      logger.info('cp_correo.rechazado', { emailId: correo.emailId, motivo: r.motivo });
      return;
    }
    ref.documentoId = r.documentoId;
    if (r.duplicado) { duplicados++; return; }
    recibidos++;
    if (r.estado === 'recibido') porProcesar.push(r.documentoId);
  };

  try {
    for (const a of adjuntos) {
      const d = await deps.descargar(correo.emailId, a.id as string);
      if (!d.ok) { if (d.transitorio) caidas++; else { ignorados++; descartes.push({ motivo: 'descarga_fallida', ext: extensionDe(a.filename) }); } continue; }
      if (d.bytes.length > MAX_ADJUNTO_BYTES) { ignorados++; demasiadoGrandes++; descartes.push({ motivo: 'demasiado_grande', ext: extensionDe(a.filename) }); continue; }
      if (!EXT_ADJUNTO.test(a.filename ?? '') && !aceptableSinExtension(d.bytes, a.content_type)) { ignorados++; descartes.push({ motivo: 'contenido_no_reconocido', ext: '' }); continue; }
      await recibir(nombreArchivoSeguro(a.filename), d.bytes);
    }
    if (hayCuerpo) {
      const enc = [correo.from ? `De: ${correo.from}` : null, correo.subject ? `Asunto: ${correo.subject}` : null].filter(Boolean).join('\n');
      await recibir('cuerpo-del-correo.txt', new TextEncoder().encode(`${enc}\n\n${cuerpoTexto}`.slice(0, 200_000)), 'correo');
    }
  } catch (e) {
    // La base o Storage fallaron: transitorio. El claim se libera y Resend reintenta (la huella evita duplicar lo ya guardado).
    logger.error('cp_correo.recibir_fallo', { emailId: correo.emailId, err: e instanceof Error ? e.message : String(e) });
    await repo.finalizarCorreo(correo.emailId, claim.token, false, 'fallo al guardar');
    return { status: 503, cuerpo: { error: 'no se pudo guardar el correo' } };
  }

  if (caidas > 0) {
    await repo.finalizarCorreo(correo.emailId, claim.token, false, 'no se pudieron descargar todos los adjuntos');
    return { status: 503, cuerpo: { error: 'no se pudieron descargar todos los adjuntos' } };
  }

  if (sobrantes > 0 || demasiadoGrandes > 0) {
    const detalle = { motivo: 'adjuntos_omitidos', sobrantes, demasiado_grandes: demasiadoGrandes, max_adjuntos: MAX_ADJUNTOS, max_mb: MAX_ADJUNTO_BYTES / (1024 * 1024) };
    logger.warn('cp_correo.adjuntos_omitidos', { emailId: correo.emailId, tenantId, ...detalle });
    try {
      // El evento cuelga de un documento de ESTE correo; si ninguno entró no hay dónde colgarlo y queda el log de error.
      if (ref.documentoId) await repo.registrarEvento(tenantId, ref.documentoId, 'aviso_oficina', null, detalle);
      else logger.error('cp_correo.adjuntos_omitidos_sin_documento', { emailId: correo.emailId, tenantId, ...detalle });
    } catch (e) {
      logger.error('cp_correo.adjuntos_omitidos_evento_fallo', { emailId: correo.emailId, err: e instanceof Error ? e.message : String(e) });
    }
  }

  // Extraer lo que alcance en el reloj de ESTA petición; lo demás queda «recibido» y lo procesa el cron `carta-porte-docs`
  // (0640: lo reclama pasada la gracia, reintenta los fallos con espera y avisa a la oficina de las dudas).
  let procesados = 0;
  for (const id of porProcesar) {
    if (deps.restanteMs() < (deps.margenProcesoMs ?? 25_000)) break;
    try {
      const r = await procesarDocumento(tenantId, id, deps);
      if (r.ok) procesados++;
    } catch (e) {
      logger.error('cp_correo.proceso_fallo', { emailId: correo.emailId, documentoId: id, err: e instanceof Error ? e.message : String(e) });
    }
  }

  await anotarDescartes(tenantId, correo.emailId, descartes);

  if (!(await repo.finalizarCorreo(correo.emailId, claim.token, true))) {
    return { status: 503, cuerpo: { error: 'no se pudo finalizar el correo' } };
  }
  logger.info('cp_correo.procesado', { emailId: correo.emailId, tenantId, recibidos, duplicados, ignorados, procesados });
  return { status: 200, cuerpo: { ok: true, recibidos, duplicados, ignorados, procesados, pendientes: porProcesar.length - procesados, omitidos: sobrantes + demasiadoGrandes, descartados: descartes.length } };
}

/**
 * CT-A345-09: deja en la bitácora de la flota lo que el correo trajo y NO se leyó: cuántos por motivo y qué extensiones, jamás el
 * nombre del archivo ni el texto (la tabla sobrevive a un borrado ARCO). Best-effort: anotar nunca tumba el correo.
 */
async function anotarDescartes(tenantId: string, emailId: string, descartes: ReadonlyArray<{ motivo: MotivoDescarte; ext: string }>): Promise<void> {
  if (descartes.length === 0) return;
  const porMotivo: Record<string, number> = {};
  const extensiones = new Set<string>();
  for (const d of descartes) { porMotivo[d.motivo] = (porMotivo[d.motivo] ?? 0) + 1; if (d.ext) extensiones.add(d.ext); }
  logger.warn('cp_correo.descartes', { emailId, tenantId, total: descartes.length, ...porMotivo });
  await anotarBitacora({
    tenantId, actor: 'sistema', accion: 'cp_correo.descartes', entidad: 'cp_correo', entidadId: emailId,
    detalle: { total: descartes.length, por_motivo: porMotivo, extensiones: [...extensiones].sort().slice(0, 20) },
  }, { evento: 'cp_correo.descartes_sin_bitacora', contexto: { emailId, tenantId }, unica: true });
}
