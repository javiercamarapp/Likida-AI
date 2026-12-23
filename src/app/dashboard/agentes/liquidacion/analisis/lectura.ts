import { unstable_cache } from 'next/cache';
import { logger } from '@/lib/logger';
import { filasParaAnalisis } from '@/lib/likida/liquidacion_externa/repo';
import { leerEventosAtencion } from '@/lib/likida/liquidacion_externa/repo_correo';
import { ACCION_MARCA_EXTRAORDINARIA } from '@/lib/likida/liquidacion_externa/atencion';
import { analizar, type Analisis } from '@/lib/likida/liquidacion_externa/analisis';

async function calcular(tenantId: string, desde: string | null, hasta: string | null, tipo: string | null): Promise<Analisis> {
  const marcas = await leerEventosAtencion(tenantId, [ACCION_MARCA_EXTRAORDINARIA]);
  return analizar(await filasParaAnalisis(tenantId, new Set(marcas.map((m) => m.liquidacionId))), { desde, hasta, tipo });
}
// Lee todas las bitácoras: el resultado (ya resumido) se guarda un minuto. Un fallo lanza y por eso nunca se guarda.
const conCache = process.env.NEXT_RUNTIME === 'nodejs' ? unstable_cache(calcular, ['liquidacion-analisis-v2'], { revalidate: 60 }) : calcular;

/** El análisis (y el cuadre) de las liquidaciones: lo comparten Resumen, Desgloses y Análisis para que den la misma cifra. `null` = no se pudo leer. */
export async function leerAnalisis(tenantId: string, filtro: { desde: string | null; hasta: string | null; tipo: string | null } = { desde: null, hasta: null, tipo: null }): Promise<Analisis | null> {
  if (!tenantId) return null;
  try { return await conCache(tenantId, filtro.desde, filtro.hasta, filtro.tipo); } catch (e) {
    logger.warn('dashboard.liquidacion.analisis', { tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return null;
  }
}
