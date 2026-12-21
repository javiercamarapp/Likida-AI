/**
 * El RITMO del campo de puntos de «Pregunta a tus datos» (variante `vexa` de `CampoPixeles`): la deriva lenta de las nubes y el pulso
 * leve de unos cuantos puntos. Funciones puras (sin canvas ni reloj propio) para poder probarlas: reciben la celda y el instante `t` en
 * milisegundos y devuelven números. Con «reducir movimiento» el campo se pinta UNA vez con `t = 0`, así que todo lo de aquí debe dar
 * un cuadro estable y legible en ese instante.
 */

/** Qué parte de los puntos pinta pulso (el resto queda quieto: el pulso se nota porque es raro). */
export const FRACCION_VIVOS = 0.12;
/** El multiplicador de alfa de un punto vivo oscila entre estos dos valores (debajo y un poco encima de su alfa base). */
export const PULSO_MIN = 0.45;
export const PULSO_MAX = 1.35;
/** Periodo del pulso: entre 3.2 y 5.6 s según la celda (nunca en sincronía: no parpadea como un anuncio). */
export const PERIODO_MIN_MS = 3200;
export const PERIODO_RANGO_MS = 2400;

/** Ruido estable 0..1 por celda; `s` elige otra «semilla» para que el pulso no dependa del umbral del dithering. */
export function ruidoCelda(x: number, y: number, s = 0): number {
  const n = Math.sin(x * (127.1 + s * 41.3) + y * (311.7 + s * 17.9) + s * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/** ¿Esta celda es de las que pulsan? */
export function esPuntoVivo(x: number, y: number): boolean {
  return ruidoCelda(x, y, 1) >= 1 - FRACCION_VIVOS;
}

/** Multiplicador de alfa de la celda en el instante `t`: 1 para los puntos quietos; entre PULSO_MIN y PULSO_MAX para los vivos. */
export function pulsoPunto(x: number, y: number, t: number): number {
  if (!esPuntoVivo(x, y)) return 1;
  const fase = ruidoCelda(x, y, 2);
  const periodo = PERIODO_MIN_MS + fase * PERIODO_RANGO_MS;
  const onda = 0.5 + 0.5 * Math.sin((t / periodo + fase) * 2 * Math.PI);
  return PULSO_MIN + (PULSO_MAX - PULSO_MIN) * onda;
}

/** Desplazamiento de una nube (fracción del lado) en el instante `t`: senoidal, lento y acotado por `amplitud`. */
export function deriva(t: number, velocidad: number, amplitud: number, fase = 0): number {
  return Math.sin(t * velocidad + fase) * amplitud;
}
