import { acotada } from '@/lib/likida/presupuesto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { leerConfigConductor, leerEventosReporte, leerRutasAutorizadas, leerSalidasTms, leerTransitoViajes, leerViajesConCartaPorte } from '@/lib/likida/conductor/repo';
import { leerDatosTablero, type FiltrosTablero } from '@/lib/likida/conductor/repo_validacion';
import { mapaReubicaciones } from '@/lib/likida/conductor/reporte_llegada';
import { csvReubicaciones, reubicacionesPorCliente, reubicacionesPorViaje } from '@/lib/likida/conductor/reubicaciones';
import { armarTablero, conReporteDeLlegada, type Tablero } from '@/lib/likida/conductor/tablero';

// Las lecturas que comparten Seguimiento (la tabla de viajes) y Configuración (los indicadores plegados). El tenant llega siempre de la
// página, ya resuelto con la sesión.

/** Los dos estatus que cuentan como "en curso" (`viaje_estatus_dominio`). */
const VIVOS = ['abierto', 'en_cuadre'];

/**
 * Los KPIs de arriba, CONTADOS EN LA BASE (FE-5, 22-ago-2026).
 *
 * "Viajes en curso", "Aceptados" y "Esperan aceptar" se calculaban filtrando
 * en memoria `getViajes(tenantId)` — las 100 filas más recientes. A 50,000
 * viajes/mes eso son ~90 minutos de operación, así que "Viajes en curso: 43"
 * era el conteo de la última hora y media, no el de la flota. El rótulo de
 * abajo lo confesaba ("sobre los 100 viajes más recientes"), pero una cifra
 * verdadera es mejor que una falsa bien rotulada: la pregunta del jefe de
 * tráfico es cuántos trae HOY, y la respuesta cabía en tres `count`.
 *
 * `count exact, head`: cero filas de vuelta. `null` en cualquiera = no se
 * pudo contar, y la tarjeta pinta "—" — nunca un 0 que se lea como medición.
 */
export async function contarVivos(
  tenantId: string,
  afinar: (q: ReturnType<typeof consultaVivos>) => ReturnType<typeof consultaVivos>,
  nombre: string,
): Promise<number | null> {
  const { count, error } = await acotada(afinar(consultaVivos(tenantId)), nombre);
  if (error) {
    logger.warn('conductores.conteo', { tenantId, nombre, err: error.message });
    return null;
  }
  return count ?? null;
}

function consultaVivos(tenantId: string) {
  return supabaseAdmin()
    .from('viaje')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .in('estatus', VIVOS);
}

/** Los tres conteos de aceptación de la flota. `null` = no se pudo contar. */
export const contarViajesVivos = (tenantId: string) => contarVivos(tenantId, (q) => q, 'conductores.vivos');
/** T-A5-06: lo que aceptó el operador (`aceptado_origen` distinto de «importacion», incluye nulo de filas viejas). */
export const contarAceptados = (tenantId: string) => contarVivos(tenantId,
  (q) => q.not('aceptado_en', 'is', null).or('aceptado_origen.is.null,aceptado_origen.neq.importacion'), 'conductores.aceptados');
/** T-A5-06: lo que escribió una carga de archivo, rotulado aparte. */
export const contarImportados = (tenantId: string) => contarVivos(tenantId,
  (q) => q.not('aceptado_en', 'is', null).eq('aceptado_origen', 'importacion'), 'conductores.importados');
export const contarEsperan = (tenantId: string) => contarVivos(tenantId,
  (q) => q.not('avisado_en', 'is', null).is('aceptado_en', null).is('escalado_en', null), 'conductores.esperan');
export const contarSinAvisar = (tenantId: string) => contarVivos(tenantId, (q) => q.is('avisado_en', null), 'conductores.sin_avisar');

/** El tablero de hitos de la flota, sin filtrar por semáforo. */
export async function leerTableroConductor(tenantId: string, filtros: FiltrosTablero): Promise<Tablero> {
  const [datos, config] = await Promise.all([leerDatosTablero(tenantId, filtros), leerConfigConductor(tenantId)]);
  // T-A5-21: los estados de frontera solo se leen con la casilla encendida (informativos; no avisan a nadie).
  if (config.mostrarEstadosFrontera) {
    datos.transito = await leerTransitoViajes(tenantId, datos.viajes.map((v) => v.id));
    // T-A5-57: «local abierto sin Carta Porte» necesita saber qué viajes ya tienen complemento; si no se lee, no se afirma.
    datos.ccpLigado = await leerViajesConCartaPorte(tenantId, datos.viajes.map((v) => v.id));
  }
  // T-A5-22: la «Fecha Salida» del TMS se muestra como candidato aunque la casilla esté apagada; si no se puede leer, no se afirma nada.
  datos.salidasTms = await leerSalidasTms(tenantId, datos.viajes.map((v) => v.id));
  // T-A5-49: las rutas autorizadas, para mostrar el viaje que quedó sin ruta; si no se pueden leer no se afirma nada.
  datos.rutasAutorizadas = await leerRutasAutorizadas(tenantId).catch(() => undefined);
  const tablero = armarTablero(datos, config, new Date());
  // T-A5-43: «con quién te reportaste» y la rampa de cada llegada, con su lista de reubicaciones. Solo con la perilla encendida; si la
  // bitácora no se puede leer el tablero sale sin ella (no se afirma lo que no se leyó).
  if (config.reporteLlegadaActivo === true) {
    try {
      const eventosReporte = await leerEventosReporte(tenantId, datos.viajes.map((v) => v.id));
      tablero.filas = conReporteDeLlegada(tablero.filas, mapaReubicaciones(eventosReporte, datos.hitos));
      // T-A5-63: el mismo conjunto de eventos, agrupado por cliente y listo para exportar (solo cálculo; no escribe nada).
      const nombres = new Map(datos.viajes.flatMap((v) => (v.clienteId && v.clienteNombre ? [[v.clienteId, v.clienteNombre] as [string, string]] : [])));
      tablero.reubicaciones = {
        porCliente: reubicacionesPorCliente(tenantId, datos.viajes, datos.hitos, eventosReporte, nombres),
        csv: csvReubicaciones(reubicacionesPorViaje(tenantId, datos.viajes, datos.hitos, eventosReporte)),
      };
    } catch (e) {
      logger.warn('conductor.tablero_reporte_llegada_fallo', { err: e instanceof Error ? e.message : String(e) });
    }
  }
  return tablero;
}
