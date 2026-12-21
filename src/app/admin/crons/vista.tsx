import { uniformes } from '@/app/admin/cifras-uniformes';
import { fechaHoraMx } from '@/lib/formato';
import { CRONS, type CronId, type LatidoDetallado } from '@/lib/admin/salud';
import { Aviso, Disclosure, EstadoError, StatusChip, Tarjeta, type TonoEstado } from '../../ui-v2/componentes';
import { BarList } from '../../ui-v2/graficas';
import { observadas } from '../sello-observado';
import { TablaLista, type ColumnaTabla } from '../../ui-v2/datos';
import { EsqueletoTablaMaestra } from '../../ui-v2/esqueletos';
import {
  nombreReloj, oficioReloj, cadaCuanto, desdeHace, guiaDeArreglo, porQueNoCorrio, resumenDetalle, resumenRelojes,
} from './estado-relojes';
import '../sistema.css';
import '../resumen.css';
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
 * y se APAGA en Observabilidad, que es donde vive la palanca.
 */

/**
 * El veredicto de `juzgarLatido` como chip. `sin_latido` es ÁMBAR y no rojo a propósito: significa «nunca escribió», que tanto puede ser
 * un reloj recién nacido como uno que no PUEDE escribir. No es lo mismo que `vencido`, donde sí consta que latía y dejó de hacerlo.
 */
const chipSalud = (t: TSistema = T_SISTEMA_ES): Record<LatidoDetallado['estado'], { tono: TonoEstado; etiqueta: string }> => ({
  ok: { tono: 'ok', etiqueta: t('crons_vista.latiendo') },
  vencido: { tono: 'bad', etiqueta: t('crons_vista.no_late') },
  sin_latido: { tono: 'warn', etiqueta: t('crons_vista.nunca_latio') },
});

/** Lo que el propio reloj dijo de su última pasada. */
const chipUltimo = (t: TSistema = T_SISTEMA_ES): Record<string, { tono: TonoEstado; etiqueta: string }> => ({
  ok: { tono: 'ok', etiqueta: 'OK' },
  parcial: { tono: 'warn', etiqueta: t('observabilidad.parcial') },
  saltado: { tono: 'neutral', etiqueta: t('crons_vista.saltado') },
  fallo: { tono: 'bad', etiqueta: t('observabilidad.fallo') },
});

type Fila = { cron: CronId; l: LatidoDetallado };

const columnasTr = (t: TSistema = T_SISTEMA_ES, idioma?: Idioma): ColumnaTabla<Fila>[] => ([
  {
    id: 'reloj', titulo: t('crons_vista.reloj'), principal: true,
    celda: (x) => <>{nombreReloj(t)[x.cron]}<span className="adm-sis-sub">{oficioReloj(t)[x.cron]}</span></>,
  },
  { id: 'cadencia', titulo: t('crons_vista.cadencia'), corta: true, celda: (x) => cadaCuanto(x.l.cadenciaMs, t) },
  { id: 'pulso', titulo: t('crons_vista.pulso'), celda: (x) => <StatusChip tono={chipSalud(t)[x.l.estado].tono}>{chipSalud(t)[x.l.estado].etiqueta}</StatusChip> },
  {
    id: 'ultimo', titulo: t('crons_vista.ultimo_latido'),
    // La fecha exacta ARRIBA y el «hace» debajo: el «hace» se lee de un golpe, la fecha es la que se pega en un reporte.
    celda: (x) => <>{x.l.ultimoLatido === null ? '—' : fechaHoraMx(x.l.ultimoLatido, idioma)}<span className="adm-sis-sub">{desdeHace(x.l.haceMin, t)}</span></>,
  },
  {
    id: 'resultado', titulo: t('crons_vista.como_le_fue'),
    celda: (x) => (x.l.ultimoEstado === null ? '—' : <StatusChip tono={chipUltimo(t)[x.l.ultimoEstado]?.tono ?? 'neutral'}>{chipUltimo(t)[x.l.ultimoEstado]?.etiqueta ?? x.l.ultimoEstado}</StatusChip>),
  },
  {
    id: 'porque', titulo: t('crons_vista.por_que'),
    celda: (x) => { const p = porQueNoCorrio(x.l, t); return p.causa === 'ninguna' ? '—' : <span className="adm-sis-celda-una" title={p.texto}>{p.texto}</span>; },
  },
]);

