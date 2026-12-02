import { cache } from 'react';
import Link from 'next/link';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { getAdquisicion } from '@/lib/admin/adquisicion';
import { listarCampanasConTotal, estadoIntegracionAds } from '@/lib/admin/campanas';
import { ControlCampanas } from './campanas';
import { accionPausarCampana, accionRefrescarGasto } from './acciones';
import { tenantDemo } from '@/lib/auth/tenant-demo';
import { ESTADOS_PROSPECTO, COMISION_PRIMER_MES, COMISION_RECURRENTE } from '@/lib/likida/vendedores';
import { embudoCanonico, getResumenProspectos } from '@/lib/admin/prospectos-mapa';
import { getEmbudoActivacion, getCohortesUso } from '@/lib/admin/instrumentacion';
import { numero, fechaCorta, porcentaje, usd } from '@/lib/formato';
import { ahoraMs } from '@/lib/saludo';
import { getT } from '@/lib/i18n/servidor';
import { AvisoCompacto, Aviso, Disclosure, StatusChip, Tarjeta, TablaBase } from '../../ui-v2/componentes';
import { BarList, Columnas, TiraCifras, type PropsCifra } from '../../ui-v2/graficas';
import { uniformes } from '../cifras-uniformes';
import { observadas } from '../sello-observado';
import './embudo.css';

import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trAdminDineroEs } from '@/lib/i18n/tr_admin';
import { NotaVacia } from '../nota-vacia';
import { leerONull } from '@/lib/observability/leer_o_null';
// ═══════════════════════════════════════════════════════════════════════════
// BLOQUES DE CRECIMIENTO (R9c): cada bloque es un componente de servidor async con su propia lectura, envuelto por `page.tsx` en su
// propio <Suspense> con un esqueleto compacto: un bloque lento ya no bloquea la página. Las lecturas son las MISMAS de antes (ninguna
// nueva); `cache()` las comparte entre bloques de una misma petición y cada una conserva su propio catch, o sea su propia leyenda honesta.
// ═══════════════════════════════════════════════════════════════════════════

const resumenNegocio = cache(() => leerONull('admin.crecimiento.sin_resumen_negocio', () => getResumenNegocio()));
// El embudo de ADQUISICIÓN sí es real desde la 0105: cae por su lado a null y se DICE (un embudo vacío por base caída afirmaría que no hay pipeline).
// w15/perf (punto 6): el total y el conteo por etapa salen del RESUMEN compartido con Ventas y con Adquisición (una sola lectura de la
// cartera viva), no de 15 conteos aparte con otra definición de «vivo»: 33,148 / 33,153 / 33,676 era lo que se leía antes.
const prospectosPorEstado = cache(() => leerONull('admin.crecimiento.sin_prospectos_por_estado', () => getResumenProspectos().then((r) => ({ total: r.total, porEstado: embudoCanonico(r) }))));
// Costo por lead + alertas de adquisición (panel-de-adquisicion §2/§5): cae por su lado a null y se DICE.
const adquisicionAdmin = cache(() => leerONull('admin.crecimiento.sin_adquisicion', () => getAdquisicion(ahoraMs())));
// El control de campañas (0123, §4) — leer y pausar; jamás crear ni subir.
const campanasAdmin = cache(() => leerONull('admin.crecimiento.sin_campanas', () => listarCampanasConTotal()));
// La mitad de PRODUCTO del funnel (0251): altas → activadas → de pago. null = no se pudo leer, y se dice.
const embudoActivacionAdmin = cache(() => leerONull('admin.crecimiento.sin_embudo_activacion', () => getEmbudoActivacion()));
// Retención por cohortes sobre producto_evento (0251). Mes sin medición = null, jamás un 0% inventado.
const cohortesAdmin = cache(() => leerONull('admin.crecimiento.sin_cohortes', () => getCohortesUso()));

