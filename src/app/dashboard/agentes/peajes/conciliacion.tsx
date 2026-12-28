import { fechaCorta, mxn, numero } from '@/lib/formato';
import type { ResumenCobertura } from '@/lib/likida/peajes/cobertura_bitacora';
import type { ArchivoDesglose, ResumenDesglose } from '@/lib/likida/intake/desglose_peaje';
import type { SuperficiePeajes } from '@/lib/likida/peajes/superficie_perfil';
import { BotonEnlace, Chips, SinDato, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { Barras, BarrasH } from '@/app/ui-proto/graficas';
import { Franja } from '@/app/ui-proto/visual/graficas-visual';
import { BotonCajon, EstadoError } from '../piezas';
import { trVisual } from '../liquidacion/tr-visual';
import { TR_ES, type TAgentes, type TrAgentes } from '../i18n-agentes';
import { BotonConciliar, type AccionConciliar } from './conciliar-desglose';
import { BotonAnular, type AccionAnular } from './anular-desglose';
import { DeclararPeriodo, type AccionPeriodo } from './declarar-periodo';
import { SelectorArchivo } from './selector-archivo';
import { TablaCobros } from './tabla-cobros';
import type { FilaCobro } from './cobros-modelo';

export type FiltroVista = 'sin_conciliar' | 'reclamacion' | 'conciliados' | 'todos';

/** Las opciones del selector de archivo: proveedor o nombre, y su periodo. */
export function opcionesDeArchivo(ds: readonly ArchivoDesglose[], tr: TrAgentes): Array<{ valor: string; rotulo: string }> {
  return ds.map((d) => ({
    valor: d.desgloseId,
    rotulo: [d.proveedor ?? d.archivoNombre ?? tr.t('pjp.archivo'), d.periodoDesde && d.periodoHasta ? `${fechaCorta(d.periodoDesde, tr.idioma)} – ${fechaCorta(d.periodoHasta, tr.idioma)}` : null].filter(Boolean).join(' · '),
  }));
}
const pares = (sufijo: string): Array<[string, string]> => [...new URLSearchParams(sufijo.replace(/^\?/, '')).entries()];

/** Un renglón de descarga: `<a>`, no `<Link>` (son rutas de API que bajan un archivo). */
function Descarga({ href, children }: { href: string; children: React.ReactNode }) {
  return <li><a href={href} className="pj-descarga">{children}</a></li>;
}

export function PestanaConciliacion({
  tr = TR_ES, sufijo, archivos, sel, filtro, busqueda, pagina, reclamados, porDia, porTipo, topCasetas, contraste, periodoOficial, superficie, puedeAnular, conciliar, anular, declararPeriodo, decidir,
}: {
  tr?: TrAgentes; sufijo: string; archivos: ArchivoDesglose[]; sel: ResumenDesglose; filtro: FiltroVista; busqueda: string;
  /** La página de cobros ya leída; `null` = no se pudo leer (y se dice). */
  pagina: { filas: FilaCobro[]; total: number; pagina: number; paginas: number } | null;
  /** Cuántos renglones del archivo ya se reclamaron; `null` = no se pudo leer. */
  reclamados: number | null;
  /** Lo cobrado por día con los filtros puestos; `null` = no se pudo leer completo (nunca una suma parcial). */
  porDia: Array<{ fecha: string; monto: number }> | null;
  /** `null` en las dos = la revisión del archivo no se pudo leer. */
  porTipo: Array<{ etiqueta: string; valor: number }> | null;
  topCasetas: Array<{ etiqueta: string; valor: number }> | null;
  /** B2: contraste con las bitácoras recibidas; ausente = no aplica (hay viajes o no hay bitácoras); `null` = no se pudo leer. */
  contraste?: ResumenCobertura | null;
  periodoOficial: { desde: string | null; hasta: string | null } | null;
  superficie: SuperficiePeajes; puedeAnular: boolean;
  conciliar: AccionConciliar; anular: AccionAnular; declararPeriodo: AccionPeriodo; decidir?: (fd: FormData) => Promise<void>;
}) {
  const t: TAgentes = tr.t;
  const n = (x: number) => numero(x, tr.idioma);
  const v = trVisual(tr.idioma);
  const porComparar = sel.total - sel.cuadra - sel.noCuadra - sel.sinContraparte;
  // Un archivo recién subido, sin ningún cobro comparado, no tiene reparto que enseñar; con cuentas que no dan, tampoco.
  const sinComparar = porComparar < 0 || porComparar === sel.total;
  const base = pares(sufijo);
  const url = (o: { f?: FiltroVista; q?: string; p?: number }) => {
    const u = new URLSearchParams([...base, ['tab', 'conciliacion'], ['desglose', sel.desgloseId]]);
    if ((o.f ?? filtro) !== 'sin_conciliar') u.set('f', o.f ?? filtro);
    if (o.q ?? busqueda) u.set('q', o.q ?? busqueda);
    if (o.p && o.p > 1) u.set('p', String(o.p));
    return `/dashboard/agentes/peajes?${u.toString()}`;
  };
  const ctx = `desglose=${sel.desgloseId}${sufijo ? `&${sufijo.slice(1)}` : ''}`;
  return (
    <>
      {/* Arriba de la lista por decisión del dueño (27-dic-2026), igual que en Liquidaciones: primero las gráficas, después los filtros con su tabla. */}
      <div className="stack mb">
        {sel.total > 0 && !sinComparar && (sel.cuadra === 0 ? (
          <p className="pj-reparto">{v('pj.reparto.cero')} <b>{n(sel.sinContraparte)}</b> {v('pj.reparto.cero_sin_gasto')} <b>{n(sel.noCuadra)}</b> {v('pj.reparto.cero_no_cuadra')}</p>
        ) : (
          <Tarjeta titulo={v('pj.reparto.titulo')}>
            <Franja aria={v('pj.reparto.titulo')} formato={n} total={sel.total} partes={[
              { etiqueta: v('pj.reparto.conciliados'), valor: sel.cuadra, tono: 'ok' },
              { etiqueta: v('pj.reparto.no_cuadra'), valor: sel.noCuadra, tono: 'alerta' },
              { etiqueta: v('pj.reparto.sin_gasto'), valor: sel.sinContraparte, tono: 'medio' },
              ...(porComparar > 0 ? [{ etiqueta: v('pj.reparto.por_revisar'), valor: porComparar, tono: 'claro' as const }] : []),
            ]} />
          </Tarjeta>
        ))}
        <div className="pj-graficas">
          <Tarjeta titulo={t('pjp.g.por_tipo')}>
            {porTipo === null ? <EstadoError>{t('pjp.error_revision')}</EstadoError>
              : porTipo.length === 0 ? <Vacio titulo={t('pjp.sin_diferencias')} sub={t('pjp.g.sin_tipos')} icono="checkc" /> : <BarrasH filas={porTipo} />}
          </Tarjeta>
          {contraste !== undefined && (
            <Tarjeta titulo={t('pjp.b.titulo')}>
              {contraste === null ? <EstadoError>{t('pjp.b.error')}</EstadoError> : (
                <div className="stack">
                  <BarrasH filas={([['una', contraste.una], ['varias', contraste.varias], ['ninguna', contraste.ninguna], ['sin_unidad', contraste.sinUnidad]] as const)
                    .filter(([k, v]) => k !== 'sin_unidad' || v > 0).map(([k, v]) => ({ etiqueta: t(`pjp.b.${k}`), valor: v }))} />
                  <p className="muted sm">{t('pjp.b.nota')}</p>
                </div>
              )}
            </Tarjeta>
          )}
          {porDia === null ? <Tarjeta titulo={t('pjp.g.por_dia')}><EstadoError>{t('pjp.g.error_por_dia')}</EstadoError></Tarjeta> : porDia.length > 1 && (
            <Tarjeta titulo={t('pjp.g.por_dia')}>
              <Barras valores={porDia.map((d) => d.monto)} etiquetas={porDia.map((d) => d.fecha.slice(8))} ancho={820} alto={130} hi={porDia.length - 1}
                formato={(v) => mxn(v, tr.idioma)} aria={t('pjp.g.por_dia_aria', { desde: fechaCorta(porDia[0].fecha, tr.idioma), hasta: fechaCorta(porDia[porDia.length - 1].fecha, tr.idioma) })} />
            </Tarjeta>
          )}
          <Tarjeta titulo={t('pjp.casetas_top')}>
            {topCasetas === null ? <EstadoError>{t('pjp.error_revision')}</EstadoError>
              : topCasetas.length === 0 ? <Vacio titulo={t('pjp.sin_diferencias')} sub={t('pjp.sin_diferencias_sub')} icono="checkc" /> : <BarrasH filas={topCasetas} />}
          </Tarjeta>
        </div>
      </div>
      <div className="toolbar">
        <Chips etiqueta={t('pjp.filtro_estado')} items={[
          { href: url({ f: 'sin_conciliar' }), nombre: t('pjp.f.sin_conciliar'), n: sel.noCuadra + sel.sinContraparte, activo: filtro === 'sin_conciliar' },
          { href: url({ f: 'reclamacion' }), nombre: t('pjp.f.reclamacion'), n: reclamados, activo: filtro === 'reclamacion' },
          { href: url({ f: 'conciliados' }), nombre: t('pjp.f.conciliados'), n: sel.cuadra, activo: filtro === 'conciliados' },
          { href: url({ f: 'todos' }), nombre: t('pjp.f.todos'), n: sel.total, activo: filtro === 'todos' },
        ]} />
        <span className="sp" />
        <SelectorArchivo opciones={opcionesDeArchivo(archivos, tr)} valor={sel.desgloseId} busqueda={busqueda}
          ocultos={[...base, ['tab', 'conciliacion'], ...(filtro !== 'sin_conciliar' ? [['f', filtro] as [string, string]] : [])]} />
        <BotonCajon id="archivo-peaje" tamano="md" titulo={t('pjp.archivo')} disparador={t('pjp.archivo')}>
          <div className="stack">
            <dl className="kv">
              <dt>{t('pjp.a.nombre')}</dt><dd className="pj-parte">{sel.archivoNombre ?? <SinDato />}</dd>
              <dt>{t('pjp.a.cobros')}</dt><dd>{n(sel.total)}</dd>
            </dl>
            <DeclararPeriodo declarar={declararPeriodo} desgloseId={sel.desgloseId} desde={periodoOficial?.desde ?? null} hasta={periodoOficial?.hasta ?? null} />
            <div className="row">
              <BotonConciliar conciliar={conciliar} desgloseId={sel.desgloseId} />
              {puedeAnular && <BotonAnular anular={anular} desgloseId={sel.desgloseId} />}
            </div>
            <ul className="lista pj-descargas" aria-label={t('pjp.descargas')}>
              <Descarga href={`/api/export/peajes-revision?${ctx}`}>{t('pjp.x.revision')}</Descarga>
              <Descarga href={`/api/export/peajes-candidatos?${ctx}`}>{t('pjp.x.reclamacion')}</Descarga>
              <Descarga href={`/api/export/peajes-vinculos?${ctx}`}>{t('pjp.x.vinculos')}</Descarga>
              {superficie.bitacoraEstimulo && sel.cuadra > 0 && <Descarga href={`/api/export/bitacora-peaje?${ctx}`}>{t('peajes.vista.bitacora_rmf_9_1_8')}</Descarga>}
              {superficie.bitacoraEstimulo && <Descarga href={`/api/export/bitacora-conciliada?${ctx}`}>{t('peajes.vista.bitacora_conciliada_csv')}</Descarga>}
            </ul>
            {superficie.bitacoraEstimulo && sel.cuadra === 0 && <p className="muted sm">{t('peajes.vista.la_bitacora_rmf_9_1')}</p>}
          </div>
        </BotonCajon>
      </div>
      <div className="stack">
          {pagina === null ? <section className="card flush" aria-label={t('pjp.tabla')}><div className="pj-vacio"><EstadoError>{t('pjp.error_cobros')}</EstadoError></div></section> : (
            <TablaCobros filas={pagina.filas} desglose={sel.desgloseId} decidir={decidir}
              vacio={busqueda ? { titulo: t('pjp.vacio_busqueda') } : filtro === 'sin_conciliar' ? { titulo: t('pjp.todo_cuadra'), sub: t('pjp.todo_cuadra_sub') } : { titulo: t('pjp.vacio_filtro') }} />
          )}
        {pagina !== null && pagina.paginas > 1 && (
          <nav className="row" aria-label={t('pjp.paginas')}>
            <span className="muted sm">{t('pjp.pagina', { p: n(pagina.pagina), total: n(pagina.paginas), n: n(pagina.total) })}</span><span className="sp" />
            {pagina.pagina > 1 && <BotonEnlace tam="sm" href={url({ p: pagina.pagina - 1 })}>{t('rest.anterior')}</BotonEnlace>}
            {pagina.pagina < pagina.paginas && <BotonEnlace tam="sm" href={url({ p: pagina.pagina + 1 })}>{t('rest.siguiente')}</BotonEnlace>}
          </nav>
        )}
      </div>
    </>
  );
}
