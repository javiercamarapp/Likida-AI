import { hrefConParams, type ParamsURL } from './estado-tabla';

export interface DefinicionFiltro {
  /** Nombre del parámetro en la URL (`f`, `q`, `estado`…). */
  param: string;
  /** «Estado», «Operador». */
  etiqueta: string;
  /** Cómo se dice el valor («abiertos» → «Abiertos»). Por omisión, el valor tal cual. */
  rotuloValor?: (valor: string) => string;
  /** Este valor equivale a «sin filtro» (el filtro por omisión): no genera chip. */
  omitir?: readonly string[];
}

export interface ChipActivo { id: string; etiqueta: string; valor: string; quitarHref: string }

/** Los filtros activos de la URL como chips (puro). Al quitar uno se conservan los demás parámetros y se vuelve a la primera página
 *  (se borran `cursor`/`c`/`pag` y los extras de `reiniciar`). */
export function chipsActivos(base: string, params: ParamsURL, filtros: readonly DefinicionFiltro[], reiniciar: readonly string[] = ['c', 'cursor', 'pag', 'p']): ChipActivo[] {
  const reinicio = Object.fromEntries(reiniciar.map((k) => [k, null as string | null]));
  const out: ChipActivo[] = [];
  for (const f of filtros) {
    const crudo = params[f.param];
    const valor = (Array.isArray(crudo) ? crudo[0] : (crudo as string | undefined))?.trim();
    if (!valor || f.omitir?.includes(valor)) continue;
    out.push({ id: f.param, etiqueta: f.etiqueta, valor: f.rotuloValor ? f.rotuloValor(valor) : valor, quitarHref: hrefConParams(base, params, { ...reinicio, [f.param]: null }) });
  }
  return out;
}
