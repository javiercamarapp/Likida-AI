import { FileDown } from 'lucide-react';
import { mxn, numero } from '@/lib/formato';

// El módulo `reclamacion` es puro (sin base): el bundle de la vista puede importarlo.
import { ETIQUETA_MOTIVO_RECLAMACION, type ReporteReclamacion, type MotivoReclamacion } from '@/lib/likida/peajes/reclamacion';
import { TEXTO_SIN_POSICIONES } from '@/lib/likida/peajes/reclamacion_perfil';
import { textoEvidencia } from '@/lib/likida/peajes/reclamacion_archivos';
import type { ReporteRevision, ReclamoVista } from '@/lib/likida/peajes/revision_cobros';
import type { CierreMensual, CierreDosMeses } from '@/lib/likida/peajes/cierre_mensual';
import type { ResumenSeguimiento } from '@/lib/likida/peajes/reclamos_seguimiento';
import { SeccionRevisionCobros, SeccionCierreMensual, SeccionSeguimiento, type AccionesSeguimiento, type PropuestaNota } from './revision';
import { TablaCandidatosCobros, type AccionDecidir } from '../candidatos-tabla';
import { BarraExcepciones, GruposExcepciones } from '../excepciones-grupos';
import { InusualesDelAviso } from '../inusuales-aviso';
import type { AtipicoGuardado } from '@/lib/likida/peajes/repo';
import type { TablaCandidatos, AccionCandidato, FilaCandidato } from '@/lib/likida/peajes/candidatos_tabla';
import {
  AvisoCompacto, Boton, BotonEnlace, CampoTexto, Disclosure, Icono, StatusChip, TablaBase, Tarjeta,
} from '../../piezas';
import '../peajes.css';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { rico as ricoT } from '@/lib/i18n/rico';

export type EstadoReclamacion = 'sin_desglose' | 'no_existe' | 'error' | 'ok';

/** Lo que la pantalla suma a la reclamación con GPS: la revisión de cobros del archivo, el cierre mensual y el seguimiento. Todo opcional. */
export interface ExtrasReclamacion {
  revision: ReporteRevision | null;
  /** La tabla de candidatos con sus acciones (T-A2-28). */
  candidatos?: { tabla: TablaCandidatos | null; filas?: FilaCandidato[] | null; error: boolean; decidir?: AccionDecidir; aplicables?: Record<AccionCandidato, number> };
  /** Los cruces inusuales guardados del archivo, los mismos del aviso (`null` = no se pudieron leer). */
  inusuales?: { filas: AtipicoGuardado[] | null; marcar?: (fd: FormData) => Promise<void> };
  /** El reporte con GPS no se pudo leer (la revisión de cobros sí). */
  errorGps?: boolean;
  mes: string | null;
  cierre: CierreMensual | null;
  /** Los meses que ofrece el selector (del más reciente al más viejo). */
  mesesOpciones?: string[];
  /** Vista de dos meses juntos (`?meses=2`) y su resultado. */
  dosMeses?: boolean;
  cierreDos?: CierreDosMeses | null;
  errorCierre?: boolean;
  seguimiento: { reclamos: ReclamoVista[]; resumen: ResumenSeguimiento } | null;
  errorSeguimiento?: boolean;
  /** La propuesta de a qué reclamo corresponde la nota de crédito que se tecleó (`?nota=`). */
  propuestaNota?: PropuestaNota | null;
  acciones: AccionesSeguimiento;
}

/**
 * Perfil `cinco_agentes` (T-A2-24): el reporte enseña solo los motivos visibles, todo como «candidato», sin descargas (la ruta de
 * export es stand-by) y con el margen de distancia de la flota. Ausente = flota sin perfil: todo como siempre.
 */
export interface CandidatoReclamacion {
  motivos: readonly MotivoReclamacion[];
  margenLejosM: number;
  /** Fija el margen de la flota (acción de servidor con su propia puerta). Sin ella no se pinta el formulario. */
  guardarMargen?: (fd: FormData) => void | Promise<void>;
}

