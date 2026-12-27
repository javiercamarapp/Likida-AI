import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { randomUUID } from 'node:crypto';
import { requireSuperadmin } from '@/lib/auth/guard';
import { hoyMx, mxn, mxnEntero, numero, porcentaje } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { EncabezadoPagina, FilaKpi, Insignia, Kpi, Pila, Rejilla, SinDato, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Cascada } from '@/app/ui-proto/visual/graficas-visual';
import { Icono } from '@/app/ui-proto/iconos';
import { BotonCapa } from '../../bo/capas-bo';
import { CifraBo } from '../../bo/cifra-bo';
import { CampoFecha, CampoSelect, CampoTexto, FormaConAviso } from '../../bo/formas-compat';
import { GraficaMes, Plegado, SelectorMeses } from '../../bo/por-mes';
import { leerVentana, recortarSerie } from '@/lib/admin/series_mes';
import { Descarga, PestanasBo, uno, type ParamsPagina, type TBo } from '../../bo/piezas-bo';
import '../../bo/bo.css';
import { armarCalendario, ordenarCalendario, resumenCalendario, type FilaCalendario } from '@/lib/backoffice/calendario';
import { leerCumplimientos, leerObligaciones, leerPaqueteDelMes } from '@/lib/backoffice/contabilidad';
import { primerDiaDelMes, type EstadoObligacion } from '@/lib/backoffice/fiscal';
import { etiquetaMes, ultimosMeses } from '@/lib/backoffice/periodo';
import { SelectorMes } from '../selector-mes';
import { aPesos, delPeriodo, estadoDeResultados, LINEAS_FORMA, type AsientoLibro, type ComprobacionLibro } from '@/lib/backoffice/libro';
import type { Cuenta } from '@/lib/backoffice/cuentas';
import { OBLIGACIONES_DEL_PAQUETE, type Advertencia, type MotivoIvaSinDato, type MotivoNoListo, type MotivoPendienteDiot, type PaqueteArmado } from '@/lib/backoffice/paquete-contable';
import type { Lectura } from '@/lib/backoffice/lectura';
import { Tesoreria } from './tesoreria';
import { leerONull } from '@/lib/observability/leer_o_null';
import { listarCuentas, listarMovimientos, movimientosUsados } from '@/lib/backoffice/tesoreria';
import { accionGenerarPaquete, accionMarcarPresentada, accionRegistrarAsientoManual, accionReversarAsiento } from './acciones';

export const dynamic = 'force-dynamic';

/**
 * Back-office › Contabilidad: el calendario fiscal y el libro de partida doble propios de Likida.
 *
 * Reglas de honestidad de la pantalla:
 *  · `no_disponible` (la tabla aún no se aplicó) NO es cero: se pinta «No disponible. No es cero.»; un libro sin asientos es otro estado.
 *  · Sin RFC propio (SAPI sin constituir) el paquete queda bloqueado y las obligaciones «aún no aplican» y no llevan fecha. No se rellena nada.
 *  · Las fechas fiscales son NOMINALES (no se ajustan por día inhábil) y todo el catálogo está pendiente de contador.
 *  · El sistema nunca presenta ante el SAT: «presentada» la marca una persona con el acuse; el cruce contra el cierre no ajusta nada.
 */

type T = TrDe<'admin_backoffice'>;
type Tr = Awaited<ReturnType<typeof getT<'admin_backoffice'>>>;
type Tp = Tr['tp'];

const BASE = '/admin/back-office/contabilidad';
const MES = /^\d{4}-(0[1-9]|1[0-2])$/;
const POLIZAS_MOSTRADAS = 12;
const MESES_EN_GRAFICA = 12;

const TONO_ESTADO: Record<EstadoObligacion, TonoInsignia> = {
  aun_no_aplica: 'gris', sin_fecha: 'gris', pendiente: 'alerta', paquete_listo: 'acc', presentada: 'ok', no_aplica: 'gris',
};

const rotuloEstado = (e: EstadoObligacion, t: T): string => ({
  aun_no_aplica: t('calendario.estado_aun_no_aplica'),
  sin_fecha: t('calendario.estado_sin_fecha'),
  pendiente: t('calendario.estado_pendiente'),
  paquete_listo: t('calendario.estado_paquete_listo'),
  presentada: t('calendario.estado_presentada'),
  no_aplica: t('calendario.estado_no_aplica'),
})[e];

function rotuloVigencia(f: FilaCalendario, tp: Tp, t: T): { tono: TonoInsignia; texto: string } | null {
  if (!f.vigencia || f.dias === null) return null;
  const n = Math.abs(f.dias);
  if (f.vigencia.estado === 'vencido') return { tono: 'critico', texto: tp('calendario.vig_vencida', n) };
  if (f.vigencia.estado === 'por_vencer') return { tono: 'alerta', texto: f.dias === 0 ? t('calendario.vig_hoy') : tp('calendario.vig_por_vencer', n) };
  if (f.vigencia.estado === 'vigente') return { tono: 'ok', texto: tp('calendario.vig_vigente', n) };
  return null;
}

