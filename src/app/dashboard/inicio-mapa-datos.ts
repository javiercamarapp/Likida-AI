import { acotada } from '@/lib/likida/presupuesto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getUltimasPosiciones, type UltimaPosicion } from '@/lib/likida/comercial';
import { resolverCiudad } from '@/lib/likida/geo/ciudades';
import { senalDePosicion, tieneSenal, type NivelFrescura } from '@/lib/likida/orquestador/enganche_gps';
import { posicionesDeGps } from '@/lib/likida/orquestador/tablero_viajes';
import { haversineM } from '@/lib/likida/peajes/geo';
import { logger } from '@/lib/logger';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { numero, type IdiomaFormato } from '@/lib/formato';
import type { CamionEnMapa, RutaEnMapa } from '@/app/ui-v2/mapa/mapa-tipos';

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE DIBUJA EL MAPA DEL INICIO. Un camión = una unidad con un viaje ABIERTO y una posición MEDIDA (GPS o pin del chofer) de las
// últimas 24 h. La línea une origen → posición → destino cuando las dos ciudades están en el catálogo: es un trazo, no el recorrido medido,
// y la pantalla lo dice. Sin camiones con posición no hay mapa (nada de mapas vacíos). Todo filtrado por la flota en la base.
// ═══════════════════════════════════════════════════════════════════════════

/** Antigüedad máxima de una posición para dibujarla como «en ruta». */
export const HORAS_POSICION_VIGENTE = 24;
/** Tope de viajes que se leen: el inicio no es el mapa completo (ese vive en /dashboard/mapa). */
const TOPE_VIAJES = 300;

export interface ViajeAbierto {
  id: string;
  folio: string | null;
  unidadId: string;
  origen: string | null;
  destino: string | null;
}

export interface SenalUnidad { frescura: NivelFrescura; medidaEn: string }

export type DatosMapaInicio =
  | { estado: 'ok'; camiones: CamionEnMapa[]; rutas: RutaEnMapa[]; conUnidad: number; /** Avance estimado (0-100) por id de viaje; sin entrada = sin dato. */ avance: Record<string, number>;
    /** Señal GPS por unidad, con el clasificador de Viajes en vivo; sin entrada = sin posición de GPS. */ senal: Record<string, SenalUnidad>; /** Unidades en ruta con señal (la obsoleta no cuenta). */ conSenal: number }
  | { estado: 'error' };

/** «hace 12 min» / «hace 3 h»: la antigüedad de la posición, calculada en el servidor. */
export function haceTexto(min: number, idioma: IdiomaFormato = 'es'): string {
  const en = idioma === 'en';
  if (min < 1) return en ? 'just now' : 'hace menos de 1 min';
  if (min < 60) return en ? `${numero(min, idioma)} min ago` : `hace ${numero(min, idioma)} min`;
  const h = Math.floor(min / 60);
  return en ? `${numero(h, idioma)} h ago` : `hace ${numero(h, idioma)} h`;
}

/**
 * Avance ESTIMADO en línea recta: lo recorrido desde el origen entre origen → posición → destino. No es el recorrido medido (la pantalla lo
 * dice). `null` si origen y destino son el mismo punto. Pura.
 */
export function avanceEnLinea(origen: { lat: number; lng: number }, posicion: { lat: number; lng: number }, destino: { lat: number; lng: number }): number | null {
  if (haversineM(origen, destino) < 1_000) return null;
  const hecho = haversineM(origen, posicion);
  const falta = haversineM(posicion, destino);
  return Math.round((hecho / (hecho + falta)) * 100);
}

