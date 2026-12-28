import { numero, fechaMx, mxn } from '@/lib/formato';
import { BotonEnlace, Chips, FilaKpi, FilaLista, Insignia, Kpi, Lista, SinDato, Tabla, Tarjeta, type ItemPestana } from '@/app/ui-proto/piezas';
import { Franja, suman, type ParteFranja } from '@/app/ui-proto/visual/graficas-visual';
import { Cifra } from '@/app/ui-proto/cifra';
import type { FichaViaje } from '@/lib/likida/viajes_ficha';
import type { VehiculoDeViaje } from '@/lib/likida/viaje_vehiculo';
import { Vehiculo, tipoDeVehiculo } from '@/app/ui-proto/visual/vehiculo';
import { PillAviso, PillEstatusViaje } from './pills';
import { ImportarViajes, type AccionImportar } from './importar';
import { CajonForma, CajonUrl, Paginas } from './capas-url';
import { Buscador, MarcoViajes, ocultosDe } from './marco-viajes';
import { VIS_ES, type TrVis } from './vis';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

export type FiltroViajes = 'todos' | 'abiertos' | 'en_cuadre' | 'liquidados' | 'escalados';

/** La fila del registro: la ficha operativa del viaje más, SOLO si la página lo permitió (`verDinero`), el anticipo y lo que su
 *  liquidación comprobó. Los tres pesos vienen `null` cuando el rol no ve finanzas: la página los deja en el servidor. */
export interface FilaRegistroViaje {
  id: string; folio: string; origen: string | null; destino: string | null;
  estatus: string; operadorNombre: string | null; unidadEco: string | null;
  fechaInicio: string | null;
  /** `null` = sin cliente capturado, o no se pudo leer: la pantalla dice «sin dato». */
  cliente: string | null;
  avisadoEn: string | null; aceptadoEn: string | null; escaladoEn: string | null;
  avisosEnviados: number;
  anticipo: number | null;
  comprobado: number | null;
  diferencia: number | null;
  /** Solo para quien ve dinero (la ficha de la liquidación rebota a los demás). */
  liqId: string | null;
  liqEstatus: string | null;
}

const ROTULO_FILTRO = {
  todos: 'viajes.filtro.todos', abiertos: 'vj.estado.en_ruta', en_cuadre: 'viajes.filtro.en_cuadre',
  liquidados: 'viajes.filtro.liquidados', escalados: 'viajes.filtro.escalados',
} as const satisfies Record<FiltroViajes, string>;

/** Arma un href a esta misma página conservando el sufijo de previsualización y los controles (filtro, búsqueda, cursor). El `p` de la
 *  paginación por número (hasta el 22-ago-2026) se borra siempre: un `p` heredado ya no significa nada (ver page.tsx). */
export function hrefRegistro(
  sufijo: string,
  controles: { f?: FiltroViajes | null; q?: string | null; c?: string | null; ver?: string | null },
): string {
  const params = new URLSearchParams(sufijo.startsWith('?') ? sufijo.slice(1) : sufijo);
  if (controles.f && controles.f !== 'todos') params.set('f', controles.f); else params.delete('f');
  if (controles.q) params.set('q', controles.q); else params.delete('q');
  if (controles.c) params.set('c', controles.c); else params.delete('c');
  // `ver` abre el cajón de esa fila; sin él (cambiar de filtro, de búsqueda o de página) el cajón se cierra.
  if (controles.ver) params.set('ver', controles.ver); else params.delete('ver');
  params.delete('p');
  const qs = params.toString();
  return `/dashboard/viajes${qs ? `?${qs}` : ''}`;
}

/** A dónde lleva cada cosa que sale de un viaje; `null` = el rol no abre esa pantalla (la fila se ve, sin enlace). */
export interface DestinosViaje { cartaPorte: string | null; peajes: string | null; despacho: string | null }