export async function BloqueIntro() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf, tp } = await getT('admin_flotas');
  const r = await resumenNegocio();
  if (r === null) {
    return <Aviso tono="error" titulo={ta('crecimiento_bloques.no_se_pudo_leer')}>{ta('crecimiento_bloques.esto_no_significa_que')}</Aviso>;
  }
  // AUDITORÍA 10, ALTO — el título y el párrafo afirmaban una sola flota y "solo existe el tenant demo" como texto fijo: con la base en 0 tenants seguían afirmando que había una.
  const esSoloDemo = r.tenants === 1 && r.flotas[0]?.id === tenantDemo();
  const titulo = r.tenants === 0
    ? ta('crecimiento_bloques.sin_flotas_dadas_de')
    : tp('cf6.crec_titulo', r.tenants);
  const historial = r.tenants === 0
    ? ta('crecimiento_bloques.no_hay_ninguna_flota')
    : esSoloDemo ? ta('crecimiento_bloques.no_hay_historial_de') : ta('crecimiento_bloques.no_hay_historial_de_2');
  return (
    <AvisoCompacto
      tono="info"
      resumen={<><strong>{titulo}.</strong> {historial}{tf('cf6.crec_sin_instrumentacion')}</>}
      mas={ta('crecimiento_bloques.con_cualquier_tendencia_de', { tenants: r.tenants === 0 ? tf('cf6.crec_cero_flotas') : tf('cf6.crec_n_flotas', { n: r.tenants }) })}
    />
  );
}

export async function BloqueEmbudoAdquisicion() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const prospectos = await prospectosPorEstado();
  // El embudo de ADQUISICIÓN — real desde la 0105. Los prospectos del censo por estado del kanban. Es pipeline de PROSPECTOS, no de usuarios:
  // la conversión que se muestra es cerrados/total, y con cero cerrados se dice "sin cierres todavía" — jamás un 0% con cara de medición.
  if (prospectos === null) {
    return <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_adquisicion')} estado="error" mensaje={ta('crecimiento_bloques.no_se_pudo_leer_2')} reintentar />;
  }
  if (prospectos.total === 0) {
    return <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_adquisicion')} contenida><NotaVacia titulo={ta('crecimiento_bloques.sin_prospectos_en_el')}>{ta('crecimiento_bloques.aparecen_cuando_el_cerebro')}</NotaVacia></Tarjeta>;
  }
  const { porEstado } = prospectos;
  // (16) Barras proporcionales y de color SOLO para las etapas con prospectos; las que valen 0 se dicen en UNA línea en vez de diez
  // filas de «0» con 20 px de alto cada una sin señal visual.
  const etapas = ESTADOS_PROSPECTO.filter((e) => e.valor !== 'lost').map((e) => ({ clave: e.valor, etiqueta: e.rotulo, valor: porEstado[e.valor] }));
  const conGente = etapas.filter((e) => e.valor > 0);
  const vacias = etapas.filter((e) => e.valor === 0);
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_adquisicion_prospectos', { total: numero(prospectos.total) })}>
      {/* Barra de 6 px, radio 999 y pista tenue (Rovaq `barlist`), con la cifra exacta a la derecha. */}
      <BarList etiqueta={ta('crecimiento_bloques.prospectos_por_estado')} matiz={7} items={conGente.map((e) => ({ clave: e.clave, etiqueta: e.etiqueta, valor: e.valor, texto: numero(e.valor) }))} />
      {vacias.length > 0 && (
        <p className="adm-din-nota">{ta('crecimiento_bloques.sin_prospectos_todavia_en', { etapas: vacias.map((e) => e.etiqueta).join(', ') })}</p>
      )}
      <p className="adm-din-nota">
        {porEstado.won > 0 ? ta('crecimiento_bloques.conversion_a_cierre_de', { won: porEstado.won, total: numero(prospectos.total) }) : ta('crecimiento_bloques.sin_cierres_todavia_la')}
        {porEstado.lost > 0 && ` ${tf('cf6.crec_perdidos', { n: numero(porEstado.lost) })}`}
        {' '}{tf('cf6.crec_detalle_a')}<Link href="/admin/vendedores">{tf('cf6.crec_vendedores')}</Link>{tf('cf6.crec_detalle_b')}<Link href="/admin/aprobaciones">{tf('cf6.crec_aprobaciones')}</Link>{tf('cf6.crec_punto')}
      </p>
    </Tarjeta>
  );
}

/** Alertas de adquisición (panel-de-adquisicion §5): avisos, no tarjetas; si la lectura cae, lo dicen los dos bloques de abajo. */
export async function BloqueAlertasAdquisicion() {
  const adquisicion = await adquisicionAdmin();
  if (adquisicion === null || adquisicion.alertas.length === 0) return null;
  return <>{adquisicion.alertas.map((a) => <Aviso key={`${a.id}-${a.titulo}`} tono="warn" titulo={a.titulo}>{a.detalle}</Aviso>)}</>;
}

