import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

// ═══════════════════════════════════════════════════════════════════════════
// PORTAL DEL PROVEEDOR (1045): lo que no toca la base. Enlace de invitación, código por correo, cookies firmadas y la lectura del
// estado de una factura tal como la ve el proveedor.
//
// El enlace y la sesión son 32 bytes al azar y en la base vive su sha256. El código tiene seis dígitos: su sha256 se adivina con un
// volcado, así que se guarda como HMAC con la llave del servidor y atado al correo.
// ═══════════════════════════════════════════════════════════════════════════

export const PREFIJO_INVITACION = 'prv_';
export const DIAS_INVITACION = 7;
export const MINUTOS_CODIGO = 10;
/** Sesión corta y de vida fija: no se alarga con el uso. */
export const HORAS_SESION = 4;
export const COOKIE_SESION_PROVEEDOR = 'likida_proveedor';
/** Recuerda a qué correo se le mandó el código, mientras se teclea. */
export const COOKIE_RETO_PROVEEDOR = 'likida_proveedor_reto';
export const MINUTOS_RETO = 15;

const RFC_RE = /^[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}$/;
/** Los comparten muchos emisores: no identifican a un proveedor. */
const RFC_GENERICOS = new Set(['XAXX010101000', 'XEXX010101000']);
const CORREO_RE = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;

export function normalizarRfcProveedor(crudo: unknown): string | null {
  if (typeof crudo !== 'string') return null;
  const r = crudo.replace(/[\s-]/g, '').toUpperCase();
  return RFC_RE.test(r) && !RFC_GENERICOS.has(r) ? r : null;
}

export function normalizarCorreo(crudo: unknown): string | null {
  if (typeof crudo !== 'string') return null;
  const c = crudo.trim().toLowerCase();
  return c.length >= 6 && c.length <= 254 && CORREO_RE.test(c) ? c : null;
}

export const sha256Hex = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');

export function nuevaInvitacion(): { enClaro: string; hash: string } {
  const enClaro = `${PREFIJO_INVITACION}${randomBytes(32).toString('base64url')}`;
  return { enClaro, hash: sha256Hex(enClaro) };
}

/** El hash con el que se busca, o `null` si la cadena no tiene forma de invitación (no se consulta la base por basura). */
export function hashDeInvitacion(crudo: unknown): string | null {
  return typeof crudo === 'string' && /^prv_[A-Za-z0-9_-]{43}$/.test(crudo) ? sha256Hex(crudo) : null;
}

/** La llave del servidor. Sin ella no se emite ni se acepta nada: el portal dice que no está disponible. */
function secreto(): string | null {
  const s = process.env.PORTAL_PROVEEDOR_SECRET || process.env.CORREO_ENLACE_SECRET || process.env.SUPABASE_AUTH_HOOK_SECRET || process.env.CRON_SECRET;
  return s && s.length >= 8 ? s : null;
}
export const portalProveedorConfigurado = (): boolean => secreto() !== null;

export const nuevoCodigo = (): string => String(randomInt(0, 1_000_000)).padStart(6, '0');

export function hashDeCodigo(correo: string, codigo: string): string | null {
  const s = secreto();
  return s ? createHmac('sha256', s).update(`likida/portal-proveedor/codigo/v1|${correo}|${codigo}`).digest('hex') : null;
}

// ── Cookies firmadas: `v1.<valor>.<vence>.<firma>` ─────────────────────────
type UsoCookie = 'sesion' | 'reto';
/** Base64url: sin `%`. Next reenvía la cookie recién escrita sin volver a decodificarla cuando una acción redirige, y un `%40` llegaba como
 *  `%2540`: la firma no cuadraba y la página volvía al primer paso. */