const nombreComprobacion = (c: ComprobacionLibro['codigo'], t: T): { nombre: string; a: string; b: string } => ({
  C3: { nombre: t('contab.c3_nombre'), a: t('contab.c3_a'), b: t('contab.c3_b') },
  C4: { nombre: t('contab.c4_nombre'), a: t('contab.c4_a'), b: t('contab.c4_b') },
  C10: { nombre: t('contab.c10_nombre'), a: t('contab.c10_a'), b: t('contab.c10_b') },
  C21: { nombre: t('contab.c21_nombre'), a: t('contab.c21_a'), b: t('contab.c21_b') },
  CU1: { nombre: t('contab.cu1_nombre'), a: t('contab.cu1_a'), b: t('contab.cu1_b') },
})[c];

const textoPendienteDiot = (m: MotivoPendienteDiot, t: T): string => ({
  sin_comprobante: t('fiscal.diot_p_sin_comprobante'),
  invoice_extranjero: t('fiscal.diot_p_invoice_extranjero'),
  sin_cfdi_uuid: t('fiscal.diot_p_sin_cfdi_uuid'),
  sin_rfc_proveedor: t('fiscal.diot_p_sin_rfc_proveedor'),
  rfc_invalido: t('fiscal.diot_p_rfc_invalido'),
  sin_desglose: t('fiscal.diot_p_sin_desglose'),
})[m];

const textoIvaSinDato = (m: MotivoIvaSinDato, t: T): string => ({
  sin_trasladado: t('fiscal.iva_sin_dato_sin_trasladado'),
  gasto_sin_iva: t('fiscal.iva_sin_dato_gasto_sin_iva'),
  sin_gastos_leidos: t('fiscal.iva_sin_dato_sin_gastos_leidos'),
})[m];

const textoAdvertencia = (a: Advertencia, t: T): string => ({
  cruce_no_cuadra: t('contab.adv_cruce_no_cuadra'),
  cruce_sin_cierre: t('contab.adv_cruce_sin_cierre'),
  diot_con_pendientes: t('contab.adv_diot_con_pendientes'),
  diot_sin_gastos: t('contab.adv_diot_sin_gastos'),
  iva_a_pagar_sin_dato: t('contab.adv_iva_a_pagar_sin_dato'),
  movimientos_sin_cfdi: t('contab.adv_movimientos_sin_cfdi'),
})[a];

const textoNoListo = (m: MotivoNoListo, t: T): string => (m === 'comprobacion_bloqueante' ? t('contab.nolisto_comprobacion') : t('contab.nolisto_vacio'));

/** Las vías de C10 y C21 son conteos, no pesos. */
const esConteo = (c: ComprobacionLibro['codigo']): boolean => c === 'C10' || c === 'C21';
const viaTexto = (cent: number | null, c: ComprobacionLibro['codigo']): string => (cent === null ? '—' : esConteo(c) ? numero(cent) : mxn(aPesos(cent)));

const pesos = (cent: number | null): string => (cent === null ? '—' : mxn(aPesos(cent)));

/** La lectura que no está `ok`, dicha por su causa: ausente (tabla sin aplicar) o fallo de la base. */
function sinLectura(l: Lectura<unknown>, t: T): { estado: 'vacio' | 'error'; mensaje: string } {
  return l.estado === 'error' ? { estado: 'error', mensaje: t('contab.no_se_pudo_leer') } : { estado: 'vacio', mensaje: t('bo.no_disponible') };
}

/** El hueco de una sección sin lectura: nunca un cero. */
function Hueco({ de, t }: { de: Lectura<unknown>; t: T }) {
  const { estado, mensaje } = sinLectura(de, t);
  return <Vacio titulo={mensaje} icono={estado === 'error' ? 'alert' : 'book'} />;
}

/** El encabezado y las pestañas de Contabilidad, iguales en las tres vistas de esta ruta. */
function Cabecera({ sub, activa, acciones, t, tb }: { sub: string; activa: string; acciones?: ReactNode; t: TrDe<'admin_backoffice'>; tb: TBo }) {
  return (
    <>
      <EncabezadoPagina titulo={t('pul9.h_contabilidad')} sub={sub} acciones={acciones} />
      <PestanasBo grupo="contabilidad" activa={activa} t={tb} />
    </>
  );
}

