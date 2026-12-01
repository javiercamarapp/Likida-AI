// ═══════════════════════════════════════════════════════════════════════════
// CUERPO ORIGINAL DEL WEBHOOK DEL TMS (auditoría 30-nov-2026, C11).
//
// Antes solo se guardaba lo normalizado y una huella: ante una disputa de nómina o un cambio de mapeo no había forma de saber qué
// mandó el TMS ni de reprocesarlo. Aquí se guardan los BYTES tal como llegaron, en el bucket privado `liquidaciones`:
//
//   <tenant>/webhook-tms/<AAAA-MM-DD (México)>/<sha256>.json
//
//   · Direccionado por contenido: un reintento idéntico escribe la misma ruta (idempotente) y nadie pisa el cuerpo de otro.
//   · La flota sale de la credencial (quien llama), nunca del cuerpo.
//   · Mejor esfuerzo: si Storage falla se avisa en el log y la recepción sigue (un archivo de constancia no tumba la nómina).
//   · La limpieza de huérfanos (0162) no lo toca: la ruta tiene cuatro segmentos y su primer segmento es una flota viva.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import { hoyMx } from '@/lib/formato';
import { subirArchivoExterno } from './repo';

export const CARPETA_CUERPO_WEBHOOK = 'webhook-tms';

/** Pura: la ruta del cuerpo en Storage. */
export function rutaCuerpoWebhook(tenantId: string, sha256: string, dia: string): string {
  return `${tenantId}/${CARPETA_CUERPO_WEBHOOK}/${dia}/${sha256}.json`;
}

/** Guarda el cuerpo; devuelve su huella y su ruta, o `null` si no se pudo guardar (ya quedó en el log). Nunca lanza. */
export async function guardarCuerpoWebhook(tenantId: string, bytes: Uint8Array, ahora: Date): Promise<{ sha256: string; ruta: string } | null> {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const ruta = rutaCuerpoWebhook(tenantId, sha256, hoyMx(ahora));
  try {
    await subirArchivoExterno(ruta, bytes, 'application/json');
    return { sha256, ruta };
  } catch (e) {
    logger.error('liqcorreo.cuerpo_webhook_sin_guardar', { tenantId, sha256, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
