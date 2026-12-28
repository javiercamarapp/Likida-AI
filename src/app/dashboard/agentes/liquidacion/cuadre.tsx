import { Enlace } from '@/app/ui-proto/piezas';
import { mxn, numero, porcentaje } from '@/lib/formato';
import type { Analisis, GrupoCuadre } from '@/lib/likida/liquidacion_externa/analisis';
import type { TrAgentes } from '@/app/dashboard/agentes/i18n-agentes';
import type { TonoParte } from '@/app/ui-proto/visual/graficas-visual';
import { trVisual } from './tr-visual';

/** El color de cada grupo en la barra; la palabra siempre va en su renglón de la tabla, que hace de leyenda. */
const TONO: Record<GrupoCuadre, TonoParte> = { enviada: 'ok', cola: 'medio', negativo: 'critico', otro: 'alerta', fallida: 'tinta', descartada: 'claro', no_enviada: 'claro' };

/**
 * El cuadre: cada bitácora en UN grupo (enviada, por salir, en revisión, sin entregar, no enviada), con cuántas son, qué parte y su monto. La última
 * fila es la suma, y es el mismo total de «Análisis». Las canceladas van DEBAJO del total: no se suman. Sin acceso al dinero no lleva montos.
 */
export function CuadreLiquidaciones({ datos, conMonto, href, tr, conBarra = false }: {
  datos: Pick<Analisis, 'cuadre' | 'n' | 'neto' | 'canceladas'>; conMonto: boolean; tr: TrAgentes;
  /** A dónde lleva cada grupo, si quien mira lo puede abrir. */
  href?: Partial<Record<GrupoCuadre, string | null>>;
  /** La barra de proporciones arriba de la tabla, con la marca de color en cada renglón. */
  conBarra?: boolean;
}) {
  const { t, idioma } = tr;
  const n = (v: number) => numero(v, idioma);
  const pct = (v: number) => porcentaje(v, 1, idioma);
  const extra = datos.cuadre.find((p) => p.grupo === 'enviada')?.extraordinarias ?? 0;
  return (
    <>
      {conBarra && datos.n > 0 ? (
        <div className="vz-franja-b liqp-franja" role="img" aria-label={`${trVisual(idioma)('liq.cuadre.aria')}: ${datos.cuadre.map((p) => `${t(`cua.g.${p.grupo}`)} ${n(p.n)}`).join(', ')}`}>
          {datos.cuadre.map((p, i) => (p.n > 0 ? <i key={p.grupo} className={`vz-t-${TONO[p.grupo]}`} style={{ ['--i' as string]: i, flexGrow: p.n }} title={`${t(`cua.g.${p.grupo}`)}: ${n(p.n)}`} /> : null))}
        </div>
      ) : null}
      <table className="cuadre" aria-label={t('cua.titulo')}>
        <thead className="sr"><tr><th scope="col">{t('cua.estado')}</th><th scope="col">{t('ana.c.n')}</th><th scope="col">%</th>{conMonto ? <th scope="col">{t('cua.monto')}</th> : null}</tr></thead>
        <tbody>
          {datos.cuadre.map((p) => {
            const a = href?.[p.grupo];
            return (
              <tr key={p.grupo}>
                <th scope="row">{conBarra ? <i className={`liqp-marca vz-t-${TONO[p.grupo]}`} aria-hidden="true" /> : null}{a ? <Enlace href={a}>{t(`cua.g.${p.grupo}`)}</Enlace> : t(`cua.g.${p.grupo}`)}</th>
                <td>{n(p.n)}</td><td>{pct(p.pct)}</td>{conMonto ? <td>{mxn(p.neto, idioma)}</td> : null}
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><th scope="row">{t('cua.total')}</th><td>{n(datos.n)}</td><td>{pct(datos.n > 0 ? 100 : 0)}</td>{conMonto ? <td>{mxn(datos.neto, idioma)}</td> : null}</tr></tfoot>
      </table>
      {datos.canceladas ? <p className="muted sm mt-s">{conMonto ? t('cua.canceladas_monto', { n: n(datos.canceladas.n), monto: mxn(datos.canceladas.neto, idioma) }) : t('cua.canceladas', { n: n(datos.canceladas.n) })}</p> : null}
      {extra > 0 ? <p className="muted sm mt-s">{t('cua.extra', { n: n(extra) })}</p> : null}
    </>
  );
}
