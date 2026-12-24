import { unstable_cache } from 'next/cache';
import { logger } from '@/lib/logger';
import { filasParaAnalisis } from '@/lib/likida/liquidacion_externa/repo';
import { leerEventosAtencion } from '@/lib/likida/liquidacion_externa/repo_correo';
import { ACCION_MARCA_EXTRAORDINARIA } from '@/lib/likida/liquidacion_externa/atencion';
import { analizar, type Analisis } from '@/lib/likida/liquidacion_externa/analisis';

async function calcular(tenantId: string, desde: string | null, hasta: string | null, tipo: string | null, detalle: boolean): Promise<Analisis> {
  const [marcas, filas] = await Promise.all([
    leerEventosAtencion(tenantId, [ACCION_MARCA_EXTRAORDINARIA]),
    filasParaAnalisis(tenantId, undefined, { desde, hasta, detalle, conCanceladas: true }),
  ]);
  const extraordinarias = new Set(marcas.map((m) => m.liquidacionId));
  const a = analizar(filas.map((f) => (extraordinarias.has(f.id ?? '') ? { ...f, extraordinaria: true } : f)), { desde, hasta, tipo });
  return detalle ? a : { ...a, operadores: [] };
}
// El resultado (ya resumido) se guarda un minuto. Un fallo lanza y por eso nunca se guarda.
const conCache = process.env.NEXT_RUNTIME === 'nodejs' ? unstable_cache(calcular, ['liquidacion-analisis-v3'], { revalidate: 60 }) : calcular;

const SIN_FILTRO = { desde: null, hasta: null, tipo: null };

async function leer(tenantId: string, filtro: { desde: string | null; hasta: string | null; tipo: string | null }, detalle: boolean): Promise<Analisis | null> {
  if (!tenantId) return null;
  try { return await conCache(tenantId, filtro.desde, filtro.hasta, filtro.tipo, detalle); } catch (e) {
    logger.warn('dashboard.liquidacion.analisis', { tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return null;
  }
}

/** El análisis completo, con conceptos y operadores; con fechas, la base solo devuelve ese rango. `null` = no se pudo leer. */
export const leerAnalisis = (tenantId: string, filtro: { desde: string | null; hasta: string | null; tipo: string | null } = SIN_FILTRO): Promise<Analisis | null> =>
  leer(tenantId, filtro, true);

/** Solo el cuadre, el neto y la serie por día: las MISMAS cifras que `leerAnalisis`, sin bajar conceptos ni operadores (vienen vacíos). */
export type CuadreAnalisis = Omit<Analisis, 'percepciones' | 'deducciones' | 'percepcionesDe' | 'deduccionesDe' | 'operadores'>;
export const leerCuadre = (tenantId: string): Promise<CuadreAnalisis | null> => leer(tenantId, SIN_FILTRO, false);
