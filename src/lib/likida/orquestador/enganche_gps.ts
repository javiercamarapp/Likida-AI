// ═══════════════════════════════════════════════════════════════════════════
// ENGANCHE CON EL SEMÁFORO DE OBSOLESCENCIA DEL GPS.
//
// El mapa de la rama `loop/w3-gps-jornada` trae su propio semáforo
// (`gps_salud.ts`: en vivo ≤ 30 min, atrasada ≤ 6 h, obsoleta después). Aquí NO
// se duplica su lógica de pantalla: el orquestador solo necesita un NIVEL por
// posición, y lo pide por este único punto. `nivelDePosicionPorDefecto` usa los
// mismos umbrales y los mismos nombres para que, al integrar esa rama, el
// cambio sea de UNA línea (importar `nivelDePosicion` de `gps_salud` y
// reexportarlo aquí) sin tocar el tablero ni las herramientas.
// ═══════════════════════════════════════════════════════════════════════════

export type NivelFrescura = 'en_vivo' | 'atrasada' | 'obsoleta';

/** Hasta aquí, la posición es de «ahora» (el poll de GPS corre cada 5 min). */
export const MINUTOS_EN_VIVO = 30;
/** Hasta aquí, atrasada; más allá, obsoleta (6 h, el umbral que ya usaba el mapa). */
export const MINUTOS_ATRASADA = 360;

export function nivelDePosicionPorDefecto(minutos: number): NivelFrescura {
  if (!Number.isFinite(minutos) || minutos < 0) return 'obsoleta';
  if (minutos <= MINUTOS_EN_VIVO) return 'en_vivo';
  if (minutos <= MINUTOS_ATRASADA) return 'atrasada';
  return 'obsoleta';
}

export type ClasificadorFrescura = (minutos: number) => NivelFrescura;

/**
 * Antigüedad y nivel de una posición por su hora de medición: el ÚNICO criterio de «con señal», para Viajes en vivo y el Inicio.
 * Una fecha ilegible o futura no se maquilla de «en vivo»: cae a obsoleta. `antiguedadMin` = -1 si la hora no se puede leer.
 */
export function senalDePosicion(medidaEn: string, ahoraMs: number, clasificar: ClasificadorFrescura = nivelDePosicionPorDefecto): { antiguedadMin: number; frescura: NivelFrescura } {
  const t = Date.parse(medidaEn);
  const min = Number.isFinite(t) ? Math.round((ahoraMs - t) / 60_000) : Number.NaN;
  return { antiguedadMin: Number.isFinite(min) ? Math.max(0, min) : -1, frescura: clasificar(min) };
}

/** ¿Cuenta como «con señal»? Una posición obsoleta (más de 6 h) o ninguna, no. */
export const tieneSenal = (frescura: NivelFrescura | null | undefined): boolean => frescura === 'en_vivo' || frescura === 'atrasada';
