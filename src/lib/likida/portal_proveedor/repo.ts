import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { aFacturaPortal, type FacturaPortal, type FilaFacturaPortal } from './puro';

// ═══════════════════════════════════════════════════════════════════════════
// EL ÚNICO ACCESO A DATOS DEL PORTAL DEL PROVEEDOR (1045). Corre con service_role, que se salta RLS: lo que separa a un proveedor de
// otro, y a una flota de otra, es que TODA lectura de facturas recibe un `Alcance` (flota + RFC) sacado de la fila del acceso, nunca
// de la petición.
// ═══════════════════════════════════════════════════════════════════════════

/** La base de este entorno aún no trae la 1045: el panel lo dice y el portal queda cerrado. */
export class PortalProveedorSinMigrar extends Error {
  constructor() { super('portal del proveedor sin migrar (1045)'); this.name = 'PortalProveedorSinMigrar'; }
}
type ErrorBase = { code?: string; message: string };
const FALTA = new Set(['42P01', '42703', '42883', 'PGRST202', 'PGRST204', 'PGRST205']);
function lanzar(donde: string, e: ErrorBase): never {
  if (e.code && FALTA.has(e.code)) throw new PortalProveedorSinMigrar();
  throw new Error(`${donde}: ${e.message}`);
}

export interface Alcance { tenantId: string; rfc: string }
export interface Acceso extends Alcance {
  id: string; nombre: string | null; correo: string; idioma: 'es' | 'en';
  creadoEn: string; invitacionExpiraEn: string; invitacionEnviadaEn: string | null; activadoEn: string | null; ultimoAccesoEn: string | null;
}

const COLUMNAS = 'id, tenant_id, rfc, nombre, correo, idioma, creado_en, invitacion_expira_en, invitacion_enviada_en, activado_en, ultimo_acceso_en';
const aAcceso = (f: Record<string, unknown>): Acceso => ({
  id: f.id as string, tenantId: f.tenant_id as string, rfc: f.rfc as string, nombre: (f.nombre as string) ?? null, correo: f.correo as string,
  idioma: f.idioma === 'en' ? 'en' : 'es', creadoEn: f.creado_en as string, invitacionExpiraEn: f.invitacion_expira_en as string,
  invitacionEnviadaEn: (f.invitacion_enviada_en as string) ?? null, activadoEn: (f.activado_en as string) ?? null, ultimoAccesoEn: (f.ultimo_acceso_en as string) ?? null,
});
const primera = (data: unknown): Acceso | null => {
  const f = ((data ?? []) as Array<Record<string, unknown>>)[0];
  return f ? aAcceso(f) : null;
};

// ── Panel de la flota ──────────────────────────────────────────────────────
export const TOPE_ACCESOS = 200;

export async function listarAccesos(tenantId: string): Promise<Acceso[]> {
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').select(COLUMNAS)
    .eq('tenant_id', tenantId).is('revocado_en', null)
    .order('creado_en', { ascending: false }).order('id').limit(TOPE_ACCESOS), 'portal_proveedor.listar');
  if (error) lanzar('listarAccesos', error);
  return ((data ?? []) as Array<Record<string, unknown>>).map(aAcceso);
}

export interface NuevoAcceso {
  tenantId: string; rfc: string; nombre: string | null; correo: string; idioma: 'es' | 'en'; invitadoPor: string; hash: string; expiraEn: string;
}
/** `null` = ya hay un acceso vivo con esa flota, ese RFC y ese correo. */
export async function crearAcceso(n: NuevoAcceso): Promise<Acceso | null> {
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').insert({
    tenant_id: n.tenantId, rfc: n.rfc, nombre: n.nombre, correo: n.correo, idioma: n.idioma, invitado_por: n.invitadoPor,
    invitacion_hash: n.hash, invitacion_expira_en: n.expiraEn,
  }).select(COLUMNAS), 'portal_proveedor.crear');
  if (error?.code === '23505') return null;
  if (error) lanzar('crearAcceso', error);
  return primera(data);
}

/** Cambia el enlace de invitación (el anterior deja de valer). `null` = ese acceso no es de la flota o está revocado. */
export async function renovarInvitacion(tenantId: string, id: string, hash: string, expiraEn: string): Promise<Acceso | null> {
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso')
    .update({ invitacion_hash: hash, invitacion_expira_en: expiraEn, invitacion_usada_en: null, invitacion_enviada_en: null })
    .eq('tenant_id', tenantId).eq('id', id).is('revocado_en', null).select(COLUMNAS), 'portal_proveedor.renovar');
  if (error) lanzar('renovarInvitacion', error);
  return primera(data);
}

export async function sellarEnvio(tenantId: string, id: string, ahora: Date): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('proveedor_acceso').update({ invitacion_enviada_en: ahora.toISOString() })
    .eq('tenant_id', tenantId).eq('id', id), 'portal_proveedor.sellar_envio');
  if (error) lanzar('sellarEnvio', error);
}

