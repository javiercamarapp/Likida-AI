import { createHmac, timingSafeEqual } from 'node:crypto';
import { appUrl } from '@/lib/env';

// ═══════════════════════════════════════════════════════════════════════════
// LA LIGA DEL AVISO INTEGRAL QUE LIKIDA ALOJA: `/aviso/<flota>?k=<firma>`.
//
// Auditoría 30-nov-2026 (C30 · H13-01): `/aviso/<uuid>` respondía a cualquiera
// con la razón social de la flota. El UUID de la flota piloto quedó en el
// historial del repo público y los de las demos se adivinan, así que la página
// convertía un id conocido en la identidad del cliente. Una llave primaria no
// se rota; lo que se puede exigir es algo que solo tiene quien recibió la liga.
//
// La firma es un HMAC del id de la flota (mismo patrón que `correo/baja.ts`):
//   · no necesita tabla ni migración, y la liga es la misma cada vez, así que
//     `versionAviso` no cambia entre envíos;
//   · quien tiene el id pero no la liga recibe 404, igual que un id inexistente.
//
// La liga la recibe el operador en el aviso simplificado y la flota en su panel:
// el aviso sigue siendo público para su destinatario (art. 16 fr. II). Si la
// flota publicó su propio aviso (`tenant.url_aviso_privacidad`), esa es la liga
// que se comparte y esta página no se anuncia.
//
// SECRETO: `LIKIDA_AVISO_SECRET`. Si no está, se deriva de la llave de servicio
// de Supabase con una etiqueta propia (un HMAC no revela su llave). Rotar
// cualquiera de las dos cambia todas las ligas: el aviso simplificado se reenvía
// solo, porque su firma de versión cambia con la liga. Sin ninguna de las dos
// no hay firma y la liga sale sin `k`: la página responde 404 y el sondeo de
// arranque (`startup.ts`) lo reporta, en vez de publicar el aviso sin control.
// ═══════════════════════════════════════════════════════════════════════════

const ETIQUETA = 'likida:aviso-integral:v1';
/** 22 caracteres base64url = 132 bits: corto para un mensaje de WhatsApp e imposible de adivinar. */
const LARGO = 22;

// (Bytes con TextEncoder: la guarda de la frontera de datos cuenta como consulta todo «punto from paréntesis».)
const bytes = (t: string) => new TextEncoder().encode(t);

function llave(): string | Buffer | null {
  const propia = process.env.LIKIDA_AVISO_SECRET?.trim();
  if (propia) return propia;
  const servicio = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (servicio) return createHmac('sha256', servicio).update(ETIQUETA, 'utf8').digest();
  return null;
}

/** La firma de la liga de una flota. `null` sin secreto. */
export function firmarAvisoFlota(tenantId: string): string | null {
  const k = llave();
  if (!k) return null;
  return createHmac('sha256', k).update(tenantId.trim().toLowerCase(), 'utf8').digest('base64url').slice(0, LARGO);
}

/** Verifica en tiempo constante. `false` ante cualquier duda. */
export function verificarAvisoFlota(tenantId: string, firma: string | null | undefined): boolean {
  const esperada = firmarAvisoFlota(tenantId);
  if (!esperada || typeof firma !== 'string' || !firma) return false;
  const a = bytes(esperada);
  const b = bytes(firma);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/** La URL pública del aviso integral que Likida aloja para la flota. */
export function urlAvisoAlojada(tenantId: string): string {
  const firma = firmarAvisoFlota(tenantId);
  const base = `${appUrl()}/aviso/${tenantId}`;
  return firma ? `${base}?k=${firma}` : base;
}
