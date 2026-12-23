import { fechaCorta, mxn, numero } from '@/lib/formato';
import { Chips, Insignia, SinDato, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { TODAS_LAS_CATEGORIAS, filtrosAQuery, normalizarFiltros, type FilaCandidato } from '@/lib/likida/peajes/candidatos_tabla';
import { BotonEnlace, TablaBase } from '../piezas';
import { TR_ES, type TrAgentes } from '../i18n-agentes';
import { AccionesDeFila, type AccionDecidir } from './candidatos-tabla';
import { SelectorArchivo } from './selector-archivo';

/** Renglones por grupo: el resto está en «Ver los N», con filtros, páginas y acciones en lote. */
export const FILAS_POR_GRUPO = 8;

const conParams = (sufijo: string, desglose: string, extra: Record<string, string> = {}) =>
  `/dashboard/agentes/peajes?${new URLSearchParams([...new URLSearchParams(sufijo.replace(/^\?/, '')).entries(), ['tab', 'excepciones'], ['desglose', desglose], ...Object.entries(extra)]).toString()}`;

/** La barra de Excepciones: los estados de la decisión y el archivo. */
export function BarraExcepciones({ filas, estado, sufijo, desglose, archivos, tr = TR_ES }: {
  filas: readonly FilaCandidato[] | null; estado: string; sufijo: string; desglose: string; archivos: Array<{ valor: string; rotulo: string }>; tr?: TrAgentes;
}) {
  const { t } = tr;
  // Se cuentan COBROS, no motivos (un cobro puede tener dos): el mismo número que la pestaña y la tarjeta de arriba.
  const cuenta = (e: FilaCandidato['estado']) => (filas ? new Set(filas.filter((f) => f.estado === e).map((f) => f.indice)).size : undefined);
  return (
    <div className="toolbar">
      <Chips etiqueta={t('pjp.filtro_estado')} items={[
        { href: conParams(sufijo, desglose), nombre: t('pjp.x.pendientes'), n: cuenta('pendiente'), activo: estado === '' || estado === 'pendiente' },
        { href: conParams(sufijo, desglose, { estado: 'reclamado' }), nombre: t('pjp.x.reclamados'), n: cuenta('reclamado'), activo: estado === 'reclamado' },
        { href: conParams(sufijo, desglose, { estado: 'justificado' }), nombre: t('pjp.x.justificados'), n: cuenta('justificado'), activo: estado === 'justificado' },
        { href: conParams(sufijo, desglose, { estado: 'descartado' }), nombre: t('pjp.x.descartados'), n: cuenta('descartado'), activo: estado === 'descartado' },
      ]} />
      <span className="sp" />
      <SelectorArchivo opciones={archivos} valor={desglose} ocultos={[...new URLSearchParams(sufijo.replace(/^\?/, '')).entries(), ['tab', 'excepciones']]} />
    </div>
  );
}

/** Los candidatos pendientes, una tarjeta por motivo. Son candidatos a validar con el proveedor: ninguna afirma que el cobro esté mal. */
export function GruposExcepciones({ filas, sufijo, desglose, decidir, tr = TR_ES }: {
  filas: readonly FilaCandidato[]; sufijo: string; desglose: string; decidir?: AccionDecidir; tr?: TrAgentes;
}) {
  const { t } = tr;
  const n = (x: number) => numero(x, tr.idioma);
  const pendientes = filas.filter((f) => f.estado === 'pendiente');
  if (pendientes.length === 0) return <Tarjeta><Vacio titulo={t('pjp.x.todo_cuadra')} sub={t('pjp.x.todo_cuadra_sub')} icono="checkc" /></Tarjeta>;
  return (
    <div className="stack" id="candidatos">
      {TODAS_LAS_CATEGORIAS.map((c) => {
        const lista = pendientes.filter((f) => f.categoria === c).sort((a, b) => b.monto - a.monto);
        if (lista.length === 0) return null;
        const retorno = filtrosAQuery(normalizarFiltros({}));
        return (
          <section key={c} className="card flush" aria-label={lista[0].etiquetaCategoria}>
            <div className="card-h">
              <h3 className="pj-sin-auto">{lista[0].etiquetaCategoria}</h3>
              <Insignia tono="alerta">{t(lista.length === 1 ? 'pjp.x.cargo' : 'pjp.x.cargos', { n: n(lista.length) })}</Insignia>
              <span className="muted sm sp">{lista[0].queSignifica}</span>
              {lista.length > FILAS_POR_GRUPO && <BotonEnlace tamano="sm" variante="ghost" href={conParams(sufijo, desglose, { cat: c, estado: 'pendiente' })}>{t('pjp.x.ver_todos', { n: n(lista.length) })}</BotonEnlace>}
            </div>
            <div className="card-b pj-grupo">
              <TablaBase<FilaCandidato> etiqueta={lista[0].etiquetaCategoria} filas={lista.slice(0, FILAS_POR_GRUPO)} idFila={(f) => f.clave} columnas={[
                { id: 'fecha', titulo: t('pjp.col.fecha'), celda: (f) => <span className="nowrap">{f.fecha ? fechaCorta(f.fecha, tr.idioma) : <SinDato />}{f.hora ? ` ${f.hora.slice(0, 5)}` : ''}</span> },
                { id: 'caseta', titulo: t('pjp.col.caseta'), celda: (f) => f.caseta ?? <SinDato /> },
                { id: 'unidad', titulo: t('pjp.col.unidad'), celda: (f) => f.unidad ?? f.tag ?? <SinDato /> },
                { id: 'cobrado', titulo: t('pjp.col.cobrado'), alinear: 'der', celda: (f) => mxn(f.monto, tr.idioma) },
                { id: 'accion', titulo: t('pjp.col.accion'), celda: (f) => (decidir ? <AccionesDeFila tr={tr} f={f} desglose={desglose} retorno={retorno} decidir={decidir} /> : <Insignia tono="alerta">{t('pjp.x.pendiente')}</Insignia>) },
              ]} />
            </div>
          </section>
        );
      })}
    </div>
  );
}
