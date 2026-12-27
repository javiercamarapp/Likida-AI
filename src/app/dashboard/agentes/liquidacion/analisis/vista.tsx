import { Aviso } from '../../piezas/basicas';
import { Boton, BotonEnlace, Chips, FilaKpi, Kpi, Rejilla, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { BarrasH } from '@/app/ui-proto/graficas';
import { Periodos, type PanelPeriodo } from '@/app/ui-proto/graficas-cliente';
import { fechaMx, mxn, numero, porcentaje } from '@/lib/formato';
import { RANGOS, type Analisis, type RangoAnalisis } from '@/lib/likida/liquidacion_externa/analisis';
import { Cascada, suman } from '@/app/ui-proto/visual/graficas-visual';
import { CuadreLiquidaciones } from '../cuadre';
import { trVisual } from '../tr-visual';
import { TR_ES, type TrAgentes } from '@/app/dashboard/agentes/i18n-agentes';

export const RUTA_ANALISIS = '/dashboard/agentes/liquidacion/analisis';
const POR_PAGINA = 25;
const TOP = 8;
const TIPOS = ['foraneo', 'local', 'rabon'] as const;

export type SpAnalisis = { tenant?: string; vista?: string; rol?: string; r?: string; desde?: string; hasta?: string; tipo?: string; q?: string; p?: string };
export interface FiltrosAnalisis { desde: string | null; hasta: string | null; tipo: string | null; q: string; pagina: number }

const fecha = (v: string | undefined) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) ? v : null);
/** Lo que llega en la dirección, validado: lo que no se entiende se ignora. */
export function leerFiltros(sp: SpAnalisis): FiltrosAnalisis {
  return {
    desde: fecha(sp.desde), hasta: fecha(sp.hasta), tipo: TIPOS.find((t) => t === sp.tipo) ?? null,
    q: typeof sp.q === 'string' ? sp.q.trim().slice(0, 80) : '', pagina: Math.max(1, Math.trunc(Number(sp.p)) || 1),
  };
}
const llano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function VistaAnalisis({ datos, filtros, rango, contexto, paneles, hrefOperador, rutaPadre, tr = TR_ES }: {
  datos: Analisis | null; filtros: FiltrosAnalisis; rango: RangoAnalisis | null; contexto: Array<[string, string]>;
  paneles: PanelPeriodo[]; hrefOperador: ((id: string) => string) | null; rutaPadre: string; tr?: TrAgentes;
}) {
  const { t, idioma } = tr;
  const n = (v: number) => numero(v, idioma);
  const fechas: Array<[string, string]> = rango ? (rango === 'todo' ? [] : [['r', rango]]) : [...(filtros.desde ? [['desde', filtros.desde] as [string, string]] : []), ...(filtros.hasta ? [['hasta', filtros.hasta] as [string, string]] : [])];
  const deTipo: Array<[string, string]> = filtros.tipo ? [['tipo', filtros.tipo]] : [];
  const url = (...extra: Array<[string, string]>) => { const q = new URLSearchParams([...contexto, ...extra]).toString(); return `${RUTA_ANALISIS}${q ? `?${q}` : ''}`; };
  const rotuloTipo = (x: string | null) => (x === 'foraneo' || x === 'local' || x === 'rabon' ? t(`ana.t.${x}`) : t('ana.t.otro'));

  const barra = (
    <>
      <div className="toolbar">
        <Chips etiqueta={t('ana.fechas')} items={RANGOS.map((r) => ({ href: url(...(r === 'todo' ? [] : [['r', r] as [string, string]]), ...deTipo), nombre: t(`ana.r.${r}`), activo: rango === r }))} />
        <span className="sp" />
        <form method="get" action={RUTA_ANALISIS} className="row">
          {[...contexto, ...deTipo].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input className="inp" type="date" name="desde" defaultValue={filtros.desde ?? ''} aria-label={t('ana.desde')} />
          <input className="inp" type="date" name="hasta" defaultValue={filtros.hasta ?? ''} aria-label={t('ana.hasta')} />
          <Boton type="submit">{t('ana.ver')}</Boton>
        </form>
      </div>
      <div className="toolbar">
        <Chips etiqueta={t('ana.tipos')} items={[
          { href: url(...fechas), nombre: t('ana.t.todos'), activo: filtros.tipo === null },
          ...TIPOS.map((x) => ({ href: url(...fechas, ['tipo', x]), nombre: t(`ana.t.${x}`), activo: filtros.tipo === x })),
        ]} />
      </div>
    </>
  );
  if (datos === null) return <>{barra}<Aviso tono="error">{t('ana.error')}</Aviso></>;
  if (datos.n === 0) return <>{barra}<Tarjeta><Vacio icono="receipt" titulo={t('ana.sin')} /><p className="mt-s"><BotonEnlace href={rutaPadre}>{t('liqp.tab.desgloses')}</BotonEnlace></p></Tarjeta></>;

  const enPesos = datos.n - datos.otraMoneda;
  const encontrados = filtros.q ? datos.operadores.filter((o) => llano(o.operador ?? '').includes(llano(filtros.q))) : datos.operadores;
  const paginas = Math.max(1, Math.ceil(encontrados.length / POR_PAGINA));
  const p = Math.min(filtros.pagina, paginas);
  const deQ: Array<[string, string]> = filtros.q ? [['q', filtros.q]] : [];
  const pagina = (i: number) => `${url(...fechas, ...deTipo, ...deQ, ['p', String(i)])}#operadores`;
  // Pesos completos también arriba del millón: aquí se vienen a leer los importes, no una abreviatura.
  const pesos = (v: number) => mxn(Math.round(v), idioma).replace('.00', '');
  const v = trVisual(idioma);
  // El neto guardado y los conceptos vienen de renglones distintos: si la cuenta no da, no se dibuja.
  const cuentaDa = datos.percepciones > 0 && suman([datos.percepciones, -datos.deducciones], datos.neto);
  return (
    <div className="liqp-ana">
      {barra}
      <FilaKpi>
        <Kpi tono="dark" icono="wallet" etiqueta={t('ana.neto')} valor={mxn(datos.neto, idioma)} sub={t('ana.neto_sub', { n: n(datos.n), e: n(datos.enviadas) })} />
        <Kpi icono="chartbar" etiqueta={t('ana.prom')} valor={enPesos > 0 ? mxn(datos.neto / enPesos, idioma) : '—'} sub={t('ana.prom_sub', { n: n(datos.operadores.length) })} />
        <Kpi icono="plus" etiqueta={t('ana.per')} valor={mxn(datos.percepciones, idioma)} />
        <Kpi icono="percent" etiqueta={t('ana.ded')} valor={mxn(datos.deducciones, idioma)} sub={datos.percepciones > 0 ? t('ana.ded_sub', { pct: porcentaje((datos.deducciones / datos.percepciones) * 100, 0, idioma) }) : undefined} />
      </FilaKpi>
      {datos.otraMoneda > 0 ? <p className="muted sm mt-s">{t('ana.otra', { n: n(datos.otraMoneda) })}</p> : null}
      <div className="grid g2 mt liqp-par">
        {cuentaDa ? (
          <Tarjeta titulo={v('liq.cascada.titulo')}>
            <Cascada aria={v('liq.cascada.titulo')} formato={(x) => mxn(x, idioma)} inicio={{ etiqueta: t('ana.per'), valor: datos.percepciones }}
              pasos={[{ etiqueta: t('ana.ded'), valor: -datos.deducciones }]} fin={{ etiqueta: v('liq.cascada.fin'), valor: datos.neto }} />
          </Tarjeta>
        ) : null}
        <Tarjeta titulo={t('cua.titulo')}><CuadreLiquidaciones conBarra datos={datos} conMonto tr={tr} /></Tarjeta>
      </div>
      {paneles.length > 0 ? (
        <Tarjeta titulo={t('ana.hist')} clase="mt"><Periodos paneles={paneles} inicial={paneles.some((x) => x.clave === 'semana') ? 'semana' : paneles[0].clave} etiqueta={t('ana.hist')} /></Tarjeta>
      ) : null}
      <Rejilla cols="g3" clase="mt">
        <Tarjeta titulo={t('ana.por_tipo')}><BarrasH filas={datos.porTipo.map((x) => ({ etiqueta: rotuloTipo(x.etiqueta), valor: x.valor }))} formato={pesos} /></Tarjeta>
        <Tarjeta titulo={t('ana.top_per')}><BarrasH filas={datos.percepcionesDe.slice(0, TOP)} formato={pesos} /></Tarjeta>
        <Tarjeta titulo={t('ana.top_ded')}><BarrasH filas={datos.deduccionesDe.slice(0, TOP)} formato={pesos} /></Tarjeta>
      </Rejilla>
      <section id="operadores" className="mt">
        <form method="get" action={`${RUTA_ANALISIS}#operadores`} className="toolbar" role="search">
          <h2>{t('ana.ops')}</h2>
          <span className="sp" />
          {[...contexto, ...fechas, ...deTipo].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <input className="inp" type="search" name="q" defaultValue={filtros.q} maxLength={80} placeholder={t('ana.buscar')} aria-label={t('ana.buscar')} />
          <Boton type="submit">{t('ana.buscar_b')}</Boton>
        </form>
        <Tarjeta variante="flush">
          <Tabla etiqueta={t('ana.ops')} vacio={{ titulo: t('ana.sin') }}
            columnas={[{ titulo: t('ana.c.op'), movil: 'a' }, { titulo: t('ana.c.tipo'), movil: 'c' }, { titulo: t('ana.c.n'), num: true, movil: 'no' }, { titulo: t('ana.c.neto'), num: true, movil: 'b' }, { titulo: t('ana.c.prom'), num: true, movil: 'no' }, { titulo: t('ana.c.ult') }]}
            filas={encontrados.slice((p - 1) * POR_PAGINA, p * POR_PAGINA).map((o) => ({
              clave: o.operadorId, href: hrefOperador?.(o.operadorId),
              celdas: [o.operador ?? '—', rotuloTipo(o.tipo), n(o.n), mxn(o.neto, idioma), mxn(o.neto / o.n, idioma), fechaMx(o.ultima, idioma)],
            }))} />
        </Tarjeta>
        <nav className="row mt-s" aria-label={t('ana.ops')}>
          <span className="muted sm">{t('ana.pag', { p: n(p), t: n(paginas), n: n(encontrados.length) })}</span><span className="sp" />
          {p > 1 ? <BotonEnlace tam="sm" href={pagina(p - 1)}>{t('ana.ant')}</BotonEnlace> : null}
          {p < paginas ? <BotonEnlace tam="sm" href={pagina(p + 1)}>{t('ana.sig')}</BotonEnlace> : null}
        </nav>
      </section>
    </div>
  );
}
