import { createHmac } from 'node:crypto';
import { logger } from '@/lib/logger';
import { CATALOGO_PLANTILLAS, type PlantillaCatalogo } from './plantillas_catalogo';
import { compararConMeta, consultarPlantillasMeta, crearPlantillaMeta, type FetchLike } from './plantillas_estado';
import {
  abrirToken, altaLinea, cambiarEstadoLinea, hacerLineaPrincipal, invalidarCacheLineas, lineaPorPhoneNumberId, lineasDeTenant, renovarTokenLinea, type LineaFila,
} from './linea_repo';
import { META_APP_ID } from './registro_insertado_publico';

// ═══════════════════════════════════════════════════════════════════════════
// CONECTAR EL WHATSAPP DE UN CLIENTE (Embedded Signup, la parte del servidor).
//
//   conectarNumero   el código de un solo uso → token del cliente → línea PENDIENTE guardada y cifrada → `prepararLinea`.
//   prepararLinea    suscribe el webhook, registra el número y crea las plantillas que falten. Se puede repetir: cada paso es idempotente.
//   activarLinea     el cliente empieza a usar su número. Exige las plantillas aprobadas: con ellas pendientes los avisos no saldrían.
//   volverANumeroDeLikida   de vuelta al número de la plataforma, sin borrar nada.
//
// Mientras la línea está `pendiente` la flota sigue con el número de Likida (ver `canal.ts`), así que conectar nunca corta el servicio.
//
// EN QUÉ SE CONFÍA: del navegador solo sale el código y, como pista, qué número eligió. Las cuentas y los números se leen de Meta con el
// token recién emitido, y se comprueba que ese token sea de ESTA app: un identificador inventado en el navegador no conecta nada ajeno.
//
// SECRETOS: el código, el secreto de la app y el token nunca van a un log ni a un mensaje. Aquí los errores son CÓDIGOS; la frase la pone la
// pantalla en el idioma de quien la lee.
//
// COEXISTENCIA (el número sigue en la app del teléfono): no se registra otra vez. Tampoco se pide a Meta el historial ni la agenda del
// teléfono (`smb_app_data`): Likida no los usa y serían datos personales de más.
// ═══════════════════════════════════════════════════════════════════════════

const GRAPH = 'https://graph.facebook.com/v27.0';
const ESPERA_MS = 15_000;
const CREACIONES_EN_PARALELO = 5;

export type CodigoConexion =
  | 'sin_configurar' | 'codigo_invalido' | 'permiso_incompleto' | 'elige_numero' | 'numero_de_otra_flota' | 'numero_de_likida'
  | 'webhook' | 'doble_verificacion' | 'registro' | 'plantillas' | 'plantillas_en_revision' | 'no_encontrada' | 'guardar' | 'meta_no_responde';

export type ResumenPlantillas = { total: number; listas: number; enRevision: number; faltan: number; rechazadas: string[] };
export type ResultadoConexion = { ok: true; lineaId: string; plantillas: ResumenPlantillas } | { ok: false; codigo: CodigoConexion; lineaId?: string };

type RespuestaGraph = { ok: boolean; json: Record<string, unknown>; codigoMeta: number | null; sinRed: boolean };

/** Una llamada a Graph que nunca lanza. El registro lleva el paso y el código de Meta, jamás la URL (trae el secreto) ni la respuesta. */
async function graph(f: FetchLike, paso: string, ruta: string, token: string | null, cuerpo?: Record<string, unknown>): Promise<RespuestaGraph> {
  try {
    const r = await f(`${GRAPH}/${ruta}`, {
      method: cuerpo ? 'POST' : 'GET',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
      ...(cuerpo ? { body: JSON.stringify(cuerpo) } : {}),
      signal: AbortSignal.timeout(ESPERA_MS),
    });
    const json = (await r.json().catch(() => ({}))) as Record<string, unknown>;
    const codigoMeta = Number((json.error as { code?: unknown } | undefined)?.code);
    const salida = { ok: r.ok, json, codigoMeta: Number.isFinite(codigoMeta) ? codigoMeta : null, sinRed: false };
    if (!r.ok) logger.warn('wa.registro.meta_rechazo', { paso, http: r.status, codigo: salida.codigoMeta });
    return salida;
  } catch {
    logger.warn('wa.registro.meta_sin_respuesta', { paso });
    return { ok: false, json: {}, codigoMeta: null, sinRed: true };
  }
}

