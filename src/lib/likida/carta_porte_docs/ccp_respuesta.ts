// ═══════════════════════════════════════════════════════════════════════════
// RESPUESTA AUTOMÁTICA CON EL CCP YA TIMBRADO (T-A3-33).
//
// Qué resuelve (9df88631 10:59–11:32): hoy, al quedar timbrado el CCP en el TMS del cliente, la capturista lo descarga
// y se lo comparte al cliente que lo pidió. Si el TMS avisa del timbrado (PDF + XML), este módulo lo registra y, solo
// si la flota lo activó, contesta por correo al remitente original del documento. Es un DESEO del cliente, no un
// requisito, y B-7 sigue abierto (¿el TMS avisa o se le consulta?): por eso el interruptor `responder_ccp` nace APAGADO.
//
// ESTE MÓDULO NO TIMBRA NI CREA CCP. Registra el UUID fiscal que el TMS ya generó y reparte los archivos que el TMS
// entregó; nunca los fabrica ni los modifica.
//
// ── LAS REGLAS (cada una tiene su prueba) ─────────────────────────────────────────────────────────────────────
//   1. El XML tiene que SER un CCP timbrado: se lee con el lector oficial (`extraerCartaPorteXml`) y trae un
//      `TimbreFiscalDigital@UUID`. Sin eso no se guarda nada.
//   2. La `referencia` tiene que ser de un envío PROPIO de la flota de la credencial. Una referencia ajena o
//      inventada es «no encontrado» (404), sin guardar y sin correo: no se confirma ni que exista en otra flota.
//   3. Idempotente por UUID fiscal: el mismo aviso dos veces es UNA fila y UN correo (el TMS reintenta).
//   4. Se responde solo si (a) la flota activó «responder al cliente», (b) el remitente del documento fue reconocido
//      (`remitente_reconocido`), y (c) ya se le respondió antes a ese mismo destino. La PRIMERA vez por cliente queda
//      `pendiente_confirmacion` hasta que una persona la confirme (`confirmarYResponder`).
//   5. El correo sale con el candado atómico de la base (`cp_ccp_marcar_respondido`): dos hilos nunca mandan dos veces.
//      Si el correo no sale, el candado se suelta y queda `error_envio`. Un nuevo aviso del mismo UUID NO lo reenvía (A37-S31-08: si el
//      proveedor aceptó el correo y la respuesta se perdió, duplicaría PDF y XML); lo reintenta una persona (`confirmarYResponder`).
//      ÚNICA excepción (R4-T8): el plan de la flota que NO se pudo leer (`plan_ilegible`) no llegó ni al proveedor, así que repetirlo no puede
//      duplicar nada: se reintenta dentro de la misma llamada (`ESPERAS_PLAN_ILEGIBLE_MS`), con el candado tomado y la misma llave, y
//      ningún reintento arranca pasados ~10 s del primer intento (`PRESUPUESTO_REINTENTO_PLAN_MS`).
//   6. Adjuntos ≤ 8 MB cada uno (`MAX_ADJUNTO_BYTES`); sin PII en logs (jamás una dirección, un folio o un UUID).
//
// Todo entra por `DepsCcp`: se prueba entero con dobles, sin red ni base. El acceso real vive en `ccp_respuesta_repo.ts`.
// ═══════════════════════════════════════════════════════════════════════════

import { XMLValidator } from 'fast-xml-parser';
import type { Correo } from '@/lib/correo/plantilla';
import type { ResultadoEnvio } from '@/lib/correo/enviar';
import { MAX_ADJUNTO_BYTES } from './correo_entrante';
import { parsearXml } from './contenido';
import { bajar, extraerCartaPorteXml } from './xml_ccp';
import { direccionDeRemitente } from '@/lib/correo/remitente';

export { MAX_ADJUNTO_BYTES };

export type EstadoCcpTimbrado = 'guardado' | 'pendiente_confirmacion' | 'respondido' | 'error_envio';

/** Lo que guarda la base por cada aviso (una fila por UUID fiscal y flota). */
export interface FilaCcp {
  id: string;
  tenantId: string;
  documentoId: string;
  envioId: string;
  uuid: string;
  pdfRuta: string;
  xmlRuta: string;
  destinoCorreo: string | null;
  estado: EstadoCcpTimbrado;
  respondidoEn: string | null;
}

