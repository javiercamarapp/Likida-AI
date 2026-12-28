import Link from 'next/link';
import type { TableroOperacion, ViajeSinAsignar, CargaOperador } from '@/lib/likida/operacion';
import type { Pagina, ViajeEnCursoRow } from '@/lib/likida/repo_paginado';
import { numero, fechaMx } from '@/lib/formato';
import { FilaKpi, FilaLista, Insignia, Kpi, Lista, SinDato, Tabla, Tarjeta, Vacio, type ItemPestana } from '@/app/ui-proto/piezas';
import { Recorrido } from '@/app/ui-proto/visual/graficas-visual';
import { Cifra } from '@/app/ui-proto/cifra';
import { FormaViaje, type AccionCrearViaje } from '../forma-viaje';
import type { BuscarCatalogo } from '../combo-catalogo';
import { AsignarFila, AsignarUnidadFila, BotonReenviar, type AccionDespacho } from './acciones';
import { PillAviso } from '../viajes/pills';
import { CajonForma, Paginas } from '../viajes/capas-url';
import { Buscador, MarcoViajes, ocultosDe } from '../viajes/marco-viajes';
import { fraseDespacho } from '../frases-operacion';
import './despacho.css';
import { VIS_ES, type TrVis } from '../viajes/vis';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

/** Tope de "Por asignar" — declarado en pantalla cuando recorta. "En curso"
 *  ya no usa esta constante: FE-2 le dio su propia paginación con `count`
 *  real (`activos`, abajo). */
const MAX_FILAS = 12;


/** El link a otra página de "En curso", conservando folio buscado y sufijo
 *  de previsualización — mismo patrón que `rentabilidad/vista.tsx`. */
function hrefPaginaActivos(sufijo: string, folioPedido: string, pagina: number): string {
  const params = new URLSearchParams(sufijo ? sufijo.slice(1) : '');
  if (pagina > 1) params.set('p', String(pagina)); else params.delete('p');
  if (folioPedido) params.set('q', folioPedido); else params.delete('q');
  const qs = params.toString();
  return `/dashboard/despacho${qs ? `?${qs}` : ''}`;
}

/**
 * El render del Despacho (13-ago-2026) — la página donde se ACTÚA: crear
 * viaje, asignar y avisar, insistirle al chofer, dar de alta operadores.
 * La foto de la mañana (tablero de solo lectura) vive en el Resumen del
 * encargado; aquí cada sección tiene su botón y todos funcionan.
 *
 * El encargado captura sólo operación. Los campos financieros y comerciales
 * se ofrecen únicamente a quien tiene permiso de dinero.
 */