const ESTADO_CP: Record<string, { clave: 'vj.cp.por_revisar' | 'vj.cp.aprobada' | 'vj.cp.fallida' | 'vj.cp.rechazada' | 'vj.cp.leyendo'; tono: 'ok' | 'alerta' | 'critico' | 'gris' }> = {
  por_revisar: { clave: 'vj.cp.por_revisar', tono: 'alerta' }, aprobado: { clave: 'vj.cp.aprobada', tono: 'ok' },
  fallido: { clave: 'vj.cp.fallida', tono: 'critico' }, rechazado: { clave: 'vj.cp.rechazada', tono: 'critico' },
  recibido: { clave: 'vj.cp.leyendo', tono: 'gris' }, procesando: { clave: 'vj.cp.leyendo', tono: 'gris' }, dividido: { clave: 'vj.cp.leyendo', tono: 'gris' },
};

/** El detalle del viaje: sus datos y «Lo que sale de este viaje» (Carta Porte, liquidación y casetas), con lo que de verdad se leyó. */
function CajonViaje({ v, ficha, vehiculo, destinos, sufijo, verDinero, hrefCerrar, tr, vis }: {
  v: FilaRegistroViaje; ficha: FichaViaje | null; vehiculo: VehiculoDeViaje | null; destinos: DestinosViaje; sufijo: string; verDinero: boolean; hrefCerrar: string; tr: TrOperacion; vis: TrVis;
}) {
  const { t, tp, idioma } = tr;
  const cp = ficha?.cartaPorte ?? null;
  const estadoCp = cp && cp !== 'ninguno' ? ESTADO_CP[cp.estado] : undefined;
  const casetas = ficha?.casetas ?? null;
  const sd = <SinDato texto={t('vj.sindato')} />;
  return (
    <CajonUrl titulo={t('vj.cajon.titulo', { folio: v.folio })} ancho={540} hrefCerrar={hrefCerrar}
      pie={v.liqId ? <BotonEnlace variante="p" href={`/dashboard/${v.liqId}${sufijo}`}>{t('vj.cajon.abrir_liq')}</BotonEnlace>
        : v.estatus !== 'liquidado' && destinos.despacho ? <BotonEnlace variante="p" href={destinos.despacho}>{t('viajes.vr.despacho')}</BotonEnlace> : undefined}>
      <Vehiculo tipo={tipoDeVehiculo(vehiculo?.configVehicular)} conCarga={vehiculo?.mercancia === true} prioridad clase="mb" />
      <div className="row mb">
        <b className="vj-ruta">{v.origen || v.destino ? `${v.origen ?? t('vj.sindato')} → ${v.destino ?? t('vj.sindato')}` : t('viajes.sinruta')}</b>
        <PillEstatusViaje estatus={v.estatus} tr={tr} />
      </div>
      <dl className="kv">
        <dt>{t('vj.col.fecha')}</dt><dd>{v.fechaInicio ? fechaMx(v.fechaInicio, idioma) : sd}</dd>
        <dt>{t('viajes.col.operador')}</dt><dd>{v.operadorNombre ?? t('viajes.sinasignar')}</dd>
        <dt>{t('viajes.col.unidad')}</dt><dd>{v.unidadEco ?? sd}</dd>
        <dt>{t('vj.col.cliente')}</dt><dd>{v.cliente ?? sd}</dd>
        <dt>{vis.t('det.mercancia')}</dt><dd>{vis.t(vehiculo?.mercancia ? 'det.mercancia.si' : vehiculo?.mercancia === false ? 'det.mercancia.no' : 'det.mercancia.nd')}</dd>
        {v.estatus !== 'liquidado' ? <><dt>{t('viajes.col.aviso')}</dt><dd><PillAviso v={v} tr={tr} /></dd></> : null}
        {verDinero ? (
          <>
            <dt>{t('viajes.col.anticipo')}</dt><dd>{v.anticipo === null ? sd : mxn(v.anticipo, idioma)}</dd>
            <dt>{t('viajes.col.comprobado')}</dt><dd>{v.comprobado === null ? sd : mxn(v.comprobado, idioma)}</dd>
            <dt>{t('viajes.col.diferencia')}</dt>
            <dd>{v.diferencia === null ? sd : v.diferencia === 0 ? t('viajes.exacta')
              : t(v.diferencia > 0 ? 'vj.dif.sobrante' : 'vj.dif.faltante', { monto: mxn(Math.abs(v.diferencia), idioma) })}</dd>
          </>
        ) : null}
      </dl>
      <h3 className="vj-h">{t('vj.sale.titulo')}</h3>
      <Lista etiqueta={t('vj.sale.titulo')}>
        <FilaLista icono="doc" titulo={t('vj.sale.cp')} href={cp && cp !== 'ninguno' ? destinos.cartaPorte : null}
          sub={cp === null ? t('vj.noleyo') : cp === 'ninguno' ? t('vj.sale.cp.nada') : t('vj.sale.cp.hay')}
          fin={cp === null ? null : cp === 'ninguno' ? <Insignia>{t('vj.sale.sindoc')}</Insignia>
            : <Insignia tono={estadoCp?.tono ?? 'gris'}>{estadoCp ? t(estadoCp.clave) : cp.estado}</Insignia>} />
        <FilaLista icono="receipt" titulo={t('vj.sale.liq')} href={v.liqId ? `/dashboard/${v.liqId}${sufijo}` : null}
          sub={v.liqEstatus ? t('vj.sale.liq.hay') : t('vj.sale.liq.nada')}
          fin={<Insignia tono={v.liqEstatus ? 'ok' : 'gris'}>{t(v.liqEstatus ? 'vj.sale.creada' : 'vj.sale.pendiente')}</Insignia>} />
        <FilaLista icono="toll" titulo={t('vj.sale.casetas')} href={casetas ? destinos.peajes : null}
          sub={casetas === null ? t('vj.noleyo') : casetas === 0 ? t('vj.sale.casetas.nada') : tp('vj.sale.casetas.n', casetas, { n: numero(casetas, idioma) })}
          fin={casetas ? <Insignia tono="ok">{t('vj.sale.ligadas')}</Insignia> : null} />
      </Lista>
    </CajonUrl>
  );
}