export function VistaCrons({ latidos, t = T_SISTEMA_ES, idioma }: { latidos: Record<CronId, LatidoDetallado> | null; t?: TSistema; idioma?: Idioma }) {
  const lista: Fila[] = latidos === null ? [] : CRONS.map((c) => ({ cron: c, l: latidos[c] }));
  const { sinLatir, conFallo, parciales } = resumenRelojes(lista);
  const malos = [...sinLatir, ...conFallo];
  const guias = lista.map((x) => guiaDeArreglo(x.cron, x.l, t)).filter((g) => g !== null);
  // Una columna que sale vacía («—» en todas las filas) no se pinta: no dice nada y estrecha las que sí.
  // Edad del último latido como % de su propia cadencia (100 % = tocaba latir ya): lectura derivada de `cron_latido`, que solo guarda el
  // último pulso — no hay historial de corridas que graficar. «Nunca latió» queda sin dato («—»), jamás como 0 %. Los 8 más viejos.
  const edades = lista
    .map((x) => ({ ...x, pct: x.l.haceMin === null ? null : Math.round(((x.l.haceMin * 60_000) / x.l.cadenciaMs) * 100) }))
    .sort((a, b) => (b.pct ?? Infinity) - (a.pct ?? Infinity))
    .slice(0, 8);
  const hayResultado = lista.some((x) => x.l.ultimoEstado !== null);
  const columnas = columnasTr(t, idioma).filter((c) => hayResultado || c.id !== 'resultado');

  return (
    <EsqueletoTablaMaestra
      titulo={t('crons_vista.relojes')}
      // El rótulo cuenta lo MEDIDO, no una meta. `CRONS.length` sale de la misma constante que vercel.json cruza en `salud.test.ts`.
      apoyo={latidos === null
        ? t('crons_vista.los_procesos_programados_del_sistema_cuando')
        : t('f4f.relojes_frase', { ok: CRONS.length - new Set(malos).size, total: CRONS.length, malos: new Set(malos).size })}
      cifras={latidos === null ? undefined : observadas(uniformes([
        { etiqueta: t('crons_vista.kpi_sin_latir'), valor: sinLatir.length, formato: 'entero', tono: sinLatir.length > 0 ? 'bad' : undefined },
        { etiqueta: t('crons_vista.kpi_con_fallo'), valor: conFallo.length, formato: 'entero', tono: conFallo.length > 0 ? 'bad' : undefined },
        { etiqueta: t('crons_vista.kpi_parciales'), valor: parciales.length, formato: 'entero', tono: parciales.length > 0 ? 'warn' : undefined },
      ]), t('a1r4.observado'))}
    >
      {latidos === null ? (
        <EstadoError reintentar>{t('crons_vista.no_se_pudo_leer_el_pulso')}</EstadoError>
      ) : (
        <>
            {/* Fase 6b: si ningún reloj ha latido, la gráfica serían barras vacías con «nunca»; la tabla de abajo ya lo dice. */}
            {edades.some((x) => x.pct !== null) ? <Tarjeta titulo={t('crons_vista.grafica_edad')}>
              <BarList
                etiqueta={t('crons_vista.grafica_edad')}
                maximo={100}
                items={edades.map((x) => ({
                  clave: x.cron,
                  etiqueta: nombreReloj(t)[x.cron],
                  valor: x.pct,
                  texto: x.pct === null ? undefined : t('crons_vista.pct_cadencia', { n: x.pct }),
                  nota: desdeHace(x.l.haceMin, t),
                }))}
              />
            </Tarjeta> : null}

          {guias.length > 0 ? (
            <Tarjeta titulo={t('crons_vista.que_falta_para_que_corran_completos')}>
              {guias.map((g) => (
                <Aviso key={g.cron} tono="warn" titulo={nombreReloj(t)[g.cron]}>
                  {g.queFalta} {g.quien}
                  <Disclosure titulo={t('crons_vista.como_arreglarlo')} variante="linea">
                    <ol className="adm-sis-guia">
                      {g.pasos.map((p) => <li key={p}>{p}</li>)}
                    </ol>
                    {g.dicho ? <p className="adm-sis-nota">{t('crons_vista.lo_que_el_reloj_dejo_dicho')}{' '}{g.dicho}</p> : null}
                  </Disclosure>
                </Aviso>
              ))}
            </Tarjeta>
          ) : null}

          <Tarjeta titulo={t('crons_vista.uno_por_uno')}>
            <TablaLista<Fila>
              etiqueta={t('crons_vista.relojes_del_sistema_uno_por_uno')} columnas={columnas} filas={lista} idFila={(x) => x.cron} base="/admin/crons" params={{}}
            />
          </Tarjeta>
        </>
      )}
    </EsqueletoTablaMaestra>
  );
}
