import type { ReactNode } from 'react';
import '../../agentes/liquidacion/proto.css';
import { fechaCorta, fechaHoraMx, fechaMx, numero } from '@/lib/formato';
import { importe } from '@/lib/likida/liquidacion_externa/presentacion';
import { telefonoVisible } from '@/lib/likida/operador_sin_telefono';
import type { EstadoBitacoraFicha, FilaBitacoraFicha, LecturaFicha } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { BotonEnlace, EncabezadoPagina, FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { AvisoCompacto, EstadoError } from '../../agentes/piezas';
import { iniciales } from '../vista';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FICHA DEL OPERADOR (30-nov-2026): datos, historial de bitácoras y perfil calculado.
//
// Sin dinero para quien no ve el área `dinero` (`conDinero`): ni neto por bitácora, ni neto promedio/mínimo/máximo, ni el Excel
// (lleva los importes). Lo demás —cuántas, cuándo, estado, conceptos habituales, unidades, retenciones y extraordinarias— no es
// dinero y sí se enseña. Todo el texto sale del diccionario `operacion` (`opf.*`).
// ═══════════════════════════════════════════════════════════════════════════

const TONO: Record<EstadoBitacoraFicha, TonoInsignia> = {
  enviada: 'ok', liberada: 'ok', retenida: 'alerta', pendiente: 'alerta', descartada: 'gris', por_enviar: 'gris', omitida: 'gris',
};

const qs = (contexto: Array<[string, string]>, extra: Array<[string, string]> = []): string => {
  const p = new URLSearchParams([...contexto, ...extra]).toString();
  return p ? `?${p}` : '';
};

export function FichaOperador({ lectura, contexto, conDinero, puedeEditar, verLiquidaciones, jornada = null, tr = TR_OPERACION_ES }: {
  lectura: LecturaFicha;
  contexto: Array<[string, string]>;
  /** ¿El rol ve el área `dinero`? Sin ella no llega ni un importe (ya vienen en `null` desde el servidor). */
  conDinero: boolean;
  /** `puedeEditarCatalogoOperativo`: el enlace a la forma de edición del registro. */
  puedeEditar: boolean;
  /** ¿El rol abre Liquidaciones? Sin eso, la bitácora no enlaza a su detalle. */
  verLiquidaciones: boolean;
  /** La sección de jornada (`jornada.tsx`), o `null` si este rol o el perfil de la flota no la abre. */
  jornada?: ReactNode;
  tr?: TrOperacion;
}) {
  const { t, idioma } = tr;
  const volver = <BotonEnlace href={`/dashboard/operadores${qs(contexto)}`} variante="g">{t('opf.volver')}</BotonEnlace>;

  if (lectura.estado !== 'ok') {
    return (
      <div className="liqp anim">
        <EncabezadoPagina titulo={t('opf.titulo')} sub={t('opf.apoyo')} acciones={volver} />
        <Tarjeta>
          {lectura.estado === 'error'
            ? <EstadoError reintentar>{t('opf.error')}</EstadoError>
            : <Vacio icono="user" titulo={t('opf.no_encontrado')} sub={t('opf.no_encontrado.texto')} />}
        </Tarjeta>
      </div>
    );
  }

  const { operador: o, perfil, filas } = lectura;
  const telefono = telefonoVisible(o.telefono);
  const hrefEditar = `/dashboard/operadores${qs(contexto, [['q', o.nombre.slice(0, 60)], ['editar', o.id]])}`;
  const hrefDetalle = (f: FilaBitacoraFicha) => `/dashboard/agentes/liquidacion/atencion${qs(contexto, [['estado', 'todas'], ['det', `liq:${f.liquidacionId}`]])}#detalle-atencion`;
  const n = (v: number) => numero(v, idioma);
  return (
    <div className="liqp anim">
      <EncabezadoPagina
        titulo={<span className="liqp-persona"><span className="av liqp-av" aria-hidden="true">{iniciales(o.nombre)}</span>{o.nombre || t('opf.titulo')}</span>}
        sub={t('opf.apoyo')}
        acciones={<>{volver}{puedeEditar ? <BotonEnlace href={hrefEditar} variante="p">{t('opf.editar')}</BotonEnlace> : null}</>}
      />
      {perfil !== null && perfil.bitacoras > 0 ? (
        <FilaKpi columnas={conDinero && perfil.netoPromedio !== null ? 4 : 3}>
          <Kpi tono="dark" etiqueta={t('opf.p.bitacoras')} icono="book" valor={n(perfil.bitacoras)} sub={perfil.ultima ? `${t('opf.p.ultima')}: ${fechaHoraMx(perfil.ultima)}` : undefined} />
          {conDinero && perfil.netoPromedio !== null ? (
            <Kpi etiqueta={t('opf.p.promedio')} icono="wallet" valor={importe(perfil.netoPromedio, perfil.moneda)}
              sub={`${t('opf.p.minimo')} ${importe(perfil.netoMinimo ?? 0, perfil.moneda)} · ${t('opf.p.maximo')} ${importe(perfil.netoMaximo ?? 0, perfil.moneda)}`} />
          ) : null}
          <Kpi etiqueta={t('opf.p.retenciones')} icono="pause" valor={n(perfil.retenciones)} />
          <Kpi etiqueta={t('opf.p.extraordinarias')} icono="bolt" valor={n(perfil.extraordinarias)} />
        </FilaKpi>
      ) : null}
      <div className="grid g2 mt">
        <Tarjeta titulo={t('opf.datos')} accion={<Insignia tono={o.activo ? 'ok' : 'gris'}>{o.activo ? t('op.activo') : t('op.inactivo')}</Insignia>}>
          <dl className="liqp-datos">
            <div><dt>{t('opf.numero')}</dt><dd>{o.numeroEmpleado ?? '—'}</dd></div>
            <div><dt>{t('opf.tipo')}</dt><dd>{lectura.tipoOperador ?? '—'}</dd></div>
            <div><dt>{t('opf.correo')}</dt><dd>{o.correo ?? t('opf.sin_dato')}</dd></div>
            <div><dt>{t('opf.telefono')}</dt><dd>{telefono ?? t('opf.sin_dato')}</dd></div>
            <div><dt>{t('opf.alta')}</dt><dd>{o.altaEn ? fechaMx(o.altaEn.slice(0, 10)) : '—'}</dd></div>
          </dl>
        </Tarjeta>
        <Tarjeta titulo={t('opf.perfil')}>
          {perfil === null ? <AvisoCompacto tono="warn" resumen={t('opf.perfil.error')} /> : perfil.bitacoras === 0 ? <p className="muted">{t('opf.perfil.vacio')}</p> : (
            <dl className="liqp-datos">
              <div><dt>{t('opf.p.primera')}</dt><dd>{perfil.primera ? fechaHoraMx(perfil.primera) : '—'}</dd></div>
              <div><dt>{t('opf.p.unidades')}</dt><dd>{perfil.unidades.length > 0 ? perfil.unidades.join(', ') : '—'}</dd></div>
              <div><dt>{t('opf.p.por_mes')}</dt><dd>{perfil.porMes.map((m) => <span key={m.mes} className="liqp-ayuda">{m.mes} <span className="muted">{t('opf.p.n_bitacoras', { n: n(m.n) })}</span></span>)}</dd></div>
              <div className="liqp-ancho"><dt>{t('opf.p.conceptos')}</dt><dd>{perfil.conceptos.length === 0 ? '—' : perfil.conceptos.map((c) => <span key={c.concepto} className="liqp-ayuda">{c.concepto} <span className="muted">{t('opf.p.en_n', { n: n(c.veces), total: n(perfil.bitacoras) })}</span></span>)}</dd></div>
            </dl>
          )}
        </Tarjeta>
      </div>
      {jornada}
      <Tarjeta id="historial" variante="flush" clase="mt liqp-sec" titulo={t('opf.historial')}>
        {filas.length === 0 ? <Vacio icono="receipt" titulo={t('opf.historial.vacio')} /> : (
          <>
            <Tabla etiqueta={t('opf.historial')}
              columnas={[
                { titulo: t('opf.col.bitacora') }, { titulo: t('opf.col.fecha') }, { titulo: t('opf.col.periodo') },
                ...(conDinero ? [{ titulo: t('opf.col.neto'), num: true }] : []), { titulo: t('opf.col.estado') },
                ...(conDinero ? [{ titulo: t('opf.col.excel') }] : []),
              ]}
              filas={filas.map((f) => ({
                clave: f.liquidacionId, href: verLiquidaciones ? hrefDetalle(f) : null,
                celdas: [
                  <b key="b">{f.bitacora}</b>, fechaHoraMx(f.creadoEn),
                  f.periodoDesde && f.periodoHasta ? `${fechaCorta(f.periodoDesde, idioma)} – ${fechaCorta(f.periodoHasta, idioma)}` : '—',
                  ...(conDinero ? [f.neto === null ? '—' : importe(f.neto, f.moneda)] : []),
                  <span key="e" className="row">
                    <Insignia tono={TONO[f.estado]}>{t(`opf.est.${f.estado}` as 'opf.est.enviada')}</Insignia>
                    {f.extraordinaria ? <Insignia>{t('opf.est.extraordinaria')}</Insignia> : null}
                  </span>,
                  ...(conDinero ? [f.descargaUrl ? <a key="x" href={f.descargaUrl} download={f.descargaNombre} className="ag-enlace">{t('opf.descargar')}</a> : '—'] : []),
                ],
              }))} />
            <div className="row liqp-pad">
              <span className="muted sm">{t('opf.pagina', { pagina: lectura.pagina, paginas: lectura.paginas, total: n(lectura.total) })}</span>
              <span className="sp" />
              {lectura.pagina > 1 ? <BotonEnlace href={`${qs(contexto, [['p', String(lectura.pagina - 1)]])}#historial`} tam="sm">{t('opp.anterior')}</BotonEnlace> : null}
              {lectura.pagina < lectura.paginas ? <BotonEnlace href={`${qs(contexto, [['p', String(lectura.pagina + 1)]])}#historial`} tam="sm">{t('opp.siguiente')}</BotonEnlace> : null}
            </div>
          </>
        )}
      </Tarjeta>
    </div>
  );
}
