import { numero, type IdiomaFormato } from '@/lib/formato';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DEL INICIO (rediseño estilo Skipper, fase 2). Pura: recibe conteos ya leídos y arma la primera línea de la portada.
//
// Reglas (CLAUDE.md, «nunca inventar una cifra»):
//   · `null` = no se pudo leer. Nunca se escribe 0 en su lugar: la frase dice qué no se pudo leer.
//   · Sin viajes en ruta (0 o sin lectura) la parte de los viajes se omite; un «0 viajes en ruta» no se escribe.
//   · Con 0 pendientes la frase dice que todo está en orden, porque sí se midió.
//   · Flota sin actividad todavía: no hay «en orden» que afirmar; se dice que no hay actividad.
// ═══════════════════════════════════════════════════════════════════════════

export interface EntradaFrase {
  /** Viajes abiertos (en ruta). `null` = no se pudo contar. */
  enRuta: number | null;
  /** Liquidaciones que esperan revisión de una persona. `null` = no se pudo contar. */
  porRevisar: number | null;
  /** La flota todavía no tiene un solo viaje, corrida ni desglose. */
  sinActividad?: boolean;
}

export function fraseDelDia({ enRuta, porRevisar, sinActividad = false }: EntradaFrase, idioma: IdiomaFormato = 'es', t: TResto = T_RESTO_ES): string {
  if (sinActividad) return t('ini.frase.sin_actividad');
  const viajes = enRuta !== null && enRuta > 0 ? t(enRuta === 1 ? 'ini.frase.viajes_1' : 'ini.frase.viajes_n', { n: numero(enRuta, idioma) }) : null;
  if (porRevisar === null) return viajes ? t('ini.frase.sin_lectura_viajes', { v: viajes }) : t('ini.frase.sin_lectura');
  if (porRevisar === 0) return viajes ? t('ini.frase.en_orden_viajes', { v: viajes }) : t('ini.frase.en_orden');
  const liqs = t(porRevisar === 1 ? 'ini.frase.liqs_1' : 'ini.frase.liqs_n', { n: numero(porRevisar, idioma) });
  return t('ini.frase.hoy', { s: viajes ? t('ini.frase.y', { a: viajes, b: liqs }) : liqs });
}

// ── La segunda línea: el estado de los agentes ─────────────────────────────

/** Cómo terminó la última corrida de un agente activo. `sin_lectura` = falló la consulta (no es lo mismo que «no corrió»). */
export type EstadoUltimaCorrida = 'ok' | 'parcial' | 'fallo' | 'sin_lectura';

/** Una línea sobre la salud de los agentes, solo con lo medido; `null` si ningún agente tiene corridas que contar. */
export function lineaSalud(estados: readonly EstadoUltimaCorrida[], idioma: IdiomaFormato = 'es', t: TResto = T_RESTO_ES): string | null {
  const mal = estados.filter((e) => e === 'fallo' || e === 'parcial').length;
  const ciegos = estados.filter((e) => e === 'sin_lectura').length;
  const bien = estados.filter((e) => e === 'ok').length;
  if (mal > 0) return t(mal === 1 ? 'ini.salud.mal_1' : 'ini.salud.mal_n', { n: numero(mal, idioma) });
  if (ciegos > 0) return t(ciegos === 1 ? 'ini.salud.ciegos_1' : 'ini.salud.ciegos_n', { n: numero(ciegos, idioma) });
  if (bien === 0) return null;
  return bien === 1 ? t('ini.salud.bien_1') : t('ini.salud.bien_n', { n: numero(bien, idioma) });
}
