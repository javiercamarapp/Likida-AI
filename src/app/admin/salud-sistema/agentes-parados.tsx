import { BotonEnlace, Insignia, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { Plegado } from '../bo/por-mes';
import type { AgenteParado, AgentesParados } from '@/lib/admin/agentes-parados';
import type { ResumenBandejaCola } from '@/lib/admin/cola-aprobacion';
import { fechaHoraMx, numero } from '@/lib/formato';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trAdminInicioEs, trAdminDineroEs } from '@/lib/i18n/tr_admin';
import { crearTraductor } from '@/lib/i18n/traducir';
import { vis_admin } from '@/lib/i18n/es/vis_admin';

const TV_ES: TrDe<'vis_admin'> = crearTraductor('es', vis_admin, vis_admin).t;
/** Cuántas filas quedan a la vista; las demás van plegadas debajo y el conteo de arriba es de TODOS los parados. */
export const TOPE_PARADOS = 8;

/** La causa estable del runner (`CausaSalto`) en palabras. Una causa desconocida se muestra tal cual, nunca se suaviza. */
const causa = (t: TrDe<'admin_inicio'>): Record<string, string> => ({
  contrapresion_bandeja: t('escalaciones_agentes_parados.frenado_por_la_bandeja'),
  reloj: t('escalaciones_agentes_parados.cortado_por_el_reloj'),
  apagado: t('escalaciones_agentes_parados.apagado_palanca'),
  sin_presupuesto: t('escalaciones_agentes_parados.sin_presupuesto_diario_declarado'),
  techo_diario: t('escalaciones_agentes_parados.llego_a_su_techo'),
  costo_no_medido: t('escalaciones_agentes_parados.costo_no_medido'),
  pausa_por_fallos: t('escalaciones_agentes_parados.en_pausa_por_fallos'),
  lectura_fallida: t('escalaciones_agentes_parados.no_se_pudo_leer'),
  experimental: t('parados.experimental'),
  sin_motor: t('escalaciones_agentes_parados.sin_motor_despachable'),
  error_motor: t('escalaciones_agentes_parados.error_del_motor'),
  otra: t('escalaciones_agentes_parados.otra_causa'),
});
export const etiquetaCausa = (c: string | null, t: TrDe<'admin_inicio'>): string | null => (c === null ? null : (causa(t)[c] ?? c));

function haceHoras(h: number | null, t: TrDe<'admin_inicio'>): string {
  if (h === null) return t('parados.nunca_ha_corrido_min');
  if (h < 48) return t('turno.hace_horas', { n: numero(h) });
  return t('turno.hace_dias', { n: numero(Math.floor(h / 24)) });
}

/** Pura. Cuántos parados hay por causa (los sin motivo cuentan aparte: «sin dato», no una causa inventada). */
export function contarPorCausa(parados: ReadonlyArray<AgenteParado>): { causa: string | null; n: number }[] {
  const m = new Map<string | null, number>();
  for (const p of parados) m.set(p.causa, (m.get(p.causa) ?? 0) + 1);
  return [...m.entries()].map(([causa, n]) => ({ causa, n })).sort((a, b) => b.n - a.n);
}

/**
 * «Agentes que no corrieron y por qué» (auditoría admin, P0 de visibilidad). Lee `getAgentesParados` (catálogo + última corrida +
 * saltados del último latido del runner). Lectura caída = se dice, NO «ningún agente parado». NO toca `LIKIDA_RUNNER_TOPE_BANDEJA_GLOBAL`:
 * la contrapresión es un freno correcto y aquí solo se hace visible, con la salida legítima (resolver la bandeja) enlazada.
 */
