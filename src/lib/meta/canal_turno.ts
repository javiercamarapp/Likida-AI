import { AsyncLocalStorage } from 'node:async_hooks';
import { logger } from '@/lib/logger';
import type { Canal } from './canal';

// ═══════════════════════════════════════════════════════════════════════════
// LA LÍNEA DEL TURNO: por dónde entró el mensaje que se está atendiendo.
//
// Lo que entra por la línea propia de una flota se contesta por ESA línea, siempre: textos, botones, documentos, descargas y el
// trámite de PRIVACIDAD. Pasar el canal a mano por los cientos de envíos del procesador dejaba huecos (uno olvidado salía por el
// número de la plataforma), así que el turno corre dentro de este contexto y `client.ts` lo toma cuando nadie le dio canal.
//
// FALLA CERRADO: si la línea no se puede abrir (pausada entre medio, token ilegible, base muda) el canal queda SIN token. El cliente
// de Meta entonces no envía y encola con la línea fijada; nunca cae al número de la plataforma.
// ═══════════════════════════════════════════════════════════════════════════

interface ContextoTurno { tenantId: string; canal: Canal }

const contexto = new AsyncLocalStorage<ContextoTurno>();

/** El canal del turno en curso, o `undefined` fuera de un turno de línea propia. */
export const canalDelTurno = (): Canal | undefined => contexto.getStore()?.canal;

/** El canal del turno solo si el turno es de ESA flota (otra flota nunca hereda la línea). */
export function canalDelTurnoDe(tenantId: string): Canal | undefined {
  const c = contexto.getStore();
  return c && c.tenantId === tenantId ? c.canal : undefined;
}

/** Corre `f` dentro de la línea por la que entró el mensaje. Sin línea propia, corre tal cual (número de la plataforma). */
export async function enLineaDelMensaje<T>(
  msg: { tenantId?: string | null; linea?: { phoneNumberId: string; lineaId?: string | null } | null },
  f: () => Promise<T>,
): Promise<T> {
  if (!msg.tenantId || !msg.linea?.phoneNumberId) return f();
  let canal: Canal = { phoneNumberId: msg.linea.phoneNumberId, token: '', origen: 'tenant', lineaId: msg.linea.lineaId ?? null };
  try {
    const { canalPorPhoneNumberId } = await import('./canal');
    const r = await canalPorPhoneNumberId(msg.linea.phoneNumberId);
    if (r && r.tenantId === msg.tenantId) canal = r.canal;
    else logger.error('wa.turno.linea_no_disponible', { tenantId: msg.tenantId, lineaId: msg.linea.lineaId ?? null });
  } catch (e) {
    logger.error('wa.turno.linea_no_leida', { tenantId: msg.tenantId, err: e instanceof Error ? e.message : String(e) });
  }
  return contexto.run({ tenantId: msg.tenantId, canal }, f);
}