export default async function ContabilidadPage({ searchParams }: { searchParams?: Promise<ParamsPagina> }) {
  const { t, tp, idioma } = await getT('admin_backoffice');
  const { t: tb } = await getT('admin_bo');
  const { t: tv } = await getT('vis_admin');
  // La puerta de la PÁGINA, no solo la del layout: lo que se lee aquí es contabilidad de la empresa, con service role.
  await requireSuperadmin();
  const hoy = hoyMx();
  const sp = (await searchParams) ?? {};
  const tab = uno(sp.tab);
  const pedido = uno(sp.periodo);
  const periodo = MES.test(pedido) ? `${pedido}-01` : primerDiaDelMes(hoy);

  if (tab === 'conciliacion') {
    const [cuentasTes, movs, usados] = await Promise.all([listarCuentas(), listarMovimientos(), leerONull('bo.tesoreria.usados', movimientosUsados)]);
    return (
      <>
        <Cabecera sub={tb('con.sub')} activa={`${BASE}?tab=conciliacion`} t={t} tb={tb} />
        <Tesoreria cuentas={cuentasTes} movs={movs} usados={usados} ver={uno(sp.ver_mov)} hoy={hoy} claveIdem={randomUUID()} t={t} tb={tb} />
      </>
    );
  }

  const etiquetaPeriodo = etiquetaMes(periodo, idioma);
  const [datos, obligaciones, cumplimientos] = await Promise.all([leerPaqueteDelMes(periodo), leerObligaciones(), leerCumplimientos()]);
  const { candado, libro, cuentas, comprobaciones, delMes, paquete } = datos;
  const cuentasOk: Cuenta[] | null = cuentas.estado === 'ok' ? cuentas.dato : null;

  // Calendario: necesita el catálogo Y los cumplimientos; si falta uno, la sección dice cuál.
  const lecturaCalendario: Lectura<unknown> = obligaciones.estado !== 'ok' ? obligaciones : cumplimientos;
  const filas = obligaciones.estado === 'ok' && cumplimientos.estado === 'ok'
    ? ordenarCalendario(armarCalendario({
      obligaciones: obligaciones.dato, cumplimientos: cumplimientos.dato, candado, constituidaEl: datos.entidad.estado === 'ok' ? datos.entidad.dato?.constituidaEl ?? null : null, hoy,
    }))
    : null;

  if (tab === 'calendario') {
    return (
      <>
        <Cabecera sub={t('calendario.rotulo')} activa={`${BASE}?tab=calendario`} t={t} tb={tb} />
        {candado.bloqueado ? <AvisoCandado motivo={candado.motivo} t={t} /> : null}
        <Calendario filas={filas} lectura={lecturaCalendario} bloqueado={candado.bloqueado} hoy={hoy} t={t} tp={tp} />
      </>
    );
  }

  const resumen = filas ? resumenCalendario(filas) : null;
  const armado: PaqueteArmado | null = paquete && paquete.bloqueado === false ? paquete : null;
  // El estado de resultados sale del libro, con o sin RFC: el candado frena el paquete fiscal, no la contabilidad.
  const resultados = delMes && cuentasOk ? estadoDeResultados(delMes, cuentasOk) : null;
  const conMovimientos = resultados?.hayMovimientos ? resultados : null;
  const subResultado = conMovimientos ? etiquetaPeriodo : resultados ? t('contab.sin_movimientos') : sinLectura(libro.estado !== 'ok' ? libro : cuentas, t).mensaje;
  // La serie sale del MISMO libro ya leído; recortado no se dibuja a medias, y empieza en el primer mes con asientos.
  const meses = libro.estado === 'ok' && !libro.dato.truncado && cuentasOk
    ? ultimosMeses(periodo, MESES_EN_GRAFICA).map((m) => ({ periodo: m, r: estadoDeResultados(delPeriodo(libro.dato.asientos, m), cuentasOk) }))
    : null;
  const ventana = leerVentana(sp.meses);
  const serie = meses && recortarSerie(meses, ventana, (x) => x.r.hayMovimientos);
  const nPolizas = libro.estado === 'ok' && delMes ? delMes.length : null;
  const sd = tb('comun.sin_dato');
  const cent = (v: number | undefined) => (v === undefined ? null : aPesos(v));

  return (
    <>
      <Cabecera
        activa={BASE} t={t} tb={tb} sub={nPolizas === null ? t('contab.apoyo') : tb('con.sub_mes', { periodo: etiquetaPeriodo, n: numero(nPolizas) })}
        acciones={(
          <>
            <SelectorMes t={t} base={BASE} param="periodo" periodo={periodo} />
            {armado ? <Descarga archivo={`polizas-${periodo.slice(0, 7)}.csv`} contenido={armado.polizasCsv}>{t('contab.descargar_polizas')}</Descarga> : null}
          </>
        )}
      />
      {candado.bloqueado ? <AvisoCandado motivo={candado.motivo} t={t} /> : null}
      {libro.estado === 'error' || cuentas.estado === 'error' ? (
        <div className="card soft mb" role="alert"><div className="card-b"><Insignia tono="critico">{t('contab.no_se_pudo_leer')}</Insignia> <span className="muted">{t('contab.recarga')}</span></div></div>
      ) : libro.estado === 'ok' && libro.dato.truncado ? (
        <div className="card soft mb" role="status"><div className="card-b"><Insignia tono="alerta">{t('contab.libro_truncado')}</Insignia> <span className="muted">{t('contab.libro_truncado_texto')}</span></div></div>
      ) : null}

      <FilaKpi>
        <Kpi icono="coins" tono="dark" etiqueta={tb('con.ingresos')} valor={<CifraBo valor={cent(conMovimientos?.ingresosCent)} formato="money" sinDato={sd} />} sub={subResultado} />
        <Kpi icono="receipt" etiqueta={tb('con.gastos')} valor={<CifraBo valor={cent(conMovimientos ? conMovimientos.costosCent + conMovimientos.gastosCent : undefined)} formato="money" sinDato={sd} />} sub={conMovimientos ? tb('con.gastos_sub') : subResultado} />
        <Kpi icono="chartbar" etiqueta={tb('con.utilidad')} valor={<CifraBo valor={cent(conMovimientos?.resultadoCent)} formato="money" sinDato={sd} />} sub={conMovimientos ? t('contab.cifra_resultado_nota') : subResultado} />
        <Kpi icono="cal"
          etiqueta={tb('con.por_vencer')} valor={<CifraBo valor={candado.bloqueado || !resumen ? null : resumen.porVencer} sinDato={sd} />} href={`${BASE}?tab=calendario`}
          sub={candado.bloqueado ? t('calendario.aun_no_aplica') : resumen ? tb('con.vencidas', { n: numero(resumen.vencidas) }) : sinLectura(lecturaCalendario, t).mensaje}
        />
      </FilaKpi>

      <SelectorMeses base={BASE} sp={sp} activo={ventana} t={tb} />
      <Reparto conGrafica={(serie?.length ?? 0) >= 2}>
        <Pila>
          {/* Del ingreso a la utilidad, con el mismo estado de resultados de las cifras de arriba. */}
          {conMovimientos ? (
            <Tarjeta titulo={tv('conta.cascada', { mes: etiquetaPeriodo })}>
              <Cascada
                aria={tv('conta.cascada', { mes: etiquetaPeriodo })} formato={(v) => mxnEntero(v)}
                inicio={{ etiqueta: tb('con.ingresos'), valor: aPesos(conMovimientos.ingresosCent) }}
                pasos={[{ etiqueta: tv('conta.costos'), valor: 0 - aPesos(conMovimientos.costosCent) }, { etiqueta: tv('conta.gastos'), valor: 0 - aPesos(conMovimientos.gastosCent) }]}
                fin={{ etiqueta: tb('con.utilidad'), valor: aPesos(conMovimientos.resultadoCent) }}
              />
            </Tarjeta>
          ) : null}
          <GraficaMes
            titulo={tb('con.grafica')} formato={mxnEntero} idioma={idioma} t={tb} leyenda={{ barra: tb('con.ley_ingresos'), linea: tb('con.ley_gastos') }}
            puntos={libro.estado === 'no_disponible' || cuentas.estado === 'no_disponible' ? [] : serie && serie.map((x) => ({ periodo: x.periodo, barra: aPesos(x.r.ingresosCent), linea: aPesos(x.r.costosCent + x.r.gastosCent) }))}
          />
          {serie && serie.length > 0 ? (
            <Tarjeta titulo={tb('con.por_mes')} variante="flush">
              <Tabla
                etiqueta={tb('con.por_mes')}
                columnas={[{ titulo: tb('mes.mes') }, { titulo: tb('con.col_ingresos'), num: true }, { titulo: tb('con.col_gastos'), num: true }, { titulo: tb('con.col_utilidad'), num: true }, { titulo: tb('con.col_margen'), num: true }]}
                filas={[...serie].reverse().map(({ periodo: m, r }) => ({
                  clave: m,
                  celdas: [
                    <b key="m">{etiquetaMes(m, idioma)}</b>, mxnEntero(aPesos(r.ingresosCent)), mxnEntero(aPesos(r.costosCent + r.gastosCent)), <b key="u">{mxnEntero(aPesos(r.resultadoCent))}</b>,
                    r.ingresosCent > 0 ? porcentaje((r.resultadoCent / r.ingresosCent) * 100, 0) : <SinDato key="g" texto={sd} />,
                  ],
                }))}
              />
            </Tarjeta>
          ) : null}
        </Pila>
        <Tarjeta titulo={t('contab.paquete')}>
          {candado.bloqueado ? <PaqueteBloqueado t={t} /> : armado ? <PaqueteMes t={t} paquete={armado} periodo={periodo} /> : <Hueco de={libro.estado !== 'ok' ? libro : cuentas} t={t} />}
        </Tarjeta>
      </Reparto>

      <Tarjeta
        titulo={t('contab.polizas')} variante="flush" clase="mt"
        accion={(
          <span className="row">
            {libro.estado === 'ok' ? <BotonCapa texto={tb('con.reversar')} titulo={t('contab.reversar')} tam="sm"><Reversar t={t} asientos={libro.dato.asientos} clave={`reversa-${randomUUID()}`} /></BotonCapa> : null}
            {cuentasOk ? <BotonCapa texto={t('contab.asiento_manual')} titulo={t('contab.asiento_manual')} tam="sm" variante="p" icono="plus" ancho={640}><AsientoManual t={t} cuentas={cuentasOk} hoy={hoy} clave={`asiento-${randomUUID()}`} /></BotonCapa> : null}
          </span>
        )}
      >
        {delMes && libro.estado === 'ok' ? <Polizas t={t} asientos={delMes} todos={libro.dato.asientos} /> : <Hueco de={libro} t={t} />}
      </Tarjeta>

      <Plegado titulo={t('contab.comprobaciones')} resumen={<ResumenComprobaciones lista={comprobaciones} sd={sd} tb={tb} />}>
        {comprobaciones ? (
          <>
            {comprobaciones.map((c) => {
              const n = nombreComprobacion(c.codigo, t);
              return (
                <div key={c.codigo} className="bo-punto">
                  <span>
                    <Insignia tono={c.ok === null ? 'gris' : c.ok ? 'ok' : 'critico'}>{c.ok === null ? t('contab.no_evaluable') : c.ok ? t('contab.en_verde') : t('contab.en_rojo')}</Insignia>{' '}
                    <b>{n.nombre}</b> <span className="muted sm">{c.bloqueante ? t('contab.bloqueante') : t('contab.informativa')}</span>
                  </span>
                  <span className="muted sm">{`${n.a}: ${viaTexto(c.viaA.cent, c.codigo)} · ${n.b}: ${viaTexto(c.viaB.cent, c.codigo)}`}</span>
                </div>
              );
            })}
            <p className="muted sm mt">{t('contab.comprobaciones_nota')}</p>
          </>
        ) : <Hueco de={libro.estado !== 'ok' ? libro : cuentas} t={t} />}
      </Plegado>
    </>
  );
}

