import { Fragment } from 'react';
import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { notFound } from 'next/navigation';
import { trazaDeCorrida, type TrazaCorrida } from '@/lib/admin/corridas-cruzadas';
import { fechaHoraMx, numero } from '@/lib/formato';
import { usd } from '@/lib/utils';
import { valorLegible } from '../../valor-legible';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, SinDato, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { etiquetaContadorVigia, etiquetaInterruptor } from '../../observabilidad/etiquetas';
import { getT } from '@/lib/i18n/servidor';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import '../../bo/bo.css';

export const dynamic = 'force-dynamic';

const chipTr = (t: TSistema = T_SISTEMA_ES): Record<string, { tono: TonoInsignia; etiqueta: string }> => ({
  ok: { tono: 'ok', etiqueta: 'OK' },
  parcial: { tono: 'alerta', etiqueta: t('observabilidad.parcial') },
  fallo: { tono: 'critico', etiqueta: t('observabilidad.fallo') },
});

const disparo = (t: TSistema = T_SISTEMA_ES): Record<string, string> => ({
  cron: t('corridas_id.programado'),
  manual: t('corridas_id.manual_ejecutar_ahora'),
  correo: t('corridas_id.por_correo_entrante'),
  whatsapp: t('corridas_id.confirmado_por_whatsapp'),
});

function duracion(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 60_000) return `${Math.round(ms / 100) / 10} s`;
  return `${Math.round(ms / 6_000) / 10} min`;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * LA TRAZA DE UNA CORRIDA — misma anatomía que
 * /admin/soporte: una fila de `agente_corrida` (0102) abierta con todo lo
 * que se puede AFIRMAR de ella: agente, flota, estado, duración, tareas, su
 * resumen, su error redactado, y el costo de IA de esa flota EN LA VENTANA
 * de la corrida.
 *
 * El costo es CORRELACIÓN POR TIEMPO, no un join: `llm_costo` no tiene
 * `corrida_id` y no se le inventa — la cifra se rotula "en la ventana", con
 * su supuesto a la vista (ver corridas-cruzadas.ts). `requireSuperadmin()`
 * ya lo hizo el layout de /admin.
 */
export default async function TrazaCorridaPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { t, idioma } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const { id } = await params;
  // Un id que ni siquiera es uuid es un 404, no un error de consulta.
  if (!UUID.test(id)) notFound();

  // Error DICHO, no tragado: una traza en blanco sobre una base caída afirmaría "esta corrida no dejó nada", que es lo contrario de una traza.
  let traza: TrazaCorrida | null | undefined;
  try {
    traza = await trazaDeCorrida(id);
  } catch {
    traza = undefined;
  }
  if (traza === null) notFound();

  const c = traza?.corrida;
  const chip = c ? (chipTr(t)[c.estado] ?? { tono: 'gris' as TonoInsignia, etiqueta: c.estado }) : null;
  const flota = c ? (c.tenantNombre ?? (c.tenantId === null ? t('observabilidad.likida_negocio') : '—')) : '—';
  const titulo = c ? t('corridas_id.traza', { agente: etiquetaInterruptor(`agente:${c.agente}`, t) }) : t('corridas_id.traza_de_la_corrida');
  const volver = <BotonEnlace href="/admin/corridas">{t('corridas_id.volver_a_corridas')}</BotonEnlace>;

  // Lectura caída: se dice, no se pinta como una traza vacía.
  if (traza === undefined || !c) {
    return (
      <Tarjeta titulo={titulo} accion={volver}><Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('corridas_id.no_se_pudo_leer_la_corrida')} icono="alert" /></Tarjeta>
    );
  }

  const { costo, costoNoDisponible } = traza;
  const resumen = c.resumen ? Object.entries(c.resumen).map(([k, v]) => [etiquetaContadorVigia(k, t), valorLegible(v)] as const).filter((p): p is readonly [string, string] => p[1] !== null) : [];
  const sinDato = <SinDato texto={tb('comun.sin_dato')} />;
  return (
    <>
      <EncabezadoPagina
        titulo={titulo} sub={`${flota} · ${fechaHoraMx(c.inicio, idioma)}`}
        acciones={(
          <>
            {chip ? <Insignia tono={chip.tono}>{chip.etiqueta}</Insignia> : null}
            {c.tenantId !== null ? <BotonEnlace href={`/dashboard?tenant=${c.tenantId}&rol=flota_admin`} icono="truck">{t('corridas_id.abrir_el_panel_de_esta_flota')}</BotonEnlace> : null}
            {volver}
          </>
        )}
      />
      {/* El motivo YA redactado para una persona, nunca el stack. */}
      {c.error ? <Tarjeta variante="soft" titulo={t('corridas_id.por_que_fallo')} clase="mb"><p>{c.error}</p></Tarjeta> : null}
      <FilaKpi columnas={3}>
        {/* NULL no es 0: una corrida que no se mide en tareas dice «sin dato», no 0/0. */}
        <Kpi icono="list" etiqueta={t('observabilidad.tareas')} valor={c.tareasHechas !== null && c.tareasTotal !== null ? t('corridas.tareas_de_total', { hechas: c.tareasHechas, total: c.tareasTotal }) : sinDato} sub={c.tareasTotal === null || c.tareasHechas === null ? t('corridas_id.esta_corrida_no_mide_tareas') : undefined} />
        <Kpi icono="clock" etiqueta={t('observabilidad.duracion')} valor={c.fin === null ? sinDato : duracion(c.duracionMs)} />
        <Kpi icono="coins" etiqueta={t('corridas_id.costo_de_ia_en_la_ventana')} valor={costo ? usd(costo.costoUsd) : sinDato} sub={costo ? t('corridas_id.correlacion_por_tiempo_no_un_cruce') : (costoNoDisponible ?? t('corridas_id.el_costo_de_esta_corrida_no'))} />
      </FilaKpi>
      <Rejilla cols="g2" clase="mt">
        <Tarjeta titulo={t('corridas_id.la_corrida')}>
          <dl className="kv">
            <dt>{t('observabilidad.agente')}</dt><dd>{etiquetaInterruptor(`agente:${c.agente}`, t)}</dd>
            <dt>{t('observabilidad.flota')}</dt><dd>{flota}</dd>
            <dt>{tb('sal.disparo')}</dt><dd>{disparo(t)[c.disparo] ?? c.disparo}</dd>
            <dt>{t('observabilidad.inicio')}</dt><dd>{fechaHoraMx(c.inicio, idioma)}</dd>
            <dt>{t('corridas_id.fin')}</dt><dd>{c.fin ? fechaHoraMx(c.fin, idioma) : t('corridas_id.sin_fin_registrado_2')}</dd>
            {costo ? <><dt>{tb('sal.llamadas')}</dt><dd>{numero(costo.llamadas, idioma)}</dd><dt>{tb('sal.tokens')}</dt><dd>{numero(costo.tokensIn, idioma)} / {numero(costo.tokensOut, idioma)}</dd></> : null}
          </dl>
        </Tarjeta>
        <Tarjeta titulo={t('corridas_id.resumen_de_la_corrida')}>
          {resumen.length > 0 ? <dl className="kv">{resumen.map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{v}</dd></Fragment>)}</dl> : <Vacio titulo={tb('sal.sin_resumen')} icono="doc" />}
        </Tarjeta>
      </Rejilla>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('qa_pantalla.corrida') };
}