/**
 * El PIN de verificación en dos pasos que se le pone al número al registrarlo. Sale de la llave del cofre y del número: Likida puede volver a
 * registrar la línea sin guardar otro secreto, y desde fuera no se puede calcular.
 */
export function pinDeNumero(phoneNumberId: string): string {
  const llave = process.env.LIKIDA_COFRE_LLAVE;
  if (!llave) throw new Error('Falta LIKIDA_COFRE_LLAVE');
  const n = createHmac('sha256', llave).update(`wa-pin:${phoneNumberId}`).digest().readUInt32BE(0);
  return String(n % 1_000_000).padStart(6, '0');
}

export function resumirPlantillas(remotas: Parameters<typeof compararConMeta>[0], catalogo: readonly PlantillaCatalogo[] = CATALOGO_PLANTILLAS): ResumenPlantillas {
  const r = compararConMeta(remotas, catalogo);
  return {
    total: r.length,
    listas: r.filter((x) => x.usable).length,
    enRevision: r.filter((x) => x.veredicto === 'pendiente').length,
    faltan: r.filter((x) => x.veredicto === 'faltante').length,
    rechazadas: r.filter((x) => x.veredicto === 'rechazada' || x.veredicto === 'pausada_o_deshabilitada').map((x) => x.nombre),
  };
}

const conReloj: FetchLike = (u, i) => fetch(u, { ...i, signal: AbortSignal.timeout(ESPERA_MS) });

/** El avance de las plantillas en la cuenta del cliente, o null si Meta no contestó (nunca se inventa un cero). */
export async function plantillasDeLinea(l: LineaFila, f: FetchLike = conReloj): Promise<ResumenPlantillas | null> {
  if (!l.wabaId) return null;
  try { return resumirPlantillas(await consultarPlantillasMeta({ wabaId: l.wabaId, token: abrirToken(l) }, f)); } catch { return null; }
}

/** Sube un PDF de muestra (sin datos de nadie): Meta lo exige para aprobar una plantilla con documento. null = no se pudo. */
async function subirMuestra(f: FetchLike, token: string): Promise<string | null> {
  try {
    const { PDFDocument, StandardFonts } = await import('pdf-lib');
    const pdf = await PDFDocument.create();
    pdf.addPage([420, 300]).drawText('Documento de muestra', { x: 40, y: 240, size: 16, font: await pdf.embedFont(StandardFonts.Helvetica) });
    const bytes = await pdf.save();
    const s = await graph(f, 'muestra_sesion', `${META_APP_ID}/uploads?file_name=muestra.pdf&file_length=${bytes.length}&file_type=application%2Fpdf`, token, {});
    const sesion = typeof s.json.id === 'string' ? s.json.id : null;
    if (!s.ok || !sesion) return null;
    const r = await f(`${GRAPH}/${sesion}`, { method: 'POST', headers: { Authorization: `OAuth ${token}`, file_offset: '0' }, body: new Blob([new Uint8Array(bytes)]), signal: AbortSignal.timeout(ESPERA_MS) });
    const h = ((await r.json()) as { h?: unknown }).h;
    return r.ok && typeof h === 'string' ? h : null;
  } catch { return null; }
}

/** Crea en la cuenta del cliente las plantillas que falten. Lanza solo si no se pudo CONSULTAR; una que Meta no acepte queda contada como faltante. */
async function sembrarPlantillas(l: LineaFila, token: string, f: FetchLike): Promise<ResumenPlantillas> {
  const c = { wabaId: l.wabaId as string, token };
  const antes = compararConMeta(await consultarPlantillasMeta(c, f));
  const faltan = new Set(antes.filter((x) => x.veredicto === 'faltante').map((x) => `${x.nombre}|${x.idioma}`));
  const cola = CATALOGO_PLANTILLAS.filter((p) => faltan.has(`${p.nombre}|${p.idioma}`));
  if (cola.length === 0) return resumirPlantillas(await consultarPlantillasMeta(c, f));
  const conArchivo = (p: PlantillaCatalogo) => p.encabezado !== undefined && p.encabezado.tipo !== 'TEXT';
  // El archivo de muestra pertenece a la app, no al cliente: se sube con el token de la plataforma si lo hay.
  const handle = cola.some(conArchivo) ? await subirMuestra(f, process.env.WHATSAPP_ACCESS_TOKEN || token) : null;
  let sig = 0;
  const obrero = async () => {
    while (sig < cola.length) {
      const p = cola[sig++];
      try {
        const r = await crearPlantillaMeta(c, p, f, conArchivo(p) && handle ? { headerHandle: handle } : {});
        if (!r.ok) logger.warn('wa.registro.plantilla_no_creada', { lineaId: l.id, plantilla: p.nombre });
      } catch { logger.warn('wa.registro.plantilla_no_creada', { lineaId: l.id, plantilla: p.nombre }); }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CREACIONES_EN_PARALELO, cola.length) }, obrero));
  return resumirPlantillas(await consultarPlantillasMeta(c, f));
}