/** Cuántas comprobaciones cuadran, sin contar como buena la que no se pudo evaluar. */
function ResumenComprobaciones({ lista, sd, tb }: { lista: readonly ComprobacionLibro[] | null; sd: string; tb: TBo }) {
  if (!lista) return <Insignia tono="gris">{sd}</Insignia>;
  const mal = lista.filter((c) => c.ok === false).length;
  const sin = lista.filter((c) => c.ok === null).length;
  return (
    <>
      {mal > 0 ? <Insignia tono="critico">{tb('con.comp_mal', { n: mal })}</Insignia> : null}
      {lista.length > mal + sin ? <Insignia tono="ok">{tb('con.comp_bien', { n: lista.length - mal - sin, total: lista.length })}</Insignia> : null}
      {sin > 0 ? <Insignia tono="gris">{tb('con.comp_sin', { n: sin })}</Insignia> : null}
    </>
  );
}

/** Con gráfica, el paquete va a su lado; sin ella (una sola línea) los dos van apilados a todo el ancho, para no dejar un hueco. */
function Reparto({ conGrafica, children }: { conGrafica: boolean; children: ReactNode }) {
  return conGrafica ? <Rejilla cols="g21">{children}</Rejilla> : <Pila>{children}</Pila>;
}

function AvisoCandado({ motivo, t }: { motivo: string; t: T }) {
  return (
    <div className="sk-aviso mb" role="status">
      <Icono nombre="alert" /><span>{motivo === 'sin_rfc' ? t('fiscal.candado_resumen') : t('fiscal.candado_resumen_ilegible')}</span>
    </div>
  );
}

