import type { ReactNode } from 'react';
import type { IdiomaFormato } from '@/lib/formato';
import { VENTANAS_MESES, type VentanaMeses } from '@/lib/admin/series_mes';
import { etiquetaMesCorta } from '@/lib/backoffice/periodo';
import { Barras, Linea } from '@/app/ui-proto/graficas';
import { Icono, type NombreIcono } from '@/app/ui-proto/iconos';
import { Chips, Tarjeta } from '@/app/ui-proto/piezas';
import { conParams, type ParamsPagina, type TBo } from './piezas-bo';

// Las gráficas por mes del prototipo (`K().per` + `u.bars`/`u.line`) y las secciones plegadas del back-office. Sin 'use client'.

/** Los chips «3 meses · 6 meses · 12 meses»: viven en la dirección (`?meses=`) y conservan los demás filtros. */
export function SelectorMeses({ base, sp, activo, t }: { base: string; sp: ParamsPagina; activo: VentanaMeses; t: TBo }) {
  return (
    <div className="toolbar mt">
      <Chips etiqueta={t('mes.selector')} items={VENTANAS_MESES.map((n) => ({ href: conParams(base, sp, { meses: n === 12 ? null : String(n), ver: null }), nombre: t('mes.n', { n }), activo: n === activo }))} />
    </div>
  );
}

/** El vacío de una gráfica, en una sola línea: nada de un hueco del alto de la gráfica. */
export function VacioCorto({ titulo, sub, icono = 'chartbar' }: { titulo: ReactNode; sub?: ReactNode; icono?: NombreIcono }) {
  return <p className="bo-corto"><Icono nombre={icono} /><span><b>{titulo}</b>{sub ? <> {sub}</> : null}</span></p>;
}

export interface PuntoMes { periodo: string; barra: number | null; linea?: number | null }

/** Barras por mes y, si la serie trae `linea`, la línea debajo con su leyenda. `null` = no se pudo leer; menos de dos meses = su vacío corto. */
export function GraficaMes({ titulo, puntos, formato, idioma, leyenda, nota, ancho = 820, t }: {
  titulo: string; puntos: PuntoMes[] | null; formato: (v: number) => string; idioma: IdiomaFormato; leyenda?: { barra: string; linea: string }; nota?: ReactNode; ancho?: number; t: TBo;
}) {
  if (puntos === null) return <Tarjeta titulo={titulo}><VacioCorto titulo={t('comun.no_se_pudo_leer')} icono="alert" /></Tarjeta>;
  if (puntos.length < 2) return <Tarjeta titulo={titulo}><VacioCorto titulo={t('mes.vacio')} sub={t('mes.vacio_sub')} /></Tarjeta>;
  const etiquetas = puntos.map((p) => etiquetaMesCorta(p.periodo, idioma));
  const huecos = etiquetas.filter((_, i) => puntos[i].barra === null);
  return (
    <Tarjeta titulo={titulo}>
      <Barras valores={puntos.map((p) => p.barra ?? 0)} etiquetas={etiquetas} ancho={ancho} alto={150} hi={leyenda ? undefined : puntos.length - 1} aria={leyenda?.barra ?? titulo} formato={formato} />
      {leyenda ? (
        <>
          <Linea valores={puntos.map((p) => p.linea ?? 0)} etiquetas={etiquetas} ancho={ancho} alto={120} aria={leyenda.linea} formato={formato} />
          <div className="leyenda"><span><i className="bo-l2" />{t('mes.barras', { que: leyenda.barra })}</span><span><i className="bo-l1" />{t('mes.linea', { que: leyenda.linea })}</span></div>
        </>
      ) : null}
      {huecos.length > 0 ? <p className="muted sm mt">{t('mes.sin_dato', { meses: huecos.join(', ') })}</p> : null}
      {nota ? <p className="muted sm mt">{nota}</p> : null}
    </Tarjeta>
  );
}

/** Una tarjeta plegada: se ve su título y su resumen; el detalle se abre con un toque. */
export function Plegado({ titulo, resumen, clase = 'mt', abierto = false, children }: { titulo: ReactNode; resumen?: ReactNode; clase?: string; abierto?: boolean; children: ReactNode }) {
  return (
    <details className={`card bo-plegado ${clase}`} open={abierto || undefined}>
      <summary><h3>{titulo}</h3>{resumen}<Icono nombre="chev" /></summary>
      <div className="card-b">{children}</div>
    </details>
  );
}
