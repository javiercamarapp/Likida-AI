import Link from 'next/link';
import { CheckCircle2, CircleAlert, CircleDashed, Clock, MapPin, MapPinOff, Camera, UserCog, Flag, FileCheck2, FileWarning } from 'lucide-react';
import { esperaCorta, fechaHoraMx, numero, porcentaje } from '@/lib/formato';
import type { ResumenDocumentosCierre } from '@/lib/likida/conductor/documentos_cierre';
import type { CatalogosFiltro } from '@/lib/likida/conductor/repo_validacion';
import { filasPorUrgencia, type EpisodioVista, type Excepcion, type FaltantesTablero, type FilaTablero, type FilaUrgencia, type HitoVista, type IndicadoresVista, type Semaforo, type Tablero, type TipoExcepcion } from '@/lib/likida/conductor/tablero';
import type { Estancia } from '@/lib/likida/conductor/estadias_anden';
import type { ReubicacionesCliente } from '@/lib/likida/conductor/reubicaciones';
import { AccionesHito, FormaAsignarSitios, type AccionOficinaServidor, type ModoAccion, type OpcionSitio } from './acciones-forma';
import {
  AvisoCompacto, BarraFiltros, CajonVistaRapida, type ColumnaTabla, Disclosure, FiltroOpciones, hrefConParams, Icono, LineaEstado, StatusChip, TablaLista, Tarjeta, TituloRecuadro,
  type TonoEstado, VacioAgente,
} from '@/app/dashboard/agentes/piezas';
import { type TAgentes, type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { trVisCuenta } from '@/app/dashboard/agentes/vis-cuenta-tr';
import { Franja, Puntos, type TonoParte } from '@/app/ui-proto/visual/graficas-visual';
import { SinDato } from '@/app/ui-proto/piezas';
import { rico as ricoT } from '@/lib/i18n/rico';
import { trBCompleto, trDashboardBEs } from '@/lib/i18n/tr_dashboard_b';
import type { TrDe } from '@/lib/i18n/tr_tipos';

type TB = TrDe<'dashboard_b'>;

// ═══════════════════════════════════════════════════════════════════════════
// EL TABLERO DE HITOS (0385) — la pantalla del jefe de tráfico.
//
// Presentación pura: recibe el modelo ya armado (`armarTablero`) y no lee nada. CERO pesos
// (área `operacion`). Cada cifra dice de dónde sale; un indicador sin datos dice «sin datos»,
// no «0».
// ═══════════════════════════════════════════════════════════════════════════

export interface FiltrosVista {
  terminalId: string;
  clienteId: string;
  operadorId: string;
  semaforo: Semaforo | '';
}

const semaforoTr = (tx: TAgentes = TR_ES.t): Record<Semaforo, { etiqueta: string; tono: TonoEstado }> => ({
  sin_reporte: { etiqueta: tx('rest.sin_reporte'), tono: 'bad' },
  atrasado: { etiqueta: tx('rest.atrasado'), tono: 'warn' },
  a_tiempo: { etiqueta: tx('rest.a_tiempo'), tono: 'ok' },
  sin_ancla: { etiqueta: tx('rest.sin_ancla'), tono: 'muted' },
  completo: { etiqueta: tx('rest.completo'), tono: 'neutral' },
});
export const ORDEN_SEMAFORO: Semaforo[] = ['sin_reporte', 'atrasado', 'a_tiempo', 'sin_ancla', 'completo'];
const PARTE_SEMAFORO: Record<Semaforo, TonoParte> = { sin_reporte: 'critico', atrasado: 'alerta', a_tiempo: 'ok', sin_ancla: 'claro', completo: 'tinta' };

/** Un punto por viaje (franja si pasan de 60), contado de las mismas filas de la tabla: con la lista incompleta o ya filtrada por estado no se dibuja. */
function ViajesPorEstado({ filas, tr }: { filas: readonly FilaUrgencia[]; tr: TrAgentes }) {
  const partes = ORDEN_SEMAFORO.map((s) => ({ etiqueta: semaforoTr(tr.t)[s].etiqueta, valor: filas.filter((x) => x.fila.semaforo === s).length, tono: PARTE_SEMAFORO[s] })).filter((p) => p.valor > 0);
  const aria = trVisCuenta(tr.idioma)('tablero.puntos');
  return <div className="mb">{filas.length > 60 ? <Franja partes={partes} total={filas.length} aria={aria} /> : <Puntos partes={partes} aria={aria} />}</div>;
}

const excepcion = (tx: TAgentes = TR_ES.t, tb: TB = trDashboardBEs): Record<TipoExcepcion, string> => ({
  escalado_sin_atender: tx('rest.escalado_sin_atender'), sin_reporte: tx('rest.sin_reporte'), atrasado: tx('rest.atrasado'), sin_coincidencia: tx('rest.ubicacion_sin_coincidencia_2'),
  llegada_sin_confirmar: tx('rest.llegada_sin_confirmar'), llegada_sin_sitio: tx('rest.llegada_sin_sitio_para_conciliar'),
  estadia_excedida: tx('rest.estadia_excedida'), horas_incoherentes: tx('rest.horas_incoherentes'), sin_a_quien_escalar: tx('rest.sin_a_quien_escalar'), patio_entrega_distinto: tx('rest.patio_de_entrega_distinto'),
  pendiente_cruce_largo: tx('rest.pendiente_de_cruce_por_mucho_tiempo'), salida_tms_discrepante: tx('rest.salida_del_tms_sin_confirmar'), local_abierto_sin_ccp: tb('th.sin_ccp'), sin_ruta_autorizada: tx('rest.sin_ruta_autorizada'), gastos_solicitados: tx('ag.cd.gastos_solicitados'),
});
const gravedad = (tb: TB = trDashboardBEs): Record<1 | 2 | 3, string> => ({ 3: tb('th.grav.3'), 2: tb('th.grav.2'), 1: tb('th.grav.1') });

export function PuntoSemaforo({ s, tr = TR_ES }: { s: Semaforo; tr?: TrAgentes }) {
  const c = semaforoTr(tr.t)[s];
  return <StatusChip tono={c.tono}>{c.etiqueta}</StatusChip>;
}


/** T-A5-26: textos exactos de los estados vacíos y de falta, en lenguaje llano. */
export const textoSinViajes = (tx: TAgentes = TR_ES.t) => (tx('rest.todavia_no_hay_viajes_en_seguimiento'));
export const TEXTO_SIN_VIAJES = textoSinViajes();
export const textoSinGps = (tx: TAgentes = TR_ES.t) => (tx('rest.sin_gps_conectado_las_llegadas_por'));
export const TEXTO_SIN_GPS = textoSinGps();
export const textoSinTelefono = (tx: TAgentes = TR_ES.t) => (tx('rest.este_operador_no_tiene_telefono_no'));
export const TEXTO_SIN_TELEFONO = textoSinTelefono();

/** `textoTiempo` con las unidades en el idioma activo (en español dice lo mismo que `textoTiempo`). */
function textoTiempoTr(minutosTotal: number, tb: TB): string {
  const m = Math.max(0, Math.round(minutosTotal));
  const min = (n: number) => (n === 1 ? tb('th.t.min.uno') : tb('th.t.min.otros', { n }));
  if (m < 60) return min(m);
  const h = Math.floor(m / 60);
  const r = m % 60;
  const horas = h === 1 ? tb('th.t.hora.uno', { n: 1 }) : tb('th.t.hora.otros', { n: h });
  return r === 0 ? horas : tb('th.t.y', { horas, min: min(r) });
}

const minutos = (m: number, tb: TB = trDashboardBEs): string => (m < 60 ? tb('th.min', { n: numero(Math.round(m)) }) : textoTiempoTr(m, tb));

function Def({ rotulo, valor, nota, tono }: { rotulo: string; valor: string | null; nota: string; tono?: 'warn' }) {
  return (
    <div>
      <dt>{rotulo}</dt>
      <dd><span className="ag-kpi-valor">{valor ?? <SinDato />}</span></dd>
      <dd className="ag-micro" data-tono={tono}>{nota}</dd>
    </div>
  );
}

export function IndicadoresHitos({ i, dias, tr = TR_ES }: { i: IndicadoresVista | null; dias: number; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const tb = trBCompleto(tr.idioma).t;
  if (i === null) {
    return <p className="ag-nota">{tx('rest.no_se_pudieron_calcular_los_indicadores')}</p>;
  }
  return (
    <Tarjeta titulo={tx('f26d5.cd.indicadores_hitos')}>
      <dl className="ag-datos">
        <Def rotulo={tx('rest.hitos_reportados_sin_insistencia')}
          valor={i.tasaSinInsistencia === null ? null : porcentaje(i.tasaSinInsistencia * 100, 0)}
          nota={i.recibidos === 0 ? tx('rest.ningun_hito_recibido_en_el_periodo') : tx('rest.de_hitos_a_lo_mas_un', { numero: numero(i.recibidos) })} />
        <Def rotulo={tx('rest.tiempo_medio_de_respuesta')}
          valor={i.minutosRespuestaPromedio === null ? null : minutos(i.minutosRespuestaPromedio, tb)}
          nota={i.conRespuestaMedida === 0 ? tx('rest.ninguna_solicitud_con_respuesta_medible') : tb('th.sobre', { n: numero(i.conRespuestaMedida) })} />
        <Def rotulo={tx('rest.hitos_escalados')} valor={numero(i.escalados)} tono={i.escalados > 0 ? 'warn' : undefined} nota={tx('rest.agotaron_la_escalera_de_recordatorios')} />
        <Def rotulo={tx('rest.validados_con_ubicacion')} valor={numero(i.validadosUbicacion)}
          nota={i.sinCoincidencia > 0 ? tx('rest.sin_coincidencia_por_revisar', { numero: numero(i.sinCoincidencia) }) : tx('rest.pin_o_gps_dentro_del_sitio')} />
        <Def rotulo={tx('rest.validacion_en_modo_degradado')} valor={i.tasaValidacionDegradada === null ? null : porcentaje(i.tasaValidacionDegradada * 100, 0)}
          tono={i.tasaValidacionDegradada !== null && i.tasaValidacionDegradada > 0 ? 'warn' : undefined}
          nota={i.llegadasValidables === 0 ? tx('rest.ninguna_llegada_validable_en_el_periodo') : tx('rest.de_llegadas_sin_geocerca_o_solo', { numero: numero(i.validacionDegradada), numero2: numero(i.llegadasValidables) })} />
      </dl>
      <p className="ag-micro">{tx(dias === 1 ? 'rest.hitos_actividad_ultimos_dias.uno' : 'rest.hitos_actividad_ultimos_dias.otros', { n: dias })}{i.capturadosOficina > 0 ? tx('rest.los_capturo_la_oficina_a_mano', { numero: numero(i.capturadosOficina) }) : ''}
        {i.omitidos > 0 ? tx('rest.se_dieron_por_omitidos_el_chofer', { numero: numero(i.omitidos) }) : ''}
      </p>
    </Tarjeta>
  );
}

/** UNA fila: patio, cliente, operador y estado. Mueven la tabla, su conteo y el aviso de faltantes. */
export function FiltrosTablero({ f, catalogos, ocultos, accionUrl, tr = TR_ES }: {
  f: FiltrosVista; catalogos: CatalogosFiltro | null; ocultos: Record<string, string>; accionUrl: string; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const todos = { valor: '', rotulo: tx('rest.todos') };
  const nActivos = [f.terminalId, f.clienteId, f.operadorId, f.semaforo].filter(Boolean).length;
  return (
    <BarraFiltros accion={accionUrl} ocultos={ocultos} etiqueta={tx('rest.filtros_del_tablero')} nActivos={nActivos} limpiarHref={hrefConParams(accionUrl, ocultos)}>
      <FiltroOpciones nombre="terminal" etiqueta={tx('rest.patio')} valor={f.terminalId} opciones={[todos, ...(catalogos?.terminales ?? []).map((t) => ({ valor: t.id, rotulo: t.nombre }))]} />
      <FiltroOpciones nombre="cliente" etiqueta={tx('vigia.vista.cliente')} valor={f.clienteId} opciones={[todos, ...(catalogos?.clientes ?? []).map((c) => ({ valor: c.id, rotulo: c.nombre }))]} />
      <FiltroOpciones nombre="chofer" etiqueta={tx('ag.cd.col.operador')} valor={f.operadorId} opciones={[todos, ...(catalogos?.operadores ?? []).map((o) => ({ valor: o.id, rotulo: o.nombre }))]} />
      <FiltroOpciones nombre="semaforo" etiqueta={tx('ag.cd.col.estado')} valor={f.semaforo} opciones={[todos, ...ORDEN_SEMAFORO.map((s) => ({ valor: s, rotulo: semaforoTr(tx)[s].etiqueta }))]} />
    </BarraFiltros>
  );
}

/** Qué se le puede hacer a una excepción. Las acciones tienen su propio candado en el servidor. */
function modosDeExcepcion(e: Excepcion): ModoAccion[] {
  switch (e.tipo) {
    case 'escalado_sin_atender': return ['atender', 'capturar'];
    case 'gastos_solicitados': return ['gastos'];
    case 'sin_reporte':
    case 'atrasado': return e.hitoId ? ['capturar'] : [];
    case 'sin_coincidencia':
    case 'llegada_sin_confirmar':
    case 'llegada_sin_sitio': return e.hitoId ? ['validar'] : [];
    default: return [];
  }
}

/** Las excepciones de UN viaje, dentro de su cajón: todas, con su explicación y lo que se puede hacer. */
function ExcepcionesDelViaje({ excepciones, puedeActuar, accion, tr = TR_ES }: { excepciones: Excepcion[]; puedeActuar: boolean; accion: AccionOficinaServidor; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const tb = trBCompleto(tr.idioma).t;
  const grav = gravedad(tb);
  if (excepciones.length === 0) return null;
  return (
    <section className="ag-pila--s" aria-label={tx('ag.cd.excepciones')}>
      <TituloRecuadro info="conductores_tablero.excepciones">{tx('ag.cd.excepciones')}</TituloRecuadro>
      <ul className="ag-lista">
        {excepciones.map((e, i) => (
          <li key={`${e.tipo}-${e.hitoId ?? i}`} className="ag-pila--s">
            <div className="row">
              <span className="ag-grav" data-g={e.gravedad}>{grav[e.gravedad]}</span>
              <span className="ag-medio">{excepcion(tx, tb)[e.tipo]}</span>
              {e.desde && <span className="ag-micro ag-fin">{tb('th.desde', { fecha: fechaHoraMx(e.desde, tr.idioma) })}</span>}
            </div>
            <p className="ag-nota">{e.texto}</p>
            {puedeActuar && <AccionesHito accion={accion} modos={modosDeExcepcion(e)} hitoId={e.hitoId} viajeId={e.viajeId} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

const fotoTexto = (tx: TAgentes = TR_ES.t, tb: TB = trDashboardBEs): Record<string, string> => ({ sello: tb('th.foto.sello'), anden: tx('rest.anden_2'), recibido: tb('th.foto.recibido'), otra: tb('th.foto.otra') });
const fuenteTexto = (tx: TAgentes = TR_ES.t, tb: TB = trDashboardBEs): Record<string, string> => ({ texto: tb('th.fuente.texto'), boton: tx('rest.boton'), ubicacion: tx('rest.ubicacion'), foto: tb('th.fuente.foto'), sistema: tb('th.fuente.sistema'), oficina: tb('th.fuente.oficina') });

/**
 * R10-8: por qué se ve «omitido». Antes TODO omitido decía «avisó el siguiente», incluso el hito escalado que cerró el barrido de viajes
 * abiertos hace más de 30 días (`viaje_abierto_vencido`): la oficina creía que el chofer había avisado el siguiente y nadie lo capturó.
 */
function textoOmitido(h: HitoVista, tx: TAgentes = TR_ES.t, tb: TB = trDashboardBEs): string {
  if (h.omitidoMotivo === 'viaje_abierto_vencido') {
    return tx('rest.cerrado_sin_reporte_el_viaje_lleva', { v: h.escaladoEn ? tb('th.y_escalado') : '' });
  }
  return tx('rest.omitido_aviso_el_siguiente');
}

function CeldaHito({ h, puedeActuar, accion, viajeId, yaOfrecidos = [], tr = TR_ES }: {
  h: HitoVista; puedeActuar: boolean; accion: AccionOficinaServidor; viajeId: string; /** Las que ya ofrece la excepción de este hito: no se repiten. */ yaOfrecidos?: ModoAccion[]; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const tb = trBCompleto(tr.idioma).t;
  const resuelto = h.estado === 'recibido' || h.estado === 'validado';
  const icono = h.estado === 'validado' ? CheckCircle2 : resuelto ? CheckCircle2 : h.estado === 'escalado' ? Flag : h.estado === 'omitido' ? CircleDashed : Clock;
  const tono = resuelto ? 'ok' : h.estado === 'escalado' ? 'bad' : 'faint';
  const modos: ModoAccion[] = [];
  if (puedeActuar) {
    if (h.estado === 'esperado' || h.estado === 'escalado' || h.estado === 'omitido') modos.push('capturar');
    if (h.estado === 'recibido') modos.push('validar');
  }
  const propios = modos.filter((m) => !yaOfrecidos.includes(m));
  return (
    <li className="ag-hito">
      <div className="ag-hito-cab" data-e={tono}>
        <Icono icono={icono} tam={14} />
        <span>{h.etiqueta}</span>
      </div>
      {resuelto && h.horaMensaje ? (
        <div className="ag-num" title={tx('rest.hora_del_mensaje_del_chofer_no')}>{fechaHoraMx(h.horaMensaje, tr.idioma)}</div>
      ) : (
        <div className="muted">
          {h.estado === 'omitido' ? textoOmitido(h, tx, tb) : h.estado === 'escalado' ? (h.atendidaEn ? tb('th.escalado_atendido') : tb('th.escalado')) : h.tocaDesde ? tb('th.toca_desde', { fecha: fechaHoraMx(h.tocaDesde, tr.idioma) }) : tb('th.pendiente')}
        </div>
      )}
      {resuelto && (
        <div className="row ag-micro" data-tono="muted">
          {h.fuente && <span>{tx('rest.via')}{' '}{fuenteTexto(tx, tb)[h.fuente] ?? tx('rest.otro_medio')}</span>}
          {h.validadoPor && <span data-tono="ok" className="ag-micro">{tx('rest.validado')}{h.validadoPor === 'gps' ? tx('rest.ubicacion') : h.validadoPor === 'oficina' ? tb('th.fuente.oficina') : tb('th.fuente.sistema')})</span>}
          {h.fotos.map((f) => (
            <a key={f.id} href={`/api/v1/evidencias/${f.id}`} target="_blank" rel="noopener noreferrer" className="ag-foto" data-alerta={f.reusoTenant || undefined}
              title={f.reusoTenant ? tx('rest.abrir_la_foto_el_enlace_dura') : tx('rest.abrir_la_foto_el_enlace_dura_2')}>
              <Icono icono={Camera} tam={14} />{fotoTexto(tx, tb)[f.tipo]}
              {f.reusoTenant && <Icono icono={CircleAlert} tam={14} />}
            </a>
          ))}
        </div>
      )}
      {h.contacto && <div className="ag-micro" data-tono="muted">{tx('rest.lo_atiende')}{' '}{h.contacto}</div>}
      {h.sinContacto && <div className="ag-micro">{tx('rest.sin_contacto_en_anden')}</div>}
      {h.reporte?.rampa && <div className="ag-micro" data-tono="muted">{h.reporte.rampa}</div>}
      {h.reporte && h.reporte.reubicaciones > 0 && (
        <Disclosure titulo={h.reporte.reubicaciones === 1 ? tx('rest.1_cambio_de_rampa_o_contacto') : tx('rest.cambios_de_rampa_o_contacto', { reubicaciones: h.reporte.reubicaciones })} variante="linea">
          <ol className="ag-lista">
            {h.reporte.historial.map((r) => <li key={r.en} className="ag-micro" data-tono="muted"><span className="ag-num">{fechaHoraMx(r.en, tr.idioma)}</span> · {r.rampa ?? tx('rest.sin_rampa_registrada')}</li>)}
          </ol>
        </Disclosure>
      )}
      {h.validacion && h.validacion.resultado !== 'sin_dato' && (
        <div className="ag-icono-linea ag-micro" data-tono={h.validacion.resultado === 'validado' ? 'ok' : 'warn'} title={h.validacion.texto}>
          <Icono icono={h.validacion.resultado === 'validado' ? MapPin : MapPinOff} tam={14} />
          <span>{h.validacion.resultado === 'validado' ? tx('rest.en_el_sitio_m', { numero: numero(h.validacion.distanciaM ?? 0) }) : tb('th.fuera', { n: numero(h.validacion.distanciaM ?? 0) })}</span>
        </div>
      )}
      {h.validacion?.resultado === 'sin_dato' && <div className="ag-micro">{tx('rest.ubicacion_sin_dato')}</div>}
      {h.accionesOficina.length > 0 && (
        <div className="ag-icono-linea ag-micro" data-tono="muted">
          <Icono icono={UserCog} tam={14} />
          <span>{h.accionesOficina[0].email}: «{h.accionesOficina[0].motivo}»</span>
        </div>
      )}
      {propios.length > 0 && <AccionesHito accion={accion} modos={propios} hitoId={h.id} viajeId={viajeId} />}
    </li>
  );
}

/**
 * T-A5-69 (A5 Conductor): qué documentos de cierre faltan/llegaron/necesitan revisión en ESTE viaje — los MISMOS
 * datos que `GET /v1/evidencias`, armados con la misma `resumenDocumentosCierre`. `null` (no se pudo leer) o
 * `usaCatalogo: false` (sin solicitud: el cliente no tiene catálogo, o la perilla sigue apagada) NO pintan nada:
 * la regla del repo es nunca inventar una cifra, y «0 de 0 documentos» se leería como una medición que no existe.
 */
function DocumentosCierreFila({ r, tr = TR_ES }: { r: ResumenDocumentosCierre; tr?: TrAgentes }) {
  const { t: tx } = tr;
  if (!r.usaCatalogo) return null;
  const faltan = r.faltantes.length;
  const porRevisar = r.conProblemaDeCalidad.length;
  return (
    <p className="ag-icono-linea" data-tono={faltan > 0 ? 'warn' : 'ok'} aria-label={tx('rest.documentos_de_cierre')}>
      <Icono icono={faltan > 0 ? FileWarning : FileCheck2} tam={14} />
      <span>{ricoT(tx('rest.e0_documentos_de_cierre_e0'), { e0: (c) => <span className="ag-medio">{c}</span> })}{' '}{ricoT(trBCompleto(tr.idioma).t('th.docs_recibidos', { a: numero(r.recibidos), b: numero(r.total) }), { num: (c) => <span className="ag-num">{c}</span> })}
        {faltan > 0 && <>{tx('rest.faltan')}{' '}{r.faltantes.map((f) => f.nombreSolicitado).join(', ')}</>}
        {porRevisar > 0 && <span> · {numero(porRevisar)} {porRevisar === 1 ? tx('rest.con_foto_por_revisar_calidad') : tx('rest.con_fotos_por_revisar_calidad')}</span>}
      </span>
    </p>
  );
}

function ResumenEstancia({ e, tr = TR_ES }: { e: Estancia; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const tb = trBCompleto(tr.idioma).t;
  const texto = e.fase === 'cerrada' ? tb('th.est.cerrada', { minutos: minutos(e.minutos ?? 0, tb) })
    : e.fase === 'en_curso' ? tx('rest.y_sigue_en_el_anden', { minutos: minutos(e.minutos ?? 0, tb) })
      : e.fase === 'incoherente' ? tb('th.est.incoherente') : e.fase === 'sin_llegada' ? tb('th.est.sin_llegada') : tb('th.est.sin_salida');
  return <span>{e.lugar === 'carga' ? tx('rest.en_carga') : tx('rest.en_descarga')}: <span className="ag-num">{texto}</span></span>;
}

const rutaDe = (v: FilaTablero['viaje'], tx: TAgentes) => (v.origen || v.destino
  ? `${v.origen ?? tx('conductores.vista.sin_dato_valor')} → ${v.destino ?? tx('conductores.vista.sin_dato_valor')}` : tx('conductores.vista.sin_dato_valor'));

const activoDe = (f: FilaTablero): HitoVista | undefined => (f.hitoActivo ? f.hitos.find((h) => h.tipo === f.hitoActivo) : undefined);

function hitoActualDe(f: FilaTablero, tx: TAgentes): string {
  const h = activoDe(f);
  if (h) return h.etiqueta;
  return f.hitos.length === 0 ? tx('ag.cd.sin_hitos') : tx('rest.completo');
}

/** Desde cuándo toca el hito actual: «hace 5 h», «en 2 h»; sin ancla, desde que se escaló; si no hay de qué medirlo, «sin dato». */
function DesdeCuando({ f, tr }: { f: FilaTablero; tr: TrAgentes }) {
  const h = activoDe(f);
  const iso = h?.tocaDesde ?? h?.escaladoEn ?? null;
  if (!h || !iso) return h ? <SinDato /> : null;
  const fecha = fechaHoraMx(iso, tr.idioma);
  if (f.minutosVencido === null) return <span className="ag-nowrap">{fecha}</span>;
  const t = esperaCorta(Math.abs(f.minutosVencido), tr.idioma);
  return <span className="ag-nowrap" title={fecha}>{tr.t(f.minutosVencido >= 0 ? 'ag.cd.hace' : 'ag.cd.en', { t })}</span>;
}

/** Todo lo de UN viaje: lo que pide decisión, dónde va, sus sitios y sus hitos, con las mismas acciones de servidor de siempre. */
export function DetalleViaje({ f, excepciones, episodios = [], puedeActuar, accion, accionSitios, sitios, sitiosHayMas = false, hrefAvisos, tr = TR_ES }: {
  f: FilaTablero; excepciones: Excepcion[]; episodios?: EpisodioVista[]; puedeActuar: boolean; accion: AccionOficinaServidor; accionSitios: AccionOficinaServidor;
  sitios: OpcionSitio[]; sitiosHayMas?: boolean; hrefAvisos: string; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const v = f.viaje;
  const ofrecidos = (hitoId: string) => (puedeActuar ? excepciones.filter((e) => e.hitoId === hitoId).flatMap(modosDeExcepcion) : []);
  return (
    <div className="ag-pila">
      <div className="ag-semaforo-linea"><PuntoSemaforo s={f.semaforo} tr={tr} /><span className="ag-nota">{f.motivo}</span></div>
      {v.operadorSinTelefono === true && (
        <p role="note" className="ag-icono-linea" data-tono="warn"><Icono icono={CircleAlert} tam={14} />{textoSinTelefono(tx)}</p>
      )}
      <ExcepcionesDelViaje tr={tr} excepciones={excepciones} puedeActuar={puedeActuar} accion={accion} />
      <section className="ag-pila--s" aria-label={tx('ag.cd.hitos')}>
        <TituloRecuadro>{tx('ag.cd.hitos')}</TituloRecuadro>
        <ol className="ag-hitos">
          {f.hitos.map((h) => <CeldaHito tr={tr} key={h.id} h={h} puedeActuar={puedeActuar} accion={accion} viajeId={v.id} yaOfrecidos={ofrecidos(h.id)} />)}
        </ol>
        {f.estancias.length > 0 && <p className="row ag-nota">{f.estancias.map((e) => <ResumenEstancia tr={tr} key={e.lugar} e={e} />)}</p>}
      </section>
      <section className="ag-pila--s" aria-label={tx('ag.cd.donde')}>
        <TituloRecuadro>{tx('ag.cd.donde')}</TituloRecuadro>
        <p className="ag-icono-linea" data-tono={f.ubicacion.obsoleta ? 'warn' : 'muted'}>
          <Icono icono={f.ubicacion.fuente === 'sin_dato' ? MapPinOff : MapPin} tam={14} />{f.ubicacion.texto}
        </p>
        {f.transito && (
          <p className="ag-icono-linea" data-tono="muted" aria-label={tx('rest.transito')}>
            <Icono icono={Flag} tam={14} />
            <span>{ricoT(tx('rest.e0_transito_e0'), { e0: (c) => <span className="ag-medio">{c}</span> })}{' '}{f.transito.texto}</span>
          </p>
        )}
        {f.salidaTms && (
          <p className="ag-icono-linea" data-tono={f.salidaTms.estado === 'discrepancia' ? 'warn' : 'muted'} aria-label={tx('rest.salida_del_tms')}>
            <Icono icono={Flag} tam={14} />{f.salidaTms.texto}
          </p>
        )}
        {f.documentosCierre && <DocumentosCierreFila tr={tr} r={f.documentosCierre} />}
        <p className="ag-micro">{f.sitioCarga || f.sitioDescarga
          ? <>{tx('rest.se_valida_contra')}{' '}{f.sitioCarga ?? tx('rest.carga_sin_sitio_asignado')} → {f.sitioDescarga ?? tx('rest.descarga_sin_sitio_asignado')}</>
          : tx('rest.sin_sitios_asignados_las_llegadas_de')}</p>
        {puedeActuar && <FormaAsignarSitios accion={accionSitios} viajeId={v.id} sitios={sitios} hayMas={sitiosHayMas} />}
      </section>
      {episodios.length > 0 && <EpisodiosSenalVida tr={tr} episodios={episodios} />}
      <p><Link href={hrefAvisos} className="ag-enlace">{tx('ag.cd.avisos_ir')}</Link></p>
    </div>
  );
}

/** Lo que le falta a la FLOTA, dicho una vez con su conteo y el enlace que lo resuelve; antes se repetía en cada viaje. */
export function AvisoFaltantes({ f, hrefOperadores, hrefContactos, tr = TR_ES }: {
  f: FaltantesTablero; /** `null` = esta persona no puede abrir Operadores: se dice el faltante, sin enlace muerto. */ hrefOperadores: string | null; hrefContactos: string; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const nT = f.sinTelefono.length;
  const nE = f.sinEscalar.length;
  if (nT + nE === 0) return null;
  return (
    <AvisoCompacto tono="warn" etiquetaMas={tx('ag.cd.falta.detalle')}
      resumen={(
        <>
          {nT > 0 && <>{tr.tp('ag.cd.falta.telefono', nT, { n: numero(nT, tr.idioma) })}{hrefOperadores && <>{' '}<Link href={hrefOperadores} className="ag-enlace">{tx('ag.cd.falta.telefono_ir')}</Link></>}{nE > 0 ? ' ' : null}</>}
          {nE > 0 && <>{tr.tp('ag.cd.falta.escalar', nE, { n: numero(nE, tr.idioma) })}{' '}<Link href={hrefContactos} className="ag-enlace">{tx('ag.cd.falta.escalar_ir')}</Link></>}
        </>
      )}
      mas={(
        <ul className="ag-puntos">
          {nT > 0 && <li>{f.sinTelefono.join(', ')}</li>}
          {f.sinEscalar.map((x) => <li key={x}>{x}</li>)}
        </ul>
      )} />
  );
}

/**
 * Los episodios de «sin señal de vida» del periodo (nota S de la re-auditoría): cada uno con su cadena de avisos y cómo terminó.
 * `null` = no se pudo leer (se dice, no se pinta un cero); `[]` = ninguno: no se pinta nada.
 */
export function EpisodiosSenalVida({ episodios, hayMas, tr = TR_ES }: { episodios: EpisodioVista[] | null; hayMas?: boolean; tr?: TrAgentes }) {
  const { t: tx } = tr;
  if (episodios === null) return <LineaEstado tono="warn">{tx('rest.no_se_pudieron_leer_los_episodios')}</LineaEstado>;
  if (episodios.length === 0) return null;
  const abiertos = episodios.filter((e) => e.abierto).length;
  return (
    <Disclosure titulo={tx('rest.sin_senal_de_vida')} resumen={tx('ag.cd.senal_resumen', { abiertos: numero(abiertos, tr.idioma), n: numero(episodios.length, tr.idioma) })}>
      <ul className="ag-lista">
        {episodios.map((e) => (
          <li key={e.id} className="ag-pila--s" data-urgente={e.urgente || undefined}>
            <div className="row">
              <span className="ag-medio">{e.folio}</span>
              <span className="muted">{e.chofer}</span>
              <StatusChip tono="muted">{e.motivo}</StatusChip>
              <span className="ag-num ag-micro">{trBCompleto(tr.idioma).t('th.desde', { fecha: fechaHoraMx(e.abiertoEn, tr.idioma) })}</span>
              <StatusChip tono={e.urgente ? 'bad' : e.abierto ? 'warn' : 'ok'}>{e.abierto ? tx('rest.abierto') : tx('rest.cerrado')}</StatusChip>
            </div>
            <div>{e.estado}</div>
            {e.pasos.length > 0 && (
              <ol className="row ag-micro" data-tono="muted">
                {e.pasos.map((p) => <li key={p.texto}>{p.texto} · <span className="ag-num">{fechaHoraMx(p.en, tr.idioma)}</span></li>)}
              </ol>
            )}
          </li>
        ))}
      </ul>
      {hayMas && <p className="ag-micro">{tx('rest.hay_mas_episodios_en_el_periodo')}</p>}
    </Disclosure>
  );
}

/**
 * T-A5-63: cuántas veces y cuántos minutos cada cliente reubicó a los choferes (otra rampa u otro edificio), con el CSV para disputar
 * un «no se presentó». «Sin dato» no es cero: un cliente sin respuestas del chofer no se pinta como 0 reubicaciones.
 */
export function ReubicacionesPorCliente({ filas, csv, tr = TR_ES }: { filas: ReubicacionesCliente[]; csv: string; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const tb = trBCompleto(tr.idioma).t;
  const hayCsv = filas.some((f) => f.viajesConDato > 0);
  return (
    <Tarjeta titulo={tx('rest.reubicaciones_por_cliente')} info="conductores_tablero.reubicaciones" estado={filas.length === 0 ? 'vacio' : 'ok'}
      mensaje={tx('rest.sin_llegadas_con_reporte')} detalle={tx('rest.aun_no_hay_llegadas_con_reporte')}
      acciones={hayCsv ? (
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`} download="reubicaciones-por-cliente.csv" className="ag-enlace">{tx('rest.descargar_evidencia_csv')}</a>
      ) : undefined}>
      <div className="ag-pila">
        <ul className="ag-lista">
          {filas.map((f) => (
            <li key={f.clienteId ?? 'sin-cliente'} className="ag-bloque">
              <div className="row">
                <span className="ag-medio">{f.clienteNombre}</span>
                {f.viajesConDato === 0 ? (
                  <span className="muted">{tx('rest.sin_dato_2', { numero: numero(f.viajes) })}{' '}{f.viajes === 1 ? tb('th.viaje') : tb('th.viajes')}{' '}{tx('rest.sin_respuesta_del_chofer')}</span>
                ) : (
                  <>
                    <span><span className="ag-num">{numero(f.reubicaciones ?? 0)}</span> {f.reubicaciones === 1 ? tx('rest.reubicacion') : tb('th.reubicaciones')}</span>
                    <span><span className="ag-num">{numero(f.minutos ?? 0)}</span> min</span>
                    <span className="muted">{tx('rest.en_de', { numero: numero(f.viajesReubicados ?? 0), numero2: numero(f.viajesConDato) })}{' '}{f.viajesConDato === 1 ? tx('rest.viaje_con_dato') : tx('rest.viajes_con_dato')}</span>
                  </>
                )}
              </div>
            </li>
          ))}
        </ul>
        <p className="ag-micro">{tx('rest.los_minutos_van_del_primer_al')}</p>
      </div>
    </Tarjeta>
  );
}

/** Los que ya dice el chip del estado: no se repiten como motivo. */
const YA_EN_EL_ESTADO: readonly TipoExcepcion[] = ['sin_reporte', 'atrasado'];
const VIAJES_POR_PAGINA = 10;

/**
 * Seguimiento: una fila de filtros y UNA tabla con los viajes en curso, lo más urgente arriba. La cola de excepciones está fundida en ella
 * (estado + motivo principal); el resto del viaje se abre en su cajón, por URL (`?ver=`).
 */
export function TableroHitos({
  tablero, faltantes, filtros, catalogos, ocultos, accionUrl, verId = '', pagina, hrefOperadores = null, puedeActuar, accion, accionSitios, sitios, sitiosHayMas = false, episodios, hayMasEpisodios, tr = TR_ES,
}: {
  tablero: Tablero;
  /** Lo que falta en la flota, contado ANTES del filtro de estado (`filtrarPorSemaforo` esconde viajes, no el hueco). */
  faltantes?: FaltantesTablero;
  /** Episodios de «sin señal de vida» del periodo; `undefined` = esta vista no los trae (no se pinta la sección). */
  episodios?: EpisodioVista[] | null; hayMasEpisodios?: boolean;
  filtros: FiltrosVista; catalogos: CatalogosFiltro | null; ocultos: Record<string, string>; accionUrl: string;
  /** El viaje abierto en el cajón y la página de la tabla: los dos viven en la dirección. */
  verId?: string; pagina?: string; hrefOperadores?: string | null;
  puedeActuar: boolean; accion: AccionOficinaServidor;
  /** Asignar el sitio de carga y de descarga de un viaje (misma firma que las demás acciones del tablero). */
  accionSitios: AccionOficinaServidor; sitios: OpcionSitio[];
  /** A37-S13-03: el catálogo tiene más sitios activos de los que caben en el selector. */
  sitiosHayMas?: boolean; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const tb = trBCompleto(tr.idioma).t;
  const hayFiltros = Boolean(filtros.terminalId || filtros.clienteId || filtros.operadorId || filtros.semaforo);
  const filas = filasPorUrgencia(tablero);
  const params: Record<string, string> = {
    ...ocultos, ...(filtros.terminalId && { terminal: filtros.terminalId }), ...(filtros.clienteId && { cliente: filtros.clienteId }),
    ...(filtros.operadorId && { chofer: filtros.operadorId }), ...(filtros.semaforo && { semaforo: filtros.semaforo }), ...(pagina && { pag: pagina }),
  };
  const hrefCon = (ruta: string, extra: Record<string, string> = {}) => hrefConParams(ruta, ocultos, extra);
  const abierta = verId ? filas.find((x) => x.fila.viaje.id === verId) : undefined;
  const folioDe = (f: FilaTablero) => f.viaje.folio ?? tx('cobranza.vista.sin_folio_2');

  const columnas: ColumnaTabla<FilaUrgencia>[] = [
    { id: 'viaje', titulo: tx('ag.cd.col.viaje'), principal: true, celda: ({ fila }) => (
      <span className="ag-dos"><Link href={hrefConParams(accionUrl, params, { ver: fila.viaje.id })} scroll={false} prefetch={false} className="ag-enlace ag-nowrap" aria-label={tx('ag.cd.abrir', { folio: folioDe(fila) })}>{folioDe(fila)}</Link>
        {/* En el celular la columna Estado queda a la derecha del desplazamiento: el estado también va bajo el folio. */}
        <span className="ag-solo-movil"><PuntoSemaforo s={fila.semaforo} tr={tr} /></span></span>
    ) },
    { id: 'ruta', titulo: tx('ag.cd.col.ruta'), celda: ({ fila }) => rutaDe(fila.viaje, tx) },
    { id: 'operador', titulo: tx('ag.cd.col.operador'), celda: ({ fila }) => fila.viaje.operadorNombre ?? tx('conductores.vista.sin_operador') },
    { id: 'hito', titulo: tx('ag.cd.col.hito'), celda: ({ fila }) => hitoActualDe(fila, tx) },
    { id: 'desde', titulo: tx('ag.cd.col.desde'), celda: ({ fila }) => <DesdeCuando f={fila} tr={tr} /> },
    { id: 'estado', titulo: tx('ag.cd.col.estado'), celda: ({ fila, excepciones }) => {
      const principal = excepciones.find((e) => !YA_EN_EL_ESTADO.includes(e.tipo));
      const resto = excepciones.filter((e) => e !== principal && !YA_EN_EL_ESTADO.includes(e.tipo)).length;
      const atendido = activoDe(fila)?.estado === 'escalado' && activoDe(fila)?.atendidaEn;
      const motivo = principal ? excepcion(tx, tb)[principal.tipo] : atendido ? tb('th.escalado_atendido') : null;
      return (
        <span className="ag-dos">
          <PuntoSemaforo s={fila.semaforo} tr={tr} />
          {motivo && <span className="ag-sub" title={principal?.texto}>{motivo}{resto > 0 ? ` ${tx('ag.cd.mas', { n: numero(resto, tr.idioma) })}` : ''}</span>}
        </span>
      );
    } },
  ];

  return (
    <>
      {faltantes && <AvisoFaltantes tr={tr} f={faltantes} hrefOperadores={hrefOperadores} hrefContactos={`${hrefCon('/dashboard/agentes/conductores/configuracion')}#cfg-contactos`} />}
      {(filas.length > 0 || hayFiltros) && <FiltrosTablero tr={tr} f={filtros} catalogos={catalogos} ocultos={ocultos} accionUrl={accionUrl} />}
      <Tarjeta titulo={tx('ag.cd.tabla')} info="conductores_tablero.viajes_en_curso">
        {filas.length === 0 ? (
          <VacioAgente icono={MapPinOff} render={hayFiltros ? undefined : 'ruta'} titulo={hayFiltros ? tx('rest.ningun_viaje_en_curso_cumple_esos') : tx('f26d5.cd.sin_viajes_titulo')}>
            {hayFiltros ? null : textoSinViajes(tx)}
          </VacioAgente>
        ) : (
          <>
          {!filtros.semaforo && !tablero.hayMas && filas.length > 1 && <ViajesPorEstado filas={filas} tr={tr} />}
          <TablaLista<FilaUrgencia> etiqueta={tx('ag.cd.tabla')} columnas={columnas} filas={filas} idFila={(x) => x.fila.viaje.id}
            base={accionUrl} params={params} paginacion={{ tamano: VIAJES_POR_PAGINA }}
            pie={tablero.hayMas || tablero.sinGps ? <>{tablero.hayMas ? tx('rest.hay_mas_viajes_en_curso_de') : null}{tablero.hayMas && tablero.sinGps ? ' ' : null}{tablero.sinGps ? textoSinGps(tx) : null}</> : undefined} />
          </>
        )}
      </Tarjeta>
      {episodios !== undefined && <EpisodiosSenalVida tr={tr} episodios={episodios} hayMas={hayMasEpisodios} />}
      {abierta && (
        <CajonVistaRapida key={abierta.fila.viaje.id} titulo={tb('th.viaje_aria', { folio: folioDe(abierta.fila) })} hrefCerrar={hrefConParams(accionUrl, params)}
          cifras={[
            { etiqueta: tx('ag.cd.col.ruta'), valor: rutaDe(abierta.fila.viaje, tx) },
            { etiqueta: tx('ag.cd.col.operador'), valor: abierta.fila.viaje.operadorNombre ?? tx('conductores.vista.sin_operador') },
            { etiqueta: tx('vigia.vista.cliente'), valor: abierta.fila.viaje.clienteNombre ?? tx('conductores.vista.sin_dato_valor') },
            { etiqueta: tx('rest.patio'), valor: abierta.fila.viaje.terminalNombre ?? tx('conductores.vista.sin_dato_valor') },
          ]}>
          <DetalleViaje tr={tr} f={abierta.fila} excepciones={abierta.excepciones} episodios={(episodios ?? []).filter((e) => e.viajeId === abierta.fila.viaje.id)}
            puedeActuar={puedeActuar} accion={accion} accionSitios={accionSitios} sitios={sitios} sitiosHayMas={sitiosHayMas}
            hrefAvisos={hrefCon('/dashboard/agentes/conductores/conversaciones', { viaje: abierta.fila.viaje.id })} />
        </CajonVistaRapida>
      )}
    </>
  );
}
