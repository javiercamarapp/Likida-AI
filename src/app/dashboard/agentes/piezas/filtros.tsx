import Link from 'next/link';
import type { ReactNode } from 'react';
import { Chips } from '@/app/ui-proto/piezas';
import { ariaSort, clavesTabla, hrefConParams, leerEstadoTabla, ordenarFilas, paginarFilas, siguienteOrden, type ParamsURL, type ValorOrden } from '@/app/ui-v2/datos/estado-tabla';
import { numero } from '@/lib/formato';
import { Boton, EstadoVacio, TablaBase, type ColumnaBase } from './basicas';

/** La barra de filtros (`.toolbar`): formulario GET; los parámetros de contexto viajan ocultos. */
export function BarraFiltros({ accion, ocultos, etiqueta = 'Filtros', limpiarHref, nActivos = 0, children, buscar = false }: {
  accion: string; ocultos?: Record<string, string> | ReadonlyArray<readonly [string, string]>; etiqueta?: string; limpiarHref?: string; nActivos?: number; children?: ReactNode;
  /** Con campos de texto: pinta «Aplicar». */
  buscar?: boolean; enLinea?: boolean;
}) {
  const pares = Array.isArray(ocultos) ? ocultos as ReadonlyArray<readonly [string, string]> : Object.entries((ocultos ?? {}) as Record<string, string>);
  return (
    <form action={accion} className="toolbar" aria-label={etiqueta}>
      {pares.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {children}
      {buscar ? <Boton type="submit">Aplicar</Boton> : null}
      {nActivos > 0 && limpiarHref ? <Link href={limpiarHref} className="btn btn-g btn-sm" scroll={false}>Limpiar</Link> : null}
    </form>
  );
}

export interface CriterioFiltro { nombre: string; etiqueta: string; valor: string; opciones?: ReadonlyArray<{ valor: string; rotulo: string }>; tipo?: 'select' | 'texto'; maxLength?: number }

/** Periodo (enlaces) + criterios (formulario GET con «Aplicar») + una acción a la derecha: la `.toolbar` del prototipo. */
export function BarraPeriodo({ etiqueta = 'Periodo y filtros', periodo, cajon, accion }: {
  etiqueta?: string;
  periodo?: { etiqueta: string; valor: string; opciones: ReadonlyArray<{ valor: string; etiqueta: string; href: string; n?: number | null }> };
  cajon?: {
    accion: string; ocultos?: ReadonlyArray<readonly [string, string]>; limpiarHref: string; nActivos: number; resumen?: string;
    periodo?: { desde: string | null; hasta: string | null; etiquetaDesde?: string; etiquetaHasta?: string; nombreDesde?: string; nombreHasta?: string };
    campos?: { items: readonly CriterioFiltro[] };
  };
  accion?: ReactNode;
  /** Los filtros puestos ya se ven en sus propios controles: se aceptan y no se repiten. */
  chips?: ReadonlyArray<{ id: string; etiqueta: string; hrefQuitar?: string }>;
}) {
  return (
    <div className="toolbar ag-barra" role="group" aria-label={etiqueta}>
      {periodo ? <Chips etiqueta={periodo.etiqueta} items={periodo.opciones.map((o) => ({ href: o.href, nombre: o.etiqueta, n: o.n, activo: o.valor === periodo.valor }))} /> : null}
      {cajon ? (
        <form action={cajon.accion} className="toolbar ag-barra__forma">
          {(cajon.ocultos ?? []).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {cajon.periodo ? (
            <>
              <input className="inp ag-fecha" type="date" name={cajon.periodo.nombreDesde ?? 'desde'} defaultValue={cajon.periodo.desde ?? ''} aria-label={cajon.periodo.etiquetaDesde ?? 'Desde'} title={cajon.periodo.etiquetaDesde ?? 'Desde'} />
              <input className="inp ag-fecha" type="date" name={cajon.periodo.nombreHasta ?? 'hasta'} defaultValue={cajon.periodo.hasta ?? ''} aria-label={cajon.periodo.etiquetaHasta ?? 'Hasta'} title={cajon.periodo.etiquetaHasta ?? 'Hasta'} />
            </>
          ) : null}
          {(cajon.campos?.items ?? []).map((c) => c.tipo === 'texto' || !c.opciones
            ? <input key={c.nombre} className="inp" type="search" name={c.nombre} defaultValue={c.valor} placeholder={c.etiqueta} aria-label={c.etiqueta} maxLength={c.maxLength} />
            : (
              <select key={`${c.nombre}-${c.valor}`} className="sel" name={c.nombre} defaultValue={c.valor} aria-label={c.etiqueta}>
                {c.opciones.map((o) => <option key={o.valor} value={o.valor}>{o.valor === '' ? `${c.etiqueta}: ${o.rotulo.toLowerCase()}` : o.rotulo}</option>)}
              </select>
            ))}
          <Boton type="submit">Aplicar</Boton>
          {cajon.nActivos > 0 ? <Link href={cajon.limpiarHref} className="btn btn-g" scroll={false}>Limpiar</Link> : null}
        </form>
      ) : null}
      {accion ? <><span className="sp" />{accion}</> : null}
    </div>
  );
}

export interface ColumnaTabla<T> extends ColumnaBase<T> { valor?: (fila: T) => ValorOrden }

/** La tabla con orden y paginación por URL (mismos parámetros `orden`, `dir`, `pag`): la dirección reproduce lo que se ve. */
export function TablaLista<T>({ etiqueta, columnas, filas, idFila, vacio, base, params, orden, paginacion, prefijo, pie, atributosFila }: {
  etiqueta: string; columnas: readonly ColumnaTabla<T>[]; filas: readonly T[]; idFila: (f: T) => string;
  vacio?: { titulo: string; texto?: ReactNode; accion?: ReactNode }; base: string; params: ParamsURL; orden?: 'local' | { inicial: { orden: string; dir: 'asc' | 'desc' } };
  paginacion?: { tamano: number }; prefijo?: string; pie?: ReactNode; atributosFila?: (fila: T) => Record<`data-${string}`, string | undefined>;
}) {
  if (filas.length === 0) return <EstadoVacio titulo={vacio?.titulo ?? 'Sin registros'} accion={vacio?.accion}>{vacio?.texto}</EstadoVacio>;
  const inicial = typeof orden === 'object' ? orden.inicial : undefined;
  const ordenables = orden ? columnas.filter((c) => c.valor).map((c) => c.id) : [];
  const e = leerEstadoTabla(params, { ordenables, inicial, prefijo });
  const k = clavesTabla(prefijo);
  const col = columnas.find((c) => c.id === e.orden);
  const listas = orden && col?.valor ? ordenarFilas(filas, col.valor, e.dir) : [...filas];
  const pag = paginacion ? paginarFilas(listas, e.pagina, paginacion.tamano) : null;
  const hrefPagina = (n: number) => hrefConParams(base, params, { [k.pagina]: n > 1 ? String(n) : null });
  return (
    <>
      <TablaBase etiqueta={etiqueta} columnas={columnas} filas={pag ? pag.filas : listas} idFila={idFila} atributosFila={atributosFila}
        cabecera={(c) => {
          if (!ordenables.includes(c.id)) return null;
          const sig = siguienteOrden(e, c.id, inicial);
          return {
            aria: ariaSort(e, c.id),
            nodo: (
              <Link href={hrefConParams(base, params, { [k.orden]: sig?.orden ?? null, [k.dir]: sig ? sig.dir : null, [k.pagina]: null })} scroll={false} prefetch={false}>
                {c.titulo}{e.orden === c.id ? <span aria-hidden="true">{e.dir === 'asc' ? ' ↑' : ' ↓'}</span> : null}
              </Link>
            ),
          };
        }} />
      {pag && pag.paginas > 1 ? (
        <nav className="row ag-pie" aria-label={etiqueta}>
          <span className="muted sm">{numero(pag.desde)}–{numero(pag.hasta)} de {numero(pag.total)}</span><span className="sp" />
          {pag.pagina > 1 ? <Link className="btn btn-s btn-sm" href={hrefPagina(pag.pagina - 1)} scroll={false}>Anterior</Link> : null}
          {pag.pagina < pag.paginas ? <Link className="btn btn-s btn-sm" href={hrefPagina(pag.pagina + 1)} scroll={false}>Siguiente</Link> : null}
        </nav>
      ) : null}
      {pie ? <div className="ag-pie muted sm">{pie}</div> : null}
    </>
  );
}