/** Revoca el acceso y mata sus sesiones. El acceso va primero: con él revocado, ninguna sesión suya vuelve a abrir. */
export async function revocarAcceso(tenantId: string, id: string, por: string, ahora: Date): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').update({ revocado_en: ahora.toISOString(), revocado_por: por })
    .eq('tenant_id', tenantId).eq('id', id).is('revocado_en', null).select('id'), 'portal_proveedor.revocar');
  if (error) lanzar('revocarAcceso', error);
  if ((data ?? []).length === 0) return false;
  const s = await acotada(supabaseAdmin().from('proveedor_sesion').update({ revocada_en: ahora.toISOString() })
    .eq('tenant_id', tenantId).eq('acceso_id', id).is('revocada_en', null), 'portal_proveedor.revocar_sesiones');
  if (s.error) lanzar('revocarAcceso.sesiones', s.error);
  return true;
}

// ── Entrada del proveedor ──────────────────────────────────────────────────

/** Mira una invitación SIN consumirla (los filtros de correo abren los enlaces antes que la persona). */
export async function invitacionVigente(hash: string, ahora: Date): Promise<Acceso | null> {
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').select(COLUMNAS)
    .eq('invitacion_hash', hash).is('invitacion_usada_en', null).is('revocado_en', null).gt('invitacion_expira_en', ahora.toISOString())
    // orden-no-importa: invitacion_hash es único: a lo más una fila
    .limit(1), 'portal_proveedor.invitacion');
  if (error) lanzar('invitacionVigente', error);
  return primera(data);
}

/** Consume la invitación en UN update condicionado: dos clics simultáneos no la usan dos veces. */
export async function consumirInvitacion(hash: string, ahora: Date): Promise<Acceso | null> {
  const iso = ahora.toISOString();
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').update({ invitacion_usada_en: iso, activado_en: iso })
    .eq('invitacion_hash', hash).is('invitacion_usada_en', null).is('revocado_en', null).gt('invitacion_expira_en', iso)
    .select(COLUMNAS), 'portal_proveedor.consumir');
  if (error) lanzar('consumirInvitacion', error);
  return primera(data);
}

/** Los accesos vivos y activados de un correo ya normalizado, el más usado primero. */
export async function accesosDeCorreo(correo: string): Promise<Acceso[]> {
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').select(COLUMNAS)
    .eq('correo', correo).is('revocado_en', null).not('activado_en', 'is', null)
    .order('ultimo_acceso_en', { ascending: false, nullsFirst: false }).order('id').limit(50), 'portal_proveedor.por_correo');
  if (error) lanzar('accesosDeCorreo', error);
  return ((data ?? []) as Array<Record<string, unknown>>).map(aAcceso);
}

/** Guarda el código y limpia lo ya muerto de ese acceso. */
export async function guardarCodigo(a: Acceso, hash: string, expiraEn: string, ahora: Date): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('proveedor_codigo')
    .insert({ tenant_id: a.tenantId, acceso_id: a.id, codigo_hash: hash, expira_en: expiraEn }), 'portal_proveedor.codigo');
  if (error) lanzar('guardarCodigo', error);
  const ayer = new Date(ahora.getTime() - 24 * 60 * 60_000).toISOString();
  await acotada(supabaseAdmin().from('proveedor_codigo').delete().eq('tenant_id', a.tenantId).eq('acceso_id', a.id).lt('expira_en', ayer), 'portal_proveedor.limpiar_codigos');
  await acotada(supabaseAdmin().from('proveedor_sesion').delete().eq('tenant_id', a.tenantId).eq('acceso_id', a.id).lt('expira_en', ayer), 'portal_proveedor.limpiar_sesiones');
}

/** Comprueba y consume el código y abre la sesión, en una transacción (`verificar_codigo_proveedor`). */
export async function verificarCodigo(correo: string, codigoHash: string, sesionHash: string, expiraEn: string): Promise<{ accesoId: string; tenantId: string } | null> {
  const { data, error } = await acotada(supabaseAdmin().rpc('verificar_codigo_proveedor', {
    p_correo: correo, p_codigo_hash: codigoHash, p_sesion_hash: sesionHash, p_sesion_expira: expiraEn,
  }), 'portal_proveedor.verificar');
  if (error) lanzar('verificarCodigo', error);
  const f = ((data ?? []) as Array<{ acceso_id: string; tenant_id: string }>)[0];
  return f ? { accesoId: f.acceso_id, tenantId: f.tenant_id } : null;
}

