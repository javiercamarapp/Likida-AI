import { unstable_cache } from 'next/cache';

// ═══════════════════════════════════════════════════════════════════════════
// CACHE QUE NUNCA ENTREGA UN DATO VENCIDO (24-dic-2026).
//
// `unstable_cache` con `revalidate` entrega PRIMERO el valor vencido y recalcula por detrás; si ese recálculo falla, se queda
// con el viejo sin avisar. En el Inicio eso enseñaba la suma de antes de las bitácoras del día. Aquí la ventana de tiempo va
// en la LLAVE: al cambiar de ventana no hay valor guardado, se calcula en el momento, y un fallo lanza (la pantalla dice que
// no se pudo leer) en vez de pasar por bueno un número viejo.
// ═══════════════════════════════════════════════════════════════════════════

/** La ventana a la que pertenece un instante. PURA. */
export const ventanaDe = (ms: number, segundos: number): number => Math.floor(ms / (segundos * 1000));

export function cacheFresco<A extends Array<string | number | boolean | null>, R>(
  fn: (...args: A) => Promise<R>, llave: string, segundos: number,
): (...args: A) => Promise<R> {
  // Fuera de Next (pruebas, scripts) `unstable_cache` lanza.
  if (process.env.NEXT_RUNTIME !== 'nodejs') return fn;
  const guardado = unstable_cache((_ventana: number, ...args: A) => fn(...args), [llave], { revalidate: segundos });
  return (...args: A) => guardado(ventanaDe(Date.now(), segundos), ...args);
}