const codificar = (v: string): string => btoa(encodeURIComponent(v)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decodificar = (v: string): string => decodeURIComponent(atob(v.replace(/-/g, '+').replace(/_/g, '/')));
const firma = (llave: string, uso: UsoCookie, valor: string, vence: number): string =>
  createHmac('sha256', llave).update(`likida/portal-proveedor/${uso}/v1|${valor}|${vence}`).digest('base64url');

export function firmarCookie(uso: UsoCookie, valor: string, vidaSegundos: number, ahoraMs = Date.now()): string | null {
  const llave = secreto();
  if (!llave) return null;
  const v = codificar(valor);
  const vence = Math.floor(ahoraMs / 1000) + vidaSegundos;
  return `v1.${v}.${vence}.${firma(llave, uso, v, vence)}`;
}

/** El valor si la cookie la emitió el servidor para ese uso y sigue vigente; `null` en cualquier otro caso. */
export function leerCookie(uso: UsoCookie, cruda: string | undefined, ahoraMs = Date.now()): string | null {
  const llave = secreto();
  const p = cruda?.split('.') ?? [];
  if (!llave || p.length !== 4 || p[0] !== 'v1') return null;
  const vence = Number(p[2]);
  if (!Number.isInteger(vence) || vence * 1000 <= ahoraMs) return null;
  const cod = new TextEncoder();
  const esperada = cod.encode(firma(llave, uso, p[1], vence));
  const recibida = cod.encode(p[3]);
  if (esperada.length !== recibida.length || !timingSafeEqual(esperada, recibida)) return null;
  try { return decodificar(p[1]); } catch { return null; }
}

export const nuevoTokenSesion = (): string => randomBytes(32).toString('base64url');

// ── Lo que el proveedor ve de su factura ───────────────────────────────────
export interface FilaFacturaPortal {
  id: string; cfdi_uuid: string; fecha: string | null; total: number | string; estado: string; created_at: string;
  requiere_revision: boolean | null; fuente_datos: string | null; ocr_confianza: number | string | null; pdf_ruta: string | null;
  receptor_es_flota: boolean | null; motivo_rechazo_proveedor: string | null;
  /** 1059: dos XML con el mismo folio, sin decidir. El texto es interno: aquí solo cuenta si hay algo. */
  xml_conflicto: string | null;
}
export type EstadoPortal = 'recibida' | 'en_revision' | 'aprobada' | 'rechazada';
export type Faltante = 'xml' | 'receptor';
export interface FacturaPortal {
  id: string; uuid: string; fecha: string | null; total: number; estado: EstadoPortal; recibidaEn: string;
  motivoRechazo: string | null; tieneXml: boolean; tienePdf: boolean; falta: Faltante[];
}

/** Traduce la fila a lo que el proveedor puede saber. NO hay «pagada»: el sistema no registra el pago a proveedores. */
export function aFacturaPortal(f: FilaFacturaPortal): FacturaPortal {
  // Con dos XML por decidir la factura está detenida aunque ya se hubiera aprobado.
  const estado: EstadoPortal = f.estado === 'rechazada' ? 'rechazada' : f.xml_conflicto ? 'en_revision' : f.estado === 'aprobada' ? 'aprobada'
    : f.requiere_revision ? 'en_revision' : 'recibida';
  // Filas anteriores a la 0530 no traen la fuente: sin lectura por imagen, entraron por XML.
  const tieneXml = f.fuente_datos === 'xml' || (f.fuente_datos === null && f.ocr_confianza === null);
  const abierta = estado === 'recibida' || estado === 'en_revision';
  const falta: Faltante[] = [];
  if (abierta && !tieneXml) falta.push('xml');
  if (abierta && f.receptor_es_flota === false) falta.push('receptor');
  return {
    id: f.id, uuid: f.cfdi_uuid, fecha: f.fecha, total: Number(f.total), estado, recibidaEn: f.created_at,
    motivoRechazo: estado === 'rechazada' ? (f.motivo_rechazo_proveedor?.trim() || null) : null,
    tieneXml, tienePdf: f.pdf_ruta !== null, falta,
  };
}