/** El envío propio al que corresponde la referencia, con lo mínimo del documento de origen. */
export interface EnvioPropio {
  envioId: string;
  documentoId: string;
  /** Quién mandó el documento, tal cual llegó (`Nombre <a@b>` o `a@b`); `null` si no vino de un correo. */
  remitente: string | null;
  remitenteReconocido: boolean | null;
  /** A3-13: el `folio_cliente` del documento de origen (para comprobar que el XML que manda el TMS es de ESTE documento); `null` si no trae. */
  folioDocumento: string | null;
  /** A3-13: los RFC del documento de origen (remitente, destinatario, importador) contra los que se compara el receptor del XML. */
  rfcsDocumento: string[];
}

export interface NuevaFilaCcp {
  tenantId: string; documentoId: string; envioId: string; uuid: string; pdfRuta: string; xmlRuta: string;
  destinoCorreo: string | null; estado: 'guardado' | 'pendiente_confirmacion';
}

export interface DepsCcp {
  /** El envío de ESTA flota cuya referencia en el TMS coincide; `null` si no hay (o es de otra flota). */
  buscarEnvio(tenantId: string, referencia: string): Promise<EnvioPropio | null>;
  /** ¿La flota activó «responder al cliente»? Sin la migración 0794 devuelve `'sin_migracion'`. */
  respuestaActiva(tenantId: string): Promise<boolean | 'sin_migracion'>;
  buscarPorUuid(tenantId: string, uuid: string): Promise<FilaCcp | null>;
  subirArchivo(ruta: string, bytes: Uint8Array, mime: string): Promise<void>;
  descargarArchivo(ruta: string): Promise<Uint8Array>;
  /** Inserta; si el UUID ya existe (carrera con otro aviso) devuelve la fila vigente con `creada: false`. */
  insertar(f: NuevaFilaCcp): Promise<{ creada: boolean; fila: FilaCcp }>;
  /** ¿Ya se le respondió alguna vez a este destino en esta flota? (la confirmación humana es «la primera vez por cliente») */
  destinoYaConfirmado(tenantId: string, destino: string): Promise<boolean>;
  /** Fija el destino de una fila aún sin responder (la confirmación humana puede corregirlo). */
  fijarDestino(tenantId: string, id: string, destino: string): Promise<void>;
  /** El candado atómico (`cp_ccp_marcar_respondido`): `true` solo para UNA llamada. */
  marcarRespondido(tenantId: string, id: string): Promise<boolean>;
  /** Suelta el candado cuando el correo NO salió (`cp_ccp_liberar_respuesta`). */
  liberarRespuesta(tenantId: string, id: string): Promise<boolean>;
  /**
   * F39 (escaneo de seguridad del 2-dic-2026): `tenantId` es la flota POR CUENTA DE LA CUAL sale la respuesta. La implementación real lo pasa
   * a `enviarCorreo`, que con él consulta el plan de la flota (`veredictoSalidasDeFlota`): pausada, cancelada o ilegible ⇒ el correo NO sale
   * (`rechazado`, `plan_en_pausa`) y la respuesta queda en `error_envio`, como cualquier otro envío que no salió. El plan que no se pudo LEER
   * (`rechazado`, `plan_ilegible`, sin caché) es la excepción: se reintenta (ver `responder`).
   */
  enviarCorreo(para: string, correo: Correo, adjuntos: Array<{ filename: string; content: string; contentType: string }>, idempotencyKey: string, tenantId: string): Promise<ResultadoEnvio>;
  /** Telemetría sin PII (nombre del evento + contadores). */
  registrar?(evento: string, datos: Record<string, string | number | boolean>): void;
  /** La pausa entre los reintentos de un `plan_ilegible` (R4-T8). Sin ella, una espera real; las pruebas la sustituyen por un doble que no espera. */
  esperar?(ms: number): Promise<void>;
  /** El reloj (ms) con el que se mide `PRESUPUESTO_REINTENTO_PLAN_MS`. Sin él, `Date.now`; las pruebas ponen uno simulado. */
  ahoraMs?(): number;
}

export type CodigoErrorCcp = 'adjunto_grande' | 'xml_invalido' | 'pdf_invalido' | 'no_encontrado' | 'sin_migracion';

