import type { ReactNode } from 'react';
import { Boton, EstadoVacio, Tarjeta, type TonoEstado } from '@/app/dashboard/agentes/piezas';
import { Boton as BotonProto, BotonEnlace, EncabezadoPagina, Insignia, Tarjeta as TarjetaProto, Vacio } from '@/app/ui-proto/piezas';
import { fechaHoraMx, numero, type IdiomaFormato } from '@/lib/formato';
import { ETIQUETA_DESTINO, type TareaAbierta } from '@/lib/likida/orquestador/escalamiento';
import { textoAntiguedad, type FilaViaje, type TableroViajes, type TipoExcepcionViaje } from '@/lib/likida/orquestador/tablero_viajes';
import { tieneSenal, type NivelFrescura } from '@/lib/likida/orquestador/enganche_gps';
import type { TextosMapa } from '@/app/ui-v2/mapa/mapa-tipos';
import { Puntos } from '@/app/ui-proto/visual/graficas-visual';
import { VIS_ES, type TrVis } from '../viajes/vis';
import { ActualizarSolo } from './actualizar_solo';
import { PillSemaforo } from '../viajes/pills';
import { InsigniaEstado } from '../viajes/marco-viajes';
import { EnVivo, type FilaEnVivo } from './mapa-en-vivo';
import { camionesDelTablero, senalMasVieja } from './mapa-del-tablero';
import './en-vivo.css';
import { type TResto, T_RESTO_ES } from '@/lib/i18n/resto_tr';
import { rico } from '@/lib/i18n/rico';

// ═══════════════════════════════════════════════════════════════════════════
// VIAJES EN VIVO: presentación pura (el modelo ya viene armado por `armarTableroViajes`; aquí no se lee nada). Área `operacion`: CERO pesos.
//
// Lista a la izquierda (viaje, operador, última señal) y mapa a pantalla a la derecha. Una posición vieja se pinta como vieja, y «sin posición» y
// «no se pudo leer el GPS» son frases distintas. No hay % de avance, paradas ni trazo: la app no los mide.
// ═══════════════════════════════════════════════════════════════════════════

export interface FiltrosVistaViajes { terminalId: string; clienteId: string; soloExcepciones: boolean }
export interface CatalogoVista { terminales: Array<{ id: string; nombre: string }>; clientes: Array<{ id: string; nombre: string }> }

const frescuraTr = (t: TResto = T_RESTO_ES): Record<NivelFrescura, { etiqueta: string; tono: TonoEstado }> => ({
  en_vivo: { etiqueta: t('op.en_vivo'), tono: 'ok' }, atrasada: { etiqueta: t('op.atrasada'), tono: 'warn' }, obsoleta: { etiqueta: t('op.obsoleta'), tono: 'bad' },
});
export const etiquetaExcepcion = (t: TResto = T_RESTO_ES): Record<TipoExcepcionViaje, string> => ({
  escalado_sin_atender: t('op.escalado_sin_atender'), sin_reporte: t('op.sin_reporte'), atrasado: t('op.atrasado'), sin_coincidencia: t('op.ubicacion_sin_coincidencia'),
  llegada_sin_confirmar: t('op.llegada_sin_confirmar'), llegada_sin_sitio: t('op.llegada_sin_sitio_para_conciliar'), estadia_excedida: t('op.estadia_excedida'), horas_incoherentes: t('op.horas_incoherentes'),
  sin_senal_de_vida: t('op.sin_senal_de_vida'), gps_obsoleto: t('op.gps_obsoleto'), sin_posicion: t('op.sin_posicion'), sin_unidad: t('op.sin_tractor_asignado'), sin_a_quien_escalar: t('op.sin_a_quien_escalar'), patio_entrega_distinto: t('op.patio_de_entrega_distinto'),
  pendiente_cruce_largo: t('op.pendiente_de_cruce_por_mucho_tiempo'), salida_tms_discrepante: t('op.salida_del_tms_sin_confirmar'), local_abierto_sin_ccp: 'Sin Carta Porte (viaje local abierto)', sin_ruta_autorizada: t('op.sin_ruta_autorizada'), gastos_solicitados: t('op.gastos_solicitados'),
});
export const ETIQUETA_EXCEPCION = etiquetaExcepcion();
const gravedadTr = (t: TResto = T_RESTO_ES): Record<1 | 2 | 3, { texto: string; tono: TonoEstado }> => ({
  3: { texto: t('op.urgente'), tono: 'bad' }, 2: { texto: t('op.revisar'), tono: 'warn' }, 1: { texto: t('op.vigilar'), tono: 'muted' },
});


