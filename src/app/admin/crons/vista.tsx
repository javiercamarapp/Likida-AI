import { fechaHoraMx } from '@/lib/formato';
import { CRONS, type CronId, type LatidoDetallado } from '@/lib/admin/salud';
import { FilaKpi, FilaLista, Insignia, Kpi, Lista, Tabla, Tarjeta, Vacio, EncabezadoPagina, type TonoInsignia } from '@/app/ui-proto/piezas';
import { crearTraductor } from '@/lib/i18n/traducir';
import { admin_bo } from '@/lib/i18n/es/admin_bo';
import { vis_admin } from '@/lib/i18n/es/vis_admin';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { Puntos } from '@/app/ui-proto/visual/graficas-visual';
import { CifraBo } from '../bo/cifra-bo';
import { PestanasBo, type TBo } from '../bo/piezas-bo';
import { Plegado } from '../bo/por-mes';
import {
  nombreReloj, oficioReloj, cadaCuanto, desdeHace, guiaDeArreglo, porQueNoCorrio, resumenDetalle, resumenRelojes,
} from './estado-relojes';
import '../bo/bo.css';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';
import type { Idioma } from '@/lib/i18n/idioma';

// Las piezas puras viven en `estado-relojes.ts` (las usa también la portada de Salud); se re-exportan para quien ya las importaba de aquí.
export { cadaCuanto, desdeHace, resumenDetalle, resumenRelojes };

/**
 * LOS RELOJES DEL SISTEMA — el render. `cron_latido` lleva el pulso de cada reloj; hasta que existió esta pantalla el único que lo leía
 * era `/api/health`, que contesta un booleano agregado porque es un endpoint público: a quien pregunta desde fuera no se le dice qué
 * reloj se paró. Aquí sí se dice cuál, desde cuándo, por qué no corrió y, si es falta de configuración, cómo se arregla.
 *
 * LO QUE NO HACE: no dispara un reloj a mano. Uno que se puede lanzar desde el panel es uno que corre dos veces —el reloj de Vercel no
 * se entera de que alguien le ganó— y varios (`facturar`, `runner`) reservan filas: dos pasadas simultáneas se pisan. Se OBSERVA aquí
 * y se APAGA en Agentes e interruptores, que es donde vive la palanca.
 */

/**
 * El veredicto de `juzgarLatido` como chip. `sin_latido` es ÁMBAR y no rojo a propósito: significa «nunca escribió», que tanto puede ser
 * un reloj recién nacido como uno que no PUEDE escribir. No es lo mismo que `vencido`, donde sí consta que latía y dejó de hacerlo.
 */
const chipSalud = (t: TSistema = T_SISTEMA_ES): Record<LatidoDetallado['estado'], { tono: TonoInsignia; etiqueta: string }> => ({
  ok: { tono: 'ok', etiqueta: t('crons_vista.latiendo') },
  vencido: { tono: 'critico', etiqueta: t('crons_vista.no_late') },
  sin_latido: { tono: 'alerta', etiqueta: t('crons_vista.nunca_latio') },
});

/** Lo que el propio reloj dijo de su última pasada. */
const chipUltimo = (t: TSistema = T_SISTEMA_ES): Record<string, { tono: TonoInsignia; etiqueta: string }> => ({
  ok: { tono: 'ok', etiqueta: 'OK' },
  parcial: { tono: 'alerta', etiqueta: t('observabilidad.parcial') },
  saltado: { tono: 'gris', etiqueta: t('crons_vista.saltado') },
  fallo: { tono: 'critico', etiqueta: t('observabilidad.fallo') },
});

const T_BO_ES: TBo = crearTraductor('es', admin_bo, admin_bo).t;
const TV_ES: TrDe<'vis_admin'> = crearTraductor('es', vis_admin, vis_admin).t;

type Fila = { cron: CronId; l: LatidoDetallado };

