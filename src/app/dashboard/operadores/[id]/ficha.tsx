import Link from 'next/link';
import { UserX } from 'lucide-react';
import '../operadores.css';
import '../../agentes/liquidacion/liquidacion.css';
import { fechaCorta, fechaHoraMx, fechaMx, numero } from '@/lib/formato';
import { dinero } from '@/lib/likida/liquidacion_externa/presentacion';
import { telefonoVisible } from '@/lib/likida/operador_sin_telefono';
import type { EstadoBitacoraFicha, FilaBitacoraFicha, LecturaFicha } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { AvisoCompacto, BotonEnlace, EstadoError, EstadoVacio, StatusChip, TablaBase, Tarjeta, type TonoEstado } from '@/app/ui-v2/componentes';
import { MarcoPagina } from '@/app/ui-v2/componentes';
import { EnlacePagina, NavPaginas } from '../../paginador';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FICHA DEL OPERADOR (30-nov-2026): datos, historial de bitácoras y perfil calculado.
//
// Sin dinero para quien no ve el área `dinero` (`conDinero`): ni neto por bitácora, ni neto promedio/mínimo/máximo, ni el Excel
// (lleva los importes). Lo demás —cuántas, cuándo, estado, conceptos habituales, unidades, retenciones y extraordinarias— no es
// dinero y sí se enseña. Todo el texto sale del diccionario `operacion` (`opf.*`).
// ═══════════════════════════════════════════════════════════════════════════

const TONO: Record<EstadoBitacoraFicha, Extract<TonoEstado, 'ok' | 'warn' | 'bad' | 'muted'>> = {
  enviada: 'ok', liberada: 'ok', retenida: 'warn', pendiente: 'warn', descartada: 'muted', por_enviar: 'muted', omitida: 'muted',
};

const qs = (contexto: Array<[string, string]>, extra: Array<[string, string]> = []): string => {
  const p = new URLSearchParams([...contexto, ...extra]).toString();
  return p ? `?${p}` : '';
};

