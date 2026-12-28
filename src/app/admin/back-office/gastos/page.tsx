import type { Metadata } from 'next';
import { randomUUID } from 'node:crypto';
import { leerONull } from '@/lib/observability/leer_o_null';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fechaMx, hoyMx, mxn, mxnEntero, numero, usd } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { BarrasH } from '@/app/ui-proto/graficas';
import { BotonEnlace, Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, type TonoInsignia } from '@/app/ui-proto/piezas';
import { BuscadorBo } from '../../bo/buscador-bo';
import { BotonCapa, CajonUrl } from '../../bo/capas-bo';
import { CifraBo } from '../../bo/cifra-bo';
import { GraficaMes, SelectorMeses } from '../../bo/por-mes';
import { leerVentana, recortarSerie } from '@/lib/admin/series_mes';
import { conParams, PestanasBo, uno, type ParamsPagina } from '../../bo/piezas-bo';
import { gastoPorMes, gastoPorProveedor, leerGastos, leerRfcPropio, resumirGastos, type GastoFila } from '@/lib/backoffice/gastos';
import { listarProveedores } from '@/lib/backoffice/proveedores';
import { listarMovimientos, movimientosConciliables, movimientosUsados } from '@/lib/backoffice/tesoreria';
import { etiquetaMes as etiquetaMesLarga } from '@/lib/backoffice/periodo';
import { esPeriodoValido, periodoMesActualMx, sumarMeses } from '@/lib/backoffice/utiles-c';
import { SelectorMes } from '../selector-mes';
import { accionAnularGasto, accionConciliarGasto, accionCrearGasto } from './acciones';
import { FormaAnular, FormaConciliar, FormaGasto } from './forma-gasto';
import '../../bo/bo.css';
import { ConLogo } from '@/app/ui-proto/logo-marca';

export const dynamic = 'force-dynamic';

const BASE = '/admin/back-office/gastos';
const FILAS_MOSTRADAS = 60;

const TONO_COMPROBANTE: Record<GastoFila['comprobante'], TonoInsignia> = { cfdi: 'ok', invoice_extranjero: 'gris', sin_comprobante: 'alerta' };

const rotuloComprobante = (c: GastoFila['comprobante'], t: TrDe<'admin_backoffice'>): string => ({
  cfdi: t('gastos.comp_cfdi'), invoice_extranjero: t('gastos.comp_invoice_extranjero'), sin_comprobante: t('gastos.comp_sin_comprobante'),
})[c];

const rotuloDeducible = (d: GastoFila['deducibleEnForma'], t: TrDe<'admin_backoffice'>): string => ({
  si: t('gastos.ded_si'), no: t('gastos.ded_no'), no_evaluable: t('gastos.ded_no_evaluable'),
})[d];

/** `?mes=2026-11` o `?mes=2026-11-01` → `2026-11-01`; cualquier otra cosa, el mes en curso de México. */
function periodoDeParametro(mes: string | undefined, actual: string): string {
  const cand = mes && /^\d{4}-\d{2}$/.test(mes) ? `${mes}-01` : mes;
  return esPeriodoValido(cand) && cand <= actual ? cand : actual;
}

/**
 * Gastos: lo que cuesta operar Likida, por mes. La captura es manual; conciliar y anular viven en el detalle del gasto. Sin la tabla se dice
 * «no disponible», y un mes sin captura no es un mes que costó cero.
 */