export function VistaReclamacionPeajes({ sufijo, desglose, estado, reporte, extras, candidato, cual, archivos, tr = TR_ES }: {
  cual?: 'excepciones' | 'reclamaciones'; archivos?: Array<{ valor: string; rotulo: string }>;
  sufijo: string; desglose: string | null; estado: EstadoReclamacion; reporte: ReporteReclamacion | null; extras?: ExtrasReclamacion; candidato?: CandidatoReclamacion; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const ctx = sufijo ? `&${sufijo.slice(1)}` : '';
  const motivosVisibles = (Object.keys(ETIQUETA_MOTIVO_RECLAMACION) as MotivoReclamacion[]).filter((m) => !candidato || candidato.motivos.includes(m));
  // Sin nada evaluado (ni una línea confirmada ni un cruce) no hay con qué comparar: no se pinta como «todo bien».
  const faltanDatos = !!candidato && !!reporte && reporte.resumen.reclamables === 0 && reporte.resumen.confirmadas === 0;
  // Sin `cual` (las pruebas de la vista sola) van las dos pestañas, una tras otra.
  const verExcepciones = cual !== 'reclamaciones';
  const verReclamos = cual !== 'excepciones';
  const filas = extras?.candidatos?.filas ?? null;
  const f = extras?.candidatos?.tabla?.filtros;
  // Con un filtro puesto se ve la tabla completa (páginas y lote); sin él, los pendientes agrupados por motivo.
  const conFiltro = !!f && [f.categoria, f.estado, f.unidad, f.caseta, f.desde, f.hasta].some((v) => v !== '');
  const decidir = extras?.candidatos?.decidir;
  return (
    <div className="stack">
      {estado === 'no_existe' && <AvisoCompacto tono="error" resumen={tx('rest.ese_desglose_no_existe_en_tu')} />}
      {estado === 'error' && <AvisoCompacto tono="error" resumen={tx('rest.no_se_pudo_armar_el_reporte')} />}
      {verExcepciones && estado === 'ok' && !reporte && extras?.errorGps && <AvisoCompacto tono="error" resumen={tx('rest.el_reporte_con_evidencia_de_gps')} />}

      {verExcepciones && desglose && archivos && <BarraExcepciones tr={tr} filas={filas} estado={f?.estado ?? ''} sufijo={sufijo} desglose={desglose} archivos={archivos} />}
      {verExcepciones && desglose && extras?.inusuales && <InusualesDelAviso tr={tr} filas={extras.inusuales.filas} desglose={desglose} marcar={extras.inusuales.marcar} />}
      {verExcepciones && estado === 'ok' && extras?.candidatos && desglose && (filas && !conFiltro
        ? <GruposExcepciones tr={tr} filas={filas} sufijo={sufijo} desglose={desglose} decidir={decidir} />
        : <TablaCandidatosCobros tr={tr} tabla={extras.candidatos.tabla} error={extras.candidatos.error} desglose={desglose} sufijo={sufijo} decidir={decidir} aplicables={extras.candidatos.aplicables} />)}
      {verExcepciones && estado === 'ok' && extras?.revision && desglose && (
        <Disclosure titulo={tx('rest.revision_de_cobros_del_archivo')} resumen={tx('pjp.x.revision_resumen')}>
          <SeccionRevisionCobros tr={tr} revision={extras.revision} desglose={desglose} sufijo={sufijo} justificarCruce={extras.acciones.justificarCruce} />
        </Disclosure>
      )}

      {verReclamos && extras && (
        <SeccionSeguimiento tr={tr}
          reclamos={extras.seguimiento?.reclamos ?? null} resumen={extras.seguimiento?.resumen ?? null} acciones={extras.acciones}
          desglose={estado === 'ok' ? desglose : null} revision={extras.revision} error={extras.errorSeguimiento === true}
          propuestaNota={extras.propuestaNota ?? null} sufijo={sufijo} mes={extras.mes}
          cierre={<SeccionCierreMensual tr={tr} mes={extras.mes} cierre={extras.cierre} error={extras.errorCierre === true} sufijo={sufijo} desglose={desglose}
            opciones={extras.mesesOpciones} dosMeses={extras.dosMeses === true} cierreDos={extras.cierreDos ?? null} />} />
      )}
      {verExcepciones && estado === 'ok' && reporte && desglose && (
        <Disclosure titulo={tx('pjp.x.gps')} resumen={mxn(reporte.resumen.montoReclamable)}>
          <div className="stack">
          <Tarjeta
            titulo={candidato
              ? (reporte.resumen.reclamables === 0 ? tx('rest.sin_cruces_candidatos') : tx(reporte.resumen.reclamables === 1 ? 'rest.n_cruce_candidato_para_pedir_revision.uno' : 'rest.n_cruce_candidato_para_pedir_revision.otros', { n: numero(reporte.resumen.reclamables) }))
              : (reporte.resumen.reclamables === 0 ? tx('rest.sin_cruces_para_reclamar') : tx(reporte.resumen.reclamables === 1 ? 'rest.n_cruce_para_pedir_revision.uno' : 'rest.n_cruce_para_pedir_revision.otros', { n: numero(reporte.resumen.reclamables) }))}
            info="peajes_reclamacion.cruces"
            acciones={(
              <span className="rv-pj-total">{ricoT(tx('rest.e0_monto_reclamable_e0'), { e0: (c) => <span className="rv-pj-rotulo">{c}</span> })}<strong className="rv-ag-num rv-pj-total__valor">{mxn(reporte.resumen.montoReclamable)}</strong>
              </span>
            )}
          >
            <p className="rv-pj-sub">
              {reporte.proveedor ? `Proveedor ${reporte.proveedor} · ` : ''}
              {reporte.periodoDesde && reporte.periodoHasta ? `Periodo ${reporte.periodoDesde} a ${reporte.periodoHasta} · ` : ''}{tx('rest.lineas_en_el_desglose', { numero: numero(reporte.resumen.lineas) })}</p>
            {!candidato && <div className="rv-pj-acciones">
              <BotonEnlace variante="primary" href={`/api/export/peajes-reclamacion?desglose=${desglose}&formato=xlsx${ctx}`} icono={<Icono icono={FileDown} />}>
                Excel
              </BotonEnlace>
              <BotonEnlace href={`/api/export/peajes-reclamacion?desglose=${desglose}&formato=pdf${ctx}`} icono={<Icono icono={FileDown} />}>
                PDF
              </BotonEnlace>
            </div>}
            {faltanDatos && <p className="rv-pj-nota">{TEXTO_SIN_POSICIONES}</p>}
            {candidato?.guardarMargen && (
              <form action={candidato.guardarMargen} className="rv-pj-forma">
                <input type="hidden" name="desglose" value={desglose} />
                <CampoTexto tipo="number" etiqueta={tx('rest.margen_de_distancia_a_la_caseta')} name="margen" inputMode="numeric" min={100} max={5000} step={1} defaultValue={candidato.margenLejosM} />
                <Boton type="submit">{tx('rest.guardar_margen')}</Boton>{ricoT(tx('rest.e0_un_cruce_se_marca_como'), { e0: (c) => <span className="rv-pj-sub">{c}</span> })}</form>
            )}
            <div className="rv-pj-categorias">
              {motivosVisibles.map((m) => (
                <div key={m} className="rv-pj-caja">
                  <span className="rv-pj-rotulo">{ETIQUETA_MOTIVO_RECLAMACION[m]}</span>
                  <span><strong className="rv-pj-caja__monto rv-ag-num">{numero(reporte.resumen.porMotivo[m].n)}</strong> <span className="rv-pj-nota">{mxn(reporte.resumen.porMotivo[m].monto)}</span></span>
                </div>
              ))}
            </div>
            <p className="rv-pj-nota">{tx('rest.no_se_reclaman_sin_evidencia_en', { numero: numero(reporte.resumen.confirmadas), numero2: numero(reporte.resumen.sinDatos) })}{reporte.resumen.sinEvaluar > 0 ? tx('rest.sin_evaluar_vuelve_a_conciliar_el', { numero: numero(reporte.resumen.sinEvaluar) }) : ''}{tx('rest.sin_datos_no_es_evidencia_en')}{!candidato && reporte.resumen.sinCurso > 0 ? tx('rest.de_lineas_no_tienen_curso_declarado', { numero: numero(reporte.resumen.sinCurso), numero2: numero(reporte.resumen.lineas) }) : ''}
            </p>
          </Tarjeta>

          {reporte.cruces.length > 0 && (
            <Tarjeta titulo={tx('rest.cruces_de_caseta_en_reclamacion')} info="peajes_reclamacion.cruces">
              <TablaBase<ReporteReclamacion['cruces'][number]>
                etiqueta={tx('rest.cruces_de_caseta_en_reclamacion')}
                filas={reporte.cruces}
                idFila={(c) => String(c.indice)}
                altoMaximo={false}
                columnas={[
                  { id: 'fecha', titulo: tx('rest.fecha_y_hora'), principal: true, celda: (c) => <>{c.fecha}{c.hora && <span className="rv-pj-nota">{c.hora.slice(0, 8)}</span>}</> },
                  { id: 'caseta', titulo: tx('rest.caseta'), celda: (c) => c.casetaCatalogo || c.caseta || '—' },
                  { id: 'tag', titulo: tx('rest.tag_unidad'), celda: (c) => <>{c.tag || '—'}{c.unidad && <span className="rv-pj-nota">{c.unidad}</span>}</> },
                  { id: 'monto', titulo: tx('rest.monto'), alinear: 'der', celda: (c) => <span className="rv-ag-num">{mxn(c.monto)}</span> },
                  {
                    id: 'porque', titulo: candidato ? tx('rest.por_que_es_candidato') : tx('rest.por_que_se_reclama'),
                    celda: (c) => (
                      <div className="rv-pj-que rv-pj-que--ancho">
                        <StatusChip tono={c.confianza === 'alta' ? 'bad' : 'warn'}>
                          {ETIQUETA_MOTIVO_RECLAMACION[c.motivo]} · {candidato ? 'candidato' : c.confianza}
                        </StatusChip>
                        <span>{c.porQue}</span>
                        {c.evidencia.length > 0 && (
                          <ul className="rv-pj-notas">
                            {c.evidencia.map((e) => <li key={e.en}>{textoEvidencia(e)}</li>)}
                          </ul>
                        )}
                      </div>
                    ),
                  },
                ]}
              />
            </Tarjeta>
          )}

          <Tarjeta titulo={tx('rest.que_significa_y_que_no_afirma')} info="peajes_reclamacion.leyendas">
            <ul className="rv-pj-notas">
              {reporte.leyendas.map((l) => <li key={l}>{l}</li>)}
            </ul>
          </Tarjeta>
          </div>
        </Disclosure>
      )}
    </div>
  );
}
