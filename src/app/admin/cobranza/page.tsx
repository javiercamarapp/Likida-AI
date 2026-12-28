import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { fechaHoraMx, hoyMx, mxn, mxnEntero, numero } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { getPorCobrarTodas } from '@/lib/saas/transferencia';
import { getPiezasDunningPlataforma, getUltimaCorridaDunningPlataforma, type CorridaDunning, type PiezaDunning } from '@/lib/likida/repo';
import { armarEstadoDunning, type SelloToque } from '@/lib/likida/cobranza_estado';
import { toquesDeHoy, tituloToque } from '@/lib/likida/agentes/exito';
import type { FacturaPorCobrar } from '@/lib/saas/transferencia';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Franja, type ParteFranja } from '@/app/ui-proto/visual/graficas-visual';
import { CajonUrl } from '../bo/capas-bo';
import { CifraBo } from '../bo/cifra-bo';
import { estadoDeFactura, insigniaDeFactura } from '../bo/factura-estado';
import { PestanasBo } from '../bo/piezas-bo';
import '../bo/bo.css';
import { getT } from '@/lib/i18n/servidor';
import type { TrDe } from '@/lib/i18n/tr_tipos';

export const dynamic = 'force-dynamic';

/**
 * Facturación › Cobranza. Likida cobrando a SUS clientes (no confundir con `gasto`: los comprobantes de gasto de un viaje son recibos
 * del conductor, un concepto totalmente distinto).
 *
 * El agente `cobranza_saas` (`agentes/exito.ts`) corre la cadencia de cinco toques −3/0/+3/+7/+15 contra `factura_saas`. Esta pantalla
 * muestra el estado REAL: qué facturas están por cobrar, qué toque le toca a cada una, y si su propuesta está pendiente, aprobada,
 * rechazada o enviada.
 *
 * LO QUE EL DUNNING NO HACE, y la página lo dice: produce PROPUESTAS a la bandeja de aprobación, no envíos — no hay canal de correo al
 * cliente aprobado, así que nada sale solo (MX-003: cablear el envío es mandar correo a clientes, un efecto externo que se decide aparte;
 * mientras tanto el texto no promete un «editar y mandar» que no existe). Y `null` es «no se pudo leer», `[]` es «no hay nada»: cada
 * lectura falla por separado y se avisa, para no decir «nada por cobrar» con la base caída.
 */
const TONO_SELLO: Record<SelloToque, TonoInsignia> = { sin_propuesta: 'critico', superado: 'gris', pendiente: 'alerta', aprobada: 'alerta', rechazada: 'gris', enviada: 'ok' };
const textoSello = (k: SelloToque, t: TrDe<'admin_dinero'>): string => ({
  sin_propuesta: t('neg5.co_sello_sin_propuesta'),
  superado: t('neg5.co_sello_superado'),
  pendiente: t('neg5.co_sello_pendiente'),
  aprobada: t('neg5.co_sello_aprobada'),
  rechazada: t('neg5.co_sello_rechazada'),
  enviada: t('neg5.co_sello_enviada'),
})[k];

/** Filas de la lista; las cifras de arriba cubren todas las facturas, no solo estas. */
const FILAS_MOSTRADAS = 50;

const hito = (h: number) => `D${h >= 0 ? '+' : ''}${h}`;

async function leer<T>(nombre: string, f: () => Promise<T>): Promise<{ dato: T | null; error: boolean }> {
  try { return { dato: await f(), error: false }; }
  catch (e) { logger.error(`admin.cobranza.${nombre}`, { err: e instanceof Error ? e.message : String(e) }); return { dato: null, error: true }; }
}


