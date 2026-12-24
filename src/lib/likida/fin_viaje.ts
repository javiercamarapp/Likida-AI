import { diaEnZona } from '@/lib/formato';

// ═══════════════════════════════════════════════════════════════════════════
// HASTA QUÉ DÍA CUBRE UN VIAJE. Una sola regla para todos los lectores (eventos de cámara, Peajes).
//
// Ningún flujo de la app escribe `viaje.fecha_fin`: el fin se DEDUCE al leer, de las marcas de hechos (regreso, descarga, llegada y la
// llegada que sella el TMS). Las citas y las ETA son planes, no hechos: no cuentan. No se rellena `fecha_fin` en la base:
// `trg_viaje_no_tras_liquidar` (0283) protege ese campo en los viajes liquidados. PURO: sin base, sin red.
// ═══════════════════════════════════════════════════════════════════════════

/** Marcas de actividad que, en un viaje sin `fecha_fin`, dicen hasta cuándo estuvo en marcha (0090, 0385, 0804). */
export const MARCAS_FIN_VIAJE = ['regreso_en', 'descarga_en', 'llegada_en', 'tms_llegada_en'] as const;
const ESTATUS_VIAJE_VIVO = new Set(['abierto', 'en_cuadre']);

export type ViajeConMarcas = { fecha_fin: unknown; estatus?: unknown } & { [K in (typeof MARCAS_FIN_VIAJE)[number]]?: unknown };

/** El día (zona de la flota) de la última marca que no sea anterior al inicio; `null` si no hay ninguna. */
export function ultimaMarcaDelViaje(v: ViajeConMarcas, inicio: string, zona: string): string | null {
  let ultima: string | null = null;
  for (const marca of MARCAS_FIN_VIAJE) {
    const valor = v[marca];
    if (valor == null) continue;
    const ms = Date.parse(String(valor));
    if (!Number.isFinite(ms)) continue;
    const dia = diaEnZona(new Date(ms), zona);
    if (dia >= inicio && (ultima === null || dia > ultima)) ultima = dia;
  }
  return ultima;
}

/**
 * A39-S38-02. Hasta qué DÍA (zona de la flota, inclusive) cubre un viaje; `null` = sigue en marcha (sin fin).
 * `fecha_fin` manda si existe. Como ningún flujo la escribe, un viaje abierto o en cuadre cubre sin fin y uno cerrado cubre hasta
 * su última marca de actividad (regreso, descarga, llegada, llegada del TMS) o, sin marcas, solo su día de inicio: nunca «para
 * siempre». Un viaje viejo liquidado del chofer A ya no «cubre» el evento de hoy de B (fail-open de privacidad), y los viajes
 * históricos dejan de ser ambiguos entre sí.
 */
export function finEfectivoDelViaje(v: ViajeConMarcas, inicio: string, zona: string): string | null {
  if (v.fecha_fin != null) return String(v.fecha_fin).slice(0, 10);
  if (ESTATUS_VIAJE_VIVO.has(String(v.estatus))) return null;
  return ultimaMarcaDelViaje(v, inicio, zona) ?? inicio;
}

/**
 * El fin para ligar cobros de caseta. Igual que `finEfectivoDelViaje`, salvo que un viaje que sigue abierto pero YA tiene una marca
 * cubre hasta ella: sin fin, Peajes solo mira su día de inicio, y la marca es un hecho que alarga esa ventana.
 */
export function finParaCobros(v: ViajeConMarcas, inicio: string, zona: string): string | null {
  return finEfectivoDelViaje(v, inicio, zona) ?? ultimaMarcaDelViaje(v, inicio, zona);
}
