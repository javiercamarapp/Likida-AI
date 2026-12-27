// Lo que el webhook `email.received` NO trae: el cuerpo y la autenticación que calculó el servidor receptor (GET /emails/receiving/{id}).
// Distingue el tropiezo pasajero (el correo se reintenta) del definitivo (sin permiso, no existe): ese se procesa como remitente sin verificar.
import { httpsPublico } from '@/lib/http/https_publico';

export type CorreoRecibido =
  | { ok: true; text: string; html: string; authentication: unknown }
  /** `estado`: el HTTP con que contestó; 401/403 es una llave sin permiso de lectura. */
  | { ok: false; transitorio: boolean; estado?: number };

const PLAZO_MS = 8_000;

export async function leerCorreoRecibido(llave: string | undefined, emailId: string): Promise<CorreoRecibido> {
  if (!llave) return { ok: false, transitorio: false };
  try {
    const r = await httpsPublico({
      // `cid`: las imágenes incrustadas no viajan en base64 dentro del HTML.
      url: `https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}?html_format=cid`,
      metodo: 'GET',
      encabezados: { Authorization: `Bearer ${llave}` },
    }, PLAZO_MS);
    if (r.estado < 200 || r.estado >= 300) return { ok: false, transitorio: r.estado === 429 || r.estado >= 500, estado: r.estado };
    let c: { text?: unknown; html?: unknown; authentication?: unknown } | null;
    try { c = JSON.parse(r.cuerpo); } catch { return { ok: false, transitorio: false }; }
    if (!c || typeof c !== 'object') return { ok: false, transitorio: false };
    return { ok: true, text: typeof c.text === 'string' ? c.text : '', html: typeof c.html === 'string' ? c.html : '', authentication: c.authentication };
  } catch (e) {
    // Un cuerpo que pasa del tope no va a caber en el reintento; lo demás es red o tiempo.
    return { ok: false, transitorio: !/supera el límite/.test(e instanceof Error ? e.message : '') };
  }
}