export default async function GastosPage({ searchParams }: { searchParams?: Promise<ParamsPagina> }) {
  await requireSuperadmin();
  const { t, idioma } = await getT('admin_backoffice');
  const { t: tb } = await getT('admin_bo');
  const sp = (await searchParams) ?? {};
  const hoy = hoyMx();
  const actual = periodoMesActualMx(hoy);
  const periodo = periodoDeParametro(uno(sp.mes) || undefined, actual);

  const [gastos, proveedores, rfc, movs, usados] = await Promise.all([
    leerGastos({ desdePeriodo: sumarMeses(periodo, -11), hastaPeriodo: periodo }),
    listarProveedores(),
    leerRfcPropio(),
    listarMovimientos(),
    leerONull('admin.gastos.movimientos_usados', movimientosUsados),
  ]);

  const delMes = gastos.estado === 'ok' ? gastos.dato.filter((g) => g.periodo === periodo) : [];
  const resumen = gastos.estado === 'ok' ? resumirGastos(delMes) : null;
  const sinRfcPropio = !(rfc.estado === 'ok' && rfc.dato !== null);
  // La serie empieza en el primer mes con captura: antes de él no hay gasto conocido que dibujar.
  const ventana = leerVentana(sp.meses);
  const serie = gastos.estado === 'ok' ? recortarSerie(gastoPorMes(gastos.dato, periodo, 12), ventana, (m) => m.totalCent !== null) : null;
  const porProveedor = gastos.estado === 'ok' ? gastoPorProveedor(delMes, t('gastos.sin_proveedor')) : [];
  const graficaMes = (
    <GraficaMes titulo={t('gastos.g_por_mes')} formato={mxnEntero} idioma={idioma} t={tb} puntos={serie && serie.map((m) => ({ periodo: m.periodo, barra: m.totalCent === null ? null : m.totalCent / 100 }))} />
  );
  const conciliables = movs.estado === 'ok' && usados ? movimientosConciliables(movs.dato, usados, 'egreso') : null;
  const opcionesMov = (conciliables ?? []).slice(0, 30).map((m) => ({ id: m.id, etiqueta: `${m.fecha} · ${m.cuentaNombre ?? '—'} · ${mxn(-m.montoCent / 100)}` }));
  const etiquetaMes = etiquetaMesLarga(periodo, idioma);

  const vista = uno(sp.v);
  const q = uno(sp.q).trim();
  const normal = (x: string) => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const filas = delMes
    .filter((g) => (vista === 'sin_comprobante' ? g.comprobante === 'sin_comprobante' : vista === 'sin_conciliar' ? !g.conciliado : true))
    .filter((g) => !q || normal(`${g.proveedor ?? ''} ${g.concepto ?? ''}`).includes(normal(q)));
  const sel = delMes.find((g) => g.id === uno(sp.ver)) ?? null;
  const sd = tb('comun.sin_dato');
  const falla = gastos.estado === 'error' || proveedores.estado === 'error';
  const sinLeer = gastos.estado === 'error' ? tb('comun.no_se_pudo_leer') : t('bo.no_disponible');
  const activos = proveedores.estado === 'ok' ? proveedores.dato.filter((p) => p.activo).map((p) => ({ id: p.id, nombre: p.nombre })) : [];

  // La frase de hoy: lo gastado en el mes y cuánto ya está conciliado. Mes sin captura: una línea con la acción. Sin lectura: la general.
  const apoyo = !resumen ? t('gastos.apoyo')
    : resumen.n === 0 ? tb('gas.vacio_mes', { mes: etiquetaMes })
      : t('din4f.ga_frase', { mes: etiquetaMes, total: mxn(resumen.totalCent / 100), n: resumen.n, conciliados: resumen.conciliados });

  return (
    <>
      <EncabezadoPagina
        titulo={t('pul9.h_gastos')} sub={apoyo}
        acciones={(
          <>
            <SelectorMes t={t} base={BASE} param="mes" periodo={periodo} tope={actual} />
            {gastos.estado === 'ok' ? (
              <BotonCapa texto={tb('gas.registrar')} titulo={tb('gas.registrar')} variante="p" icono="plus" ancho={640}>
                <p className="muted mb">{t('gastos.alta_nota')}</p>
                <FormaGasto accion={accionCrearGasto} claveIdem={randomUUID()} hoy={hoy} proveedores={activos} />
              </BotonCapa>
            ) : null}
          </>
        )}
      />
      <PestanasBo grupo="gastos" activa={BASE} t={tb} />
      {falla ? <div className="card soft mb" role="alert"><div className="card-b"><Insignia tono="critico">{t('gastos.aviso_error_titulo')}</Insignia> <span className="muted">{t('gastos.aviso_error')}</span></div></div> : null}

      <FilaKpi columnas={3}>
        <Kpi icono="receipt" tono="dark" etiqueta={tb('gas.gastado')} valor={<CifraBo valor={resumen ? resumen.totalCent / 100 : null} formato="money" sinDato={sd} />} sub={resumen ? tb('gas.gastado_sub', { n: numero(resumen.n) }) : sinLeer} />
        <Kpi icono="doc" etiqueta={t('gastos.c_sin_comprobante')} valor={<CifraBo valor={resumen ? resumen.sinComprobante : null} sinDato={sd} />} sub={resumen ? tb('gas.sin_comprobante_sub') : sinLeer} />
        <Kpi icono="swap"
          etiqueta={tb('gas.mov_sin_conciliar')} valor={<CifraBo valor={conciliables ? conciliables.length : null} sinDato={sd} />} href="/admin/back-office/contabilidad?tab=conciliacion&ver_mov=sin"
          sub={conciliables ? tb('gas.mov_sub') : movs.estado === 'no_disponible' ? t('bo.no_disponible') : tb('comun.no_se_pudo_leer')}
        />
      </FilaKpi>

      {gastos.estado !== 'no_disponible' ? (
        <>
        <SelectorMeses base={BASE} sp={sp} activo={ventana} t={tb} />
        {porProveedor.length === 0 ? graficaMes : (
          <Rejilla cols="g21">
            {graficaMes}
            <Tarjeta titulo={t('gastos.g_por_proveedor')}>
              <BarrasH filas={porProveedor.slice(0, 6).map((p) => ({ etiqueta: p.etiqueta, valor: p.totalCent / 100 }))} formato={mxnEntero} />
            </Tarjeta>
          </Rejilla>
        )}
        </>
      ) : null}

      <div className="toolbar mt">
        <Chips etiqueta={tb('comun.filtros')} items={[
          { href: conParams(BASE, sp, { v: null, ver: null }), nombre: tb('comun.todos'), n: resumen?.n, activo: vista !== 'sin_comprobante' && vista !== 'sin_conciliar' },
          { href: conParams(BASE, sp, { v: 'sin_comprobante', ver: null }), nombre: t('gastos.c_sin_comprobante'), n: resumen?.sinComprobante, activo: vista === 'sin_comprobante' },
          { href: conParams(BASE, sp, { v: 'sin_conciliar', ver: null }), nombre: tb('con.sin_conciliar'), n: resumen ? resumen.n - resumen.conciliados : null, activo: vista === 'sin_conciliar' },
        ]} />
        <span className="sp" />
        <BuscadorBo base={BASE} valor={q} placeholder={tb('gas.buscar')} params={{ ...(ventana === 12 ? {} : { meses: String(ventana) }), ...(uno(sp.mes) ? { mes: uno(sp.mes) } : {}), ...(vista ? { v: vista } : {}) }} />
      </div>
      <Tarjeta variante="flush" etiqueta={t('gastos.lista_titulo', { mes: etiquetaMes })}>
        <Tabla
          etiqueta={t('gastos.lista_titulo', { mes: etiquetaMes })}
          columnas={[
            { titulo: t('gastos.f_fecha'), movil: 'c' }, { titulo: t('gastos.f_proveedor'), movil: 'a' }, { titulo: tb('gas.cuenta'), movil: 'no' }, { titulo: t('gastos.col_monto'), num: true, movil: 'b' },
            { titulo: t('gastos.col_comprobante'), movil: 'd' }, { titulo: t('gastos.col_conciliacion') }, { titulo: <span className="sr">{tb('fac.acciones')}</span>, num: true },
          ]}
          vacio={gastos.estado !== 'ok' ? { titulo: sinLeer, sub: gastos.estado === 'error' ? undefined : t('gastos.g_sin_dato_detalle'), icono: gastos.estado === 'error' ? 'alert' : 'wallet' }
            : delMes.length > 0 ? { titulo: tb('gas.sin_resultados'), icono: 'search' }
              : { titulo: t('gastos.vacio_titulo'), sub: tb('gas.vacio_sub'), icono: 'wallet' }}
          filas={filas.slice(0, FILAS_MOSTRADAS).map((g) => ({
            clave: g.id,
            celdas: [
              fechaMx(g.fecha, idioma),
              <span key="p" className="bo-dos"><b><ConLogo nombre={g.proveedor ?? t('gastos.sin_proveedor')} /></b><span className="muted sm">{g.concepto ?? '—'}</span></span>,
              g.cuentaContable ?? <span key="c" className="sd">{sd}</span>,
              <b key="m">{mxn(g.totalCent / 100)}</b>,
              <Insignia key="i" tono={TONO_COMPROBANTE[g.comprobante]}>{rotuloComprobante(g.comprobante, t)}</Insignia>,
              g.conciliado ? <Insignia key="k" tono="ok">{t('gastos.conciliado')}</Insignia> : <Insignia key="k" tono="gris">{tb('con.por_conciliar')}</Insignia>,
              <BotonEnlace key="v" href={conParams(BASE, sp, { ver: g.id })} tam="sm" variante={g.conciliado ? 'g' : 's'}>{g.conciliado ? tb('fac.detalle') : t('gastos.conciliar')}</BotonEnlace>,
            ],
          }))}
        />
        {filas.length > FILAS_MOSTRADAS ? <p className="muted sm bo-pie">{t('gastos.mostrando', { n: FILAS_MOSTRADAS, total: filas.length })}</p> : null}
      </Tarjeta>
      {sinRfcPropio ? <p className="muted sm mt" role="note">{t('gastos.sin_rfc_tabla')}</p> : null}

      {sel ? (
        <CajonUrl titulo={sel.proveedor ?? t('gastos.sin_proveedor')} hrefCerrar={conParams(BASE, sp, { ver: null })}>
          <dl className="kv mb">
            <dt>{t('gastos.f_concepto')}</dt><dd>{sel.concepto ?? '—'}</dd>
            <dt>{t('gastos.f_fecha')}</dt><dd>{fechaMx(sel.fecha, idioma)}</dd>
            <dt>{t('gastos.col_monto')}</dt><dd>{mxn(sel.totalCent / 100)}</dd>
            {sel.moneda === 'USD' ? <><dt>USD</dt><dd>{t('gastos.usd_detalle', { monto: usd(sel.montoOriginalCent / 100), tc: sel.tipoCambio ?? '—' })}</dd></> : null}
            <dt>{tb('gas.cuenta')}</dt><dd>{sel.cuentaContable ?? sd}</dd>
            <dt>{t('gastos.col_comprobante')}</dt><dd>{rotuloComprobante(sel.comprobante, t)}</dd>
            <dt>{tb('gas.fiscal')}</dt><dd>{t('gastos.deducible_en_forma', { estado: rotuloDeducible(sel.deducibleEnForma, t) })}</dd>
            <dt>{tb('gas.pago')}</dt><dd>{sel.conciliado ? sel.referenciaBanco ?? '—' : tb('con.por_conciliar')}</dd>
          </dl>
          {sel.conciliado ? null : (
            <>
              <h3 className="bo-h2">{t('gastos.conciliar')}</h3>
              <FormaConciliar accion={accionConciliarGasto} gastoId={sel.id} movimientos={opcionesMov} />
              <hr className="bo-corte" />
              <h3 className="bo-h2">{t('gastos.anular')}</h3>
              <FormaAnular accion={accionAnularGasto} gastoId={sel.id} />
            </>
          )}
        </CajonUrl>
      ) : null}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: `${t('pul9.h_gastos')} · ${t('bo.nombre')}` };
}
