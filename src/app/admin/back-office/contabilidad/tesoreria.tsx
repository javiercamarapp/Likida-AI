import type { TrDe } from '@/lib/i18n/tr_tipos';
import type { Lectura } from '@/lib/backoffice/lectura';
import { movimientosConciliables, saldosPorCuenta, type CuentaTesoreria, type MovTesoreria } from '@/lib/backoffice/tesoreria';
import { mxn, numero } from '@/lib/formato';
import { BotonEnlace, Chips, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { BotonCapa } from '../../bo/capas-bo';
import { CifraBo } from '../../bo/cifra-bo';
import type { TBo } from '../../bo/piezas-bo';
import { accionCrearCuentaTesoreria, accionRegistrarMovimiento, accionReversarMovimiento } from '../gastos/acciones';
import { FormaCuenta, FormaMovimiento, FormaReversa } from '../gastos/forma-gasto';

type T = TrDe<'admin_backoffice'>;
const MOSTRADOS = 60;
const BASE = '/admin/back-office/contabilidad?tab=conciliacion';

const rotuloConcepto = (c: MovTesoreria['concepto'], t: T): string => ({
  saldo_inicial: t('tesor.con_saldo_inicial'), ingreso: t('tesor.con_ingreso'), egreso: t('tesor.con_egreso'), ajuste: t('tesor.con_ajuste'),
  traspaso: t('tesor.con_traspaso'), reversa: t('tesor.con_reversa'),
})[c];
const rotuloTipo = (c: CuentaTesoreria['tipo'], t: T): string => ({ banco: t('tesor.tipo_banco'), stripe: t('tesor.tipo_stripe'), caja: t('tesor.tipo_caja') })[c];

/**
 * Conciliación bancaria: los movimientos capturados y cuáles ya están ligados a un gasto o a un pago de comisión. `usados === null` = no se
 * supo cuáles están ligados: ningún movimiento se afirma «sin conciliar». La liga se hace desde el gasto (es él quien guarda el movimiento).
 */
export function Tesoreria({ cuentas, movs, usados, ver, hoy, claveIdem, t, tb }: {
  cuentas: Lectura<CuentaTesoreria[]>; movs: Lectura<MovTesoreria[]>; usados: ReadonlySet<string> | null; ver: string; hoy: string; claveIdem: string; t: T; tb: TBo;
}) {
  const sd = tb('comun.sin_dato');
  if (cuentas.estado !== 'ok' || movs.estado !== 'ok') {
    const error = cuentas.estado === 'error' || movs.estado === 'error';
    return <Tarjeta><Vacio titulo={error ? tb('comun.no_se_pudo_leer') : t('bo.no_disponible')} sub={error ? undefined : tb('con.sin_banco')} icono={error ? 'alert' : 'wallet'} /></Tarjeta>;
  }
  const abiertos = usados ? new Set([...movimientosConciliables(movs.dato, usados, 'egreso'), ...movimientosConciliables(movs.dato, usados, 'ingreso')].map((m) => m.id)) : null;
  const lista = ver === 'sin' && abiertos ? movs.dato.filter((m) => abiertos.has(m.id)) : ver === 'si' && usados ? movs.dato.filter((m) => usados.has(m.id)) : movs.dato;
  const saldos = saldosPorCuenta(cuentas.dato, movs.dato);
  const activas = cuentas.dato.filter((c) => c.activa).map((c) => ({ id: c.id, nombre: c.nombre }));
  const conciliados = usados ? movs.dato.filter((m) => usados.has(m.id)).length : null;
  return (
    <>
      <FilaKpi columnas={3}>
        <Kpi icono="swap" tono="dark" etiqueta={tb('con.movimientos')} valor={<CifraBo valor={movs.dato.length} sinDato={sd} />} sub={tb('con.movimientos_sub')} />
        <Kpi icono="checkc" etiqueta={tb('con.conciliados')} valor={<CifraBo valor={conciliados} sinDato={sd} />} sub={conciliados === null ? tb('comun.no_se_pudo_leer') : tb('con.conciliados_sub')} />
        <Kpi icono="clock" etiqueta={tb('con.sin_conciliar')} valor={<CifraBo valor={abiertos ? abiertos.size : null} sinDato={sd} />} sub={abiertos ? tb('con.sin_conciliar_sub') : tb('comun.no_se_pudo_leer')} />
      </FilaKpi>
      <Rejilla cols="g21" clase="mt">
        <Tarjeta
          titulo={t('tesor.movs_titulo')} variante="flush"
          accion={activas.length > 0 ? <BotonCapa texto={t('tesor.alta_mov')} titulo={t('tesor.alta_mov')} tam="sm" variante="p" icono="plus"><FormaMovimiento accion={accionRegistrarMovimiento} cuentas={activas} claveIdem={claveIdem} hoy={hoy} /></BotonCapa> : undefined}
        >
          <div className="bo-pie">
            <Chips etiqueta={tb('comun.filtros')} items={[
              { href: BASE, nombre: tb('comun.todos'), n: movs.dato.length, activo: ver !== 'sin' && ver !== 'si' },
              { href: `${BASE}&ver_mov=si`, nombre: tb('con.conciliados'), n: conciliados, activo: ver === 'si' },
              { href: `${BASE}&ver_mov=sin`, nombre: tb('con.sin_conciliar'), n: abiertos?.size, activo: ver === 'sin' },
            ]} />
          </div>
          <Tabla
            etiqueta={t('tesor.movs_titulo')}
            columnas={[{ titulo: t('gastos.f_fecha') }, { titulo: t('tesor.col_cuenta') }, { titulo: t('tesor.f_concepto') }, { titulo: t('gastos.col_monto'), num: true }, { titulo: tb('comun.estado') }, { titulo: <span className="sr">{tb('fac.acciones')}</span>, num: true }]}
            vacio={{ titulo: tb('con.sin_movimientos'), sub: tb('con.sin_movimientos_sub'), icono: 'wallet' }}
            filas={lista.slice(0, MOSTRADOS).map((m) => ({
              clave: m.id,
              celdas: [
                m.fecha, m.cuentaNombre ?? '—', rotuloConcepto(m.concepto, t), <b key="m">{mxn(m.montoCent / 100)}</b>,
                usados?.has(m.id) ? <Insignia key="e" tono="ok">{tb('con.conciliado')}</Insignia> : abiertos?.has(m.id) ? <Insignia key="e" tono="alerta">{tb('con.por_conciliar')}</Insignia> : '—',
                <span key="a" className="row bo-acciones">
                  {abiertos?.has(m.id) && m.montoCent < 0 ? <BotonEnlace href={`/admin/back-office/gastos?mes=${m.fecha.slice(0, 7)}`} tam="sm">{t('gastos.conciliar')}</BotonEnlace> : null}
                  {m.concepto === 'reversa' || movs.dato.some((x) => x.reversaDe === m.id) ? null
                    : <BotonCapa texto={t('tesor.reversar')} titulo={t('tesor.reversar')} tam="sm" variante="g"><FormaReversa accion={accionReversarMovimiento} movimientoId={m.id} /></BotonCapa>}
                </span>,
              ],
            }))}
          />
          {lista.length > MOSTRADOS ? <p className="muted sm bo-pie">{t('gastos.mostrando', { n: numero(MOSTRADOS), total: numero(lista.length) })}</p> : null}
        </Tarjeta>
        <Tarjeta titulo={t('tesor.titulo')} accion={<BotonCapa texto={t('tesor.alta_cuenta')} titulo={t('tesor.alta_cuenta')} tam="sm"><FormaCuenta accion={accionCrearCuentaTesoreria} /></BotonCapa>}>
          {saldos.length === 0 ? <Vacio titulo={t('tesor.vacio_titulo')} sub={t('tesor.vacio_texto')} icono="wallet" /> : (
            <dl className="kv">
              {saldos.map((s) => [
                <dt key={`${s.cuenta.id}n`}>{s.cuenta.nombre} · {rotuloTipo(s.cuenta.tipo, t)}</dt>,
                <dd key={`${s.cuenta.id}v`}>{s.movimientos === 0 ? t('tesor.sin_movimientos') : mxn(s.saldoCent / 100)}</dd>,
              ])}
            </dl>
          )}
          <p className="muted sm mt">{t('tesor.nota')}</p>
        </Tarjeta>
      </Rejilla>
    </>
  );
}