export function BloqueAgentesParados({ datos, cola, t = trAdminInicioEs, td = trAdminDineroEs, tv = TV_ES, tope = TOPE_PARADOS }: {
  datos: AgentesParados | null; cola: ResumenBandejaCola | null; t?: TrDe<'admin_inicio'>;
  /** Traductor de «admin_dinero» para los textos propios del bloque (sin él, español). */
  td?: TrDe<'admin_dinero'>;
  tv?: TrDe<'vis_admin'>;
  /** Cuántas filas quedan a la vista antes del plegado. */
  tope?: number;
}) {
  const titulo = t('escalaciones_agentes_parados.agentes_que_no_corrieron');
  if (datos === null) {
    return <Tarjeta id="agentes-parados" titulo={titulo}><Vacio icono="alert" titulo={t('escalaciones_agentes_parados.no_se_pudo_leer_2')} /></Tarjeta>;
  }
  const { parados, habilitados, umbralHoras } = datos;
  if (parados.length === 0) {
    return (
      <Tarjeta id="agentes-parados" titulo={titulo}>
        <Vacio icono="checkc" titulo={t('escalaciones_agentes_parados.ningun_agente_parado')}
          sub={habilitados === 0 ? t('escalaciones_agentes_parados.no_hay_agentes_vivos') : t('escalaciones_agentes_parados.los_agentes_habilitados_corrieron', { habilitados: numero(habilitados), umbralHoras: numero(umbralHoras) })} />
      </Tarjeta>
    );
  }
  const porCausa = contarPorCausa(parados);
  const porQue = (p: AgenteParado) => (p.causa === null && p.motivo === null
    ? t(datos.latidoDelRunner === null ? 'escalaciones_agentes_parados.sin_dato_no_se' : 'escalaciones_agentes_parados.sin_dato_no_figura')
    : <span key="m">{etiquetaCausa(p.causa, t)}{p.motivo ? <span className="muted sm"><br />{p.motivo}</span> : null}</span>);
  // Si todos comparten causa y motivo, se dice una vez arriba y la columna sobra.
  const mismoMotivo = parados.length > 1 && parados.every((p) => p.causa === parados[0].causa && p.motivo === parados[0].motivo);
  const tabla = (filas: readonly AgenteParado[]) => (
    <Tabla
      etiqueta={titulo}
      columnas={[{ titulo: t('escalaciones_agentes_parados.agente'), movil: 'a' }, { titulo: t('escalaciones_agentes_parados.ultima_corrida') }, ...(mismoMotivo ? [] : [{ titulo: t('escalaciones_agentes_parados.por_que') }])]}
      filas={filas.map((p) => ({
        clave: p.agente,
        celdas: [
          <b key="a">{p.nombre ?? p.agente}</b>,
          p.ultimaCorrida ? `${fechaHoraMx(p.ultimaCorrida)} · ${haceHoras(p.horasSinCorrer, t)}` : t('escalaciones_agentes_parados.nunca_ha_corrido'),
          ...(mismoMotivo ? [] : [porQue(p)]),
        ],
      }))}
    />
  );
  return (
    <Tarjeta id="agentes-parados" titulo={titulo} variante="flush" accion={<Insignia tono="alerta">{t('parados.de_habilitados', { n: numero(parados.length), habilitados: numero(habilitados) })}</Insignia>}>
      <div className="card-b" style={{ padding: '10px 18px 14px' }}>
        {cola?.frenaAlRunner ? (
          <div className="row mb" role="alert"><b>{td('neg5.bandeja_frena_titulo')}</b><span className="sp" /><BotonEnlace href="/admin/aprobaciones" tam="sm">{td('neg5.ir_a_aprobaciones')}</BotonEnlace></div>
        ) : null}
        {mismoMotivo ? <p>{tv('salud.mismo_motivo')} {porQue(parados[0])}</p> : <p className="muted sm">{porCausa.map((c) => `${etiquetaCausa(c.causa, t) ?? t('turno.sin_dato_del_motivo')} (${numero(c.n)})`).join(' · ')}</p>}
      </div>
      {tabla(parados.slice(0, tope))}
      {parados.length > tope ? <Plegado clase="" titulo={t('parados.ver_resto', { n: numero(parados.length - tope) })}>{tabla(parados.slice(tope))}</Plegado> : null}
      <p className="bo-pie muted sm">
        {t('parados.motivo_ultima_vuelta', { latido: datos.latidoDelRunner ? ` (${fechaHoraMx(datos.latidoDelRunner)})` : '' })}
      </p>
    </Tarjeta>
  );
}