/** Costo por lead por fuente (panel-de-adquisicion §2): costo real solo donde es $0 POR DISEÑO; donde falta la integración de gasto se dice,
 *  jamás un $0 de encuadre. */
export async function BloqueCostoLead() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const adquisicion = await adquisicionAdmin();
  if (adquisicion === null) {
    return <Tarjeta titulo={ta('crecimiento_bloques.costo_por_lead_y')} estado="error" mensaje={ta('crecimiento_bloques.no_se_pudo_leer_3')} reintentar />;
  }
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.costo_por_lead_por')} estado={adquisicion.porFuente.length === 0 ? 'vacio' : 'ok'} mensaje={ta('crecimiento_bloques.sin_leads_capturados')} detalle={ta('crecimiento_bloques.aparece_en_cuanto_entra')} contenida>
      <TablaBase
        etiqueta={ta('crecimiento_bloques.costo_por_lead_por')} idFila={(f) => f.fuente} tarjetaMovil filas={adquisicion.porFuente}
        columnas={[
          { id: 'fuente', titulo: ta('crecimiento_bloques.fuente'), principal: true, celda: (f) => f.fuente },
          { id: 'leads', titulo: ta('crecimiento_bloques.leads'), alinear: 'der', celda: (f) => numero(f.leads) },
          { id: 'ultimo', titulo: ta('crecimiento_bloques.ultimo'), alinear: 'der', celda: (f) => (f.ultimoCapturado ? fechaCorta(f.ultimoCapturado) : '—') },
          {
            id: 'costo', titulo: ta('crecimiento_bloques.costo_por_lead'), alinear: 'der',
            celda: (f) => (
              <>
                {f.costo ? usd(f.costo.usd) : tf('cf6.crec_no_disponible')}
                <span className="adm-din-sub">{f.costoNota}</span>
              </>
            ),
          },
        ]}
      />
      {adquisicion.sinFuenteDeDatos.length > 0 ? (
        <p className="adm-din-nota">{tf('cf6.crec_alertas_sin_fuente', { lista: adquisicion.sinFuenteDeDatos.map((s) => `${s.alerta} (${s.falta})`).join(' · ') })}</p>
      ) : null}
    </Tarjeta>
  );
}

/** El control de campañas (0123, §4) — leer y pausar; jamás crear ni subir. */
export async function BloqueCampanas() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const [adquisicion, campanas] = await Promise.all([adquisicionAdmin(), campanasAdmin()]);
  const integracionAds = estadoIntegracionAds();
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.control_de_campanas')} estado={campanas === null ? 'error' : 'ok'} mensaje={ta('crecimiento_bloques.no_se_pudieron_leer')} reintentar>
      {campanas !== null ? (
        <>
          <ControlCampanas
            campanas={campanas.campanas}
            integracion={{ metaConfigurada: integracionAds.metaConfigurada }}
            leadsAds={(adquisicion?.porFuente ?? []).filter((f) => f.fuente === 'ads' || f.fuente === 'ads-meta' || f.fuente === 'ads-google').reduce((n, f) => n + f.leads, 0)}
            pausar={accionPausarCampana}
            refrescar={accionRefrescarGasto}
          />
          {campanas.total > campanas.campanas.length ? (
            <Aviso tono="warn">{tf('cf6.crec_se_muestran', { n: campanas.campanas.length, total: campanas.total })}</Aviso>
          ) : null}
        </>
      ) : null}
    </Tarjeta>
  );
}