function Calendario({ filas, lectura, bloqueado, hoy, t, tp }: { filas: FilaCalendario[] | null; lectura: Lectura<unknown>; bloqueado: boolean; hoy: string; t: T; tp: Tp }) {
  if (!filas) return <Tarjeta><Hueco de={lectura} t={t} /></Tarjeta>;
  const porMarcar = bloqueado ? [] : filas.filter((f) => f.periodo && (f.estado === 'pendiente' || f.estado === 'paquete_listo'));
  return (
    <Tarjeta
      titulo={t('calendario.titulo')} variante="flush"
      accion={porMarcar.length > 0 ? (
        <BotonCapa texto={t('calendario.marcar_boton')} titulo={t('calendario.marcar_titulo')} tam="sm" variante="p">
          <p className="muted mb">{t('calendario.marcar_nota')}</p>
          <FormaConAviso accion={accionMarcarPresentada} boton={t('calendario.marcar_boton')}>
            <CampoSelect etiqueta={t('calendario.campo_obligacion')} name="obligacion" obligatorio defaultValue="">
              <option value="">{t('contab.elige')}</option>
              {porMarcar.map((f) => <option key={`${f.clave}|${f.periodo}`} value={`${f.clave}|${f.periodo}`}>{`${f.nombre} · ${f.periodo?.slice(0, 7)}`}</option>)}
            </CampoSelect>
            <CampoTexto etiqueta={t('calendario.campo_acuse')} ayuda={t('calendario.campo_acuse_ayuda')} name="acuseRef" obligatorio maxLength={120} autoComplete="off" />
            <CampoFecha etiqueta={t('calendario.campo_fecha')} name="presentadaEn" defaultValue={hoy} max={hoy} obligatorio />
            <CampoTexto etiqueta={t('calendario.campo_nota')} name="nota" maxLength={200} autoComplete="off" />
          </FormaConAviso>
        </BotonCapa>
      ) : undefined}
    >
      <Tabla
        etiqueta={t('calendario.titulo')}
        columnas={[{ titulo: t('calendario.col_obligacion') }, { titulo: t('calendario.col_fecha') }, { titulo: t('calendario.col_estado') }, { titulo: t('calendario.col_vigencia') }, { titulo: t('calendario.col_acuse') }]}
        vacio={{ titulo: t('calendario.vacio'), sub: t('calendario.vacio_texto'), icono: 'cal' }}
        filas={filas.map((f) => {
          const v = rotuloVigencia(f, tp, t);
          return {
            clave: `${f.clave}|${f.periodo ?? ''}`,
            celdas: [
              <span key="o" className="bo-dos">
                <b>{f.nombre}</b>
                <span className="muted sm">{f.periodo ? t('calendario.cubre', { periodo: f.periodo.slice(0, 7) }) : ''}{f.estadoCatalogo === 'pendiente_de_contador' ? `${f.periodo ? ' · ' : ''}${t('calendario.pendiente_contador')}` : ''}</span>
              </span>,
              f.fechaLimite ? <span key="f" className="bo-dos">{f.fechaLimite}<span className="muted sm">{f.sujetaADiaInhabil ? t('calendario.fin_de_semana') : t('calendario.nominal')}</span></span> : '—',
              <Insignia key="e" tono={TONO_ESTADO[f.estado]}>{rotuloEstado(f.estado, t)}</Insignia>,
              v ? <Insignia key="v" tono={v.tono}>{v.texto}</Insignia> : '—',
              f.cumplimiento?.estado === 'presentada' ? (
                <span key="a" className="bo-dos">{f.cumplimiento.acuseRef}<span className="muted sm">{t('calendario.presentada_por', { quien: f.cumplimiento.presentadaPor ?? '—', fecha: f.cumplimiento.presentadaEn ?? '—' })}</span></span>
              ) : '—',
            ],
          };
        })}
      />
    </Tarjeta>
  );
}