export type ResultadoCcp =
  | { ok: true; duplicado: boolean; estado: EstadoCcpTimbrado; respondido: boolean; verificacion?: VerificacionCcp }
  | { ok: false; codigo: CodigoErrorCcp; mensaje: string };

const falla = (codigo: CodigoErrorCcp, mensaje: string): ResultadoCcp => ({ ok: false, codigo, mensaje });

// ── Lectura del XML ─────────────────────────────────────────────────────────

const UUID_FISCAL = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export interface CcpLeido {
  uuid: string;
  /** Serie + folio del comprobante, como lo lee el lector oficial. */
  folio: string | null;
  /** Solo el atributo `Folio` (sin la serie). */
  folioSolo: string | null;
  /** RFC del receptor del comprobante, en mayúsculas. */
  rfcReceptor: string | null;
}

/** A3-13: ¿el XML que mandó el TMS corresponde al documento al que se le buscó la referencia? */
export type VerificacionCcp = 'coincide' | 'folio_distinto' | 'folio_no_verificable' | 'rfc_distinto';

const comparable = (v: string | null | undefined): string => String(v ?? '').replace(/\s+/g, '').toUpperCase();

/**
 * A3-13 (cierre100): con la respuesta automática activada, un TMS que mande el XML de OTRO viaje bajo una referencia válida lo
 * reenviaría al cliente. Se exige que el folio del XML sea el del documento (serie+folio o folio solo) y, si ambos traen RFC, que el
 * receptor sea uno de los RFC del documento. Sin folio de un lado no se puede comprobar: tampoco se responde solo.
 */
export function verificarContraDocumento(ccp: CcpLeido, envio: Pick<EnvioPropio, 'folioDocumento' | 'rfcsDocumento'>): VerificacionCcp {
  const doc = comparable(envio.folioDocumento);
  const xml = [comparable(ccp.folio), comparable(ccp.folioSolo)].filter((x) => x !== '');
  if (doc === '' || xml.length === 0) return 'folio_no_verificable';
  if (!xml.includes(doc)) return 'folio_distinto';
  const rfcs = (envio.rfcsDocumento ?? []).map(comparable).filter((x) => x !== '');
  if (ccp.rfcReceptor && rfcs.length > 0 && !rfcs.includes(comparable(ccp.rfcReceptor))) return 'rfc_distinto';
  return 'coincide';
}

/** Lee el XML entregado por el TMS: tiene que ser un CCP con timbre. `null` = no lo es (la razón no se detalla: no es un validador). */
export function leerCcpTimbrado(bytes: Uint8Array): CcpLeido | null {
  let texto: string;
  try { texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, ''); } catch { return null; }
  if (/<!ENTITY/i.test(texto)) return null;
  if (XMLValidator.validate(texto) !== true) return null;
  let arbol: unknown;
  try { arbol = parsearXml(texto); } catch { return null; }
  const extraccion = extraerCartaPorteXml(arbol);
  if (!extraccion) return null;
  const timbre = bajar(arbol, 'Comprobante', 'Complemento', 'TimbreFiscalDigital');
  const crudo = timbre && typeof timbre === 'object' ? (timbre as Record<string, unknown>)['@_UUID'] : null;
  const uuid = typeof crudo === 'string' ? crudo.trim().toLowerCase() : '';
  if (!UUID_FISCAL.test(uuid)) return null;
  const f = extraccion.campos.folio_cliente?.valor;
  const comprobante = bajar(arbol, 'Comprobante');
  const atributo = (nodo: unknown, nombre: string): string | null => {
    const v = nodo && typeof nodo === 'object' ? (nodo as Record<string, unknown>)[`@_${nombre}`] : null;
    return typeof v === 'string' || typeof v === 'number' ? String(v).trim() || null : null;
  };
  const receptor = bajar(arbol, 'Comprobante', 'Receptor');
  return {
    uuid,
    folio: typeof f === 'string' || typeof f === 'number' ? String(f) : null,
    folioSolo: atributo(comprobante, 'Folio'),
    rfcReceptor: atributo(receptor, 'Rfc')?.toUpperCase() ?? null,
  };
}