export async function BloqueActivacion() {
  const { t: ta } = await getT('admin_dinero');
  const [embudoActivacion, { t }] = await Promise.all([embudoActivacionAdmin(), getT('graficas')]);
  // El embudo de ACTIVACIÓN — la mitad de producto (0251), contado en la base: altas → con al menos una liquidación → con suscripción de pago
  // activa. Con null se dice «no se pudo leer»; con ceros se dicen los ceros — son conteos reales, no encuadre.
  if (embudoActivacion === null) {
    return <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_activacion')} estado="error" mensaje={ta('crecimiento_bloques.no_se_pudo_leer_4')} reintentar />;
  }
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_activacion_de')} elevar entra="tarjeta">
      {/* Con los tres conteos en cero el embudo se pinta «vacío»; aquí el cero es un dato real y se dice como tal. */}
      {embudoActivacion.altas + embudoActivacion.activadas + embudoActivacion.dePago === 0 ? (
        <p className="adm-din-nota">{t('crecimiento.activacion.ceros')}</p>
      ) : (
        <BarList
          etiqueta={ta('crecimiento_bloques.flotas_por_etapa_de')} matiz={3}
          items={[
            { clave: 'altas', etiqueta: ta('crecimiento_bloques.flotas_dadas_de_alta'), valor: embudoActivacion.altas, texto: numero(embudoActivacion.altas) },
            ...[
              { clave: 'activadas', etiqueta: ta('crecimiento_bloques.activadas_con_al_menos'), valor: embudoActivacion.activadas, previo: embudoActivacion.altas },
              { clave: 'pago', etiqueta: ta('crecimiento_bloques.de_pago_suscripcion_activa'), valor: embudoActivacion.dePago, previo: embudoActivacion.activadas },
            ].map((x) => ({
              clave: x.clave, etiqueta: x.etiqueta, valor: x.valor,
              // La conversión contra la etapa anterior solo existe si esa etapa tiene base: sin base no se inventa una tasa.
              texto: x.previo > 0 ? `${numero(x.valor)} · ${porcentaje((x.valor / x.previo) * 100, 0)}` : numero(x.valor),
            })),
          ]}
        />
      )}
      <p className="adm-din-nota">
        
        {ta('crecimiento_bloques.contado_en_la_base')}
        {embudoActivacion.dePago === 0 && ta('crecimiento_bloques.el_cero_de_de')}
      </p>
    </Tarjeta>
  );
}

export async function BloqueCohortes() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const cohortes = await cohortesAdmin();
  // Retención por COHORTES — producto_evento (0251). La regla de honestidad vive en construirCohortes(): un mes anterior al primer evento
  // registrado es «no medido» (null), jamás un 0% — pintarle churn a los meses pre-medición sería inventar.
  if (cohortes === null) {
    return <Tarjeta titulo={ta('crecimiento_bloques.retencion_por_cohortes')} estado="error" mensaje={ta('crecimiento_bloques.no_se_pudieron_leer_2')} reintentar />;
  }
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.retencion_por_cohortes_uso')} estado={cohortes.filas.length === 0 ? 'vacio' : 'ok'} mensaje={ta('crecimiento_bloques.sin_flotas_dadas_de_2')} detalle={ta('crecimiento_bloques.no_hay_cohorte_que')}>
      <TablaBase
        etiqueta={ta('crecimiento_bloques.cohortes_por_mes_de')} idFila={(f) => f.cohorte} tarjetaMovil filas={cohortes.filas}
        columnas={[
          { id: 'cohorte', titulo: ta('crecimiento_bloques.cohorte_mes_de_alta'), principal: true, celda: (f) => f.cohorte },
          { id: 'flotas', titulo: ta('crecimiento_bloques.flotas'), alinear: 'der', celda: (f) => numero(f.flotas) },
          {
            id: 'meses', titulo: ta('crecimiento_bloques.flotas_con_uso_mes'),
            celda: (f) => (
              <span className="adm-din-acciones">
                {f.celdas.map((c) => (
                  <StatusChip key={c.mes} tono={c.activas === null ? 'muted' : 'neutral'} title={c.mes}>
                    {c.mes.slice(5)}{' · '}{c.activas === null ? tf('cf6.crec_no_medido') : `${numero(c.activas)}/${numero(f.flotas)}`}{c.enCurso && c.activas !== null ? ` ${tf('cf6.crec_en_curso')}` : ''}
                  </StatusChip>
                ))}
              </span>
            ),
          },
        ]}
      />
      <p className="adm-din-nota">
        {cohortes.desdeMedicion === null
          ? ta('crecimiento_bloques.la_medicion_de_uso')
          : ta('crecimiento_bloques.la_medicion_empezo_en', { desdeMedicion: cohortes.desdeMedicion })}
        {' '}{ta('crecimiento_bloques.con_pocas_flotas_la')}
      </p>
    </Tarjeta>
  );
}

