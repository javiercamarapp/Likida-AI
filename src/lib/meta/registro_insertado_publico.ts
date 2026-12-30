// ═══════════════════════════════════════════════════════════════════════════
// REGISTRO INSERTADO DE WHATSAPP (Embedded Signup v5): la parte que corre en el navegador. Puro, sin red ni DOM.
//
// Los dos identificadores NO son secretos: viajan en la ventana de Facebook de cualquier app. El secreto de la app vive solo en el servidor
// (`WHATSAPP_APP_SECRET`) y se usa en `registro_insertado.ts`.
// ═══════════════════════════════════════════════════════════════════════════

export const META_APP_ID = '2118551055367905';
/** Configuración «Likida WhatsApp clientes»: solo WhatsApp Cloud API, dos permisos y token que no caduca. */
export const META_CONFIG_ID = '1902269554279011';
export const META_SDK_VERSION = 'v27.0';
export const URL_SDK_FACEBOOK = 'https://connect.facebook.net/en_US/sdk.js';
export const RUTA_CONECTAR_WHATSAPP = '/dashboard/conexiones/whatsapp';

/** Lo que `FB.login` necesita para abrir el registro. */
export const OPCIONES_LOGIN = {
  config_id: META_CONFIG_ID, response_type: 'code', override_default_response_type: true, extras: { version: 'v5' },
} as const;

export type EventoRegistro =
  | { tipo: 'fin'; phoneNumberId: string | null }
  | { tipo: 'cancelado' }
  | { tipo: 'error' };

const soloDigitos = (v: unknown): string | null => (typeof v === 'string' && /^\d{6,32}$/.test(v) ? v : null);

/** ¿El mensaje viene de una ventana de Facebook? Solo https y el dominio exacto o un subdominio suyo (no `malfacebook.com`). */
export function esOrigenFacebook(origen: string): boolean {
  try {
    const u = new URL(origen);
    return u.protocol === 'https:' && (u.hostname === 'facebook.com' || u.hostname.endsWith('.facebook.com'));
  } catch { return false; }
}

/** Interpreta el `postMessage` de la ventana. Cualquier otra cosa (el SDK manda más mensajes) es null. */
export function leerEventoRegistro(origen: string, dato: unknown): EventoRegistro | null {
  if (!esOrigenFacebook(origen)) return null;
  let d: unknown = dato;
  if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return null; } }
  if (typeof d !== 'object' || d === null) return null;
  const e = d as { type?: unknown; event?: unknown; data?: Record<string, unknown> };
  if (e.type !== 'WA_EMBEDDED_SIGNUP') return null;
  if (e.event === 'CANCEL') return { tipo: 'cancelado' };
  if (e.event === 'ERROR') return { tipo: 'error' };
  if (typeof e.event === 'string' && e.event.startsWith('FINISH')) return { tipo: 'fin', phoneNumberId: soloDigitos(e.data?.phone_number_id) };
  return null;
}