export function VistaCrons({ latidos, t = T_SISTEMA_ES, tb = T_BO_ES, tv = TV_ES, idioma }: { latidos: Record<CronId, LatidoDetallado> | null; t?: TSistema; tb?: TBo; tv?: TrDe<'vis_admin'>; idioma?: Idioma }) {
  const lista: Fila[] = latidos === null ? [] : CRONS.map((c) => ({ cron: c, l: latidos[c] }));
  const { sinLatir, conFallo, parciales } = resumenRelojes(lista);
  const malos = new Set([...sinLatir, ...conFallo]);
  const guias = lista.map((x) => guiaDeArreglo(x.cron, x.l, t)).filter((g) => g !== null);
  const nombres = nombreReloj(t);
  // Por gravedad: falló o dejó de latir, nunca latió, quedó a medias. Dentro de cada grupo se conserva el orden del catálogo.
  const deParciales = new Set(parciales);
  const gravedad = ({ cron, l }: Fila) => (l.ultimoEstado === 'fallo' || l.estado === 'vencido' ? 0 : malos.has(cron) ? 1 : deParciales.has(cron) ? 2 : 3);
  const porRevisar = lista.filter((x) => gravedad(x) < 3).sort((a, b) => gravedad(a) - gravedad(b));
  const alDia = lista.filter((x) => gravedad(x) === 3);
  const sinDato = tb('comun.sin_dato');
  const tabla = (filas: readonly Fila[]) => (
    <Tabla
      etiqueta={t('crons_vista.relojes_del_sistema_uno_por_uno')}
      columnas={[
        { titulo: t('crons_vista.reloj'), movil: 'a' }, { titulo: t('crons_vista.cadencia'), movil: 'c' }, { titulo: t('crons_vista.pulso'), movil: 'b' },
        { titulo: t('crons_vista.ultimo_latido') }, { titulo: t('crons_vista.como_le_fue'), movil: 'd' }, { titulo: t('crons_vista.por_que') },
      ]}
      filas={filas.map(({ cron, l }) => {
        const pulso = chipSalud(t)[l.estado];
        const ultimo = l.ultimoEstado === null ? null : chipUltimo(t)[l.ultimoEstado] ?? { tono: 'gris' as const, etiqueta: l.ultimoEstado };
        const porQue = porQueNoCorrio(l, t);
        return {
          clave: cron,
          celdas: [
            <span key="r" className="bo-dos"><b>{nombres[cron]}</b><span className="muted sm">{oficioReloj(t)[cron]}</span></span>,
            cadaCuanto(l.cadenciaMs, t),
            <Insignia key="p" tono={pulso.tono}>{pulso.etiqueta}</Insignia>,
            // El «hace» se lee de un golpe; la fecha exacta es la que se pega en un reporte.
            l.ultimoLatido === null ? <span key="u" className="bo-guion">{desdeHace(l.haceMin, t)}</span>
              : <span key="u" className="bo-dos">{fechaHoraMx(l.ultimoLatido, idioma)}<span className="muted sm">{desdeHace(l.haceMin, t)}</span></span>,
            ultimo ? <Insignia key="f" tono={ultimo.tono}>{ultimo.etiqueta}</Insignia> : <span key="gf" className="bo-guion">—</span>,
            porQue.causa === 'ninguna' ? <span key="gq" className="bo-guion">—</span> : <span key="q" className="bo-dos sm">{porQue.texto}</span>,
          ],
        };
      })}
    />
  );

  return (
    <>
      <EncabezadoPagina
        titulo={tb('tab.tareas')}
        sub={latidos === null
          ? t('crons_vista.los_procesos_programados_del_sistema_cuando')
          : t('f4f.relojes_frase', { ok: CRONS.length - malos.size, total: CRONS.length, malos: malos.size })}
      />
      <PestanasBo grupo="salud" activa="/admin/crons" t={tb} />
      {latidos === null ? (
        <Tarjeta><Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('crons_vista.no_se_pudo_leer_el_pulso')} icono="alert" /></Tarjeta>
      ) : (
        <>
          <FilaKpi columnas={3}>
            <Kpi icono="clock" etiqueta={t('crons_vista.kpi_sin_latir')} valor={<CifraBo valor={sinLatir.length} sinDato={sinDato} />} />
            <Kpi icono="alert" etiqueta={t('crons_vista.kpi_con_fallo')} valor={<CifraBo valor={conFallo.length} sinDato={sinDato} />} />
            <Kpi icono="layers" etiqueta={t('crons_vista.kpi_parciales')} valor={<CifraBo valor={parciales.length} sinDato={sinDato} />} />
          </FilaKpi>

          {guias.length > 0 ? (
            <Tarjeta titulo={t('crons_vista.que_falta_para_que_corran_completos')} clase="mb">
              <Lista>
                {guias.map((g) => (
                  <FilaLista
                    key={g.cron} icono="alert" titulo={nombres[g.cron]}
                    sub={(
                      <>
                        {g.queFalta} {g.quien}
                        <details>
                          <summary>{t('crons_vista.como_arreglarlo')}</summary>
                          <ol>{g.pasos.map((p) => <li key={p}>{p}</li>)}</ol>
                          {g.dicho ? <p>{t('crons_vista.lo_que_el_reloj_dejo_dicho')} {g.dicho}</p> : null}
                        </details>
                      </>
                    )}
                  />
                ))}
              </Lista>
            </Tarjeta>
          ) : null}

          <Tarjeta variante="flush" etiqueta={t('crons_vista.relojes_del_sistema_uno_por_uno')}>
            {/* Un punto por reloj, con los mismos tres grupos de las cifras: los que piden revisión van primero, igual que en la tabla. */}
            {[sinLatir.length, conFallo.length, parciales.length, lista.length - malos.size - parciales.length].filter((n) => n > 0).length > 1 ? <div className="bo-pie">
              <Puntos aria={t('crons_vista.relojes_del_sistema_uno_por_uno')} partes={[
                { etiqueta: t('crons_vista.kpi_sin_latir'), valor: sinLatir.length, tono: 'tinta' },
                { etiqueta: t('crons_vista.kpi_con_fallo'), valor: conFallo.length, tono: 'critico' },
                { etiqueta: t('crons_vista.kpi_parciales'), valor: parciales.length, tono: 'alerta' },
                { etiqueta: tv('crons.al_dia'), valor: lista.length - malos.size - parciales.length, tono: 'claro' },
              ]} />
            </div> : null}
            {porRevisar.length > 0 ? tabla(porRevisar) : null}
            {/* Con algo por revisar, lo que va al día queda plegado; si todo va al día, es la lista. */}
            {alDia.length === 0 ? null : porRevisar.length === 0 ? tabla(alDia) : <Plegado clase="" titulo={tb('sal.tareas_bien', { n: alDia.length })}>{tabla(alDia)}</Plegado>}
          </Tarjeta>
        </>
      )}
    </>
  );
}
