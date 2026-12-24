import { appUrl } from '@/lib/env';
import { logger } from '@/lib/logger';
import { enviarCorreo } from '@/lib/correo/enviar';
import { correoCodigoProveedor, correoInvitacionProveedor } from '@/lib/correo/portal_proveedor';
import { anotarBitacora } from '../bitacora_escritura';
import * as repo from './repo';
import {
  DIAS_INVITACION, HORAS_SESION, MINUTOS_CODIGO, hashDeCodigo, hashDeInvitacion, normalizarCorreo, normalizarRfcProveedor,
  nuevaInvitacion, nuevoCodigo, nuevoTokenSesion, portalProveedorConfigurado, sha256Hex,
} from './puro';

// ═══════════════════════════════════════════════════════════════════════════
// LOS ACTOS DEL PORTAL DEL PROVEEDOR: invitar, reenviar y revocar (dueño de la flota) y aceptar, pedir código y entrar (proveedor).
// Un correo sale SOLO cuando alguien de la flota invita o reenvía, o cuando el proveedor pide su código.
// ═══════════════════════════════════════════════════════════════════════════

const enDias = (ahora: Date, dias: number) => new Date(ahora.getTime() + dias * 86_400_000).toISOString();

async function mandarInvitacion(a: repo.Acceso, enClaro: string, ahora: Date): Promise<boolean> {
  const flota = await repo.nombreFlota(a.tenantId);
  const r = await enviarCorreo(a.correo, correoInvitacionProveedor({
    flota, rfc: a.rfc, dias: DIAS_INVITACION, href: `${appUrl()}/proveedor/invitacion/${enClaro}`,
  }, a.idioma), { tenantId: a.tenantId, remitenteLocal: 'acceso' });
  if (!r.ok) {
    logger.warn('portal_proveedor.invitacion_no_salio', { tenantId: a.tenantId, acceso: a.id, motivo: r.motivo });
    return false;
  }
  try { await repo.sellarEnvio(a.tenantId, a.id, ahora); }
  catch (e) { logger.warn('portal_proveedor.sello_envio', { acceso: a.id, err: e instanceof Error ? e.message : String(e) }); }
  return true;
}

export type ResultadoInvitar =
  | { ok: true; enviado: boolean }
  | { ok: false; motivo: 'rfc' | 'rfc_propio' | 'correo' | 'ya_existe' | 'sin_configurar' };

export async function invitarProveedor(
  tenantId: string, por: string, datos: { rfc: unknown; correo: unknown; nombre: unknown; idioma: unknown }, rfcFlota: string | null, ahora = new Date(),
): Promise<ResultadoInvitar> {
  if (!portalProveedorConfigurado()) return { ok: false, motivo: 'sin_configurar' };
  const rfc = normalizarRfcProveedor(datos.rfc);
  if (!rfc) return { ok: false, motivo: 'rfc' };
  if (rfcFlota && rfc === rfcFlota.trim().toUpperCase()) return { ok: false, motivo: 'rfc_propio' };
  const correo = normalizarCorreo(datos.correo);
  if (!correo) return { ok: false, motivo: 'correo' };
  const nombre = typeof datos.nombre === 'string' ? datos.nombre.replace(/\s+/g, ' ').trim().slice(0, 120).trim() || null : null;
  const inv = nuevaInvitacion();
  const a = await repo.crearAcceso({
    tenantId, rfc, correo, nombre, idioma: datos.idioma === 'en' ? 'en' : 'es', invitadoPor: por, hash: inv.hash, expiraEn: enDias(ahora, DIAS_INVITACION),
  });
  if (!a) return { ok: false, motivo: 'ya_existe' };
  await anotarBitacora({ tenantId, actor: { id: por }, accion: 'proveedor_portal.invitado', entidad: 'proveedor_acceso', entidadId: a.id });
  return { ok: true, enviado: await mandarInvitacion(a, inv.enClaro, ahora) };
}