function AsientoManual({ t, cuentas, hoy, clave }: { t: T; cuentas: readonly Cuenta[]; hoy: string; clave: string }) {
  return (
    <>
      <p className="muted mb">{t('contab.asiento_manual_nota')}</p>
      <FormaConAviso accion={accionRegistrarAsientoManual} boton={t('contab.registrar_asiento')}>
        <input type="hidden" name="claveIdem" value={clave} />
        <div className="bo-campos">
          <CampoFecha etiqueta={t('contab.campo_fecha')} name="fecha" defaultValue={hoy} max={hoy} obligatorio />
          <CampoTexto etiqueta={t('contab.campo_descripcion')} name="descripcion" obligatorio maxLength={200} autoComplete="off" />
          <CampoTexto etiqueta={t('contab.campo_motivo')} ayuda={t('contab.campo_motivo_ayuda')} name="motivo" obligatorio maxLength={200} autoComplete="off" />
          <CampoSelect etiqueta={t('contab.campo_soporte')} name="soporte" defaultValue="ninguno">
            <option value="ninguno">{t('contab.soporte_ninguno')}</option>
            <option value="cfdi">{t('contab.soporte_cfdi')}</option>
            <option value="invoice_extranjero">{t('contab.soporte_extranjero')}</option>
          </CampoSelect>
          <CampoTexto etiqueta={t('contab.campo_soporte_ref')} name="soporteRef" maxLength={80} autoComplete="off" />
        </div>
        <fieldset className="bo-lineas">
          <legend>{t('contab.lineas')}</legend>
          {Array.from({ length: LINEAS_FORMA }, (_, i) => i + 1).map((n) => (
            <div key={n} className="bo-lineas__fila">
              <CampoSelect etiqueta={t('contab.linea_cuenta', { n })} etiquetaOculta name={`cuenta_${n}`} defaultValue="">
                <option value="">{t('contab.linea_cuenta', { n })}</option>
                {cuentas.filter((c) => c.activa).map((c) => <option key={c.codigo} value={c.codigo}>{`${c.codigo} · ${c.nombre}`}</option>)}
              </CampoSelect>
              <CampoTexto etiqueta={t('contab.linea_debe', { n })} etiquetaOculta name={`debe_${n}`} placeholder={t('contab.debe')} inputMode="decimal" autoComplete="off" />
              <CampoTexto etiqueta={t('contab.linea_haber', { n })} etiquetaOculta name={`haber_${n}`} placeholder={t('contab.haber')} inputMode="decimal" autoComplete="off" />
            </div>
          ))}
        </fieldset>
      </FormaConAviso>
      <p className="muted sm mt">{t('contab.plan_propuesto')}</p>
    </>
  );
}