export default async function CobranzaPage({ searchParams }: { searchParams?: Promise<{ ver?: string }> }) {
  const { t } = await getT('admin_dinero');
  const { t: tb } = await getT('admin_bo');
  // La puerta de la PÁGINA, no solo la del layout: en Next un layout no se vuelve a ejecutar si la petición RSC declara que el cliente
  // ya lo tiene, así que lo único que protege estos datos de TODAS las flotas (service role) es esta llamada.
  await requireSuperadmin();
  const hoy = hoyMx();
  const ver = ((await searchParams) ?? {}).ver ?? '';
  // Los totales se calculan sobre TODAS las pendientes/fallidas (conteo exacto de la base), no sobre las filas que se pintan; la lista
  // se acota a FILAS_MOSTRADAS y lo dice.
  const [facturas, corrida] = await Promise.all([
    leer<{ facturas: FacturaPorCobrar[]; total: number }>('por_cobrar', getPorCobrarTodas),
    leer<CorridaDunning | null>('corrida', getUltimaCorridaDunningPlataforma),
  ]);
  // Las piezas se piden por los títulos de los toques de esas facturas: nunca «las N más nuevas», que dejaba a las facturas viejas con
  // un falso «sin propuesta».
  const piezas = facturas.dato
    ? await leer<PiezaDunning[]>('piezas', () => getPiezasDunningPlataforma(toquesDeHoy(facturas.dato!.facturas, hoy).map(tituloToque)))
    : { dato: null as PiezaDunning[] | null, error: false };
  const estado = facturas.dato ? armarEstadoDunning(facturas.dato.facturas, piezas.dato ?? [], hoy) : null;
  const filasVistas = estado ? estado.facturas.slice(0, FILAS_MOSTRADAS) : [];
  const totalBase = facturas.dato?.total ?? 0;
  const truncada = !!facturas.dato && totalBase > facturas.dato.facturas.length;
  const hayError = facturas.error || piezas.error || corrida.error;

  const posicion = ver ? filasVistas.findIndex((f) => f.factura.id === ver) : -1;
  const sel = posicion >= 0 ? filasVistas[posicion] : null;

  const sd = tb('comun.sin_dato');
  const noLeido = tb('comun.no_se_pudo_leer');
  const textoToque = (k: SelloToque) => (piezas.error ? t('cobranza.estado_de_la_propuesta') : textoSello(k, t));

  // Antigüedad: monto por tramo de días desde el corte, sobre las facturas leídas (nunca un tramo sin facturas inventado: 0 es 0 pesos reales).
  const tramos: ParteFranja[] = estado ? [
    { etiqueta: t('cobranza.ant_por_vencer'), tono: 'claro' as const, cumple: (d: number) => d <= 0 },
    { etiqueta: t('cobranza.ant_0_7'), tono: 'medio' as const, cumple: (d: number) => d > 0 && d <= 7 },
    { etiqueta: t('cobranza.ant_8_30'), tono: 'alerta' as const, cumple: (d: number) => d > 7 && d <= 30 },
    { etiqueta: t('cobranza.ant_31'), tono: 'critico' as const, cumple: (d: number) => d > 30 },
  ].map((b) => ({ etiqueta: b.etiqueta, tono: b.tono, valor: estado.facturas.filter((f) => b.cumple(f.dias)).reduce((s, f) => s + f.factura.monto, 0) })) : [];

  // La frase de hoy: lo que se debe y cuánto ya venció. Sin lectura completa, la frase general (el aviso dice qué no cargó).
  const apoyo = !estado || truncada ? t('cobranza.seguimiento_de_lo_que')
    : totalBase === 0 ? t('din4f.co_frase_cero')
      : t('din4f.co_frase', { monto: mxn(estado.montoPorCobrar), vencido: mxn(estado.montoVencido) });

  return (
    <>
      <EncabezadoPagina titulo={t('cobranza.cobranza')} sub={apoyo} />
      <PestanasBo grupo="facturas" activa="/admin/cobranza" t={tb} />

      {hayError ? (
        <div role="alert"><Tarjeta variante="soft" clase="mb">
          <Insignia tono="critico">{t('cobranza.no_se_pudo_leer')}</Insignia>{' '}
          <span className="muted">
            {facturas.error && t('cobranza.las_facturas_por_cobrar')}
            {piezas.error && t('cobranza.las_propuestas_de_recordatorio')}
            {corrida.error && t('cobranza.la_ultima_corrida_del')}
            {t('cobranza.recarga_la_pagina_si')}
          </span>
        </Tarjeta></div>
      ) : null}

      <FilaKpi>
        <Kpi icono="wallet" tono="dark" etiqueta={t('cobranza.por_cobrar')} valor={<CifraBo valor={estado && !truncada ? estado.montoPorCobrar : null} formato="money" sinDato={sd} />}
          sub={!estado ? noLeido : truncada ? t('cobranza.incompleto_hay_mas_facturas') : tb(totalBase === 1 ? 'fac.n_uno' : 'fac.n_otros', { n: numero(totalBase) })} />
        <Kpi icono="alert" etiqueta={t('cobranza.vencidas')} valor={<CifraBo valor={estado && !truncada ? estado.montoVencido : null} formato="money" sinDato={sd} />}
          sub={!estado ? noLeido : tb(estado.vencidas === 1 ? 'fac.n_uno' : 'fac.n_otros', { n: numero(estado.vencidas) })} />
        <Kpi icono="bell" etiqueta={t('cobranza.toques_sin_propuesta')} valor={<CifraBo valor={estado && !piezas.error ? estado.toquesSinPropuesta : null} sinDato={sd} />}
          sub={!estado || piezas.error ? noLeido : estado.toquesSinPropuesta > 0 ? t('cobranza.el_agente_no_ha') : undefined} />
        <Kpi icono="send" etiqueta={tb('cob.propuestas')} valor={<CifraBo valor={estado && !piezas.error ? estado.propuestasPendientes : null} sinDato={sd} />}
          sub={!estado || piezas.error ? noLeido : tb('cob.enviadas', { n: numero(estado.propuestasEnviadas) })} href="/admin/aprobaciones" />
      </FilaKpi>

      <Rejilla cols="g2" clase="mt">
        <Tarjeta titulo={t('cobranza.ultima_corrida_del_agente')}>
          {corrida.error ? <p role="alert">{t('cobranza.no_se_pudo_leer_2')}</p> : corrida.dato === null ? (
            <p><Insignia tono="alerta">{t('cobranza.nunca_ha_corrido')}</Insignia> <span className="muted">{t('cobranza.no_hay_una_sola')}</span></p>
          ) : (
            <>
              <p>
                <Insignia tono={corrida.dato.estado === 'ok' ? 'ok' : 'critico'}>{corrida.dato.estado === 'ok' ? t('cobranza.ultima_corrida_ok') : t('cobranza.ultima_corrida_con_fallo')}</Insignia>{' '}
                {fechaHoraMx(corrida.dato.fin)}
              </p>
              {corrida.dato.error ? <p className="muted mt" role="alert">{corrida.dato.error}</p> : null}
            </>
          )}
        </Tarjeta>
        {/* Sin facturas por cobrar no hay antigüedad que dibujar: la frase y las cifras ya lo dicen (nunca una gráfica vacía). */}
        {estado && !truncada && estado.facturas.length > 0 ? (
          <Tarjeta titulo={t('cobranza.antiguedad_titulo')}><Franja partes={tramos} formato={(v) => mxnEntero(v)} aria={t('cobranza.antiguedad_titulo')} /></Tarjeta>
        ) : null}
      </Rejilla>

      {estado ? (
        <Tarjeta titulo={t('cobranza.facturas_por_cobrar_y')} variante="flush" clase="mt">
          <Tabla
            etiqueta={t('cobranza.facturas_por_cobrar_y')}
            columnas={[{ titulo: t('cobranza.flota'), movil: 'a' }, { titulo: t('cobranza.total'), num: true, movil: 'b' }, { titulo: t('cobranza.corte') }, { titulo: t('cobranza.toques') }, { titulo: <span className="sr">{tb('fac.acciones')}</span>, num: true }]}
            vacio={{ titulo: t('neg5.co_cero_mensualidades'), sub: t('cobranza.no_hay_ninguna_factura'), icono: 'checkc' }}
            filas={filasVistas.map((f) => {
              const ultimo = f.toques[f.toques.length - 1];
              return {
                clave: f.factura.id,
                celdas: [
                  <b key="f">{f.factura.tenantNombre}</b>, <b key="m">{mxnEntero(f.factura.monto)}</b>,
                  <Insignia key="c" tono={f.vencida ? 'critico' : 'gris'}>{f.dias >= 0 ? t('cobranza.dias_desde_el_corte', { dias: f.dias }) : t('cobranza.faltan_dias', { dias: -f.dias })}</Insignia>,
                  ultimo ? <Insignia key="t" tono={piezas.error ? 'gris' : TONO_SELLO[ultimo.sello]}>{hito(ultimo.hito)} · {textoToque(ultimo.sello)}</Insignia> : t('neg5.co_aun_no_toque', { hito: hito(f.proximoHito ?? -3) }),
                  <BotonEnlace key="v" href={`/admin/cobranza?ver=${encodeURIComponent(f.factura.id)}`} variante="g" tam="sm">{tb('fac.detalle')}</BotonEnlace>,
                ],
              };
            })}
          />
        </Tarjeta>
      ) : null}
      {estado && (estado.facturas.length > filasVistas.length || truncada) ? (
        <p className="muted sm mt" role="note">
          {truncada ? t('neg5.co_mostrando_trunc', { n: filasVistas.length, total: totalBase, leidas: estado.facturas.length }) : t('neg5.co_mostrando_todas', { n: filasVistas.length, total: totalBase })}
        </p>
      ) : null}
      <p className="muted sm mt">{t('din4f.co_nota')}</p>

      {sel ? (
        <CajonUrl titulo={sel.factura.tenantNombre} hrefCerrar="/admin/cobranza" pie={<BotonEnlace variante="p" href={`/admin/facturas?ver=${encodeURIComponent(sel.factura.id)}`}>{tb('cob.ir_factura')}</BotonEnlace>}>
          <dl className="kv mb">
            <dt>{t('cobranza.total')}</dt><dd>{mxn(sel.factura.monto)}</dd>
            <dt>{tb('comun.estado')}</dt><dd>{insigniaDeFactura(estadoDeFactura(sel.factura, hoy), tb)}</dd>
            <dt>{t('facturas.periodo')}</dt><dd>{t('neg5.rango_a', { ini: sel.factura.periodoInicio, fin: sel.factura.periodoFin })}</dd>
            <dt>{t('cobranza.corte')}</dt><dd>{sel.dias >= 0 ? t('cobranza.dias_desde_el_corte', { dias: sel.dias }) : t('cobranza.faltan_dias', { dias: -sel.dias })}</dd>
          </dl>
          <h3 className="bo-h2">{t('cobranza.toques')}</h3>
          {sel.toques.map((q) => <p key={q.hito}><Insignia tono={piezas.error ? 'gris' : TONO_SELLO[q.sello]}>{hito(q.hito)} · {textoToque(q.sello)}</Insignia></p>)}
          {sel.proximoHito !== null ? <p className="muted sm">{t('neg5.co_siguiente', { hito: hito(sel.proximoHito) })}</p> : null}
        </CajonUrl>
      ) : null}
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_dinero');
  return { title: t('cobranza.cobranza') };
}