export function VistaDespacho({ tr = TR_OPERACION_ES, vis = VIS_ES,
  tablero, sinAsignar, totalSinAsignar, activos, sufijo, folioPedido, buscarCatalogo, totalOperadores, totalClientes, totalUnidades,
  puedeCapturarDinero = false, puedeCapturarAnticipo = false, topeAnticipo, topeAnticipoOrigen, carga, crear, asignarYAvisar, asignarUnidadViaje, reenviarAviso, pestanas,
}: { tr?: TrOperacion; vis?: TrVis;
  puedeCapturarDinero?: boolean;
  /** Quien despacha captura anticipo aunque no vea dinero (E1-B). */
  puedeCapturarAnticipo?: boolean;
  topeAnticipo?: number;
  topeAnticipoOrigen?: 'politica' | 'umbral_revision';
  tablero: TableroOperacion | null;
  sinAsignar: ViajeSinAsignar[];
  /** El total REAL de viajes sin chofer (la lista trae a lo más `MAX_FILAS`). Sin él, `sinAsignar.length`. */
  totalSinAsignar?: number;
  /** FE-2: consulta propia, ordenada por urgencia y con `count` real —
   *  reemplaza el recorte a 12 de "los últimos 100 viajes creados". */
  activos: Pagina<ViajeEnCursoRow>;
  sufijo: string;
  folioPedido: string;
  /** FE-2: los catálogos ya NO viajan como listas — viaja el buscador. */
  buscarCatalogo: BuscarCatalogo;
  /** Cuántos operadores/clientes/unidades ACTIVOS hay (count exact, head).
   *  `null` = no se pudo contar; entonces la pantalla no afirma ninguna
   *  cifra ni concluye que el catálogo esté vacío. */
  totalOperadores: number | null;
  totalClientes: number | null;
  totalUnidades: number | null;
  carga: CargaOperador[] | null;
  crear: AccionCrearViaje;
  asignarYAvisar: AccionDespacho;
  asignarUnidadViaje: AccionDespacho;
  reenviarAviso: AccionDespacho;
  /** El alta rápida se retiró de Despacho (vive en Operadores); la prop se acepta para no tocar la página ni su acción. */
  altaOperador?: AccionDespacho;
  pestanas?: ItemPestana[];
}) {
  const { t, idioma } = tr;
  // ── FE-M1 (auditoría 28): vacío de CONSULTA vs vacío de NEGOCIO ─────────
  // `activos.filas.length === 0` puede significar tres cosas MUY distintas,
  // y solo `activos.total` (el `count: 'exact'` de la propia consulta, no
  // `filas.length`) distingue cuál es: no hay ni un viaje en curso en la
  // flota (`total === 0`), esta página en particular no trajo nada aunque sí
  // hay viajes en otras (`total > 0` — típicamente un `?p=` guardado o un
  // "atrás" del navegador sobre una cola que ya avanzó), o no se pudo contar
  // (`total === null`, la base no confirmó nada y "ningún viaje" sería una
  // afirmación que no se puede sostener). Antes de esto, los tres casos
  // pintaban la MISMA leyenda ("Ningún viaje en curso ahora mismo"), que solo
  // es cierta en el primero.
  const activosSinFilas = activos.error === null && activos.filas.length === 0;
  const activosVacioDeNegocio = activosSinFilas && activos.total === 0;
  const activosSinContar = activosSinFilas && activos.total === null;
  const activosVacioDeConsulta = activosSinFilas && activos.total !== null && activos.total > 0;
  // La última página que de verdad tiene datos — para el link "ir ahí" desde
  // una página vacía de consulta. Nunca rebasa `paginaMax`: más allá de ahí
  // la paginación no alcanza (FE-B1, abajo).
  const ultimaPaginaConDatos = activos.total !== null && activos.total > 0
    ? Math.min(Math.ceil(activos.total / activos.porPagina), activos.paginaMax)
    : null;

  // ── FE-B1: declarar el recorte de la paginación, no ofrecer un botón que
  // nunca avanza ── `truncada` (repo_paginado.ts) es `true` cuando el total
  // real rebasa `paginaMax * porPagina`: en la última página alcanzable
  // (`pagina === paginaMax`) "Siguiente →" apuntaba a `paginaMax + 1`, que
  // `leerPagina` clampa de vuelta al mismo `paginaMax` — un botón que se
  // puede pulsar para siempre sin que la lista cambie.
  const activosPuedeAvanzar = activos.pagina < activos.paginaMax
    && activos.filas.length === activos.porPagina
    && (activos.total === null || activos.pagina * activos.porPagina < activos.total);

  // Un tablero que no se pudo leer no pinta ceros: cada cifra dice «sin dato».
  const frase = fraseDespacho({ activos: tablero?.viajesActivos ?? null, porAsignar: totalSinAsignar ?? sinAsignar.length, sinUnidad: tablero?.sinUnidad ?? null }, tr);
  const noLeyo = t('vj.noleyo');
  // Los tres pasos de un viaje activo con lo que falta en cada uno; el primero con pendientes es el que sigue. Sin viajes o sin lectura, no se pinta.
  const porAsignar = totalSinAsignar ?? sinAsignar.length;
  const faltan = tablero && (tablero.viajesActivos > 0 || porAsignar > 0) ? [porAsignar, tablero.sinUnidad, tablero.podPendientes] : null;
  const sigue = faltan?.findIndex((n) => n > 0) ?? -1;
  const pagina = (p: number) => hrefPaginaActivos(sufijo, folioPedido, p);

  return (
    <MarcoViajes titulo={t('dsp.titulo')} sub={frase} pestanas={pestanas} tr={tr}
      acciones={(
        <CajonForma id="nuevo-viaje" titulo={t('dsp.nuevo')} descripcion={t('dsp.nuevo.nota')} disparador={t('dsp.nuevo')} variante="p" icono="plus">
          <FormaViaje action={crear} buscarCatalogo={buscarCatalogo} puedeCapturarDinero={puedeCapturarDinero} puedeCapturarAnticipo={puedeCapturarAnticipo} topeAnticipo={topeAnticipo} topeAnticipoOrigen={topeAnticipoOrigen}
            totalOperadores={totalOperadores} totalClientes={totalClientes} totalUnidades={totalUnidades} />
        </CajonForma>
      )}>
      <FilaKpi>
        <Kpi tono="dark" etiqueta={t('dsp.cifra.activos')} icono="route" valor={<Cifra valor={tablero?.viajesActivos} info="despacho.viajes_activos" />}
          sub={tablero ? vis.t('dsp.activos.sub') : noLeyo} />
        <Kpi etiqueta={t('dsp.cifra.sinunidad')} icono="truck" valor={<Cifra valor={tablero?.sinUnidad} info="despacho.sin_unidad" />} sub={tablero ? t('dsp.p.sinunidad.sub') : noLeyo} />
        <Kpi etiqueta={t('dsp.cifra.libres')} icono="key" valor={<Cifra valor={tablero?.unidadesDisponibles} info="despacho.unidades_libres" />}
          sub={tablero ? `${t('dsp.cifra.taller')}: ${numero(tablero.unidadesEnTaller, idioma)}` : noLeyo} />
        <Kpi etiqueta={t('dsp.cifra.incidencias')} icono="alert" valor={<Cifra valor={tablero?.incidenciasAbiertas} info="despacho.incidencias" />} sub={tablero ? t('dsp.p.incidencias.sub') : noLeyo} />
      </FilaKpi>

      {faltan ? (
        <Tarjeta clase="mt" titulo={vis.t('dsp.sigue')}>
          <Recorrido aria={vis.t('dsp.sigue')} hitos={(['dsp.sigue.operador', 'dsp.sigue.unidad', 'dsp.sigue.evidencia'] as const).map((clave, i) => ({
            etiqueta: vis.t(clave), detalle: faltan[i] > 0 ? vis.tp('dsp.sigue.faltan', faltan[i], { n: numero(faltan[i], idioma) }) : vis.t('dsp.sigue.listo'),
            estado: faltan[i] === 0 ? 'hecho' : i === sigue ? 'ahora' : 'falta',
          }))} />
        </Tarjeta>
      ) : null}

      {/* ── La cola que reparte el día: solo cuando hay algo que repartir (sin pendientes lo dice el primer paso, arriba) ── */}
      {sinAsignar.length > 0 ? (
        <Tarjeta clase="mt" titulo={t('dsp.porasignar')} accion={<Insignia tono="alerta">{numero(totalSinAsignar ?? sinAsignar.length, idioma)}</Insignia>}>
          <div className="vj-cola">
            {sinAsignar.slice(0, MAX_FILAS).map((v) => (
              <div key={v.id} className="vj-item">
                <div className="row">
                  <b>{v.folio ?? t('dsp.sinfolio')}</b>
                  <span>{v.origen ?? t('vj.sindato')} → {v.destino ?? t('vj.sindato')}</span>
                  <span className="sp" />
                  <span className="muted sm">{fechaMx(v.fechaInicio, idioma)}</span>
                </div>
                {totalOperadores === 0 ? <p className="vj-nota">{t('dsp.sinoperadores')}</p> : (
                  <AsignarFila viajeId={v.id} buscarCatalogo={buscarCatalogo} totalOperadores={totalOperadores} asignarYAvisar={asignarYAvisar} />
                )}
              </div>
            ))}
            {(totalSinAsignar ?? sinAsignar.length) > MAX_FILAS ? (
              <p className="vj-nota">{t('dsp.semuestran', { max: MAX_FILAS, n: numero((totalSinAsignar ?? sinAsignar.length) - MAX_FILAS, idioma) })}</p>
            ) : null}
          </div>
        </Tarjeta>
      ) : null}

      {/* FE-2: buscador por folio — GET plano, con el sufijo de previsualización como campo oculto para no perderlo al buscar. */}
      <div className="toolbar mt">
        <h2 className="vj-h">{t('dsp.encurso')}</h2>
        <span className="sp" />
        <Buscador accion="/dashboard/despacho" valor={folioPedido} etiqueta={t('dsp.buscar.folio')} placeholder={t('dsp.buscar.ph')} ocultos={ocultosDe(sufijo)} />
      </div>
      <Tarjeta variante="flush" etiqueta={t('dsp.encurso')}>
        {activos.error !== null ? (
          <Vacio titulo={t('dsp.encurso.noleyo')} sub={t('dsp.reintenta')} icono="truck" />
        ) : activosSinContar ? (
          // `total === null`: la base no confirmó nada — «ningún viaje» sería una afirmación que la lectura no sostiene.
          <Vacio titulo={t('dsp.nocontar')} sub={t('dsp.nocontar.nota')} icono="truck" />
        ) : activosVacioDeNegocio ? (
          <Vacio titulo={folioPedido ? t('dsp.vacio.sincoincidencias') : t('dsp.vacio.ninguno')}
            sub={folioPedido ? t('dsp.vacio.foliosin', { folio: folioPedido }) : t('dsp.vacio.ninguno.nota')} icono="truck" />
        ) : activosVacioDeConsulta ? (
          // `total > 0` pero ESTA página no trajo filas (FE-M1): los viajes existen, lo vacío es la página pedida.
          <Vacio titulo={t('dsp.pagvacia')} icono="truck"
            sub={folioPedido ? t('dsp.pagvacia.folio', { folio: folioPedido, n: numero(activos.total ?? 0, idioma) }) : t('dsp.pagvacia.hay', { n: numero(activos.total ?? 0, idioma) })}>
            <span>{t('dsp.pagvacia.cuenta', { n: numero(activos.total ?? 0, idioma) })}</span>
            <Paginas anterior={activos.pagina > 1 ? pagina(activos.pagina - 1) : null}
              ultima={ultimaPaginaConDatos !== null && ultimaPaginaConDatos !== activos.pagina
                ? { href: pagina(ultimaPaginaConDatos), texto: t('dsp.pagvacia.ultima', { n: numero(ultimaPaginaConDatos, idioma) }) } : null} />
          </Vacio>
        ) : (
          <>
            <Tabla etiqueta={t('dsp.tabla.etiqueta')}
              columnas={[{ titulo: t('dsp.col.viaje') }, { titulo: t('dsp.col.ruta') }, { titulo: t('dsp.col.operador') }, { titulo: t('dsp.col.unidad') }, { titulo: t('dsp.col.inicio') }, { titulo: t('dsp.col.aviso') }, { titulo: t('dsp.col.accion'), num: true }]}
              filas={activos.filas.map((v) => ({
                clave: v.id,
                celdas: [
                  <span key="f"><b className="nowrap">{v.folio}</b>
                    {/* En el celular la columna «Unidad» queda fuera de la vista: el pendiente se dice junto al folio. */}
                    {v.unidadId === null ? <span className="rv-dsp__falta"><Insignia tono="alerta">{t('dsp.cifra.sinunidad')}</Insignia></span> : null}</span>,
                  v.origen || v.destino ? `${v.origen ?? t('vj.sindato')} → ${v.destino ?? t('vj.sindato')}` : <SinDato texto={t('vj.sindato')} />,
                  v.operadorNombre ?? <span className="muted">{t('dsp.sinasignar')}</span>,
                  // «Asignar unidad después» vive aquí. Sin catálogo no se pinta un control hueco: se enseña lo que hay.
                  totalUnidades === 0 ? (v.unidadEco ?? <SinDato texto={t('vj.sindato')} />) : (
                    <AsignarUnidadFila key="u" viajeId={v.id} unidadId={v.unidadId} unidadEco={v.unidadEco}
                      buscarCatalogo={buscarCatalogo} totalUnidades={totalUnidades} asignarUnidadViaje={asignarUnidadViaje} />
                  ),
                  <span key="i" className="nowrap">{fechaMx(v.fechaInicio, idioma)}</span>,
                  <PillAviso key="a" v={v} tr={tr} />,
                  // Con operador y sin aceptar, siempre hay algo que mandar: «Avisar» si el aviso nunca salió, «Reavisar» para insistir.
                  !v.aceptadoEn && v.operadorNombre
                    ? <BotonReenviar key="r" viajeId={v.id} yaAvisado={v.avisadoEn !== null} reenviarAviso={reenviarAviso} /> : null,
                ],
              }))} />
            {/* FE-2: `activos.total` es el conteo REAL de la consulta (`count: 'exact'`), no `filas.length` sobre un recorte fijo. */}
            <div className="vj-pie">
              <span className="muted sm">
                {activos.total !== null
                  ? t('dsp.pie.rango', { desde: numero((activos.pagina - 1) * activos.porPagina + 1, idioma), hasta: numero((activos.pagina - 1) * activos.porPagina + activos.filas.length, idioma), total: numero(activos.total, idioma) })
                  : t('dsp.pie.pagina', { n: numero(activos.pagina, idioma) })}
              </span>
              <span className="sp" />
              <Paginas anterior={activos.pagina > 1 ? pagina(activos.pagina - 1) : null} siguiente={activosPuedeAvanzar ? pagina(activos.pagina + 1) : null} />
            </div>
            {/* FE-B1: `truncada` se declara, no se esconde. */}
            {activos.truncada ? (
              <p className="vj-nota">
                {t('dsp.trunc.pre', { a: numero(activos.paginaMax * activos.porPagina, idioma), b: numero(activos.total ?? 0, idioma) })}
                <Link href={`/dashboard/viajes${sufijo}`} className="vj-lnk">{t('dsp.trunc.registro')}</Link>.
              </p>
            ) : null}
          </>
        )}
      </Tarjeta>

      {/* ── Quién trae cuánto ── */}
      <Tarjeta clase="mt rv-dsp__carga" titulo={t('dsp.carga')}>
        {carga === null ? <Vacio titulo={t('dsp.carga.error')} sub={t('dsp.reintenta')} icono="users" />
          : carga.length === 0 ? <Vacio titulo={t('dsp.carga.vacio')} sub={t('dsp.carga.vacio.nota')} icono="users" />
            : (
              <>
                <Lista etiqueta={t('dsp.carga')}>
                  {carga.slice(0, 8).map((c) => (
                    <FilaLista key={c.operadorId} icono="user" titulo={c.nombre}
                      sub={`${t('dsp.carga.fila', { n: numero(c.enCurso, idioma) })}${c.sinPod > 0 ? t('dsp.carga.sinpod', { n: numero(c.sinPod, idioma) }) : ''}`}
                      fin={c.activo ? null : <Insignia>{t('dsp.inactivo')}</Insignia>} />
                  ))}
                </Lista>
                {carga.length > 8 ? <p className="vj-nota">{t('dsp.carga.mas', { n: numero(carga.length - 8, idioma) })}</p> : null}
              </>
            )}
      </Tarjeta>
    </MarcoViajes>
  );
}
