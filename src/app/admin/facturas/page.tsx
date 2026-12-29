import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { facturacionPorMes, leerVentana, recortarSerie } from '@/lib/admin/series_mes';
import { mesDeMx, ultimosMeses } from '@/lib/backoffice/periodo';
import { leerONull } from '@/lib/observability/leer_o_null';
import { fechaMx, hoyMx, mxn, mxnEntero, numero } from '@/lib/formato';
import { armarEstadoDunning } from '@/lib/likida/cobranza_estado';
import { getPorCobrarTodas, listarFacturasSaas, TECHO_FACTURAS_SAAS, type FacturaSaasFila } from '@/lib/saas/transferencia';
import { getT } from '@/lib/i18n/servidor';
import { Boton, BotonEnlace, Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import { BuscadorBo } from '../bo/buscador-bo';
import { Campo, FormaBo } from '../bo/campos';
import { BotonCapa, CajonUrl } from '../bo/capas-bo';
import { CifraBo } from '../bo/cifra-bo';
import { GraficaMes, SelectorMeses } from '../bo/por-mes';
import { estadoDeFactura, insigniaDeFactura } from '../bo/factura-estado';
import { PieBo } from '../bo/pie-bo';
import { conParams, PestanasBo, uno, type ParamsPagina } from '../bo/piezas-bo';
import { FormaEmitirMensualidad } from '../costos-facturacion/forma-emitir';
import { accionConciliar, accionEmitir } from './acciones';
import { BotonExportarFacturas } from './boton-exportar';
import { aplicarVista, leerFiltros, rangoAlReves } from './filtros';
import { periodoMesActualMx } from './periodo';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

const BASE = '/admin/facturas';
const POR_PAGINA = 25;
const PESTANAS = ['', 'por_cobrar', 'vencida', 'pagada'] as const;

const normal = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const folioDe = (f: { id: string; referencia: string | null }) => f.referencia ?? f.id.slice(0, 8);
const pagable = (f: { estado: string }) => f.estado === 'pendiente' || f.estado === 'fallida';

/**
 * Facturas: las mensualidades que Likida emite a sus flotas, con las dos cosas que se hacen con ellas (emitir la del mes y marcar una como
 * pagada, que dispara su CFDI) y el archivo para el contador. Todo sale de `factura_saas`. Una lista recortada no suma ni cuenta a medias, y
 * lo que no se pudo leer se dice: «ninguna factura» es una afirmación sobre dinero.
 */
export default async function FacturasPage({ searchParams }: { searchParams: Promise<ParamsPagina> }) {
  // A39-S05-01/S06-01: puerta PROPIA en el render (el layout no se re-ejecuta en una petición RSC parcial).
  await requireSuperadmin();
  const { t } = await getT('admin_dinero');
  const { t: tb, idioma } = await getT('admin_bo');
  const sp = (await searchParams) ?? {};
  const filtros = leerFiltros(sp);
  const ventana = leerVentana(sp.meses);
  const alReves = rangoAlReves(filtros);
  const conFechas = Boolean(filtros.desde || filtros.hasta);
  const hoy = hoyMx();
  const mes = hoy.slice(0, 7);
  const periodo = periodoMesActualMx();

  const [todas, delRango, porCobrar, resumen] = await Promise.all([
    leerONull('admin.facturas.todas', () => listarFacturasSaas({ limite: TECHO_FACTURAS_SAAS })),
    conFechas && !alReves ? leerONull('admin.facturas.rango', () => listarFacturasSaas({ desde: filtros.desde, hasta: filtros.hasta, limite: TECHO_FACTURAS_SAAS })) : null,
    leerONull('admin.facturas.por_cobrar', getPorCobrarTodas),
    leerONull('admin.facturas.flotas', getResumenNegocio),
  ]);
  const lectura = alReves ? null : conFechas ? delRango : todas;
  const base = lectura?.filas ?? [];
  const completa = lectura !== null && !lectura.truncado;
  const estadoUrl = filtros.vista ?? filtros.estado ?? '';
  const delEstado = filtros.vista ? aplicarVista(base, filtros.vista, hoy) : filtros.estado ? base.filter((f) => f.estado === filtros.estado) : base;
  const q = uno(sp.q).trim();
  const filas = q ? delEstado.filter((f) => normal(`${folioDe(f)} ${f.tenantNombre}`).includes(normal(q))) : delEstado;
  const paginas = Math.max(1, Math.ceil(filas.length / POR_PAGINA));
  const pagina = Math.min(paginas, Math.max(1, Math.trunc(Number(uno(sp.p))) || 1));
  const visibles = filas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA);

  // Del mes: solo con la lista COMPLETA (nunca una suma a medias). Una cancelada no es dinero facturado.
  const delMes = todas && !todas.truncado ? {
    cobradas: todas.filas.filter((f) => f.estado === 'pagada' && f.pagadaEn !== null && hoyMx(new Date(f.pagadaEn)).startsWith(mes)),
    facturadas: todas.filas.filter((f) => f.estado !== 'cancelada' && f.periodoInicio.startsWith(mes)),
  } : null;
  const suma = (fs: FacturaSaasFila[]) => fs.reduce((a, f) => a + f.monto, 0);
  const deuda = porCobrar ? armarEstadoDunning(porCobrar.facturas, [], hoy) : null;
  // Si la base tiene más por cobrar de las que se leyeron, el total no se afirma.
  const deudaEntera = deuda !== null && porCobrar!.total <= porCobrar!.facturas.length;
  const sd = tb('comun.sin_dato');
  const noLeido = tb('comun.no_se_pudo_leer');
  const subDe = (n: number | null, incompleta: boolean) => (n === null ? (incompleta ? t('facturas.la_lista_esta_recortada') : noLeido) : tb(n === 1 ? 'fac.n_uno' : 'fac.n_otros', { n: numero(n) }));

  const cuenta = (e: (typeof PESTANAS)[number]) => (!completa ? null : e === '' ? base.length : e === 'pagada' ? base.filter((f) => f.estado === 'pagada').length : aplicarVista(base, e, hoy).length);
  const rotulo = { '': tb('comun.todas'), por_cobrar: tb('fac.por_cobrar'), vencida: tb('fac.vencidas'), pagada: tb('fac.pagadas') };
  const sel = uno(sp.ver) ? base.find((f) => f.id === uno(sp.ver)) ?? null : null;
  const conMeses: Record<string, string> = ventana === 12 ? {} : { meses: String(ventana) };
  const ocultos: Record<string, string> = { ...(estadoUrl ? { estado: estadoUrl } : {}), ...(q ? { q } : {}), ...conMeses };
  // La gráfica lee TODAS las facturas (no las del filtro) y solo con la lista completa.
  const porMes = todas && !todas.truncado ? recortarSerie(facturacionPorMes(todas.filas, ultimosMeses(mesDeMx(), 12)), ventana, (x) => x.facturado > 0 || x.cobrado > 0) : null;
  const filtrada = Boolean(estadoUrl || conFechas || q);

  const marcarPagada = (f: FacturaSaasFila, variante: 'p' | 's') => (
    <BotonCapa key="p" texto={t('neg5.cf_marcar_pagada')} titulo={t('neg5.cf_marcar_pagada')} variante={variante} tam="sm">
      <p className="mb"><b>{f.tenantNombre}</b> · {t('neg5.rango_a', { ini: f.periodoInicio, fin: f.periodoFin })} · <b>{mxn(f.monto)}</b></p>
      <FormaBo accion={accionConciliar} boton={t('neg5.cf_marcar_pagada')}>
        <input type="hidden" name="facturaId" value={f.id} />
        <Campo etiqueta={t('costos_facturacion.referencia_del_banco')} name="referenciaBanco" required placeholder={t('costos_facturacion.folio_del_movimiento')} ayuda={t('costos_facturacion.un_banco_no_manda')} />
      </FormaBo>
    </BotonCapa>
  );
  const cfdi = (f: FacturaSaasFila) => {
    if (f.cfdiCanceladoEn) return <Insignia tono="gris">{t('neg5.fa_cfdi_cancelado')}</Insignia>;
    if (f.cfdiUuid) {
      return (
        <>
          <span title={f.cfdiUuid}>{f.cfdiUuid.slice(0, 8)}…</span>
          {f.cfdiVerificacionUrl ? <> · <a href={f.cfdiVerificacionUrl} target="_blank" rel="noopener noreferrer">{t('neg5.fa_verificar_sat')}</a></> : null}
        </>
      );
    }
    return f.estado === 'pagada' ? <Insignia tono="alerta">{t('neg5.fa_sin_timbrar')}</Insignia> : '—';
  };

  return (
    <>
      <EncabezadoPagina
        titulo={tb('tab.facturas')} sub={tb('fac.sub')}
        acciones={(
          <>
            <BotonExportarFacturas estado={estadoUrl || undefined} desde={filtros.desde} hasta={filtros.hasta} deshabilitado={alReves || lectura === null || delEstado.length === 0} />
            <BotonCapa texto={tb('fac.emitir')} titulo={tb('fac.emitir')} variante="p" icono="plus">
              {resumen === null ? <p role="alert">{t('costos_facturacion.no_se_pudo_leer_4')}</p>
                : resumen.flotas.length === 0 ? <p className="muted">{t('costos_facturacion.sin_flotas_dadas_de')}</p>
                  : <FormaEmitirMensualidad accion={accionEmitir} flotas={resumen.flotas.map((f) => ({ id: f.id, nombre: f.nombre }))} periodoIni={periodo.ini} periodoFin={periodo.fin} />}
            </BotonCapa>
          </>
        )}
      />
      <PestanasBo grupo="facturas" activa={BASE} t={tb} />

      <FilaKpi>
        <Kpi icono="wallet" tono="dark" etiqueta={tb('fac.por_cobrar')} valor={<CifraBo valor={deudaEntera ? deuda!.montoPorCobrar : null} formato="money" sinDato={sd} />} sub={subDe(deudaEntera ? porCobrar!.total : null, porCobrar !== null)} />
        <Kpi icono="alert" etiqueta={tb('fac.vencido')} valor={<CifraBo valor={deudaEntera ? deuda!.montoVencido : null} formato="money" sinDato={sd} />} sub={subDe(deudaEntera ? deuda!.vencidas : null, porCobrar !== null)} />
        <Kpi icono="checkc" etiqueta={tb('fac.cobrado_mes')} valor={<CifraBo valor={delMes ? suma(delMes.cobradas) : null} formato="money" sinDato={sd} />} sub={subDe(delMes ? delMes.cobradas.length : null, todas !== null)} />
        <Kpi icono="invoice" etiqueta={tb('fac.facturado_mes')} valor={<CifraBo valor={delMes ? suma(delMes.facturadas) : null} formato="money" sinDato={sd} />} sub={subDe(delMes ? delMes.facturadas.length : null, todas !== null)} />
      </FilaKpi>

      {alReves ? <div className="card soft mt" role="alert"><div className="card-b"><Insignia tono="alerta">{t('facturas.el_rango_esta_al')}</Insignia> <span className="muted">{t('facturas.la_fecha_desde_es')}</span></div></div> : null}
      {lectura?.truncado ? (
        <div className="card soft mt" role="status"><div className="card-b">
          <Insignia tono="alerta">{t('facturas.se_muestran_de_facturas', { length: numero(base.length), lectura: numero(lectura.total) })}</Insignia>{' '}
          <span className="muted">{t('facturas.la_lista_esta_recortada_2')}</span>
        </div></div>
      ) : null}

      <SelectorMeses base={BASE} sp={sp} activo={ventana} t={tb} />
      <GraficaMes
        titulo={tb('fac.grafica')} formato={mxnEntero} idioma={idioma} t={tb} leyenda={{ barra: tb('fac.facturado'), linea: tb('fac.cobrado') }}
        puntos={porMes && porMes.map((x) => ({ periodo: x.periodo, barra: x.facturado, linea: x.cobrado }))}
      />

      <div className="toolbar mt">
        <Chips etiqueta={tb('comun.estado')} items={PESTANAS.map((e) => ({ href: conParams(BASE, sp, { estado: e || null, p: null, ver: null }), nombre: rotulo[e], n: cuenta(e), activo: estadoUrl === e }))} />
        <span className="sp" />
        <BotonCapa texto={conFechas ? tb('fac.fechas_de', { desde: filtros.desde ?? '…', hasta: filtros.hasta ?? '…' }) : tb('fac.fechas')} titulo={tb('fac.fechas_titulo')} tam="sm" variante={conFechas ? 's' : 'g'} icono="cal">
          <form action={BASE} aria-label={t('facturas.filtrar_facturas')}>
            {Object.entries(ocultos).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
            <div className="bo-campos">
              <Campo etiqueta={t('facturas.periodo_desde')} name="desde" type="date" defaultValue={filtros.desde} />
              <Campo etiqueta={t('facturas.periodo_hasta')} name="hasta" type="date" defaultValue={filtros.hasta} />
            </div>
            <div className="row mt">
              <Boton type="submit" variante="p">{tb('fac.aplicar')}</Boton>
              {conFechas ? <BotonEnlace href={conParams(BASE, sp, { desde: null, hasta: null, p: null, ver: null })} variante="g">{tb('fac.quitar_fechas')}</BotonEnlace> : null}
            </div>
          </form>
        </BotonCapa>
        <BuscadorBo base={BASE} valor={q} placeholder={tb('fac.buscar')} params={{ ...conMeses, ...(estadoUrl ? { estado: estadoUrl } : {}), ...(filtros.desde ? { desde: filtros.desde } : {}), ...(filtros.hasta ? { hasta: filtros.hasta } : {}) }} />
      </div>

      <Tarjeta variante="flush" etiqueta={t('facturas.facturas_de_la_mensualidad')}>
        <Tabla
          etiqueta={t('facturas.facturas_de_la_mensualidad')}
          columnas={[
            { titulo: tb('fac.folio'), movil: 'c' }, { titulo: t('facturas.flota'), movil: 'a' }, { titulo: t('facturas.periodo') }, { titulo: t('facturas.total'), num: true, movil: 'b' },
            { titulo: t('facturas.estado'), movil: 'd' }, { titulo: <span className="sr">{tb('fac.acciones')}</span>, num: true },
          ]}
          vacio={lectura === null && !alReves ? { titulo: t('facturas.no_se_pudieron_leer'), icono: 'alert' }
            : filtrada ? { titulo: t('facturas.ninguna_factura_con_ese'), sub: t('facturas.quita_el_filtro_o'), icono: 'invoice' }
              : { titulo: t('facturas.aun_no_hay_facturas'), sub: tb('fac.vacio_sub'), icono: 'invoice' }}
          filas={visibles.map((f) => ({
            clave: f.id,
            celdas: [
              <b key="f">{folioDe(f)}</b>, f.tenantNombre, t('neg5.rango_a', { ini: f.periodoInicio, fin: f.periodoFin }), <b key="t">{mxnEntero(f.monto)}</b>,
              insigniaDeFactura(estadoDeFactura(f, hoy), tb),
              <span key="a" className="row bo-acciones">
                <BotonEnlace href={conParams(BASE, sp, { ver: f.id })} tam="sm" variante="g">{tb('fac.detalle')}</BotonEnlace>
                {pagable(f) ? marcarPagada(f, 'p') : null}
              </span>,
            ],
          }))}
        />
        {filas.length > POR_PAGINA ? <PieBo base={BASE} params={sp} pagina={pagina} paginas={paginas} total={filas.length} tamano={POR_PAGINA} t={tb} /> : null}
      </Tarjeta>

      {sel ? (
        <CajonUrl titulo={`${folioDe(sel)} · ${sel.tenantNombre}`} hrefCerrar={conParams(BASE, sp, { ver: null })} pie={pagable(sel) ? marcarPagada(sel, 'p') : undefined}>
          <dl className="kv">
            <dt>{t('facturas.estado')}</dt><dd>{insigniaDeFactura(estadoDeFactura(sel, hoy), tb)}</dd>
            <dt>{t('facturas.periodo')}</dt><dd>{t('neg5.rango_a', { ini: sel.periodoInicio, fin: sel.periodoFin })}</dd>
            <dt>{tb('fac.subtotal')}</dt><dd>{sel.subtotal === null ? sd : mxn(sel.subtotal)}</dd>
            <dt>IVA</dt><dd>{sel.iva === null ? sd : mxn(sel.iva)}</dd>
            <dt>{t('facturas.total')}</dt><dd><b>{mxn(sel.monto)}</b></dd>
            <dt>{t('facturas.pago')}</dt><dd>{sel.pagadaEn ? fechaMx(sel.pagadaEn) : '—'}</dd>
            <dt>{t('costos_facturacion.referencia_del_banco')}</dt><dd>{sel.referenciaBanco ?? '—'}</dd>
            <dt>CFDI</dt><dd>{cfdi(sel)}</dd>
          </dl>
          {sel.subtotal === null || sel.iva === null ? <p className="muted sm mt">{t('facturas.sin_desglose_no_se')}</p> : null}
        </CajonUrl>
      ) : null}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.facturas') };
}