function PaqueteBloqueado({ t }: { t: T }) {
  return (
    <>
      <p className="muted sm mt">
        <Insignia tono="alerta">{t('contab.paquete_bloqueado')}</Insignia>
      </p>
      <p className="muted sm mt">{t('fiscal.paquete_bloqueado_texto')}</p>
      <ul className="bo-lista bo-lista--fila">
        <li><Insignia tono="gris">{t('fiscal.no_evaluable_sin_rfc')}</Insignia><b>{t('fiscal.diot')}</b></li>
        <li><Insignia tono="gris">{t('fiscal.no_evaluable_sin_rfc')}</Insignia><b>{t('fiscal.cfdi_gastos')}</b></li>
        <li><Insignia tono="gris">{t('fiscal.no_evaluable_sin_rfc')}</Insignia><b>{t('fiscal.deducible_en_forma')}</b></li>
      </ul>
    </>
  );
}

function PaqueteMes({ t, paquete, periodo }: { t: T; paquete: PaqueteArmado; periodo: string }) {
  const ym = periodo.slice(0, 7);
  const { cruce, diot, iva } = paquete;
  const pendientesPorMotivo = new Map<MotivoPendienteDiot, number>();
  for (const p of diot?.pendientes ?? []) pendientesPorMotivo.set(p.motivo, (pendientesPorMotivo.get(p.motivo) ?? 0) + 1);
  return (
    <>
      <p className="row">
        <Descarga archivo={`balanza-${ym}.csv`} contenido={paquete.balanzaCsv} tam="sm">{t('contab.descargar_balanza')}</Descarga>
        <Descarga archivo={`polizas-${ym}.csv`} contenido={paquete.polizasCsv} tam="sm">{t('contab.descargar_polizas')}</Descarga>
      </p>
      <p className="muted sm mt">{t('contab.paquete_csv_nota')}</p>
      {paquete.movimientosSinCfdi > 0 ? <p className="muted sm mt"><Insignia tono="alerta">{t('contab.sin_cfdi')}</Insignia> {t('contab.sin_cfdi_n', { n: paquete.movimientosSinCfdi })}</p> : null}

      <ul className="bo-lista">
        <li>
          <b>{t('contab.cruce')}</b>
          <Insignia tono={cruce.cuadra === null ? 'gris' : cruce.cuadra ? 'ok' : 'critico'}>{cruce.cuadra === null ? t('contab.cruce_sin_cierre') : cruce.cuadra ? t('contab.cruce_cuadra') : t('contab.cruce_no_cuadra')}</Insignia>
          {cruce.filas.map((f) => (
            <span key={f.concepto} className="muted sm">
              {`${f.concepto === 'ingresos' ? t('contab.g_ingresos') : t('contab.cruce_costos_gastos')}: ${t('contab.cruce_libro')} ${pesos(f.libroCent)} · ${t('contab.cruce_cierre')} ${pesos(f.cierreCent)} · ${t('contab.cruce_diferencia')} ${pesos(f.diferenciaCent)}`}
            </span>
          ))}
          <span className="muted sm">{t('contab.cruce_no_ajusta')}</span>
        </li>
        <li>
          <b>{t('fiscal.diot')}</b>
          {diot ? (
            <>
              <span>{t('fiscal.diot_resumen', { renglones: diot.renglones.length, pendientes: diot.pendientes.length })}</span>
              {[...pendientesPorMotivo.entries()].map(([motivo, n]) => <span key={motivo} className="muted sm">{`${textoPendienteDiot(motivo, t)}: ${n}`}</span>)}
            </>
          ) : <Insignia tono="gris">{t('bo.no_disponible')}</Insignia>}
        </li>
        <li>
          <b>{t('fiscal.iva')}</b>
          <span className="muted sm">{`${t('fiscal.iva_trasladado')}: ${pesos(iva.trasladadoCent)} · ${t('fiscal.iva_acreditable')}: ${pesos(iva.acreditableCent)}`}</span>
          <span>{`${t('fiscal.iva_a_pagar')}: ${pesos(iva.aPagarCent)}`}</span>
          {iva.motivoSinDato ? <span className="muted sm">{textoIvaSinDato(iva.motivoSinDato, t)}</span> : null}
        </li>
      </ul>

      {paquete.advertencias.length > 0 ? (
        <ul className="bo-lista">
          {paquete.advertencias.map((a) => <li key={a}><Insignia tono="alerta">{t('contab.advertencia')}</Insignia>{textoAdvertencia(a, t)}</li>)}
        </ul>
      ) : null}

      {paquete.listo ? (
        <FormaConAviso accion={accionGenerarPaquete} boton={t('contab.marcar_paquete')}>
          <input type="hidden" name="periodo" value={periodo} />
        </FormaConAviso>
      ) : (
        <p className="muted sm mt"><Insignia tono="alerta">{t('contab.paquete_no_listo')}</Insignia> {paquete.motivosNoListo.map((m) => textoNoListo(m, t)).join(', ')}</p>
      )}
      <p className="muted sm mt">{t('contab.paquete_cubre', { obligaciones: OBLIGACIONES_DEL_PAQUETE.length })}</p>
    </>
  );
}