/** Del hash de la cookie al acceso, releído en CADA petición: revocar surte efecto en la siguiente. */
export async function accesoDeSesion(tokenHash: string, ahora: Date): Promise<Acceso | null> {
  const s = await acotada(supabaseAdmin().from('proveedor_sesion').select('acceso_id, tenant_id')
    .eq('token_hash', tokenHash).is('revocada_en', null).gt('expira_en', ahora.toISOString())
    // orden-no-importa: token_hash es único: a lo más una fila
    .limit(1), 'portal_proveedor.sesion');
  if (s.error) lanzar('accesoDeSesion', s.error);
  const f = ((s.data ?? []) as Array<{ acceso_id: string; tenant_id: string }>)[0];
  if (!f) return null;
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_acceso').select(COLUMNAS)
    .eq('tenant_id', f.tenant_id).eq('id', f.acceso_id).is('revocado_en', null).not('activado_en', 'is', null)
    // orden-no-importa: id es la llave primaria: a lo más una fila
    .limit(1), 'portal_proveedor.sesion_acceso');
  if (error) lanzar('accesoDeSesion.acceso', error);
  return primera(data);
}

/** Cambia la sesión a otro acceso del MISMO correo ya verificado. El filtro por correo es el candado. */
export async function moverSesion(tokenHash: string, actual: Acceso, destinoId: string, ahora: Date): Promise<boolean> {
  const destino = (await accesosDeCorreo(actual.correo)).find((a) => a.id === destinoId);
  if (!destino) return false;
  const { data, error } = await acotada(supabaseAdmin().from('proveedor_sesion').update({ acceso_id: destino.id, tenant_id: destino.tenantId })
    .eq('token_hash', tokenHash).eq('acceso_id', actual.id).eq('tenant_id', actual.tenantId).is('revocada_en', null).gt('expira_en', ahora.toISOString())
    .select('id'), 'portal_proveedor.mover_sesion');
  if (error) lanzar('moverSesion', error);
  return (data ?? []).length === 1;
}

export async function cerrarSesion(tokenHash: string, ahora: Date): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('proveedor_sesion').update({ revocada_en: ahora.toISOString() })
    .eq('token_hash', tokenHash).is('revocada_en', null), 'portal_proveedor.cerrar_sesion');
  if (error) lanzar('cerrarSesion', error);
}

/** El nombre de la flota, para decir de quién es el portal; `null` si no se pudo leer (no detiene nada). Aquí y no el de
 *  `buzon/entrega_repo`: aquél arrastra el lector de imágenes a una página pública. */
export async function nombreFlota(tenantId: string): Promise<string | null> {
  const { data, error } = await acotada(supabaseAdmin().from('tenant').select('nombre').eq('id', tenantId)
    // orden-no-importa: id es la llave primaria: a lo más una fila
    .limit(1), 'portal_proveedor.nombre_flota');
  return error ? null : ((data ?? []) as Array<{ nombre: string | null }>)[0]?.nombre ?? null;
}

// ── Lo que ve el proveedor ─────────────────────────────────────────────────
export const TOPE_FACTURAS_PORTAL = 100;
/** Lista cerrada: ni `revision_motivo`, ni quién decidió, ni el estatus SAT guardado salen de aquí. */
const COLUMNAS_FACTURA_PORTAL = 'id, cfdi_uuid, fecha, total, estado, created_at, requiere_revision, fuente_datos, ocr_confianza, pdf_ruta, receptor_es_flota, motivo_rechazo_proveedor, xml_conflicto';

/** Las facturas de ESE RFC en ESA flota, las más recientes. `hayMas` = quedaron otras más viejas fuera. LANZA si no puede leer. */
export async function facturasDelProveedor(a: Alcance): Promise<{ facturas: FacturaPortal[]; hayMas: boolean }> {
  const { data, error } = await acotada(supabaseAdmin().from('factura_proveedor').select(COLUMNAS_FACTURA_PORTAL)
    .eq('tenant_id', a.tenantId).eq('emisor_rfc', a.rfc)
    .order('created_at', { ascending: false }).order('id').limit(TOPE_FACTURAS_PORTAL + 1), 'portal_proveedor.facturas');
  if (error) lanzar('facturasDelProveedor', error);
  const filas = (data ?? []) as unknown as FilaFacturaPortal[];
  return { facturas: filas.slice(0, TOPE_FACTURAS_PORTAL).map(aFacturaPortal), hayMas: filas.length > TOPE_FACTURAS_PORTAL };
}

export interface ArchivoEnRevision { id: string; nombre: string; recibidoEn: string }
export const prefijoEnvio = (accesoId: string): string => `portal:${accesoId}:`;

/** Los PDF que ESTE acceso subió y que nadie pudo leer solo: esperan a una persona de la flota o el XML. */
export async function archivosEnRevision(a: Acceso): Promise<ArchivoEnRevision[]> {
  const { data, error } = await acotada(supabaseAdmin().from('buzon_recepcion').select('id, nombre, recibido_en')
    .eq('tenant_id', a.tenantId).like('email_id', `${prefijoEnvio(a.id)}%`).eq('estado', 'revision').is('factura_id', null)
    .order('recibido_en', { ascending: false }).order('id').limit(20), 'portal_proveedor.en_revision');
  if (error) lanzar('archivosEnRevision', error);
  return ((data ?? []) as Array<{ id: string; nombre: string; recibido_en: string }>).map((r) => ({ id: r.id, nombre: r.nombre, recibidoEn: r.recibido_en }));
}
