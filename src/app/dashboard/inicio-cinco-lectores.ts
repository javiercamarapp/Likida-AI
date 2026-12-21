import { unstable_cache } from 'next/cache';
import { puedeVerArea } from '@/lib/auth/visibilidad';
import { ultimasCorridas, type CorridaRegistrada } from '@/lib/likida/agentes/corridas';
import { contarViajes } from '@/lib/likida/analytics';
import { logger } from '@/lib/logger';
import { leerCifrasPesosCincoAgentes } from './cinco-agentes-cifras';
import { cifrasSinDato, type CifrasPesosCincoAgentes } from './cinco-agentes-cifras-modelo';
import { FICHAS_AGENTES_INICIO } from './inicio-cinco-fichas';
import { getT } from '@/lib/i18n/servidor';
import { contarAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { contarParaInsights, listarDesgloses } from '@/lib/likida/liquidacion_externa/repo_correo';
import type { ActividadDesgloses } from './inicio-cinco-modelo';

// ═══════════════════════════════════════════════════════════════════════════
// LECTORES DEL INICIO v2 DE `cinco_agentes` (solo servidor). Reutilizan lectores que ya existen; ninguno consulta dinero de las
// tablas internas. La lectura de pesos es pesada (hasta tres meses de archivos IAVE): cache corto por flota, y un fallo NUNCA se cachea.
// ═══════════════════════════════════════════════════════════════════════════

export const SEGUNDOS_CACHE_PESOS = 120;

export interface PesosLeidos {
  cifras: CifrasPesosCincoAgentes;
  /** Cuándo se leyó de verdad (aunque venga del cache): alimenta «actualizado hace …». */
  leidoEn: string;
}

/** Una lectura que NO debe quedar en el cache (fallo, o falta de dato): viaja en la excepción para devolverse tal cual por fuera. */
export class LecturaSinCache extends Error {
  constructor(readonly cifras: CifrasPesosCincoAgentes) { super('lectura-sin-cache'); }
}

/**
 * Lee con la llave de la FLOTA solamente: los datos no dependen del rol (la puerta de rol se evalúa ANTES, en `leerPesosInicio`, y un rol
 * sin dinero nunca llega aquí). Por eso se le pasa un rol con dinero fijo al lector de #777, cuya puerta de perfil sí sigue vigente.
 * Solo se cachean lecturas CON dato en las dos cifras: un fallo o un «Sin dato» (p. ej. el dueño acaba de subir el IAVE) vuelve a leer.
 */
async function leerPesos(tenantId: string): Promise<PesosLeidos | null> {
  const cifras = await leerCifrasPesosCincoAgentes(tenantId, 'flota_admin');
  if (cifras === null) return null;
  if (cifras.importeDecena.valor === null || cifras.extemporaneos.valor === null) throw new LecturaSinCache(cifras);
  return { cifras, leidoEn: new Date().toISOString() };
}

// Mismo guard que `lib/admin/negocio.ts`: fuera de Next (pruebas, scripts) `unstable_cache` lanza.
function conCache(): (tenantId: string) => Promise<PesosLeidos | null> {
  return process.env.NEXT_RUNTIME === 'nodejs'
    ? unstable_cache(leerPesos, ['inicio-cinco-pesos'], { revalidate: SEGUNDOS_CACHE_PESOS })
    : leerPesos;
}
const leerPesosConCache = conCache();

/**
 * Las cifras en pesos del Inicio. `null` = no corresponde (rol sin dinero o flota sin perfil): la puerta está ANTES del cache y
 * dentro del lector de #777. Nunca lanza: un fallo es «Sin dato» con `reintentar`.
 */
export async function leerPesosInicio(tenantId: string, rol: string): Promise<PesosLeidos | null> {
  const { t } = await getT('resto');
  if (!puedeVerArea(rol, 'dinero')) return null;
  try {
    return await leerPesosConCache(tenantId);
  } catch (e) {
    // Cada cifra conserva SU resultado: si solo una falló, la buena se muestra y «Sin dato» queda en la que falló.
    if (e instanceof LecturaSinCache) return { cifras: e.cifras, leidoEn: new Date().toISOString() };
    logger.warn('inicio_cinco.pesos', { tenant: tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return { cifras: cifrasSinDato(t('op.no_se_pudo_leer_el_estado'), true), leidoEn: new Date().toISOString() };
  }
}

/**
 * La última corrida de cada agente que registra corridas. `null` = la lectura falló; `undefined` = no hay corridas.
 * Solo las de ESTA flota (`ultimasCorridas` filtra `tenant_id` en la base): las corridas internas de Likida (`tenant_id` nulo, p. ej. el
 * `vigia` de prospectos) nunca entran en el indicador de salud. Sin tenant no se consulta: todo queda «sin lectura».
 */
export async function leerUltimasCorridas(tenantId: string): Promise<Record<string, CorridaRegistrada | null | undefined>> {
  // Los seis del Inicio (los cinco + Comprobantes y facturas): el Inicio de una flota completa pinta los seis; el de cinco agentes lee
  // solo las claves de sus cinco.
  const pares = await Promise.all(FICHAS_AGENTES_INICIO.map(async (f) => {
    if (!f.corridas) return [f.clave, undefined] as const;
    if (!tenantId) return [f.clave, null] as const;
    try { return [f.clave, (await ultimasCorridas(tenantId, f.corridas, 1))[0]] as const; } catch { return [f.clave, null] as const; }
  }));
  return Object.fromEntries(pares);
}

/** Viajes en curso = abiertos (sin cerrar ni liquidar). `null` = no se pudo contar. */
export async function leerViajesEnCurso(tenantId: string): Promise<number | null> {
  try { return await contarViajes(tenantId, ['abierto']); } catch { return null; }
}

/**
 * C08 (auditoría 30-nov-2026): la actividad del agente de Liquidación cuando vive en DESGLOSES EXTERNOS (`liquidacion_desglose` y sus
 * entregas), no en viajes ni en `agente_corrida`. Del periodo [desde, hasta): recibidos y enviados (enviada + entregada); y la llegada
 * más reciente de cualquier fecha. `undefined` = la flota no tiene ese canal (sin tablas o sin un solo desglose); `null` = la lectura falló.
 */
export async function leerActividadDesgloses(tenantId: string, desde: Date, hasta: Date): Promise<ActividadDesgloses | null | undefined> {
  try {
    const [ultimo, conteo] = await Promise.all([listarDesgloses(tenantId, { limite: 1 }), contarParaInsights(tenantId, desde, hasta)]);
    if (!ultimo.ok || !conteo.ok) return undefined;
    const ultimaLlegada = ultimo.valor.items[0]?.creadoEn ?? null;
    if (ultimaLlegada === null) return undefined;
    const e = conteo.valor.entregasPorEstado;
    return { recibidos: conteo.valor.desgloses, enviados: (e.enviada ?? 0) + (e.entregada ?? 0), ultimaLlegada, atencion: await contarAtencion(tenantId) };
  } catch (e) {
    logger.warn('inicio_cinco.desgloses', { tenant: tenantId, err: e instanceof Error ? e.name : 'desconocido' });
    return null;
  }
}
