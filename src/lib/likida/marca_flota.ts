import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from './presupuesto';
import { logger } from '@/lib/logger';

// EL LOGO DE UNA FLOTA: identifica su propio sistema de transporte en Conexiones. Vive en el bucket privado `liquidaciones`, en la carpeta de la flota
// (`<tenant>/marca/logo.webp`), y solo lo ve quien ya entró a esa flota: viaja incrustado en la página, sin dirección pública. Sin archivo no hay logo.
const TOPE_BYTES = 60 * 1024;
const VIDA_MS = 10 * 60_000;
const cache = new Map<string, { hasta: number; logo: string | null }>();

export function rutaLogoFlota(tenantId: string): string {
  return `${tenantId}/marca/logo.webp`;
}

/** El logo como `data:`, o `null` si la flota no tiene uno o no se pudo leer (la pantalla usa el ícono y sigue). */
export async function leerLogoFlota(tenantId: string, ahora: number): Promise<string | null> {
  const previo = cache.get(tenantId);
  if (previo && previo.hasta > ahora) return previo.logo;
  let logo: string | null = null;
  try {
    const { data, error } = await acotada(supabaseAdmin().storage.from('liquidaciones').download(rutaLogoFlota(tenantId)), 'marca_flota.logo');
    const bytes = error || !data ? null : Buffer.from(await data.arrayBuffer());
    if (bytes && bytes.length <= TOPE_BYTES && bytes.subarray(8, 12).toString('latin1') === 'WEBP') logo = `data:image/webp;base64,${bytes.toString('base64')}`;
  } catch (e) {
    logger.warn('marca_flota.sin_logo', { tenantId, err: e instanceof Error ? e.message : String(e) });
  }
  cache.set(tenantId, { hasta: ahora + VIDA_MS, logo });
  return logo;
}