/** Los textos del mapa de MapLibre, los mismos del Inicio (un solo juego de rótulos para el mismo componente). */
export function textosMapa(t: TResto): TextosMapa {
  return {
    estilos: { claro: t('ini.mapa.claro'), mapa: t('ini.mapa.mapa'), oscuro: t('ini.mapa.oscuro'), satelite: t('ini.mapa.satelite') },
    grupoEstilos: t('ini.mapa.grupo_estilos'), grupoControles: t('ini.mapa.grupo_controles'),
    acercar: t('ini.mapa.acercar'), alejar: t('ini.mapa.alejar'), norte: t('ini.mapa.norte'), sinFondo: t('ini.mapa.sin_fondo'), sinMapa: t('ini.mapa.sin_mapa'),
  };
}

function Filtros({ f, c, accionUrl, ocultos, t }: { f: FiltrosVistaViajes; c: CatalogoVista; accionUrl: string; ocultos: Record<string, string>; t: TResto }) {
  const limpiar = new URLSearchParams(ocultos).toString();
  return (
    <form className="toolbar" action={accionUrl} method="get" aria-label={t('op.filtros_de_viajes_en_vivo')}>
      {Object.entries(ocultos).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <select className="sel" name="terminal" defaultValue={f.terminalId} aria-label={t('op.terminal')}>
        <option value="">{t('vv.todas_terminales')}</option>
        {c.terminales.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
      </select>
      <select className="sel" name="cliente" defaultValue={f.clienteId} aria-label={t('cfg.cliente')}>
        <option value="">{t('vv.todos_clientes')}</option>
        {c.clientes.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
      </select>
      <label className="row sm"><input type="checkbox" name="vista" value="excepciones" defaultChecked={f.soloExcepciones} /> {t('op.solo_con_excepciones')}</label>
      <BotonProto type="submit" tam="sm">{t('vv.filtrar')}</BotonProto>
      {f.terminalId || f.clienteId || f.soloExcepciones ? <BotonEnlace tam="sm" variante="g" href={`${accionUrl}${limpiar ? `?${limpiar}` : ''}`}>{t('vv.limpiar')}</BotonEnlace> : null}
    </form>
  );
}

const TONO_SENAL = { ok: 'ok', warn: 'alerta', bad: 'critico' } as const;

/** La fila de la lista: folio y ruta, quién va, hace cuánto se midió la posición y, si algo pasa con la señal, qué. */
function filaEnVivo(f: FilaViaje, gpsDisponible: boolean, masVieja: string | null, t: TResto): FilaEnVivo {
  const p = f.posicion;
  const fr = p ? frescuraTr(t)[p.frescura] : null;
  const sinTractor = f.excepciones.some((e) => e.tipo === 'sin_unidad');
  return {
    id: f.viajeId, folio: f.folio ?? t('vv.sin_folio'), ruta: `${f.origen ?? '?'} → ${f.destino ?? '?'}`,
    quien: f.chofer || t('vv.sin_operador'),
    senal: p ? (p.antiguedadMin < 0 ? t('vv.hora_ilegible') : textoAntiguedad(p.antiguedadMin)) : null,
    insignia: p ? (p.frescura === 'en_vivo' || !fr ? null : { tono: TONO_SENAL[fr.tono as 'warn' | 'bad'], texto: fr.etiqueta })
      : { tono: 'alerta', texto: !gpsDisponible ? t('op.gps_no_consultado') : sinTractor ? t('op.sin_tractor_asignado') : t('vv.sin_senal') },
    masVieja: f.viajeId === masVieja,
    detalle: <Detalle f={f} gpsDisponible={gpsDisponible} t={t} />,
  };
}

function Detalle({ f, gpsDisponible, t }: { f: FilaViaje; gpsDisponible: boolean; t: TResto }) {
  const p = f.posicion;
  const fr = p ? frescuraTr(t)[p.frescura] : null;
  return (
    <>
      <div className="row"><h3>{f.folio ?? t('vv.sin_folio')}</h3><span className="sp" />{fr ? <InsigniaEstado tono={fr.tono}>{fr.etiqueta}</InsigniaEstado> : <Insignia tono="alerta">{gpsDisponible ? t('vv.sin_senal') : t('op.gps_no_consultado')}</Insignia>}</div>
      <p className="vv-ruta">{f.origen ?? '?'} → {f.destino ?? '?'}</p>
      <p className="muted sm">{f.chofer || t('vv.sin_operador')}</p>
      <dl className="kv">
        <dt>{t('llaves.estado')}</dt><dd><PillSemaforo semaforo={f.semaforo} /></dd>
        <dt>{t('vv.ultimo_reporte')}</dt><dd>{f.ultimoHito ? <>{f.ultimoHito.etiqueta}{f.ultimoHito.cuando ? ` · ${fechaHoraMx(f.ultimoHito.cuando)}` : ''}</> : t('vv.sin_hitos')}</dd>
        <dt>{t('op.posicion_del_tractor')}</dt><dd>{p ? `${p.lat.toFixed(3)}, ${p.lng.toFixed(3)}` : gpsDisponible ? t('op.sin_posicion_reportada') : t('op.gps_no_consultado')}</dd>
        {f.terminal ? <><dt>{t('op.terminal')}</dt><dd>{f.terminal}</dd></> : null}
        {f.cliente ? <><dt>{t('cfg.cliente')}</dt><dd>{f.cliente}</dd></> : null}
        {f.escalado ? <><dt>{t('vv.escalado')}</dt><dd>{f.escalado.atendido ? t('vv.escalado_atendido', { nivel: f.escalado.nivel }) : t('vv.escalado_pendiente', { nivel: f.escalado.nivel })}</dd></> : null}
      </dl>
      {f.excepciones.length > 0 ? (
        <ul className="vv-exc">
          {f.excepciones.map((e, i) => (
            <li key={`${e.tipo}-${i}`}>
              <div className="row"><b>{etiquetaExcepcion(t)[e.tipo]}</b><span className="sp" /><InsigniaEstado tono={gravedadTr(t)[e.gravedad].tono}>{gravedadTr(t)[e.gravedad].texto}</InsigniaEstado></div>
              <div className="muted sm">{e.texto}</div>
            </li>
          ))}
        </ul>
      ) : <p className="muted sm">{t('op.sin_excepciones')}</p>}
    </>
  );
}

const avisoAtencion = (t: TResto = T_RESTO_ES): Record<string, string> => ({
  ya_atendida: t('op.esa_tarea_ya_estaba_cerrada_otra'),
  sin_permiso: t('op.tu_rol_no_puede_atender_esa'),
  no_se_pudo: t('op.no_pude_confirmar_la_tarea_intenta'),
});

export function TareasAbiertas({ tareas, accion, ocultos, aviso = null, errorLectura = false, hayMas = false, t = T_RESTO_ES }: {
  tareas: TareaAbierta[] | null;
  /** Hay más tareas abiertas de las que se pintan: se dice. */
  hayMas?: boolean;
  aviso?: string | null;
  accion: ((fd: FormData) => Promise<void>) | null;
  ocultos: Record<string, string>;
  /** A37-L-docs-ux-calidad-01: la LECTURA falló (timeout/5xx). Distinto de `null` (base sin la 0650): aquí hay un error que
   *  decir, no una pantalla vacía que parezca «sin pendientes» cuando puede haber una escalación de dinero abierta. */
  errorLectura?: boolean; t?: TResto;
}) {
  if (errorLectura) {
    return (
      <Tarjeta titulo={t('op.tareas_del_asistente')} info="viajes_en_vivo.tareas" estado="error" reintentar
        mensaje={t('op.no_pude_leer_las_tareas_abiertas')} />
    );
  }
  if (tareas === null) return null; // base sin la 0650: el asistente avisa por chat que no puede escalar
  // Sin tareas abiertas (y sin aviso de una que se acaba de atender) no se pinta la tarjeta: nada espera a una persona.
  if (tareas.length === 0 && !(aviso && avisoAtencion(t)[aviso])) return null;
  return (
    <Tarjeta titulo={t('op.tareas_del_asistente')} info="viajes_en_vivo.tareas">
      {aviso && avisoAtencion(t)[aviso] && <p role="status" className="rv-vv__sub">{avisoAtencion(t)[aviso]}</p>}
      {tareas.length === 0
        ? <EstadoVacio contenido titulo={t('op.sin_tareas_abiertas')}>{t('op.no_hay_tareas_abiertas_cuando_el')}</EstadoVacio>
        : (
          <ul className="rv-vv__lista">
            {tareas.map((tarea) => (
              <li key={tarea.id} className="rv-vv__tarea">
                <div className="rv-vv__tarea-txt">{rico(t('op.e0_para_e0', { etiquetaDestino: ETIQUETA_DESTINO[tarea.destino] }), { e0: (c) => <span>{c}</span> })}<span className="rv-vv__sub" data-tenue>{fechaHoraMx(tarea.creadaEn)}{tarea.viajeFolio ? ` · viaje ${tarea.viajeFolio}` : ''}</span>
                  <span className="rv-vv__sub">{tarea.resumen}</span>
                </div>
                {accion && (
                  <form action={accion}>
                    {Object.entries(ocultos).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
                    <input type="hidden" name="id" value={tarea.id} />
                    <Boton type="submit" tamano="sm">{t('op.marcar_atendida')}</Boton>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}
      {hayMas && tareas.length > 0 && <p role="note" className="rv-vv__sub">{t('op.hay_mas_tareas_abiertas', { n: tareas.length })}</p>}
    </Tarjeta>
  );
}

/** Lo más que `Puntos` dibuja: uno por viaje. */
const MAX_PUNTOS = 60;

export function VistaViajesEnVivo({ tablero, filtros, catalogo, accionUrl, ocultos, pregunta, tareas, notificaciones, idioma = 'es', totalEnCurso, sinSeguimiento = 0, t = T_RESTO_ES, vis = VIS_ES }: {
  tablero: TableroViajes;
  filtros: FiltrosVistaViajes;
  catalogo: CatalogoVista;
  accionUrl: string;
  ocultos: Record<string, string>;
  /** Hay chat disponible para este perfil: se ofrece el enlace al asistente. */
  pregunta?: ReactNode;
  tareas: ReactNode;
  /** A quién le llega el aviso de una tarea nueva. Solo la ve quien puede configurarla. */
  notificaciones?: ReactNode;
  idioma?: IdiomaFormato;
  /** Los viajes en curso contados en la base (los mismos que el Inicio). `null` = no se pudo contar; sin él se usa el conteo del tablero. */
  totalEnCurso?: number | null;
  /** Viajes en curso que el tablero del conductor aún no sigue: se dice en vez de negar el viaje. */
  sinSeguimiento?: number; t?: TResto; vis?: TrVis;
}) {
  const hayFiltro = Boolean(filtros.terminalId || filtros.clienteId || filtros.soloExcepciones);
  const filas = tablero.filas;
  const camiones = camionesDelTablero(filas, idioma);
  const masVieja = senalMasVieja(filas);
  const n = typeof totalEnCurso === 'number' ? totalEnCurso : filas.length;
  // «Sin señal» es de los viajes que el tablero sigue sin posición o con una obsoleta (el mismo criterio del Inicio); si el GPS no se pudo leer no se afirma ninguno.
  const sinSenal = filas.filter((f) => !tieneSenal(f.posicion?.frescura)).length;
  const vacio = filas.length === 0;
  // Un punto por viaje sobre la lista; con más de 60 no caben y el conteo se queda en la frase del encabezado.
  const conPuntos = tablero.gpsDisponible && !vacio && filas.length <= MAX_PUNTOS && sinSenal > 0 && sinSenal < filas.length;
  const sub = vacio && n === 0 && !hayFiltro ? t('vv.sub.vacio') : [
    t('vv.sub.ruta', { n: numero(n, idioma) }),
    // Si hay viajes que el tablero aún no sigue, «0 sin señal» sonaría a cobertura total: se dice cuántos sí la tienen.
    !tablero.gpsDisponible || vacio || conPuntos ? null
      : (sinSeguimiento ?? 0) > 0 ? t('vv.sub.con_senal', { n: numero(filas.length - sinSenal, idioma) }) : t('vv.sub.sin_senal', { n: numero(sinSenal, idioma) }),
  ].filter(Boolean).join(' · ');
  return (
    <div className="vv anim">
      <EncabezadoPagina titulo={t('op.viajes_en_vivo')} sub={sub} acciones={(
        <>
          <ActualizarSolo />
          {pregunta ? <BotonEnlace icono="chat" href={`/dashboard/chat${ocultos.tenant ? `?tenant=${encodeURIComponent(ocultos.tenant)}` : ''}`}>{t('op.preguntale_al_asistente')}</BotonEnlace> : null}
        </>
      )} />
      {!tablero.gpsDisponible ? <TarjetaProto variante="soft" clase="mb"><div role="alert">{t('op.no_se_pudieron_leer_las_posiciones')}</div></TarjetaProto> : null}
      {!vacio || hayFiltro ? <Filtros t={t} f={filtros} c={catalogo} accionUrl={accionUrl} ocultos={ocultos} /> : null}
      {vacio ? (
        <TarjetaProto>
          <Vacio icono="live" titulo={hayFiltro ? t('op.sin_viajes_que_mostrar') : sinSeguimiento > 0 ? t('vv.vacio.sin_seguimiento') : t('vv.vacio.titulo')}
            sub={hayFiltro ? t('op.ningun_viaje_cumple_los_filtros') : sinSeguimiento > 0 ? t('op.viajes_sin_seguimiento', { n: numero(sinSeguimiento, idioma) }) : `${t('op.no_hay_viajes_en_curso')} ${t('vv.vacio.sub')}`} />
        </TarjetaProto>
      ) : (
        <EnVivo idioma={idioma} camiones={camiones}
          cabeza={conPuntos ? (
            <Puntos aria={vis.t('vv.aria')} partes={[
              { etiqueta: vis.t('vv.con'), valor: filas.length - sinSenal, tono: 'tinta' }, { etiqueta: vis.t('vv.sin'), valor: sinSenal, tono: 'alerta' },
            ]} />
          ) : null}
          filas={filas.map((f) => filaEnVivo(f, tablero.gpsDisponible, masVieja, t))}
          textos={{
            lista: t('op.viajes_en_vivo_y_su_estado'), ficha: vis.t('vv.ficha'), masVieja: t('vv.mas_vieja'), nota: t('ini.mapa.nota', { n: numero(camiones.length, idioma) }),
            etiquetaMapa: t('ini.mapa.etiqueta'), mapa: textosMapa(t),
            sinPosicion: { titulo: t('vv.mapa.vacio'), sub: tablero.gpsDisponible ? t('vv.mapa.vacio.sub') : t('op.no_se_pudieron_leer_las_posiciones') },
            leyenda: { con: t('vv.leyenda.con'), sin: t('vv.leyenda.sin') },
          }} />
      )}
      {tablero.hayMas ? <p className="muted sm mt">{t('op.hay_mas_viajes_activos_que_los')}</p> : null}
      {!vacio && sinSeguimiento > 0 ? <p className="muted sm mt">{t('op.viajes_sin_seguimiento', { n: numero(sinSeguimiento, idioma) })}</p> : null}
      {tareas ? <div className="mt">{tareas}</div> : null}
      {notificaciones ? <TarjetaProto clase="mt" titulo={t('op.notificaciones_de_los_avisos')}>{notificaciones}</TarjetaProto> : null}
    </div>
  );
}
