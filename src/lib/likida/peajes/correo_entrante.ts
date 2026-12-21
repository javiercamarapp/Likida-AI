// ═══════════════════════════════════════════════════════════════════════════
// CORREO FIRMADO POR FLOTA — el desglose de peaje llega por correo (0563).
//
// Cada flota tiene su dirección `pj-<token>@<dominio de correo>` (el mismo dominio
// y el MISMO webhook de Resend que los buzones de facturas y de carta porte: la
// ruta `/api/correo/entrante` verifica la firma Svix ANTES de llegar aquí). La
// FLOTA sale del token del DESTINATARIO —24 caracteres al azar— y nunca del
// remitente: el `from` se falsifica en dos líneas; el token no se adivina.
//
// Un correo de fuera de la lista de remitentes de la flota NO entra (200
// «remitente_no_permitido»): a diferencia de un documento de carta porte, este
// archivo se cruza solo y puede disparar un aviso a la oficina, así que no se
// deja que cualquiera con la dirección filtrada alimente la conciliación. SIN
// lista tampoco entra nadie (200 «sin_remitentes_autorizados», S-06): el token
// más un From declarado no bastan como credencial.
//
// Cada adjunto Excel/CSV/PDF se encola con `recibirArchivoPeaje(…, 'correo')`:
// la huella sha256 hace inocuo el «al menos una vez» de Resend. El cron
// `/api/cron/peajes` lo importa y lo cruza como cualquier otro.
//
//   200 = terminado (o nada que hacer: reintentar no cambia nada)
//   503 = reintentable: descarga caída, claim ocupado, cola llena, base caída,
//         canal sin configurar o agente apagado (Resend lo vuelve a mandar).
// ═══════════════════════════════════════════════════════════════════════════

import { logger } from '@/lib/logger';
import { esTokenValido } from '@/lib/correo/buzon';
import { estaApagado } from '../interruptores';
import { reclamarCorreo, finalizarCorreo } from '../carta_porte_docs/repo';
import { remitenteReconocido, direccionDeRemitente, contenidoEntreAngulos, SIN_REMITENTES_AUTORIZADOS } from '@/lib/correo/remitente';
import { autenticacionDeRemitente, type CabecerasEntrantes } from '@/lib/correo/autenticacion_entrante';
import type { CorreoEntrante, DescargaAdjunto } from '../carta_porte_docs/correo_entrante';
import { buzonCorreoPeajesPorToken } from './datos';
import { registrarCorrida } from '../agentes/corridas';
import { recibirArchivoPeaje, MAX_ARCHIVO_INGESTA_BYTES } from './ingesta';

export const PREFIJO_PJ = 'pj-';
export const MAX_ADJUNTOS_PEAJES = 5;
const EXT_ADJUNTO = /\.(xlsx|xls|ods|csv|tsv|pdf)$/i;

export function direccionPj(token: string, dominio: string | null | undefined): string | null {
  if (!dominio || !esTokenValido(token)) return null;
  return `${PREFIJO_PJ}${token}@${dominio}`;
}

/** El token de una dirección `pj-<token>@<dominio>`; `null` si el dominio no es el nuestro o la forma no es. */
export function tokenPjDeDireccion(direccion: string, dominio: string | null | undefined): string | null {
  if (!dominio) return null;
  const entreAngulos = contenidoEntreAngulos(direccion); // N-1: lineal (la expresión `/<([^>]+)>/` era cuadrática con muchos «<»)
  const limpia = (entreAngulos ?? direccion).trim().toLowerCase();
  const arroba = limpia.lastIndexOf('@');
  if (arroba === -1 || limpia.slice(arroba + 1) !== dominio.toLowerCase()) return null;
  const local = limpia.slice(0, arroba);
  if (!local.startsWith(PREFIJO_PJ)) return null;
  const token = local.slice(PREFIJO_PJ.length).split('+')[0];
  return esTokenValido(token) ? token : null;
}

/** Un buzón de peajes entre los destinatarios; dos buzones distintos = ninguno (no se adivina a cuál iba). */
export function tokenPjDeDestinatarios(direcciones: readonly string[], dominio: string | null | undefined): string | null {
  const t = new Set<string>();
  for (const d of direcciones) { const x = tokenPjDeDireccion(d, dominio); if (x) t.add(x); }
  return t.size === 1 ? [...t][0] : null;
}