/** Webhook, registro y plantillas de una línea ya guardada. Repetible. */
export async function prepararLinea(l: LineaFila, f: FetchLike = conReloj): Promise<ResultadoConexion> {
  const falla = (codigo: CodigoConexion): ResultadoConexion => ({ ok: false, codigo, lineaId: l.id });
  if (!l.wabaId) return falla('permiso_incompleto');
  let token: string;
  try { token = abrirToken(l); } catch { return falla('guardar'); }

  const sus = await graph(f, 'suscribir', `${l.wabaId}/subscribed_apps`, token, {});
  if (!sus.ok || sus.json.success !== true) return falla(sus.sinRed ? 'meta_no_responde' : 'webhook');

  const tel = await graph(f, 'numero', `${l.phoneNumberId}?fields=is_on_biz_app,platform_type`, token);
  if (!tel.ok) return falla(tel.sinRed ? 'meta_no_responde' : 'registro');
  if (tel.json.is_on_biz_app !== true && tel.json.platform_type !== 'CLOUD_API') {
    let pin: string;
    try { pin = pinDeNumero(l.phoneNumberId); } catch { return falla('sin_configurar'); }
    const reg = await graph(f, 'registrar', `${l.phoneNumberId}/register`, token, { messaging_product: 'whatsapp', pin });
    // 133005 = el número ya tenía verificación en dos pasos con otro PIN: solo su dueño puede quitarla.
    if (!reg.ok) return falla(reg.sinRed ? 'meta_no_responde' : reg.codigoMeta === 133005 ? 'doble_verificacion' : 'registro');
  }

  try {
    return { ok: true, lineaId: l.id, plantillas: await sembrarPlantillas(l, token, f) };
  } catch { return falla('plantillas'); }
}

type NumeroMeta = { id: string; wabaId: string; visible: string | null; nombre: string | null };

/** Las cuentas que ESTE token puede administrar y sus números, leídos de Meta. */
async function numerosDelToken(f: FetchLike, token: string, secreto: string): Promise<NumeroMeta[] | 'ajeno' | 'sin_respuesta'> {
  const d = await graph(f, 'permisos', `debug_token?input_token=${encodeURIComponent(token)}`, `${META_APP_ID}|${secreto}`);
  if (!d.ok) return d.sinRed ? 'sin_respuesta' : 'ajeno';
  const info = d.json.data as { app_id?: unknown; is_valid?: unknown; granular_scopes?: Array<{ scope?: string; target_ids?: unknown[] }> } | undefined;
  if (!info || String(info.app_id) !== META_APP_ID || info.is_valid === false) return 'ajeno';
  const wabas = [...new Set((info.granular_scopes ?? [])
    .filter((s) => s.scope === 'whatsapp_business_management').flatMap((s) => s.target_ids ?? []).map(String).filter((x) => /^\d{5,25}$/.test(x)))].slice(0, 10);
  const listas = await Promise.all(wabas.map(async (wabaId) => {
    const r = await graph(f, 'numeros', `${wabaId}/phone_numbers?fields=id,display_phone_number,verified_name&limit=100`, token);
    const filas = Array.isArray(r.json.data) ? (r.json.data as Array<Record<string, unknown>>) : [];
    return filas.map((n): NumeroMeta => ({
      id: String(n.id ?? ''), wabaId,
      visible: typeof n.display_phone_number === 'string' ? n.display_phone_number : null, nombre: typeof n.verified_name === 'string' ? n.verified_name : null,
    }));
  }));
  return listas.flat().filter((n) => /^\d{6,32}$/.test(n.id));
}

