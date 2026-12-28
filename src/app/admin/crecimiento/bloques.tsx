import { cache } from 'react';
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
import { BarrasH, Embudo } from '@/app/ui-proto/graficas';
import { FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { CifraBo } from '../bo/cifra-bo';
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

/** Arranca de una vez todas las lecturas de la página. `cache()` las comparte con cada bloque y ninguna rechaza (`leerONull`), así que no se repiten. */
export function iniciarLecturas(): void {
  void resumenNegocio(); void prospectosPorEstado(); void adquisicionAdmin(); void campanasAdmin(); void embudoActivacionAdmin();
}

export async function BloqueEmbudoAdquisicion() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const prospectos = await prospectosPorEstado();
  // El embudo de ADQUISICIÓN: los prospectos del censo por etapa. La conversión es cerrados/total y con cero cerrados se dice «sin cierres
  // todavía», jamás un 0 % con cara de medición.
  if (prospectos === null) return <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_adquisicion')}><Vacio titulo={ta('crecimiento_bloques.no_se_pudo_leer_2')} icono="alert" /></Tarjeta>;
  if (prospectos.total === 0) {
    return <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_adquisicion')}><Vacio titulo={ta('crecimiento_bloques.sin_prospectos_en_el')} sub={ta('crecimiento_bloques.aparecen_cuando_el_cerebro')} icono="filter" /></Tarjeta>;
  }
  const { porEstado } = prospectos;
  // Barras SOLO para las etapas con prospectos; las que valen 0 se dicen en UNA línea.
  const etapas = ESTADOS_PROSPECTO.filter((e) => e.valor !== 'lost').map((e) => ({ etiqueta: e.rotulo, valor: porEstado[e.valor] }));
  const vacias = etapas.filter((e) => e.valor === 0);
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_adquisicion_prospectos', { total: numero(prospectos.total) })}>
      <Embudo filas={etapas.filter((e) => e.valor > 0)} />
      {vacias.length > 0 ? <p className="muted sm mt">{ta('crecimiento_bloques.sin_prospectos_todavia_en', { etapas: vacias.map((e) => e.etiqueta).join(', ') })}</p> : null}
      <p className="muted sm mt">
        {porEstado.won > 0 ? ta('crecimiento_bloques.conversion_a_cierre_de', { won: porEstado.won, total: numero(prospectos.total) }) : ta('crecimiento_bloques.sin_cierres_todavia_la')}
        {porEstado.lost > 0 ? ` ${tf('cf6.crec_perdidos', { n: numero(porEstado.lost) })}` : null}
      </p>
    </Tarjeta>
  );
}

/** Alertas de adquisición (panel-de-adquisicion §5): avisos, no tarjetas; si la lectura cae, lo dicen los dos bloques de abajo. */
export async function BloqueAlertasAdquisicion() {
  const adquisicion = await adquisicionAdmin();
  if (adquisicion === null) return null;
  return (
    <>
      {adquisicion.alertas.map((a) => (
        <div key={`${a.id}-${a.titulo}`} className="card soft mb" role="status"><div className="card-b"><Insignia tono="alerta">{a.titulo}</Insignia> <span className="muted">{a.detalle}</span></div></div>
      ))}
    </>
  );
}

/** Costo por lead por fuente (panel-de-adquisicion §2): costo real solo donde es $0 POR DISEÑO; donde falta la integración de gasto se dice,
 *  jamás un $0 de encuadre. */
export async function BloqueCostoLead() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const adquisicion = await adquisicionAdmin();
  if (adquisicion === null) return <Tarjeta titulo={ta('crecimiento_bloques.costo_por_lead_y')}><Vacio titulo={ta('crecimiento_bloques.no_se_pudo_leer_3')} icono="alert" /></Tarjeta>;
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.costo_por_lead_por')} variante="flush">
      <Tabla
        etiqueta={ta('crecimiento_bloques.costo_por_lead_por')}
        columnas={[{ titulo: ta('crecimiento_bloques.fuente'), movil: 'a' }, { titulo: ta('crecimiento_bloques.leads'), num: true, movil: 'b' }, { titulo: ta('crecimiento_bloques.ultimo'), movil: 'c' }, { titulo: ta('crecimiento_bloques.costo_por_lead') }]}
        vacio={{ titulo: ta('crecimiento_bloques.sin_leads_capturados'), sub: ta('crecimiento_bloques.aparece_en_cuanto_entra'), icono: 'users' }}
        filas={adquisicion.porFuente.map((f) => ({
          clave: f.fuente,
          celdas: [
            <b key="f">{f.fuente}</b>, numero(f.leads), f.ultimoCapturado ? fechaCorta(f.ultimoCapturado) : '—',
            <span key="c" className="bo-dos"><span>{f.costo ? usd(f.costo.usd) : tf('cf6.crec_no_disponible')}</span><span className="muted sm">{f.costoNota}</span></span>,
          ],
        }))}
      />
    </Tarjeta>
  );
}