/** Solo el nombre del archivo: sin rutas, sin caracteres de control ni de dirección de texto. */
export function nombreAdjuntoSeguro(nombre: string | null | undefined): string {
  const base = String(nombre ?? '').split(/[\\/]/).pop() ?? '';
  const limpio = base.replace(/[\u0000-\u001f\u007f​-‏‪-‮⁠-⁯]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return limpio === '' || limpio === '.' || limpio === '..' ? 'desglose' : limpio;
}

export interface DepsCorreoPeajes {
  /** Baja un adjunto de Resend (con su timeout). El real vive en la ruta; las pruebas pasan un doble. */
  descargar: (emailId: string, adjuntoId: string) => Promise<DescargaAdjunto>;
  /** Para pruebas: reemplaza `estaApagado('agente:peajes')`. */
  apagado?: () => Promise<boolean>;
}

export interface RespuestaCorreoPeajes { status: 200 | 503; cuerpo: Record<string, unknown> }

export async function atenderCorreoPeajes(token: string, correo: CorreoEntrante, deps: DepsCorreoPeajes): Promise<RespuestaCorreoPeajes> {
  let buzon;
  try {
    buzon = await buzonCorreoPeajesPorToken(token);
  } catch (e) {
    logger.error('peajes_correo.buzon_lectura', { emailId: correo.emailId, err: e instanceof Error ? e.message : String(e) });
    return { status: 503, cuerpo: { error: 'no se pudo resolver la flota' } };
  }
  if (!buzon) { logger.warn('peajes_correo.buzon_desconocido', { emailId: correo.emailId }); return { status: 200, cuerpo: { ok: true, ignorado: 'buzon_desconocido' } }; }
  if (!buzon.activo) return { status: 200, cuerpo: { ok: true, ignorado: 'buzon_apagado' } };
  const tenantId = buzon.tenantId;

  // S-06 / CT-SEG-06: SIN lista de remitentes no se acepta a nadie (antes: «la dirección ES la credencial»). Falla cerrado ANTES
  // de bajar adjuntos o reclamar el correo; 200 porque reintentar no lo arregla (lo arregla la flota en Configuración).
  if (buzon.remitentes.length === 0) {
    logger.warn('peajes_correo.sin_remitentes_autorizados', { emailId: correo.emailId, tenantId });
    return { status: 200, cuerpo: { ok: true, ignorado: SIN_REMITENTES_AUTORIZADOS } };
  }

  const adjuntos = (correo.attachments ?? []).filter((a) => a.id && EXT_ADJUNTO.test(a.filename ?? '')).slice(0, MAX_ADJUNTOS_PEAJES);
  if (adjuntos.length === 0) return { status: 200, cuerpo: { ok: true, ignorado: 'sin_adjuntos' } };

  if (remitenteReconocido(correo.from, buzon.remitentes) !== true) {
    // El remitente no se loguea completo: es un dato personal y el `email_id` alcanza para rastrearlo en Resend.
    logger.warn('peajes_correo.remitente_no_permitido', { emailId: correo.emailId, tenantId });
    return { status: 200, cuerpo: { ok: true, ignorado: 'remitente_no_permitido' } };
  }

  // SPF/DKIM: el From se falsifica en dos líneas. Si el proveedor entregó resultados de autenticación, se exige que SPF o DKIM
  // hayan pasado (falla cerrado). Sin esa información se conserva el comportamiento anterior, pero queda dicho en el log.
  const dir = direccionDeRemitente(correo.from);
  const autenticacion = autenticacionDeRemitente(correo.headers as CabecerasEntrantes, dir ? dir.slice(dir.lastIndexOf('@') + 1) : null);
  if (autenticacion === 'rechazado') {
    logger.warn('peajes_correo.remitente_sin_spf_dkim', { emailId: correo.emailId, tenantId });
    // AUDITORÍA 48 · FIS-48-02 — NO BASTA EL LOG. Este descarte se lleva el
    // corte del proveedor, y el reenvío automático —la forma normal de entrada,
    // la que sugiere la propia pantalla de Configuración— rompe SPF. Sin
    // corrida, `desglose_peaje` se queda sin la fila, la bitácora de la fr. II
    // de la regla 9.1.8 de la RMF no existe para ese periodo y NINGUNA pantalla
    // lo dice: los peajes del mes valen menos y el papel no dice qué falta.
    //
    // Se anota como el caso MENOR que ya estaba anotado 57 líneas abajo
    // (A37-A2-16: «lo que NO se recibe se anota con su nombre y motivo, la
    // oficina no abre los logs»). Va ANTES de reclamar el correo a propósito:
    // la respuesta es 200, así que el proveedor no reintenta y la corrida no se
    // duplica. Sin la dirección del remitente: es un dato personal y el
    // `email_id` alcanza para rastrearlo en Resend.
    const nombres = adjuntos.map((a) => `«${nombreAdjuntoSeguro(a.filename)}»`).join('; ');
    const ahora = new Date();
    await registrarCorrida(tenantId, 'peajes', {
      inicio: ahora, fin: ahora, estado: 'parcial', disparo: 'correo',
      resumen: { recibidos: 0, duplicados: 0, ignorados: adjuntos.length },
      error: `Llegó un correo al buzón de peajes y no se recibió: el remitente no pasó SPF ni DKIM. No entraron: ${nombres}. Si el proveedor lo manda bien, revisa que no venga reenviado automáticamente; si lo reenvías tú, adjunta los archivos en un correo nuevo.`.slice(0, 500),
    });
    return { status: 200, cuerpo: { ok: true, ignorado: 'remitente_no_autenticado' } };
  }
  if (autenticacion === 'sin_informacion') {
    logger.warn('peajes_correo.autenticacion_no_verificable', { emailId: correo.emailId, tenantId });
  }

  // El interruptor ANTES de consumir el correo: 503 para que vuelva cuando lo enciendan (un 200 lo perdería).
  if (await (deps.apagado ?? (() => estaApagado('agente:peajes')))()) {
    logger.warn('peajes_correo.agente_apagado', { emailId: correo.emailId, tenantId });
    return { status: 503, cuerpo: { error: 'el agente de peajes está apagado' } };
  }
  if (!process.env.RESEND_API_KEY) {
    logger.error('peajes_correo.sin_llave', { emailId: correo.emailId });
    return { status: 503, cuerpo: { error: 'canal no configurado' } };
  }

  const claim = await reclamarCorreo(correo.emailId);
  if (claim.resultado === 'applied') return { status: 200, cuerpo: { ok: true, ignorado: 'ya_procesado' } };
  if (claim.resultado === 'busy') return { status: 503, cuerpo: { error: 'correo en proceso' } };

  const inicio = new Date();
  let recibidos = 0; let duplicados = 0; let ignorados = 0; let transitorios = 0;
  // A37-A2-16: lo que NO se recibe se anota con su nombre y motivo (la oficina no abre los logs).
  const descartados: string[] = [];
  try {
    for (const a of adjuntos) {
      const d = await deps.descargar(correo.emailId, a.id as string);
      if (!d.ok) {
        if (d.transitorio) transitorios++;
        else { ignorados++; descartados.push(`«${nombreAdjuntoSeguro(a.filename)}» no se pudo descargar del correo`); }
        continue;
      }
      if (d.bytes.length === 0) { ignorados++; descartados.push(`«${nombreAdjuntoSeguro(a.filename)}» venía vacío`); continue; }
      if (d.bytes.length > MAX_ARCHIVO_INGESTA_BYTES) {
        ignorados++;
        descartados.push(`«${nombreAdjuntoSeguro(a.filename)}» pasa de ${MAX_ARCHIVO_INGESTA_BYTES / 1024 / 1024} MB`);
        continue;
      }
      const r = await recibirArchivoPeaje(tenantId, { nombre: nombreAdjuntoSeguro(a.filename), proveedor: null, contenido: Buffer.from(d.bytes) }, 'correo');
      if (r.ok) { if (r.duplicado) duplicados++; else recibidos++; continue; }
      // Cola llena o la base no contestó: reintentable (la huella evita duplicar lo ya guardado).
      logger.warn('peajes_correo.no_encolado', { emailId: correo.emailId, codigo: r.codigo });
      transitorios++;
    }
  } catch (e) {
    logger.error('peajes_correo.recibir_fallo', { emailId: correo.emailId, err: e instanceof Error ? e.message : String(e) });
    await finalizarCorreo(correo.emailId, claim.token, false, 'fallo al guardar');
    return { status: 503, cuerpo: { error: 'no se pudo guardar el correo' } };
  }

  if (transitorios > 0) {
    await finalizarCorreo(correo.emailId, claim.token, false, 'no se pudieron recibir todos los adjuntos');
    return { status: 503, cuerpo: { error: 'no se pudieron recibir todos los adjuntos' } };
  }
  if (!(await finalizarCorreo(correo.emailId, claim.token, true))) return { status: 503, cuerpo: { error: 'no se pudo finalizar el correo' } };
  if (descartados.length > 0) {
    // Solo tras finalizar: si el correo se reintenta, la corrida no se duplica. Sin responder al remitente (fail-closed: es una dirección sin verificar).
    await registrarCorrida(tenantId, 'peajes', {
      inicio, fin: new Date(), estado: 'parcial', disparo: 'correo',
      resumen: { recibidos, duplicados, ignorados },
      error: `Correo con archivos que no se recibieron: ${descartados.join('; ')}. Pídele al proveedor que lo divida en archivos de hasta ${MAX_ARCHIVO_INGESTA_BYTES / 1024 / 1024} MB.`.slice(0, 500),
    });
  }
  logger.info('peajes_correo.procesado', { emailId: correo.emailId, tenantId, recibidos, duplicados, ignorados });
  return { status: 200, cuerpo: { ok: true, recibidos, duplicados, ignorados } };
}
