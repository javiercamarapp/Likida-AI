import { cache } from 'react';
import Link from 'next/link';
import { getResumenNegocio } from '@/lib/admin/negocio';
import { getAdquisicion } from '@/lib/admin/adquisicion';
import { listarCampanasConTotal, estadoIntegracionAds } from '@/lib/admin/campanas';
import { ControlCampanas } from './campanas';
import { accionPausarCampana, accionRefrescarGasto } from './acciones';
import { ESTADOS_PROSPECTO } from '@/lib/likida/vendedores';
import { embudoCanonico, getResumenProspectos } from '@/lib/admin/prospectos-mapa';
import { getEmbudoActivacion } from '@/lib/admin/instrumentacion';
import { numero, fechaCorta, porcentaje, usd } from '@/lib/formato';
import { ahoraMs } from '@/lib/saludo';
import { getT } from '@/lib/i18n/servidor';
import { Aviso, Tarjeta, TablaBase } from '../../ui-v2/componentes';
import { BarList, TiraCifras, type PropsCifra } from '../../ui-v2/graficas';
import { uniformes } from '../cifras-uniformes';
import { observadas } from '../sello-observado';
import './embudo.css';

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
      <BarList etiqueta={ta('crecimiento_bloques.prospectos_por_estado')} items={conGente.map((e) => ({ clave: e.clave, etiqueta: e.etiqueta, valor: e.valor, texto: numero(e.valor) }))} />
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
          etiqueta={ta('crecimiento_bloques.flotas_por_etapa_de')}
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

/**
 * La tira de arriba: tres cifras reales ya leídas por los bloques de abajo. Una lectura caída es «No disponible», nunca 0. Fase 4f: los tokens
 * y el gasto de IA viven en Consumo y aquí no se repiten.
 */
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
  ];
  return <TiraCifras etiqueta={ta('din4f.ad_cifras')} items={observadas(uniformes(cifras), rotulo)} entra="seccion" />;
}

/** La frase de hoy (Fase 4f): prospectos en el embudo y flotas dadas de alta y de pago, con las mismas lecturas de los bloques. */
export async function fraseAdquisicion(): Promise<string> {
  const { t: ta } = await getT('admin_dinero');
  const [prospectos, embudo] = await Promise.all([prospectosPorEstado(), embudoActivacionAdmin()]);
  if (prospectos === null || embudo === null) return ta('crecimiento.de_donde_vienen_los');
  return ta('din4f.ad_frase', { p: numero(prospectos.total), a: numero(embudo.altas), d: numero(embudo.dePago) });
}
