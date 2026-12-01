import { logger } from '@/lib/logger';

/**
 * Lectura de panel con la convención de la casa: `null` = «no se pudo leer».
 *
 * AUDITORÍA 30-nov (C28, H16-08): el `.catch(() => null)` desnudo devolvía el
 * `null` pero no dejaba ningún evento; la vista decía «no se pudo leer» y nadie
 * tenía qué investigar después (una ficha de la flota piloto o una lista de
 * correos por enviar caída en silencio). Este helper registra el error ANTES de
 * devolver `null`, de modo que la ausencia de dato (`null`) jamás se confunda
 * con «no existe / vacío»: el que lo recibe debe pintarlo como «no se pudo leer».
 *
 * Acepta la promesa o una función (la función se ejecuta aquí, y un lanzamiento
 * síncrono también cae en el `null`). Nunca lanza.
 */
export async function leerONull<T>(evento: string, fuente: Promise<T> | (() => Promise<T>)): Promise<T | null> {
  try {
    return await (typeof fuente === 'function' ? fuente() : fuente);
  } catch (e) {
    try {
      logger.error(evento, { err: e instanceof Error ? e.message : String(e) });
    } catch { /* el registro jamás debe tumbar la lectura */ }
    return null;
  }
}
