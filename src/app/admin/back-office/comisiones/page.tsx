import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { hoyMx, mxn } from '@/lib/formato';
import { leerONull } from '@/lib/observability/leer_o_null';
import { getT } from '@/lib/i18n/servidor';
import { EncabezadoPagina, FilaKpi, Insignia, Kpi, SinDato, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import {
  leerClientesCerrados, leerMovimientosComision, leerPagosVendedor, leerReglasVigentes, leerVendedoresBasico, resumenPorVendedor, type FilaVendedor,
} from '@/lib/backoffice/comisiones';
import { listarMovimientos, movimientosConciliables, movimientosUsados } from '@/lib/backoffice/tesoreria';
import { esPeriodoValido, periodoMesActualMx, sumarMeses } from '@/lib/backoffice/utiles-c';
import { etiquetaMes } from '@/lib/backoffice/periodo';
import { accionAutorizarPago, accionDevengarPeriodo, accionMarcarPagado, accionRegistrarCfdi } from './acciones';
import { FormaAutorizar, FormaCfdi, FormaDevengar, FormaPagado, SelectMes } from './formas';
import './comisiones.css';

export const dynamic = 'force-dynamic';

const TONO_PAGO: Record<'borrador' | 'autorizado' | 'pagado', TonoInsignia> = { borrador: 'gris', autorizado: 'alerta', pagado: 'ok' };
/** Cuántos meses hacia atrás ofrece el selector; un enlace a uno más viejo se respeta y se agrega a la lista. */
const MESES_ATRAS = 24;

function periodoDeParametro(mes: string | undefined, actual: string): string {
  const cand = mes && /^\d{4}-\d{2}$/.test(mes) ? `${mes}-01` : mes;
  return esPeriodoValido(cand) && cand <= actual ? cand : actual;
}

/** COMISIONES: cuánto se le debe a cada vendedor este mes. La regla que se enseña es la que calcula el código; aquí no hay cuota ni bono. */
export default async function ComisionesPage({ searchParams }: { searchParams?: Promise<{ mes?: string }> }) {
  await requireSuperadmin();
  const { t, idioma } = await getT('admin_backoffice');
  const hoy = hoyMx();
  const actual = periodoMesActualMx(hoy);
  const periodo = periodoDeParametro(((await searchParams) ?? {}).mes, actual);
  const mes = etiquetaMes(periodo, idioma);

  const [vendedores, movs, pagos, clientes, reglas, movsTes, usados] = await Promise.all([
    leerVendedoresBasico(),
    leerMovimientosComision(),
    leerPagosVendedor(),
    leerClientesCerrados(),
    leerReglasVigentes(),
    listarMovimientos(),
    leerONull('admin.comisiones.movimientos_usados', movimientosUsados),
  ]);

  const completo = vendedores.estado === 'ok' && movs.estado === 'ok' && pagos.estado === 'ok';
  const hayError = [vendedores, movs, pagos].some((l) => l.estado === 'error');
  const sinTablas = [vendedores, movs, pagos].some((l) => l.estado === 'no_disponible');
  const filas: FilaVendedor[] = completo ? resumenPorVendedor(vendedores.dato.map((v) => ({ id: v.id, nombre: v.nombre })), movs.dato, pagos.dato, periodo) : [];
  const emailDe = new Map(vendedores.estado === 'ok' ? vendedores.dato.map((v) => [v.id, v.email]) : []);
  const suma = (f: (x: FilaVendedor) => number) => filas.reduce((s, x) => s + f(x), 0);
  const dinero = (cent: number) => mxn(cent / 100);
  // Sin saber cuáles ya respaldan otro pago no se ofrece ninguno: enlazar uno usado dos veces cuadraría de mentira.
  const opcionesMov = movsTes.estado === 'ok' && usados !== null
    ? movimientosConciliables(movsTes.dato, usados, 'egreso').slice(0, 30).map((m) => ({ id: m.id, etiqueta: `${m.fecha} · ${m.cuentaNombre ?? '—'} · ${dinero(-m.montoCent)}` }))
    : [];

  const ajustes = suma((f) => f.clawbackCent);
  const arrastre = suma((f) => f.saldo.arrastreCent);
  const pagadoMes = filas.filter((f) => f.pago?.estado === 'pagado').reduce((s, f) => s + f.pago!.montoCent, 0);
  const sinCobros = completo && clientes.estado === 'ok' && clientes.dato.length === 0;
  const kpi = (cent: number) => (completo ? dinero(cent) : <SinDato texto={t('com21.sin_dato')} />);
  const meses = Array.from({ length: MESES_ATRAS }, (_, i) => sumarMeses(actual, -i));
  if (!meses.includes(periodo)) meses.push(periodo);

  const regla = t('com21.regla', {
    primer: `${reglas.primerMesBp / 100} %`, recurrente: `${reglas.recurrenteBp / 100} %`,
    vigencia: reglas.vigenciaMeses === null ? t('comis.vigencia_no_definida') : t('comis.vigencia_n', { n: reglas.vigenciaMeses }),
  });

  /** Lo que sigue para esa fila: sin CFDI de honorarios no se autoriza, y sin autorizar no se paga. */
  const accionDe = (f: FilaVendedor) => {
    if (f.pago === null || (f.pago.estado === 'borrador' && !f.pago.cfdiUuid)) {
      return f.saldo.porPagarCent > 0 ? <FormaCfdi accion={accionRegistrarCfdi} vendedorId={f.vendedorId} periodo={periodo} hoy={hoy} /> : null;
    }
    if (f.pago.estado === 'borrador') return <FormaAutorizar accion={accionAutorizarPago} pagoId={f.pago.id} montoTexto={dinero(f.pago.montoCent)} />;
    if (f.pago.estado === 'autorizado') return <FormaPagado accion={accionMarcarPagado} pagoId={f.pago.id} hoy={hoy} movimientos={opcionesMov} />;
    return <span className="muted sm">{f.pago.pagadoEn ?? '—'} · {f.pago.referenciaBanco ?? '—'}</span>;
  };

  return (
    <>
      <EncabezadoPagina
        titulo={t('pul9.h_comisiones')}
        sub={t('com21.sub')}
        acciones={<FormaDevengar accion={accionDevengarPeriodo} periodo={periodo} etiquetaMes={mes} deshabilitadoPor={sinTablas ? t('comis.sin_tabla_detalle') : null} />}
      />
      <FilaKpi columnas={3}>
        <Kpi icono="percent" tono="dark" etiqueta={t('comis.c_devengado')} valor={kpi(suma((f) => f.devengadoCent))} sub={completo ? (ajustes < 0 ? t('com21.con_ajustes', { monto: dinero(ajustes) }) : t(filas.length === 1 ? 'com21.n_vendedores_uno' : 'com21.n_vendedores', { n: filas.length })) : t('bo.no_disponible')} />
        <Kpi icono="wallet" etiqueta={t('com21.por_pagar')} valor={kpi(suma((f) => f.saldo.autorizadoCent))}
          sub={completo ? [t('com21.por_pagar_sub', { monto: dinero(suma((f) => f.saldo.porPagarCent)) }), arrastre > 0 ? t('comis.c_arrastre', { monto: dinero(arrastre) }) : null].filter(Boolean).join(' ') : t('bo.no_disponible')} />
        <Kpi icono="checkc" etiqueta={t('com21.pagado')} valor={kpi(pagadoMes)} sub={completo ? t('com21.pagado_sub', { mes }) : t('bo.no_disponible')} />
      </FilaKpi>
      <div className="toolbar mt"><SelectMes periodo={periodo} meses={meses.map((m) => ({ valor: m, etiqueta: etiquetaMes(m, idioma) }))} /></div>
      <Tarjeta variante="flush" etiqueta={t('comis.tabla_titulo', { mes })}>
        {!completo ? (
          <div role={hayError ? 'alert' : undefined}><Vacio titulo={t('bo.no_disponible')} sub={hayError ? t('comis.aviso_error') : t('comis.sin_tabla_detalle')} icono="alert" /></div>
        ) : (
          <Tabla
            etiqueta={t('comis.tabla_titulo', { mes })} vacio={{ titulo: t('comis.vacio_titulo'), sub: t('comis.vacio_texto'), icono: 'percent' }}
            columnas={[{ titulo: t('com21.col_folio') }, { titulo: t('comis.col_vendedor') }, { titulo: t('comis.col_base'), num: true }, { titulo: t('com21.col_total'), num: true }, { titulo: t('com21.col_estado') }, { titulo: <span className="com-oculto"><span className="sr">{t('com21.col_accion')}</span></span> }]}
            filas={filas.map((f) => ({
              clave: f.vendedorId,
              celdas: [
                f.pago ? <b key="f" title={f.pago.id}>{f.pago.id.slice(0, 8)}</b> : <SinDato key="f" texto={t('com21.sin_dato')} />,
                <span key="v" className="com-quien"><b>{f.nombre}</b><span className="muted sm">{emailDe.get(f.vendedorId) ?? ''}</span></span>,
                dinero(f.cobradoBaseCent),
                <span key="t" className="com-monto">
                  <b>{dinero(f.devengadoCent + f.clawbackCent)}</b>
                  {f.clawbackCent < 0 ? <span className="muted sm">{t('com21.con_ajustes', { monto: dinero(f.clawbackCent) })}</span> : null}
                </span>,
                f.pago ? <Insignia key="e" tono={TONO_PAGO[f.pago.estado]}>{t(`vend_pago.est_${f.pago.estado}`)} · {dinero(f.pago.montoCent)}</Insignia>
                  : f.saldo.arrastrar ? <Insignia key="e" tono="alerta">{t('comis.se_arrastra')}</Insignia>
                    : f.saldo.porPagarCent > 0 ? <Insignia key="e">{t('com21.falta_cfdi')} · {dinero(f.saldo.porPagarCent)}</Insignia> : <span key="e" className="muted sm">{t('comis.sin_saldo')}</span>,
                <span key="a">{accionDe(f)}</span>,
              ],
            }))}
          />
        )}
      </Tarjeta>
      <p className="muted sm com-nota">{regla} {sinCobros ? `${t('comis.aviso_sin_cobros')} ` : ''}{t('comis.aviso_manual')}</p>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: `${t('pul9.h_comisiones')} · ${t('bo.nombre')}` };
}