export function FichaOperador({ lectura, contexto, conDinero, puedeEditar, verLiquidaciones, tr = TR_OPERACION_ES }: {
  lectura: LecturaFicha;
  contexto: Array<[string, string]>;
  /** ¿El rol ve el área `dinero`? Sin ella no llega ni un importe (ya vienen en `null` desde el servidor). */
  conDinero: boolean;
  /** `puedeEditarCatalogoOperativo`: el enlace a la forma de edición del registro. */
  puedeEditar: boolean;
  /** ¿El rol abre Liquidaciones? Sin eso, la bitácora no enlaza a su detalle. */
  verLiquidaciones: boolean;
  tr?: TrOperacion;
}) {
  const { t, idioma } = tr;
  const volver = <BotonEnlace href={`/dashboard/operadores${qs(contexto)}`} variante="ghost" tamano="sm">{t('opf.volver')}</BotonEnlace>;

  if (lectura.estado !== 'ok') {
    return (
      <MarcoPagina titulo={t('opf.titulo')} apoyo={t('opf.apoyo')} acciones={volver}>
        {lectura.estado === 'error'
          ? <EstadoError reintentar>{t('opf.error')}</EstadoError>
          : <EstadoVacio icono={UserX} titulo={t('opf.no_encontrado')}>{t('opf.no_encontrado.texto')}</EstadoVacio>}
      </MarcoPagina>
    );
  }

  const { operador: o, perfil, filas } = lectura;
  const telefono = telefonoVisible(o.telefono);
  const hrefEditar = `/dashboard/operadores${qs(contexto, [['q', o.nombre.slice(0, 60)], ['editar', o.id]])}`;
  const hrefDetalle = (f: FilaBitacoraFicha) => `/dashboard/agentes/liquidacion/atencion${qs(contexto, [['estado', 'todas'], ['det', `liq:${f.liquidacionId}`]])}#detalle-atencion`;

  return (
    <MarcoPagina
      titulo={o.nombre || t('opf.titulo')} apoyo={t('opf.apoyo')}
      acciones={<>{puedeEditar && <BotonEnlace href={hrefEditar} tamano="sm">{t('opf.editar')}</BotonEnlace>}{volver}</>}
    >
      <div className="rv-ag-pila">
        <Tarjeta titulo={t('opf.datos')} info="operadores.ficha_datos">
          <dl className="rv-liq-cabecera">
            <div><dt className="rv-liq-rotulo">{t('opf.numero')}</dt><dd>{o.numeroEmpleado ?? '—'}</dd></div>
            <div><dt className="rv-liq-rotulo">{t('opf.tipo')}</dt><dd>{lectura.tipoOperador ?? '—'}</dd></div>
            <div><dt className="rv-liq-rotulo">{t('opf.correo')}</dt><dd>{o.correo ?? t('opf.sin_dato')}</dd></div>
            <div><dt className="rv-liq-rotulo">{t('opf.telefono')}</dt><dd>{telefono ?? t('opf.sin_dato')}</dd></div>
            <div><dt className="rv-liq-rotulo">{t('opf.alta')}</dt><dd>{o.altaEn ? fechaMx(o.altaEn.slice(0, 10)) : '—'}</dd></div>
            <div><dt className="rv-liq-rotulo">{t('opf.estado')}</dt><dd><StatusChip tono={o.activo ? 'ok' : 'muted'}>{o.activo ? t('op.activo') : t('op.inactivo')}</StatusChip></dd></div>
          </dl>
        </Tarjeta>

        <Tarjeta titulo={t('opf.perfil')} info="operadores.ficha_perfil">
          {perfil === null ? <AvisoCompacto tono="warn" resumen={t('opf.perfil.error')} /> : perfil.bitacoras === 0 ? (
            <p className="rv-liq-sub">{t('opf.perfil.vacio')}</p>
          ) : (
            <>
              <dl className="rv-liq-cabecera">
                <div><dt className="rv-liq-rotulo">{t('opf.p.bitacoras')}</dt><dd className="rv-ag-num">{numero(perfil.bitacoras, idioma)}</dd></div>
                <div><dt className="rv-liq-rotulo">{t('opf.p.primera')}</dt><dd>{perfil.primera ? fechaHoraMx(perfil.primera) : '—'}</dd></div>
                <div><dt className="rv-liq-rotulo">{t('opf.p.ultima')}</dt><dd>{perfil.ultima ? fechaHoraMx(perfil.ultima) : '—'}</dd></div>
                {conDinero && perfil.netoPromedio !== null && (
                  <>
                    <div><dt className="rv-liq-rotulo">{t('opf.p.promedio')}</dt><dd className="rv-ag-num">{dinero(perfil.netoPromedio, perfil.moneda)}</dd></div>
                    <div><dt className="rv-liq-rotulo">{t('opf.p.minimo')}</dt><dd className="rv-ag-num">{dinero(perfil.netoMinimo ?? 0, perfil.moneda)}</dd></div>
                    <div><dt className="rv-liq-rotulo">{t('opf.p.maximo')}</dt><dd className="rv-ag-num">{dinero(perfil.netoMaximo ?? 0, perfil.moneda)}</dd></div>
                  </>
                )}
                <div><dt className="rv-liq-rotulo">{t('opf.p.retenciones')}</dt><dd className="rv-ag-num">{numero(perfil.retenciones, idioma)}</dd></div>
                <div><dt className="rv-liq-rotulo">{t('opf.p.extraordinarias')}</dt><dd className="rv-ag-num">{numero(perfil.extraordinarias, idioma)}</dd></div>
                <div><dt className="rv-liq-rotulo">{t('opf.p.unidades')}</dt><dd>{perfil.unidades.length > 0 ? perfil.unidades.join(', ') : '—'}</dd></div>
              </dl>
              <div className="rv-liq-renglones__fila">
                <div className="rv-liq-renglones">
                  <h4 className="rv-liq-rotulo">{t('opf.p.por_mes')}</h4>
                  <ul className="rv-liq-excepciones">
                    {perfil.porMes.map((m) => <li key={m.mes}>{m.mes}<span className="rv-liq-apagado">{' · '}{t('opf.p.n_bitacoras', { n: numero(m.n, idioma) })}</span></li>)}
                  </ul>
                </div>
                <div className="rv-liq-renglones">
                  <h4 className="rv-liq-rotulo">{t('opf.p.conceptos')}</h4>
                  {perfil.conceptos.length === 0 ? <p className="rv-liq-sub">—</p> : (
                    <ul className="rv-liq-excepciones">
                      {perfil.conceptos.map((c) => <li key={c.concepto}>{c.concepto}<span className="rv-liq-apagado">{' · '}{t('opf.p.en_n', { n: numero(c.veces, idioma), total: numero(perfil.bitacoras, idioma) })}</span></li>)}
                    </ul>
                  )}
                </div>
              </div>
            </>
          )}
        </Tarjeta>

        <div id="historial">
          <Tarjeta titulo={t('opf.historial')} info="operadores.ficha_historial">
            {filas.length === 0 ? <p className="rv-liq-sub">{t('opf.historial.vacio')}</p> : (
              <>
                <TablaBase<FilaBitacoraFicha>
                  etiqueta={t('opf.historial')} filas={filas} idFila={(f) => f.liquidacionId} altoMaximo={false} tarjetaMovil
                  columnas={[
                    {
                      id: 'bitacora', titulo: t('opf.col.bitacora'), principal: true,
                      celda: (f) => verLiquidaciones ? <Link href={hrefDetalle(f)} className="rv-liq-enlace">{f.bitacora}</Link> : <strong>{f.bitacora}</strong>,
                    },
                    { id: 'llego', titulo: t('opf.col.fecha'), celda: (f) => <span className="rv-liq-apagado">{fechaHoraMx(f.creadoEn)}</span> },
                    {
                      id: 'periodo', titulo: t('opf.col.periodo'),
                      celda: (f) => <span className="rv-liq-apagado">{f.periodoDesde && f.periodoHasta ? `${fechaCorta(f.periodoDesde, idioma)} – ${fechaCorta(f.periodoHasta, idioma)}` : '—'}</span>,
                    },
                    ...(conDinero ? [{
                      id: 'neto', titulo: t('opf.col.neto'), alinear: 'der' as const,
                      celda: (f: FilaBitacoraFicha) => <span className="rv-ag-num">{f.neto === null ? '—' : dinero(f.neto, f.moneda)}</span>,
                    }] : []),
                    {
                      id: 'estado', titulo: t('opf.col.estado'),
                      celda: (f) => (
                        <span className="rv-liq-linea">
                          <StatusChip tono={TONO[f.estado]}>{t(`opf.est.${f.estado}` as 'opf.est.enviada')}</StatusChip>
                          {f.extraordinaria && <StatusChip tono="muted">{t('opf.est.extraordinaria')}</StatusChip>}
                        </span>
                      ),
                    },
                    ...(conDinero ? [{
                      id: 'excel', titulo: t('opf.col.excel'),
                      celda: (f: FilaBitacoraFicha) => (f.descargaUrl ? <a href={f.descargaUrl} download={f.descargaNombre} className="rv-liq-enlace">{t('opf.descargar')}</a> : <span className="rv-liq-apagado">—</span>),
                    }] : []),
                  ]}
                />
                <div className="rv-liq-pagina">
                  <p className="rv-liq-sub">{t('opf.pagina', { pagina: lectura.pagina, paginas: lectura.paginas, total: numero(lectura.total, idioma) })}</p>
                  {lectura.paginas > 1 && (
                    <NavPaginas>
                      {lectura.pagina > 1 && <EnlacePagina href={`${qs(contexto, [['p', String(lectura.pagina - 1)]])}#historial`} direccion="anterior" />}
                      {lectura.pagina < lectura.paginas && <EnlacePagina href={`${qs(contexto, [['p', String(lectura.pagina + 1)]])}#historial`} direccion="siguiente" />}
                    </NavPaginas>
                  )}
                </div>
              </>
            )}
          </Tarjeta>
        </div>
      </div>
    </MarcoPagina>
  );
}