const esPdf = (b: Uint8Array): boolean => b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 && b[4] === 0x2d; // «%PDF-»

/** El correo del remitente original (`Nombre <a@b>` o `a@b`), en minúsculas; `null` si no hay uno utilizable. */
export function destinoDeRemitente(remitente: string | null | undefined): string | null {
  return direccionDeRemitente(remitente); // A37-A3-16/S31-09: solo la dirección real (entre < >), nunca el nombre visible
}

/** El folio va en el asunto, pero acotado y sin saltos: es dato del cliente y no arrastra texto libre. */
const folioSeguro = (f: string | null): string => (f ?? '').replace(/[^\p{L}\p{N}._\-/ ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);

const base64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');

/** El correo al cliente: el PDF y el XML tal cual los entregó el TMS. Sin importes ni nombres: solo folio y UUID fiscal. */
export function correoCcpTimbrado(uuid: string, folio: string | null): Correo {
  const f = folioSeguro(folio);
  return {
    asunto: f ? `Carta Porte timbrada: ${f}` : 'Carta Porte timbrada',
    avance: 'Adjuntamos el PDF y el XML de la Carta Porte timbrada.',
    titulo: 'Carta Porte timbrada',
    parrafos: [
      'Adjuntamos el PDF y el XML de la Carta Porte ya timbrada del servicio que nos solicitaste.',
      ...(f ? [`Folio: ${f}.`] : []),
    ],
    datos: [['UUID fiscal', uuid]],
    imagen: 'documento',
    tono: 'neutral',
    porQueLoRecibes: 'Recibes este correo porque nos enviaste el documento de embarque de este servicio; la respuesta se genera cuando el sistema registra el timbrado.',
  };
}

// ── El envío con candado ────────────────────────────────────────────────────

/**
 * R4-T8: las esperas (ms) entre los reintentos de un envío que el plan de la flota frenó por NO PODER LEERSE (`plan_ilegible`: una caída de la
 * lectura, que `enviarCorreo` no recuerda, así que el siguiente intento vuelve a leer). Ese rechazo ocurre ANTES de hablar con el proveedor: el
 * correo no salió y repetirlo no puede duplicarlo, a diferencia de un timeout (ambiguo, A37-S31-08). Dos reintentos y, si el plan sigue sin leerse,
 * `error_envio` como cualquier envío que no salió. Una pausa o una cancelación (`plan_en_pausa`, `plan_cancelada`) es una decisión, no una caída:
 * no se reintenta.
 */
export const ESPERAS_PLAN_ILEGIBLE_MS: readonly number[] = [500, 1_500];

/**
 * R4: margen, desde el PRIMER intento, para ARRANCAR un reintento. Una lectura del plan que se cuelga gasta su tope en cada intento (8 s más 1.5 s
 * de red de seguridad, `presupuesto.ts`): tres colgadas más las esperas rozaban los ~30 s de `maxDuration` de `/v1/ccp-timbrado`, y si la plataforma
 * mata la función con el candado tomado la fila queda «respondido» sin correo y el reintento del TMS la ve duplicada. Con este margen una caída rápida
 * (~2 s) reintenta igual que antes y una lectura colgada acaba en `error_envio` con el candado suelto (el bucle queda por debajo de ~20 s).
 */
export const PRESUPUESTO_REINTENTO_PLAN_MS = 10_000;

const esperarMs = (ms: number): Promise<void> => new Promise((fin) => setTimeout(fin, ms));
const planIlegible = (r: ResultadoEnvio): boolean => !r.ok && r.motivo === 'rechazado' && r.detalle === 'plan_ilegible';

/** Toma el candado, manda el correo y, si no salió, lo suelta. Devuelve si el cliente recibió la respuesta. */
async function responder(deps: DepsCcp, fila: FilaCcp, destino: string, xml: Uint8Array, pdf: Uint8Array, folio: string | null): Promise<{ respondido: boolean; estado: EstadoCcpTimbrado }> {
  // El destino se fija ANTES de tomar el candado: el RPC exige uno y la fila debe llevar el que se usó.
  if (fila.destinoCorreo !== destino) await deps.fijarDestino(fila.tenantId, fila.id, destino);
  if (!(await deps.marcarRespondido(fila.tenantId, fila.id))) {
    // Otro hilo ganó el candado (o ya estaba respondido): no se manda un segundo correo.
    deps.registrar?.('ccp_respuesta.candado_perdido', { tenant: fila.tenantId });
    return { respondido: false, estado: fila.estado };
  }
  // El mismo correo, los mismos adjuntos y la MISMA llave de idempotencia en cada intento.
  const correo = correoCcpTimbrado(fila.uuid, folio);
  const adjuntos = [
    { filename: `${fila.uuid}.pdf`, content: base64(pdf), contentType: 'application/pdf' },
    { filename: `${fila.uuid}.xml`, content: base64(xml), contentType: 'application/xml' },
  ];
  const llave = `ccp-${fila.tenantId}-${fila.uuid}`;
  const mandar = (): Promise<ResultadoEnvio> => deps.enviarCorreo(destino, correo, adjuntos, llave, fila.tenantId)
    .catch((): ResultadoEnvio => ({ ok: false, motivo: 'red', detalle: 'excepción' }));
  const ahoraMs = deps.ahoraMs ?? Date.now;
  const primerIntento = ahoraMs();
  let res = await mandar();
  for (const espera of ESPERAS_PLAN_ILEGIBLE_MS) {
    if (!planIlegible(res)) break;
    const transcurrido = ahoraMs() - primerIntento;
    if (transcurrido + espera >= PRESUPUESTO_REINTENTO_PLAN_MS) {
      deps.registrar?.('ccp_respuesta.plan_ilegible_sin_reintento', { tenant: fila.tenantId, transcurrido_ms: transcurrido });
      break;
    }
    deps.registrar?.('ccp_respuesta.plan_ilegible_reintento', { tenant: fila.tenantId, espera_ms: espera });
    await (deps.esperar ?? esperarMs)(espera);
    res = await mandar();
  }
  if (res.ok) return { respondido: true, estado: 'respondido' };
  await deps.liberarRespuesta(fila.tenantId, fila.id);
  deps.registrar?.('ccp_respuesta.correo_no_salio', { tenant: fila.tenantId, motivo: res.motivo });
  return { respondido: false, estado: 'error_envio' };
}

// ── El aviso del TMS ────────────────────────────────────────────────────────

export interface EntradaCcp { tenantId: string; referencia: string; xml: Uint8Array; pdf: Uint8Array }

/**
 * Registra el aviso del TMS y, si corresponde, contesta al cliente. Nunca lanza por un correo que no salió: lo que se
 * contesta al TMS es si SE GUARDÓ el aviso; el correo es un efecto aparte con su propio estado.
 */
export async function procesarCcpTimbrado(deps: DepsCcp, e: EntradaCcp): Promise<ResultadoCcp> {
  if (e.xml.length > MAX_ADJUNTO_BYTES || e.pdf.length > MAX_ADJUNTO_BYTES) {
    return falla('adjunto_grande', `Cada archivo (PDF y XML) puede pesar hasta ${MAX_ADJUNTO_BYTES / 1024 / 1024} MB.`);
  }
  if (!esPdf(e.pdf)) return falla('pdf_invalido', 'El PDF no es un PDF válido.');
  const ccp = leerCcpTimbrado(e.xml);
  if (!ccp) return falla('xml_invalido', 'El XML no es una Carta Porte timbrada (falta el complemento o el UUID fiscal).');

  const envio = await deps.buscarEnvio(e.tenantId, e.referencia);
  if (!envio) return falla('no_encontrado', 'No hay un envío de tu flota con esa referencia.');

  const activa = await deps.respuestaActiva(e.tenantId);
  if (activa === 'sin_migracion') return falla('sin_migracion', 'La función aún no está disponible en esta cuenta.');

  // ¿Ya lo teníamos? (el TMS reintenta). Nunca se reenvía el correo desde aquí.
  const previa = await deps.buscarPorUuid(e.tenantId, ccp.uuid);
  if (previa) {
    if (previa.envioId !== envio.envioId) return falla('no_encontrado', 'No hay un envío de tu flota con esa referencia.');
    // A37-S31-08: un `error_envio` NO se reenvía solo. Si el proveedor aceptó el correo y la respuesta se perdió, un
    // reintento pasada su ventana de idempotencia duplicaría PDF y XML al cliente; lo decide una persona (`confirmarYResponder`).
    return { ok: true, duplicado: true, estado: previa.estado, respondido: previa.estado === 'respondido' };
  }

  // Decisión ANTES de insertar: la fila nace en su estado definitivo.
  const destino = destinoDeRemitente(envio.remitente);
  let estado: 'guardado' | 'pendiente_confirmacion' = 'guardado';
  let enviar = false;
  // A3-13: el XML tiene que ser DE este documento. Si no coincide (o no se puede comprobar) se guarda y una persona decide: jamás se
  // reenvía solo al cliente.
  const verificacion = verificarContraDocumento(ccp, envio);
  if (verificacion !== 'coincide') deps.registrar?.('ccp_respuesta.no_coincide', { tenant: e.tenantId, motivo: verificacion });
  if (activa) {
    const conocido = verificacion === 'coincide' && destino !== null && envio.remitenteReconocido === true && await deps.destinoYaConfirmado(e.tenantId, destino);
    if (conocido) enviar = true; else estado = 'pendiente_confirmacion';
  }

  const base = `${e.tenantId}/ccp/${ccp.uuid}`;
  const pdfRuta = `${base}.pdf`;
  const xmlRuta = `${base}.xml`;
  await deps.subirArchivo(pdfRuta, e.pdf, 'application/pdf');
  await deps.subirArchivo(xmlRuta, e.xml, 'application/xml');
  const { creada, fila } = await deps.insertar({
    tenantId: e.tenantId, documentoId: envio.documentoId, envioId: envio.envioId, uuid: ccp.uuid, pdfRuta, xmlRuta,
    destinoCorreo: destino, estado,
  });
  // Carrera con otro aviso del mismo UUID: el que perdió no responde.
  if (!creada) return { ok: true, duplicado: true, estado: fila.estado, respondido: fila.estado === 'respondido' };

  // `verificacion` solo viaja cuando NO coincide (lo normal no cambia la forma de la respuesta).
  const aviso = verificacion === 'coincide' ? {} : { verificacion };
  if (!enviar || destino === null) return { ok: true, duplicado: false, estado, respondido: false, ...aviso };
  const r = await responder(deps, fila, destino, e.xml, e.pdf, ccp.folio);
  return { ok: true, duplicado: false, estado: r.estado, respondido: r.respondido, ...aviso };
}

// ── La confirmación humana ──────────────────────────────────────────────────

export type ResultadoConfirmacion =
  | { ok: true; respondido: boolean; estado: EstadoCcpTimbrado }
  | { ok: false; motivo: 'no_encontrada' | 'ya_respondida' | 'no_aplica' | 'sin_destino' | 'destino_invalido' };

/**
 * La primera vez por cliente (o un remitente no reconocido) la confirma una persona de la flota; esta función es lo que su
 * botón llama. Descarga los archivos guardados y manda el mismo correo. `destino` es opcional: una persona puede corregir
 * a quién va. Solo actúa sobre filas `pendiente_confirmacion` o `error_envio` de SU flota.
 */
export async function confirmarYResponder(
  deps: DepsCcp, tenantId: string, fila: FilaCcp | null, destino?: string,
): Promise<ResultadoConfirmacion> {
  if (!fila || fila.tenantId !== tenantId) return { ok: false, motivo: 'no_encontrada' };
  if (fila.estado === 'respondido') return { ok: false, motivo: 'ya_respondida' };
  if (fila.estado === 'guardado') return { ok: false, motivo: 'no_aplica' }; // la flota no tenía activada la respuesta: solo se guardó
  const limpio = destino === undefined ? null : destino.trim().toLowerCase();
  if (limpio !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(limpio)) return { ok: false, motivo: 'destino_invalido' };
  const elegido = limpio ?? fila.destinoCorreo;
  if (!elegido) return { ok: false, motivo: 'sin_destino' };
  const [xml, pdf] = await Promise.all([deps.descargarArchivo(fila.xmlRuta), deps.descargarArchivo(fila.pdfRuta)]);
  const folio = leerCcpTimbrado(xml)?.folio ?? null;
  const r = await responder(deps, fila, elegido, xml, pdf, folio);
  return { ok: true, respondido: r.respondido, estado: r.estado };
}