/** Une viajes abiertos y posiciones (pura). Una unidad con dos viajes abiertos se dibuja una vez, con el más reciente. */
export function armarMapaInicio(viajes: readonly ViajeAbierto[], posiciones: readonly UltimaPosicion[], ahora: number, idioma: IdiomaFormato = 'es'): { camiones: CamionEnMapa[]; rutas: RutaEnMapa[]; avance: Record<string, number> } {
  const porUnidad = new Map(posiciones.map((p) => [p.unidadId, p]));
  const vistos = new Set<string>();
  const camiones: CamionEnMapa[] = [];
  const rutas: RutaEnMapa[] = [];
  const avance: Record<string, number> = {};
  for (const v of viajes) {
    if (vistos.has(v.unidadId)) continue;
    const p = porUnidad.get(v.unidadId);
    if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const medida = Date.parse(p.medidaEn);
    if (!Number.isFinite(medida)) continue;
    const min = Math.max(0, Math.round((ahora - medida) / 60_000));
    if (min > HORAS_POSICION_VIGENTE * 60) continue;
    vistos.add(v.unidadId);
    const etiqueta = p.numeroEconomico || p.placas || v.folio || v.id.slice(0, 8);
    camiones.push({ id: v.unidadId, etiqueta, lat: p.lat, lng: p.lng, detalle: [v.folio, haceTexto(min, idioma)].filter(Boolean).join(' · ') });
    const o = resolverCiudad(v.origen);
    const d = resolverCiudad(v.destino);
    if (o && d) {
      rutas.push({ id: v.id, puntos: [[o.lng, o.lat], [p.lng, p.lat], [d.lng, d.lat]] });
      const a = avanceEnLinea(o, p, d);
      if (a !== null) avance[v.id] = a;
    }
  }
  return { camiones, rutas, avance };
}

/** La señal GPS de cada unidad en ruta (pura): las mismas posiciones (sin pines de WhatsApp) y el mismo clasificador que Viajes en vivo. */
export function senalDeUnidades(viajes: readonly ViajeAbierto[], posiciones: readonly UltimaPosicion[], ahora: number): { senal: Record<string, SenalUnidad>; conSenal: number } {
  const gps = posicionesDeGps(posiciones);
  const senal: Record<string, SenalUnidad> = {};
  for (const { unidadId } of viajes) {
    const p = gps.get(unidadId);
    if (p) senal[unidadId] = { frescura: senalDePosicion(p.medidaEn, ahora).frescura, medidaEn: p.medidaEn };
  }
  return { senal, conSenal: Object.values(senal).filter((s) => tieneSenal(s.frescura)).length };
}

/** Viajes abiertos CON unidad de la flota, del más reciente al más viejo. Lanza si la base falla. */
async function viajesAbiertosConUnidad(tenantId: string): Promise<ViajeAbierto[]> {
  const { data, error } = await acotada(supabaseAdmin()
    .from('viaje')
    .select('id, folio, unidad_id, origen, destino')
    .eq('tenant_id', tenantId)
    .eq('estatus', 'abierto')
    .not('unidad_id', 'is', null)
    .order('created_at', { ascending: false })
    .order('id')
    .limit(TOPE_VIAJES), 'inicio.mapa.viajes');
  if (error) throw new Error(`inicio.mapa.viajes: ${error.message}`);
  return (data ?? []).map((v) => ({
    id: String(v.id), folio: (v.folio as string | null) || null, unidadId: String(v.unidad_id),
    origen: (v.origen as string | null) || null, destino: (v.destino as string | null) || null,
  }));
}

/**
 * Los datos del mapa del Inicio. Falla CERRADO y lo dice: `error` se pinta como «no se pudo leer», nunca como «nadie en ruta».
 * Sin tenant no se consulta nada.
 */
export async function leerMapaInicio(tenantId: string, ahora: number, idioma: IdiomaFormato = 'es'): Promise<DatosMapaInicio> {
  if (!tenantId) return { estado: 'error' };
  try {
    const viajes = await viajesAbiertosConUnidad(tenantId);
    if (viajes.length === 0) return { estado: 'ok', camiones: [], rutas: [], conUnidad: 0, avance: {}, senal: {}, conSenal: 0 };
    const posiciones = await getUltimasPosiciones(tenantId);
    return { estado: 'ok', ...armarMapaInicio(viajes, posiciones, ahora, idioma), ...senalDeUnidades(viajes, posiciones, ahora), conUnidad: new Set(viajes.map((v) => v.unidadId)).size };
  } catch (e) {
    logger.warn('inicio.mapa', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return { estado: 'error' };
  }
}

/** ¿Este rol ve rutas? El mapa es de operación (dueño, jefe de tráfico, coordinador); contador y nómina no lo ven. */
export function rolVeMapa(rol: string): boolean {
  return puedeVerRuta(rol, '/dashboard/mapa');
}