export async function conectarNumero(p: { tenantId: string; code: string; phoneNumberId: string | null }, f: FetchLike = conReloj): Promise<ResultadoConexion> {
  const secreto = process.env.WHATSAPP_APP_SECRET;
  if (!secreto || !process.env.LIKIDA_COFRE_LLAVE) return { ok: false, codigo: 'sin_configurar' };
  const code = p.code.trim();
  if (code.length < 10 || code.length > 2000) return { ok: false, codigo: 'codigo_invalido' };

  const canje = await graph(f, 'canje', `oauth/access_token?client_id=${META_APP_ID}&client_secret=${encodeURIComponent(secreto)}&code=${encodeURIComponent(code)}`, null);
  const token = typeof canje.json.access_token === 'string' ? canje.json.access_token : '';
  if (!canje.ok || token.length < 16) return { ok: false, codigo: canje.sinRed ? 'meta_no_responde' : 'codigo_invalido' };

  const numeros = await numerosDelToken(f, token, secreto);
  if (numeros === 'sin_respuesta') return { ok: false, codigo: 'meta_no_responde' };
  if (numeros === 'ajeno') return { ok: false, codigo: 'permiso_incompleto' };
  // Con pista, ese número y ningún otro; sin pista solo se sigue si no hay duda de cuál es.
  const elegido = p.phoneNumberId ? numeros.find((n) => n.id === p.phoneNumberId) : numeros.length === 1 ? numeros[0] : undefined;
  if (!elegido) return { ok: false, codigo: numeros.length === 0 ? 'permiso_incompleto' : 'elige_numero' };
  if (elegido.id === process.env.WHATSAPP_PHONE_NUMBER_ID) return { ok: false, codigo: 'numero_de_likida' };

  try {
    invalidarCacheLineas();
    const previa = await lineaPorPhoneNumberId(elegido.id);
    if (previa && previa.tenantId !== p.tenantId) return { ok: false, codigo: 'numero_de_otra_flota' };
    if (previa) {
      if (!(await renovarTokenLinea(previa, { token, wabaId: elegido.wabaId, numeroVisible: elegido.visible }))) return { ok: false, codigo: 'guardar' };
    } else {
      await altaLinea({ tenantId: p.tenantId, phoneNumberId: elegido.id, token, wabaId: elegido.wabaId, numeroVisible: elegido.visible, etiqueta: elegido.nombre, proposito: 'general' });
    }
    const linea = await lineaPorPhoneNumberId(elegido.id);
    if (!linea || linea.tenantId !== p.tenantId) return { ok: false, codigo: 'guardar' };
    return await prepararLinea(linea, f);
  } catch {
    return { ok: false, codigo: 'guardar' };
  }
}

/** La línea solo si es de ESTA flota. */
export async function lineaDeFlota(tenantId: string, lineaId: string): Promise<LineaFila | null> {
  return (await lineasDeTenant(tenantId)).find((l) => l.id === lineaId) ?? null;
}

export async function activarLinea(tenantId: string, lineaId: string, f: FetchLike = conReloj): Promise<ResultadoConexion> {
  invalidarCacheLineas();
  const l = await lineaDeFlota(tenantId, lineaId);
  if (!l) return { ok: false, codigo: 'no_encontrada' };
  const plantillas = await plantillasDeLinea(l, f);
  if (!plantillas) return { ok: false, codigo: 'meta_no_responde', lineaId };
  if (plantillas.enRevision > 0 || plantillas.faltan > 0 || plantillas.listas === 0) return { ok: false, codigo: 'plantillas_en_revision', lineaId };
  if (!(await cambiarEstadoLinea(l.id, 'activa', null, ['pendiente', 'pausada']))) return { ok: false, codigo: 'guardar', lineaId };
  // La primera línea activa es la de siempre; si ya hay otra principal, no se le quita el lugar.
  const hayPrincipal = (await lineasDeTenant(tenantId)).some((x) => x.id !== l.id && x.principal && x.estado === 'activa');
  if (!hayPrincipal && !(await hacerLineaPrincipal(l.id))) {
    await cambiarEstadoLinea(l.id, 'pendiente', null, ['activa']);
    return { ok: false, codigo: 'guardar', lineaId };
  }
  return { ok: true, lineaId, plantillas };
}

export async function volverANumeroDeLikida(tenantId: string, lineaId: string): Promise<boolean> {
  invalidarCacheLineas();
  const l = await lineaDeFlota(tenantId, lineaId);
  return l ? cambiarEstadoLinea(l.id, 'pendiente', null, ['activa', 'pausada', 'token_vencido']) : false;
}