/** `null` = ese acceso no es de la flota o ya está revocado. */
export async function reenviarInvitacion(tenantId: string, por: string, id: string, ahora = new Date()): Promise<{ enviado: boolean } | null> {
  const inv = nuevaInvitacion();
  const a = await repo.renovarInvitacion(tenantId, id, inv.hash, enDias(ahora, DIAS_INVITACION));
  if (!a) return null;
  await anotarBitacora({ tenantId, actor: { id: por }, accion: 'proveedor_portal.reenviado', entidad: 'proveedor_acceso', entidadId: id });
  return { enviado: await mandarInvitacion(a, inv.enClaro, ahora) };
}

export async function revocarProveedor(tenantId: string, por: string, id: string, ahora = new Date()): Promise<boolean> {
  const ok = await repo.revocarAcceso(tenantId, id, por, ahora);
  if (ok) await anotarBitacora({ tenantId, actor: { id: por }, accion: 'proveedor_portal.revocado', entidad: 'proveedor_acceso', entidadId: id });
  return ok;
}

// ── Del lado del proveedor ─────────────────────────────────────────────────

async function emitirCodigo(a: repo.Acceso, ahora: Date): Promise<void> {
  const codigo = nuevoCodigo();
  const hash = hashDeCodigo(a.correo, codigo);
  if (!hash) { logger.error('portal_proveedor.sin_llave', {}); return; }
  await repo.guardarCodigo(a, hash, new Date(ahora.getTime() + MINUTOS_CODIGO * 60_000).toISOString(), ahora);
  const r = await enviarCorreo(a.correo, correoCodigoProveedor({ codigo, minutos: MINUTOS_CODIGO }, a.idioma), { tenantId: a.tenantId, remitenteLocal: 'acceso' });
  if (!r.ok) logger.warn('portal_proveedor.codigo_no_salio', { tenantId: a.tenantId, acceso: a.id, motivo: r.motivo });
}

const sinRomper = async (tarea: () => Promise<void>): Promise<void> => {
  try { await tarea(); }
  catch (e) { logger.error('portal_proveedor.pedir_codigo', { err: e instanceof Error ? e.message : String(e) }); }
};

/** Manda el código a un acceso ya resuelto (el que se acaba de aceptar). Nunca lanza. */
export const mandarCodigo = (a: repo.Acceso, ahora = new Date()): Promise<void> => sinRomper(() => emitirCodigo(a, ahora));

/**
 * Manda un código si ese correo tiene un acceso vivo y activado. NO devuelve nada y nunca lanza: quien la llama contesta lo mismo
 * exista o no el correo, y la corre DESPUÉS de responder para que tampoco el tiempo lo delate.
 */
export const pedirCodigo = (correo: string, ahora = new Date()): Promise<void> => sinRomper(async () => {
  const a = (await repo.accesosDeCorreo(correo))[0];
  if (a) await emitirCodigo(a, ahora);
});

/** Consume la invitación y devuelve el acceso, o `null` (usada, vencida, revocada, reemplazada o inventada: todas iguales). */
export async function aceptarInvitacion(token: unknown, ahora = new Date()): Promise<repo.Acceso | null> {
  const hash = hashDeInvitacion(token);
  if (!hash) return null;
  const a = await repo.consumirInvitacion(hash, ahora);
  if (a) await anotarBitacora({ tenantId: a.tenantId, actor: 'sistema', accion: 'proveedor_portal.activado', entidad: 'proveedor_acceso', entidadId: a.id });
  return a;
}

/** El token de la sesión nueva, o `null` si el código no vale (por la razón que sea). */
export async function entrarConCodigo(correo: string, codigoCrudo: unknown, ahora = new Date()): Promise<string | null> {
  const codigo = typeof codigoCrudo === 'string' ? codigoCrudo.replace(/\s/g, '') : '';
  if (!/^\d{6}$/.test(codigo)) return null;
  const hash = hashDeCodigo(correo, codigo);
  if (!hash) return null;
  const token = nuevoTokenSesion();
  const r = await repo.verificarCodigo(correo, hash, sha256Hex(token), new Date(ahora.getTime() + HORAS_SESION * 3_600_000).toISOString());
  return r ? token : null;
}