/** La tira de arriba (plantilla PC): cuatro cifras reales ya leídas por los bloques de abajo. Una lectura caída es «No disponible», nunca 0. */
export async function BloqueCifrasCrecimiento() {
  const { t: ta } = await getT('admin_dinero');
  const [r, prospectos, embudo] = await Promise.all([resumenNegocio(), prospectosPorEstado(), embudoActivacionAdmin()]);
  const ERR = { estado: 'error' as const, reintentar: true };
  const rotulo = ta('a1r4.observado');
  const cifras: PropsCifra[] = [
    prospectos === null
      ? { etiqueta: ta('a1r4.cr_prospectos'), valor: null, ...ERR }
      : { etiqueta: ta('a1r4.cr_prospectos'), valor: prospectos.total, formato: 'entero', href: '/admin/mapa-prospectos' },
    embudo === null
      ? { etiqueta: ta('a1r4.cr_flotas_alta'), valor: null, ...ERR }
      : { etiqueta: ta('a1r4.cr_flotas_alta'), valor: embudo.altas, formato: 'entero', nota: ta('a1r4.cr_de_pago', { n: numero(embudo.dePago) }) },
    r === null
      ? { etiqueta: ta('crecimiento_bloques.viajes_procesados'), valor: null, ...ERR }
      : { etiqueta: ta('crecimiento_bloques.viajes_procesados'), valor: r.viajesProcesados, formato: 'entero' },
    r === null
      ? { etiqueta: ta('crecimiento_bloques.tokens_usados'), valor: null, ...ERR }
      : {
        etiqueta: ta('crecimiento_bloques.tokens_usados'), valor: r.tokensIn + r.tokensOut, formato: 'numero',
        delta: r.tendenciaTokens === null ? null : { texto: ta('crecimiento_bloques.vs_los_7_dias', { Math: Math.abs(r.tendenciaTokens) }), dir: r.tendenciaTokens > 0 ? 'sube' : r.tendenciaTokens < 0 ? 'baja' : 'igual' },
        serie: r.porDia.slice(-8).map((d) => d.tokens),
      },
  ];
  return <TiraCifras etiqueta={ta('crecimiento_bloques.uso_de_la_plataforma_2')} items={observadas(uniformes(cifras), rotulo)} entra="seccion" />;
}

/** Gasto de IA por día = proxy de uso, rotulado así (jamás «crecimiento de usuarios»). */
export async function BloqueUso() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const r = await resumenNegocio();
  if (r === null) {
    return <Tarjeta titulo={ta('crecimiento_bloques.uso_de_la_plataforma')} estado="error" mensaje={ta('crecimiento_bloques.no_se_pudo_leer_5')} reintentar />;
  }
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.uso_de_la_plataforma')} estado={r.porDia.length > 1 ? 'ok' : 'vacio'} mensaje={ta('crecimiento_bloques.sin_historial_suficiente')} detalle={ta('crecimiento_bloques.hacen_falta_al_menos')} contenida>
      <p className="adm-din-nota">{ta('crecimiento_bloques.no_es_una_metrica')}</p>
      <Columnas etiqueta={ta('crecimiento_bloques.gasto_de_ia_por')} datos={r.porDia.map((d) => ({ etiqueta: d.dia.slice(5), largo: d.dia, valor: d.costoUsd }))} formato="usd" vacio={tf('cf6.crec_sin_gasto')} />
    </Tarjeta>
  );
}

export function BloqueComisiones({ ta = trAdminDineroEs }: { ta?: TrDe<'admin_dinero'> } = {}) {
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.comisiones_de_vendedores')} contenida>
      <NotaVacia tono="warn" titulo={ta('crecimiento_bloques.falta_aun_no_hay')}>{ta('crecimiento_bloques.el_esquema_solo_existe', { Math: Math.round(COMISION_PRIMER_MES * 100), Math2: Math.round(COMISION_RECURRENTE * 100) })}</NotaVacia>
    </Tarjeta>
  );
}

export function BloqueSinInstrumentacion({ ta = trAdminDineroEs }: { ta?: TrDe<'admin_dinero'> } = {}) {
  // El embudo activados → de pago y la retención por cohortes SALIERON de esta lista (0251): ya se miden. Lo que queda tiene cada uno su razón.
  const sinInstrumentacion = [
    ta('crecimiento_bloques.usuarios_activos_por_dia'),
    ta('crecimiento_bloques.nps_necesita_encuestas_que'),
    ta('crecimiento_bloques.adopcion_por_funcion_se'),
  ];
  return (
    <Disclosure titulo={ta('crecimiento_bloques.lo_que_esta_pagina')} resumen={ta('crecimiento_bloques.cosas_cada_una_con', { length: sinInstrumentacion.length })}>
      <ul className="adm-din-lista">
        {sinInstrumentacion.map((item) => <li key={item}>{item}</li>)}
      </ul>
      <p className="adm-din-nota">{ta('crecimiento_bloques.cada_renglon_dice_su')}</p>
    </Disclosure>
  );
}