/**
 * VIAJES con la composición del prototipo (`core/pages/viajes.js`) y solo lo esencial de `22` §7: 4 cifras, chips con conteo, búsqueda,
 * tabla (Viaje, Fecha, Ruta, Operador, Cliente, Estado) y el cajón del viaje. Sin vales ni gráficas: no hay dato que las respalde.
 */
export function VistaViajes({ tr = TR_OPERACION_ES, vis = VIS_ES,
  filas, filtro, conteos, porRevisar, sufijo, importar, puedeImportar, puedeCrear = false, verDinero, q, cursor, siguiente, hayMas, porPagina, ver = null,
  ficha = null, vehiculo = null, destinos = { cartaPorte: null, peajes: null, despacho: null }, pestanas,
}: { tr?: TrOperacion; vis?: TrVis;
  filas: FilaRegistroViaje[];
  filtro: FiltroViajes;
  /** Un conteo que no se pudo leer es `null`: se pinta «sin dato», NUNCA 0. */
  conteos: {
    total: number | null; abiertos: number | null; enCuadre: number | null;
    liquidados: number | null; escalados: number | null;
  };
  /** La cuarta cifra: comprobantes sin viaje (quien ve dinero) o viajes escalados sin aceptar (los demás). */
  porRevisar: { tipo: 'huerfanos' | 'escalados'; n: number | null; href: string | null };
  sufijo: string;
  importar: AccionImportar;
  /** Solo quien puede crear viajes ve el botón de importar. */
  puedeImportar: boolean;
  /** «Nuevo viaje»: rol que asigna y flota SIN TMS (con TMS los viajes llegan solos). */
  puedeCrear?: boolean;
  /** `puedeVerArea(rol, 'dinero')`, decidido en la página. */
  verDinero: boolean;
  q: string;
  /** Cursor de ESTA página (`null` = la primera): solo decide si se ofrece «Volver al inicio». */
  cursor: string | null;
  siguiente: string | null;
  hayMas: boolean;
  porPagina: number;
  /** Id del viaje cuyo cajón está abierto (`?ver=`); `null` = cerrado. */
  ver?: string | null;
  ficha?: FichaViaje | null;
  /** Qué camión se dibuja en el cajón y si el viaje tiene mercancía capturada. */
  vehiculo?: VehiculoDeViaje | null;
  destinos?: DestinosViaje;
  pestanas?: ItemPestana[];
}) {
  const { t, idioma } = tr;
  const sel = ver ? filas.find((f) => f.id === ver) ?? null : null;
  const sinLiquidar = conteos.abiertos === null || conteos.enCuadre === null ? null : conteos.abiertos + conteos.enCuadre;
  const nDe: Record<FiltroViajes, number | null> = { todos: conteos.total, abiertos: conteos.abiertos, en_cuadre: conteos.enCuadre, liquidados: conteos.liquidados, escalados: conteos.escalados };
  // «25 de N» solo cuando N es verdad: el conteo del filtro vigente, sin búsqueda (no tiene conteo propio) y sin paginar por cursor.
  const pie = !q && !cursor && nDe[filtro] !== null
    ? t('viajes.pie.de', { n: numero(filas.length, idioma), total: numero(nDe[filtro]!, idioma) })
    : t('viajes.pie.pagina', { n: numero(filas.length, idioma) });
  const sd = <SinDato texto={t('vj.sindato')} />;
  const noLeyo = t('vj.noleyo');
  // La franja solo existe si los tres estados se leyeron y suman el total del registro.
  const { total, abiertos, enCuadre, liquidados } = conteos;
  const partes: ParteFranja[] = total === null || abiertos === null || enCuadre === null || liquidados === null ? [] : [
    { etiqueta: vis.t('vj.franja.ruta'), valor: abiertos, tono: 'tinta', href: hrefRegistro(sufijo, { f: 'abiertos', q }) },
    { etiqueta: vis.t('vj.franja.cuadre'), valor: enCuadre, tono: 'medio', href: hrefRegistro(sufijo, { f: 'en_cuadre', q }) },
    { etiqueta: vis.t('vj.franja.liquidados'), valor: liquidados, tono: 'claro', href: hrefRegistro(sufijo, { f: 'liquidados', q }) },
  ];
  const hayFranja = total !== null && total > 0 && partes.length > 0 && suman(partes.map((p) => p.valor), total);

  return (
    <MarcoViajes titulo={t('viajes.titulo')} sub={t('vj.sub')} pestanas={pestanas} tr={tr}
      acciones={(
        <>
          {puedeImportar ? (
            <CajonForma id="importar" titulo={t('viajes.importar.tms')} disparador={t('viajes.importar.tms')}>
              <ImportarViajes importar={importar} verDinero={verDinero} />
            </CajonForma>
          ) : null}
          {puedeCrear && destinos.despacho ? (
            <BotonEnlace variante="p" icono="plus" href={`${destinos.despacho}${destinos.despacho.includes('?') ? '&' : '?'}abrir=nuevo-viaje`}>{t('vj.nuevo')}</BotonEnlace>
          ) : null}
        </>
      )}>
      <FilaKpi>
        <Kpi tono="dark" etiqueta={t('vj.kpi.ruta')} icono="truck" valor={<Cifra valor={conteos.abiertos} info="viajes.abiertos" />} sub={conteos.abiertos === null ? noLeyo : t('vj.kpi.ruta.sub')} />
        <Kpi etiqueta={t('vj.kpi.sinliquidar')} icono="clock" valor={<Cifra valor={sinLiquidar} info="viajes.sin_liquidar" />}
          sub={sinLiquidar === null ? noLeyo : t('vj.kpi.sinliquidar.sub', { n: numero(conteos.enCuadre!, idioma) })} />
        <Kpi etiqueta={t('vj.kpi.liquidados')} icono="checkc" valor={<Cifra valor={conteos.liquidados} info="viajes.liquidados" />}
          sub={conteos.total === null ? noLeyo : t('vj.kpi.liquidados.sub', { n: numero(conteos.total, idioma) })} />
        <Kpi etiqueta={t('vj.kpi.revisar')} icono="alert" href={porRevisar.href}
          valor={<Cifra valor={porRevisar.n} info={porRevisar.tipo === 'huerfanos' ? 'viajes.por_revisar' : 'viajes.escalados'} />}
          sub={porRevisar.n === null ? noLeyo : t(porRevisar.tipo === 'huerfanos' ? 'vj.kpi.revisar.huerfanos' : 'vj.kpi.revisar.escalados')} />
      </FilaKpi>

      {hayFranja ? <Tarjeta clase="mt" titulo={vis.t('vj.franja')}><Franja partes={partes} aria={vis.t('vj.franja')} formato={(v) => numero(v, idioma)} /></Tarjeta> : null}

      <div className="toolbar mt">
        <Chips etiqueta={t('viajes.filtros')} items={(Object.keys(ROTULO_FILTRO) as FiltroViajes[]).map((f) => ({
          href: hrefRegistro(sufijo, { f, q }), nombre: t(ROTULO_FILTRO[f]), activo: f === filtro, n: nDe[f],
        }))} />
        <span className="sp" />
        <Buscador accion="/dashboard/viajes" valor={q} etiqueta={t('viajes.buscar.aria')} placeholder={t('viajes.buscar.ph')}
          ocultos={ocultosDe(sufijo, filtro !== 'todos' ? [['f', filtro]] : [])} />
      </div>

      <Tarjeta variante="flush" etiqueta={t('viajes.tabla.etiqueta')}>
        <Tabla etiqueta={t('viajes.tabla.etiqueta')}
          columnas={[
            { titulo: t('viajes.col.viaje'), movil: 'a' }, { titulo: t('vj.col.fecha'), movil: 'd' }, { titulo: t('vj.col.ruta') },
            { titulo: t('viajes.col.operador'), movil: 'c' }, { titulo: t('vj.col.cliente'), movil: 'no' }, { titulo: t('vj.col.estado'), movil: 'b' },
          ]}
          vacio={{
            icono: 'truck',
            titulo: q || filtro !== 'todos' ? t('viajes.vacio.sincoincidencias') : t('viajes.vacio.sinviajes'),
            sub: q ? (filtro !== 'todos' ? t('viajes.vacio.busqueda.filtro', { q, filtro: t(ROTULO_FILTRO[filtro]) }) : t('viajes.vacio.busqueda', { q }))
              : filtro === 'todos' ? t('viajes.vacio.primero') : t('viajes.vacio.filtro', { filtro: t(ROTULO_FILTRO[filtro]) }),
          }}
          filas={filas.map((v) => ({
            clave: v.id, href: hrefRegistro(sufijo, { f: filtro, q, c: cursor, ver: v.id }),
            celdas: [
              <b key="f" className="nowrap">{v.folio}</b>,
              v.fechaInicio ? fechaMx(v.fechaInicio, idioma) : sd,
              v.origen || v.destino ? `${v.origen ?? t('vj.sindato')} → ${v.destino ?? t('vj.sindato')}` : t('viajes.sinruta'),
              <span key="o">{v.operadorNombre ?? t('viajes.sinasignar')}{v.unidadEco ? <span className="vj-op"> · {v.unidadEco}</span> : null}</span>,
              v.cliente ?? sd,
              <PillEstatusViaje key="e" estatus={v.estatus} tr={tr} />,
            ],
          }))} />
      </Tarjeta>
      {filas.length > 0 ? (
        // Paginación por CURSOR (escala 50k): nunca más de `porPagina` filas por render; no se dice «página N de M».
        <div className="vj-pie">
          <span className="muted sm">{pie}{hayMas || cursor ? ` · ${t('viajes.pie', { n: numero(porPagina, idioma) })}` : ''}</span>
          <span className="sp" />
          <Paginas inicio={cursor ? hrefRegistro(sufijo, { f: filtro, q }) : null}
            siguiente={hayMas && siguiente ? hrefRegistro(sufijo, { f: filtro, q, c: siguiente }) : null} />
        </div>
      ) : null}

      {sel ? <CajonViaje key={sel.id} v={sel} ficha={ficha} vehiculo={vehiculo} destinos={destinos} sufijo={sufijo} verDinero={verDinero} hrefCerrar={hrefRegistro(sufijo, { f: filtro, q, c: cursor })} tr={tr} vis={vis} /> : null}
    </MarcoViajes>
  );
}