function Polizas({ t, asientos, todos }: { t: T; asientos: readonly AsientoLibro[]; todos: readonly AsientoLibro[] }) {
  const reversados = new Set(todos.filter((a) => a.reversaDe !== null).map((a) => a.reversaDe as string));
  const foliosPorId = new Map(todos.map((a) => [a.id, a.folio]));
  const recientes = [...asientos].sort((a, b) => b.seq - a.seq).slice(0, POLIZAS_MOSTRADAS);
  return (
    <Tabla
      etiqueta={t('contab.polizas')}
      columnas={[{ titulo: t('contab.col_folio') }, { titulo: t('contab.col_descripcion') }, { titulo: t('contab.col_total'), num: true }, { titulo: t('contab.col_hash') }]}
      vacio={{ titulo: t('contab.sin_polizas'), sub: t('contab.sin_polizas_texto'), icono: 'book' }}
      filas={recientes.map((a) => ({
        clave: a.id,
        celdas: [
          <span key="f" className="bo-dos"><b>{a.folio}</b><span className="muted sm">{a.fechaNeg}</span></span>,
          <span key="d" className="bo-dos">
            {a.descripcion}
            <span>
              {a.reversaDe ? <Insignia tono="gris">{t('contab.reversa_de', { folio: foliosPorId.get(a.reversaDe) ?? '—' })}</Insignia> : null}{' '}
              {reversados.has(a.id) ? <Insignia tono="gris">{t('contab.reversado')}</Insignia> : null}{' '}
              {a.soporte === 'ninguno' ? <Insignia tono="alerta">{t('contab.sin_cfdi')}</Insignia> : null}
            </span>
          </span>,
          <b key="t">{mxn(aPesos(a.lineas.reduce((s, l) => s + l.debeCent, 0)))}</b>,
          <span key="h" className="muted sm" title={a.hash}>{a.hash.slice(0, 8)}</span>,
        ],
      }))}
    />
  );
}

function Reversar({ t, asientos, clave }: { t: T; asientos: readonly AsientoLibro[]; clave: string }) {
  const reversados = new Set(asientos.filter((a) => a.reversaDe !== null).map((a) => a.reversaDe as string));
  const candidatos = asientos.filter((a) => a.esManual && a.reversaDe === null && !reversados.has(a.id)).sort((a, b) => b.seq - a.seq).slice(0, 50);
  if (candidatos.length === 0) return <p className="muted sm mt">{t('contab.reversar_ninguno')}</p>;
  return (
    <>
      <p className="muted sm mt">{t('contab.reversar_nota')}</p>
      <FormaConAviso accion={accionReversarAsiento} boton={t('contab.reversar_boton')}>
        <input type="hidden" name="claveIdem" value={clave} />
        <CampoSelect etiqueta={t('contab.reversar_asiento')} name="asientoId" obligatorio defaultValue="">
          <option value="">{t('contab.elige')}</option>
          {candidatos.map((a) => <option key={a.id} value={a.id}>{`${a.folio} · ${a.fechaNeg} · ${a.descripcion.slice(0, 60)}`}</option>)}
        </CampoSelect>
        <CampoTexto etiqueta={t('contab.campo_motivo')} ayuda={t('contab.reversar_motivo_ayuda')} name="motivo" obligatorio maxLength={200} autoComplete="off" />
      </FormaConAviso>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_backoffice');
  return { title: `${t('pul9.h_contabilidad')} · ${t('bo.nombre')}` };
}
