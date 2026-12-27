import type { FilaSeguridad, ResumenSeguridad } from '@/lib/seguridad/eventos';
import type { CoberturaFuente } from '@/lib/seguridad/cobertura';
import { fechaHoraMx, numero } from '@/lib/formato';
import type { Idioma } from '@/lib/i18n/idioma';
import type { TSistema } from '@/lib/i18n/sistema_tr';
import { FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { CifraBo } from '../bo/cifra-bo';
import type { TBo } from '../bo/piezas-bo';
import { etiquetaEvento } from './etiqueta-evento';

/** Nombres legibles de flotas y personas (id → nombre). Un identificador sin nombre conocido se enseña tal cual: nunca se inventa un nombre. */
export interface NombresSeguridad { flotas: Map<string, string>; personas: Map<string, string> }

const TONO: Record<string, TonoInsignia> = { alta: 'critico', media: 'alerta', info: 'gris' };

/**
 * EVENTOS DE SEGURIDAD: lo que los emisores atrapan, con su cobertura MEDIDA (CT-SEG-11). Una lista vacía no prueba que no pasó nada; prueba que
 * nadie escribió, y por eso la cobertura dice fuente por fuente quién escribe aquí. Los conteos se cuentan en la base, no en la rebanada visible.
 */
export function BloqueSeguridad({ eventos, resumen, cobertura, nombres, t, tb, idioma }: {
  eventos: FilaSeguridad[] | null; resumen: ResumenSeguridad | null; cobertura: CoberturaFuente[] | null; nombres: NombresSeguridad;
  t: TSistema; tb: TBo; idioma: Idioma;
}) {
  const severidad: Record<string, string> = { alta: t('trust_safety.alta'), media: t('trust_safety.media'), info: t('trust_safety.info') };
  const sinDato = tb('comun.sin_dato');
  return (
    <>
      <FilaKpi>
        <Kpi icono="alert" etiqueta={t('trust_safety.severidad_alta_30_dias')} valor={<CifraBo valor={resumen?.d30.alta} sinDato={sinDato} />} />
        <Kpi icono="flag" etiqueta={t('trust_safety.severidad_media_30_dias')} valor={<CifraBo valor={resumen?.d30.media} sinDato={sinDato} />} />
        <Kpi icono="eye" etiqueta={t('trust_safety.informativos_30_dias')} valor={<CifraBo valor={resumen?.d30.info} sinDato={sinDato} />} />
        <Kpi icono="layers" etiqueta={t('trust_safety.total_historico')} valor={<CifraBo valor={resumen?.total} sinDato={sinDato} />} />
      </FilaKpi>
      {resumen === null ? <p className="muted sm mb" role="status">{t('trust_safety.no_se_pudieron_leer_los_conteos')}</p> : null}
      <Tarjeta titulo={t('trust_safety.eventos_registrados')} variante="flush">
        {eventos === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('trust_safety.no_se_pudieron_leer_los_eventos')} icono="alert" /> : (
          <>
            <Tabla
              etiqueta={t('trust_safety.eventos_de_seguridad_registrados')}
              columnas={[
                { titulo: t('trust_safety.cuando') }, { titulo: t('trust_safety.que_y_de_donde') }, { titulo: t('trust_safety.severidad') },
                { titulo: t('trust_safety.actor') }, { titulo: t('observabilidad.flota') },
              ]}
              vacio={{ titulo: t('trust_safety.sin_eventos'), sub: t('trust_safety.ningun_evento_registrado_eso_no_prueba'), icono: 'shield' }}
              filas={eventos.map((e) => ({
                clave: String(e.id),
                celdas: [
                  fechaHoraMx(e.creadoEn, idioma),
                  // 0681: una ráfaga de la misma señal es UNA fila con su conteo medido.
                  <span key="q" className="bo-dos"><b>{etiquetaEvento(tb, e.tipo)}{(e.repeticiones ?? 1) > 1 ? <span title={t('trust_safety.veces_que_se_vio_la_misma')}> ×{e.repeticiones}</span> : null}</b><span className="muted sm">{e.origen}</span></span>,
                  <Insignia key="s" tono={TONO[e.severidad] ?? 'gris'}>{severidad[e.severidad] ?? e.severidad}</Insignia>,
                  // El actor viene truncado y JAMÁS trae un secreto completo (contrato de registrarEventoSeguridad).
                  e.actor ? (nombres.personas.get(e.actor) ?? e.actor) : '—',
                  e.tenantId ? (nombres.flotas.get(e.tenantId) ?? e.tenantId) : t('trust_safety.sin_flota'),
                ],
              }))}
            />
            {eventos.length > 0 ? (
              <p className="muted sm bo-pie">
                {resumen === null
                  ? t('trust_safety.mostrando_los_ultimos_el_total_historico', { numero: numero(eventos.length, idioma) })
                  : t('trust_safety.mostrando_de_eventos_historicos_del_mas', { numero: numero(eventos.length, idioma), numero2: numero(resumen.total, idioma) })}
              </p>
            ) : null}
          </>
        )}
      </Tarjeta>
      <Tarjeta titulo={t('trust_safety.cobertura_que_fuentes_escriben_aqui_y')} variante="flush" clase="mt">
        {cobertura === null ? <Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('trust_safety.no_se_pudo_medir_la_cobertura')} icono="alert" /> : (
          <>
            <Tabla
              etiqueta={t('trust_safety.cobertura_por_fuente_de_seguridad')}
              columnas={[{ titulo: t('trust_safety.fuente') }, { titulo: t('salud_sistema.estado') }, { titulo: t('trust_safety.filas_30_dias'), num: true }]}
              filas={cobertura.map((f) => ({
                clave: f.id,
                celdas: [
                  <span key="f" className="bo-dos">{f.titulo}</span>,
                  <Insignia key="e" tono={f.emite ? 'ok' : 'alerta'}>{f.emite ? t('trust_safety.emite') : t('trust_safety.pendiente')}</Insignia>,
                  f.filas30d === null ? t('trust_safety.sin_evento') : f.emite && f.filas30d === 0 ? t('trust_safety.0_en_30_dias') : numero(f.filas30d, idioma),
                ],
              }))}
            />
            <p className="muted sm bo-pie">{t('f4f.eventos_nota')}</p>
          </>
        )}
      </Tarjeta>
    </>
  );
}
