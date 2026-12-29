import { traerHastaTope } from '../pg';

/**
 * Las primeras `tope` filas de una consulta ordenada, y si quedaron más en la base.
 *
 * Los partes de los agentes pedían `.limit(5000)` y rotulaban «truncada a 5,000 filas», pero PostgREST entrega a
 * lo más `max_rows` (1,000, supabase/config.toml) por respuesta: leían 1,000 y decían 5,000. Aquí se pagina hasta
 * el tope de verdad, y `truncado` sale del conteo exacto de la base cuando la consulta lo pide.
 *
 * La consulta debe llevar un orden ÚNICO (`.order(..).order('id')`): sin él dos páginas pueden repetir una fila.
 */
export async function leerVentana(
  construir: (desde: number, hasta: number) => PromiseLike<{ data: unknown; error: { message: string } | null; count?: number | null }>,
  tope: number,
  consulta: string,
): Promise<{ filas: Array<Record<string, unknown>>; truncado: boolean }> {
  let total: number | null = null;
  const filas = await traerHastaTope<Record<string, unknown>>(async (desde, hasta) => {
    const r = await construir(desde, hasta);
    if (typeof r.count === 'number') total = r.count;
    return { data: (r.data ?? []) as Array<Record<string, unknown>>, error: r.error };
  }, tope, consulta);
  // Sin conteo no se puede afirmar que esté completa: se declara truncada si llegó llena.
  return { filas, truncado: total === null ? filas.length >= tope : total > filas.length };
}