/** El control de campañas (0123, §4) — leer y pausar; jamás crear ni subir. */
export async function BloqueCampanas() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tf } = await getT('admin_flotas');
  const [adquisicion, campanas] = await Promise.all([adquisicionAdmin(), campanasAdmin()]);
  if (campanas === null) return <Tarjeta titulo={ta('crecimiento_bloques.control_de_campanas')}><Vacio titulo={ta('crecimiento_bloques.no_se_pudieron_leer')} icono="alert" /></Tarjeta>;
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.control_de_campanas')} variante="flush">
      <ControlCampanas
        campanas={campanas.campanas}
        integracion={{ metaConfigurada: estadoIntegracionAds().metaConfigurada }}
        leadsAds={(adquisicion?.porFuente ?? []).filter((f) => f.fuente === 'ads' || f.fuente === 'ads-meta' || f.fuente === 'ads-google').reduce((n, f) => n + f.leads, 0)}
        pausar={accionPausarCampana}
        refrescar={accionRefrescarGasto}
      />
      {campanas.total > campanas.campanas.length ? <p className="muted sm bo-pie">{tf('cf6.crec_se_muestran', { n: campanas.campanas.length, total: campanas.total })}</p> : null}
    </Tarjeta>
  );
}

export async function BloqueActivacion() {
  const { t: ta } = await getT('admin_dinero');
  const [e, { t }] = await Promise.all([embudoActivacionAdmin(), getT('graficas')]);
  // La mitad de PRODUCTO (0251), contada en la base: altas → con al menos una liquidación → con suscripción activa. Los ceros son conteos reales.
  if (e === null) return <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_activacion')}><Vacio titulo={ta('crecimiento_bloques.no_se_pudo_leer_4')} icono="alert" /></Tarjeta>;
  // La conversión contra la etapa anterior solo existe si esa etapa tiene base.
  const con = (etiqueta: string, v: number, previo: number) => ({ etiqueta: previo > 0 ? `${etiqueta} · ${porcentaje((v / previo) * 100, 0)}` : etiqueta, valor: v });
  return (
    <Tarjeta titulo={ta('crecimiento_bloques.embudo_de_activacion_de')}>
      {e.altas + e.activadas + e.dePago === 0 ? <p className="muted">{t('crecimiento.activacion.ceros')}</p> : (
        <BarrasH filas={[
          { etiqueta: ta('crecimiento_bloques.flotas_dadas_de_alta'), valor: e.altas },
          con(ta('crecimiento_bloques.activadas_con_al_menos'), e.activadas, e.altas), con(ta('crecimiento_bloques.de_pago_suscripcion_activa'), e.dePago, e.activadas),
        ]} />
      )}
      <p className="muted sm mt">{ta('crecimiento_bloques.contado_en_la_base')}{e.dePago === 0 ? ta('crecimiento_bloques.el_cero_de_de') : null}</p>
    </Tarjeta>
  );
}

/**
 * La tira de arriba: tres cifras reales ya leídas por los bloques de abajo. Una lectura caída es «No disponible», nunca 0. Fase 4f: los tokens
 * y el gasto de IA viven en Consumo y aquí no se repiten.
 */
export async function BloqueCifrasCrecimiento() {
  const { t: ta } = await getT('admin_dinero');
  const { t: tb } = await getT('admin_bo');
  const [r, prospectos, embudo] = await Promise.all([resumenNegocio(), prospectosPorEstado(), embudoActivacionAdmin()]);
  const cifra = (v: number | null | undefined) => <CifraBo valor={v} sinDato={tb('comun.sin_dato')} />;
  return (
    <FilaKpi columnas={3}>
      <Kpi icono="target" tono="dark" etiqueta={ta('a1r4.cr_prospectos')} valor={cifra(prospectos?.total)} href="/admin/mapa-prospectos" />
      <Kpi icono="building" etiqueta={ta('a1r4.cr_flotas_alta')} valor={cifra(embudo?.altas)} sub={embudo ? ta('a1r4.cr_de_pago', { n: numero(embudo.dePago) }) : undefined} />
      <Kpi icono="route" etiqueta={ta('crecimiento_bloques.viajes_procesados')} valor={cifra(r?.viajesProcesados)} />
    </FilaKpi>
  );
}

/** La frase de hoy (Fase 4f): prospectos en el embudo y flotas dadas de alta y de pago, con las mismas lecturas de los bloques. */
export async function fraseAdquisicion(): Promise<string> {
  const { t: ta } = await getT('admin_dinero');
  const [prospectos, embudo] = await Promise.all([prospectosPorEstado(), embudoActivacionAdmin()]);
  if (prospectos === null || embudo === null) return ta('crecimiento.de_donde_vienen_los');
  return ta('din4f.ad_frase', { p: numero(prospectos.total), a: numero(embudo.altas), d: numero(embudo.dePago) });
}

/** El embudo de prospectos como filas de CSV; `null` si no se pudo leer (no se ofrece un archivo de ceros). */
export async function filasEmbudo(): Promise<Array<[string, number]> | null> {
  const p = await prospectosPorEstado();
  return p === null ? null : ESTADOS_PROSPECTO.map((e) => [e.rotulo, p.porEstado[e.valor]]);
}
