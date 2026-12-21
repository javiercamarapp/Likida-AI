import Link from 'next/link';
import { Inbox } from 'lucide-react';
import '../liquidacion.css';
import { fechaCorta, fechaHoraMx, numero } from '@/lib/formato';
import { dinero } from '@/lib/likida/liquidacion_externa/presentacion';
import {
  ESTADOS_DECISION, TIPOS_ATENCION, TIPOS_MOTIVO, TOPE_LIBERAR_EN_BLOQUE, esEstadoFinal,
  type EstadoDecision, type FiltroAtencion, type ItemAtencion, type LiberablesSinRegla, type MotivoAtencion, type TipoAtencion, type TipoMotivo,
} from '@/lib/likida/liquidacion_externa/atencion';
import type {
  DecisionVista, DetalleAtencionExcepcion, DetalleAtencionLiquidacion, LecturaBandeja, LecturaDetalleAtencion,
} from '@/lib/likida/liquidacion_externa/atencion_lectura';
import {
  AvisoCompacto, Boton, BotonConfirmar, BotonEnlace, CampoFecha, CampoSelect, CampoTextarea, CampoTexto, EstadoError, EstadoVacio,
  StatusChip, TablaBase, Tarjeta, type TonoEstado,
} from '@/app/ui-v2/componentes';
import { EsqueletoTablaMaestra } from '@/app/ui-v2/esqueletos';
import type { PropsCifra } from '@/app/ui-v2/graficas';
import { EnlacePagina, NavPaginas } from '../../../paginador';
import { type TAgentes, type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

// ═══════════════════════════════════════════════════════════════════════════
// «NECESITAN ATENCIÓN» — la bandeja y su detalle (30-nov-2026).
//
// Retenidas, extraordinarias y excepciones que no dejaron guardar el desglose, cada una con su motivo COMPLETO en palabras y su
// estado de decisión. La lista se filtra por tipo, motivo, estado, operador y fechas, y se pagina (25) sobre el conjunto entero.
// El detalle trae el desglose (percepciones, deducciones, neto, periodo, unidad, viajes), el historial de decisiones con quién,
// cuándo y la nota, la descarga del Excel y las decisiones (solo a quien puede decidir: dueño, soporte y Nómina y RH).
// Todo el texto sale del diccionario `agentes` (`atn.*`).
// ═══════════════════════════════════════════════════════════════════════════

export const RUTA_ATENCION = '/dashboard/agentes/liquidacion/atencion';

const query = (contexto: Array<[string, string]>, extra: Array<[string, string]> = []): string =>
  `?${new URLSearchParams([...contexto, ...extra]).toString()}`;

/** Los parámetros de la URL que fijan el filtro (para conservarlos en los enlaces). */
export function paramsDeFiltro(f: FiltroAtencion): Array<[string, string]> {
  return [
    ...(f.tipo ? [['tipo', f.tipo] as [string, string]] : []),
    ...(f.motivo ? [['motivo', f.motivo] as [string, string]] : []),
    ['estado', f.estado ?? 'todas'],
    ...(f.operador ? [['operador', f.operador] as [string, string]] : []),
    ...(f.desde ? [['desde', f.desde] as [string, string]] : []),
    ...(f.hasta ? [['hasta', f.hasta] as [string, string]] : []),
  ];
}

// ── Rótulos ────────────────────────────────────────────────────────────────

const TONO_ESTADO: Record<EstadoDecision, Extract<TonoEstado, 'ok' | 'warn' | 'bad' | 'muted'>> = {
  sin_revisar: 'bad', pendiente: 'warn', liberada: 'ok', descartada: 'muted',
};

export function rotuloEstado(e: EstadoDecision, tx: TAgentes = TR_ES.t): string {
  return tx(`atn.est.${e}` as 'atn.est.sin_revisar');
}

export function rotuloTipo(t: TipoAtencion, tx: TAgentes = TR_ES.t): string {
  return tx(`atn.tipo.${t}` as 'atn.tipo.retenida');
}

/** Un motivo en palabras, COMPLETO (con su dato: el neto, los conceptos, el número de empleado…). */
export function textoMotivo(m: MotivoAtencion, moneda: 'MXN' | 'USD', tx: TAgentes = TR_ES.t, neto: number | null = null): string {
  switch (m.tipo) {
    case 'neto_negativo': return m.neto !== null ? tx('atn.mot.neto_negativo', { neto: dinero(m.neto, moneda) }) : tx('atn.mot.neto_negativo_sin');
    case 'concepto_prohibido': return m.conceptos.length > 0 ? tx('atn.mot.concepto_prohibido', { conceptos: m.conceptos.join(', ') }) : tx('atn.mot.concepto_prohibido_sin');
    case 'tipo_sin_regla': return m.tipoOperador ? tx('atn.mot.tipo_sin_regla', { tipo: m.tipoOperador }) : tx('atn.mot.tipo_sin_regla_sin');
    case 'poliza_provisional': return tx('atn.mot.poliza_provisional');
    case 'sin_poliza': return tx('atn.mot.sin_poliza');
    case 'neto_alto':
      return m.promedio > 0 && neto !== null
        ? tx('atn.mot.neto_alto', { neto: dinero(neto, moneda), factor: m.factor, promedio: dinero(m.promedio, moneda), previas: m.previas })
        : tx('atn.mot.neto_alto_sin', { factor: m.factor, previas: m.previas });
    case 'concepto_nuevo': return tx('atn.mot.concepto_nuevo', { conceptos: m.conceptos.join(', ') });
    case 'operador_no_encontrado': {
      const base = m.motivo === 'baja' ? 'op_baja' : m.motivo === 'ambiguo' || m.motivo === 'nombre_ambiguo' ? 'op_ambiguo' : 'op_no_existe';
      return m.numeroEmpleado
        ? tx(`atn.mot.${base}` as 'atn.mot.op_baja', { numero: m.numeroEmpleado })
        : tx(`atn.mot.${base}_sin` as 'atn.mot.op_baja_sin');
    }
    case 'correccion_pendiente': return m.cambioElNeto ? tx('atn.mot.correccion_neto') : tx('atn.mot.correccion_pendiente');
    case 'unidades_mezcladas': return m.unidades.length > 0 ? tx('atn.mot.unidades_mezcladas', { unidades: m.unidades.join(', ') }) : tx('atn.mot.unidades_mezcladas_sin');
    case 'mapeo_invalido': return m.detalle ? tx('atn.mot.mapeo_invalido', { detalle: m.detalle }) : tx('atn.mot.mapeo_invalido_sin');
    default: return tx('atn.mot.otro', { texto: m.texto });
  }
}

const rotuloMotivoFiltro = (m: TipoMotivo, tx: TAgentes) => tx(`atn.motf.${m}` as 'atn.motf.otro');

const DATOS_CONOCIDOS = ['bitacora', 'motivo', 'numeroEmpleado', 'desde', 'hasta', 'unidades', 'cambioElNeto', 'campo', 'error'] as const;
/** El rótulo de un dato del detalle de una excepción; uno desconocido se enseña con su nombre técnico (no se esconde). */
const etiquetaDato = (k: string, tx: TAgentes): string =>
  ((DATOS_CONOCIDOS as readonly string[]).includes(k) ? tx(`atn.dato.${k}` as 'atn.dato.bitacora') : k);

// ── Lo que viene de la URL ─────────────────────────────────────────────────

const DIA = /^\d{4}-\d{2}-\d{2}$/;
const diaValido = (v: string | undefined): string | null => {
  if (!v || !DIA.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
};

/** El filtro de la URL, validado: lo que no se reconoce es «sin filtro». Sin `estado`, «necesitan atención». */
export function leerFiltroAtencion(sp: { tipo?: string; motivo?: string; estado?: string; operador?: string; desde?: string; hasta?: string }): FiltroAtencion {
  const tipo = (TIPOS_ATENCION as readonly string[]).includes(sp.tipo ?? '') ? (sp.tipo as TipoAtencion) : null;
  const motivo = (TIPOS_MOTIVO as readonly string[]).includes(sp.motivo ?? '') ? (sp.motivo as TipoMotivo) : null;
  const estado = sp.estado === 'todas' ? null : (ESTADOS_DECISION as readonly string[]).includes(sp.estado ?? '') ? (sp.estado as EstadoDecision) : 'abiertas';
  const operador = (sp.operador ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || null;
  return { tipo, motivo, estado, operador, desde: diaValido(sp.desde), hasta: diaValido(sp.hasta) };
}

export type ObjetivoUrl = { tipo: 'liquidacion'; id: string } | { tipo: 'excepcion'; id: number };

/** `liq:<uuid>` o `exc:<n>` → el objetivo; cualquier otra cosa, `null`. */
export function leerObjetivo(v: string | undefined | null): ObjetivoUrl | null {
  const s = (v ?? '').trim();
  const liq = /^liq:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(s);
  if (liq) return { tipo: 'liquidacion', id: liq[1].toLowerCase() };
  const exc = /^exc:(\d{1,15})$/.exec(s);
  if (exc) return { tipo: 'excepcion', id: Number(exc[1]) };
  return null;
}

export const claveObjetivo = (o: ObjetivoUrl): string => (o.tipo === 'liquidacion' ? `liq:${o.id}` : `exc:${o.id}`);

export interface MensajeAtencion { texto: string; tono: 'ok' | 'bad' }

const CODIGOS = [
  'ok_liberar', 'ok_pendiente', 'ok_descartar', 'r_sin_permiso', 'r_nota_obligatoria', 'r_no_encontrada', 'r_ya_decidida', 'r_no_aplica',
  'r_no_disponible', 'r_conflicto', 'r_error', 'r_entrada', 'r_sin_destinatarios', 'r_omitido_por_corte', 'r_reemplazado', 'r_no_liberable',
  'r_no_retenida', 'r_descartada', 'ok_bloque', 'ok_bloque_resto', 'r_bloque_parcial', 'r_nada_que_liberar',
] as const;

/** Solo los códigos conocidos: un texto inventado en la URL no se pinta. */
export function leerMensajeAtencion(v: string | undefined, tx: TAgentes = TR_ES.t, cifras: { liberadas?: string; rechazadas?: string; restantes?: string } = {}): MensajeAtencion | null {
  if (!v || !(CODIGOS as readonly string[]).includes(v)) return null;
  // Las cifras de la liberación en bloque vienen de la URL: solo se pintan si son enteros chicos (un texto inventado no sale).
  const n = (x: string | undefined): number => (x !== undefined && /^\d{1,6}$/.test(x) ? Number(x) : 0);
  const texto = tx(`atn.msg.${v}` as 'atn.msg.ok_liberar', { liberadas: n(cifras.liberadas), rechazadas: n(cifras.rechazadas), restantes: n(cifras.restantes) });
  return { texto, tono: v.startsWith('ok_') ? 'ok' : 'bad' };
}

// ── La bandeja ─────────────────────────────────────────────────────────────

export interface PropsVistaAtencion {
  lectura: LecturaBandeja;
  filtro: FiltroAtencion;
  contexto: Array<[string, string]>;
  detalle?: React.ReactNode;
  mensaje: MensajeAtencion | null;
  /** El regreso a Liquidaciones con el contexto (`tenant`, `vista`, `rol`). */
  hrefVolver: string;
  tr?: TrAgentes;
  /** La acción de servidor de «liberar todas las retenidas por tipo sin regla»; sin ella (rol que no decide) no se pinta el bloque. */
  liberarEnBloque?: (fd: FormData) => Promise<void>;
}

function Filtros({ filtro, contexto, tx }: { filtro: FiltroAtencion; contexto: Array<[string, string]>; tx: TAgentes }) {
  return (
    <form method="get" action={RUTA_ATENCION} className="rv-liq-acciones rv-liq-acciones--forma" aria-label={tx('atn.f.etiqueta')}>
      {contexto.map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <CampoSelect id="atn-tipo" name="tipo" etiqueta={tx('atn.f.tipo')} defaultValue={filtro.tipo ?? ''}>
        <option value="">{tx('atn.f.todos')}</option>
        {TIPOS_ATENCION.map((t) => <option key={t} value={t}>{rotuloTipo(t, tx)}</option>)}
      </CampoSelect>
      <CampoSelect id="atn-motivo" name="motivo" etiqueta={tx('atn.f.motivo')} defaultValue={filtro.motivo ?? ''}>
        <option value="">{tx('atn.f.todos')}</option>
        {TIPOS_MOTIVO.map((m) => <option key={m} value={m}>{rotuloMotivoFiltro(m, tx)}</option>)}
      </CampoSelect>
      <CampoSelect id="atn-estado" name="estado" etiqueta={tx('atn.f.estado')} defaultValue={filtro.estado ?? 'todas'}>
        <option value="abiertas">{tx('atn.est.abiertas')}</option>
        {ESTADOS_DECISION.map((e) => <option key={e} value={e}>{rotuloEstado(e, tx)}</option>)}
        <option value="todas">{tx('atn.est.todas')}</option>
      </CampoSelect>
      <CampoTexto id="atn-operador" name="operador" etiqueta={tx('atn.f.operador')} defaultValue={filtro.operador ?? ''} maxLength={80} autoComplete="off" />
      <CampoFecha id="atn-desde" name="desde" etiqueta={tx('atn.f.desde')} defaultValue={filtro.desde ?? ''} />
      <CampoFecha id="atn-hasta" name="hasta" etiqueta={tx('atn.f.hasta')} defaultValue={filtro.hasta ?? ''} />
      <Boton type="submit" variante="primary" tamano="sm">{tx('atn.f.aplicar')}</Boton>
      <BotonEnlace href={`${RUTA_ATENCION}${query(contexto)}`} variante="ghost" tamano="sm">{tx('atn.f.limpiar')}</BotonEnlace>
    </form>
  );
}

export function VistaAtencion({ lectura, filtro, contexto, detalle, mensaje, hrefVolver, tr = TR_ES, liberarEnBloque }: PropsVistaAtencion) {
  const { t: tx } = tr;
  const params = paramsDeFiltro(filtro);
  const cifras: PropsCifra[] | undefined = lectura.ok ? [
    { etiqueta: tx('atn.cifra.abiertas'), valor: numero(lectura.abiertas), ...(lectura.abiertas > 0 ? { tono: 'bad' as const } : {}), info: 'atencion.abiertas' },
    { etiqueta: tx('atn.cifra.filtradas'), valor: numero(lectura.filtradas), info: 'atencion.filtradas' },
  ] : undefined;
  return (
    <EsqueletoTablaMaestra
      titulo={tx('atn.titulo')}
      // Fase 4a: la frase del día con la cifra real de la bandeja (antes, un párrafo que explicaba la pantalla).
      apoyo={!lectura.ok ? tx('f4a.atn.frase_sin') : tx(lectura.abiertas === 1 ? 'f4a.atn.frase_uno' : 'f4a.atn.frase_otros', { n: numero(lectura.abiertas), t: numero(lectura.total) })}
      acciones={<BotonEnlace href={hrefVolver} variante="ghost" tamano="sm">{tx('atn.volver')}</BotonEnlace>}
      cifras={cifras}
      filtros={<Filtros filtro={filtro} contexto={contexto} tx={tx} />}
      avisos={mensaje ? <AvisoCompacto tono={mensaje.tono === 'ok' ? 'ok' : 'error'} resumen={mensaje.texto} /> : undefined}
    >
      <div className="rv-ag-pila">
        {detalle}
        {liberarEnBloque && lectura.ok && lectura.sinRegla && lectura.sinRegla.ids.length > 0 && (
          <BloqueSinRegla sinRegla={lectura.sinRegla} liberar={liberarEnBloque} tx={tx} />
        )}
        <div id="bandeja">
          <Tarjeta titulo={tx('atn.bandeja')} info="atencion.bandeja">
            {!lectura.ok ? (
              <EstadoError compacto accion={<BotonEnlace href={`${RUTA_ATENCION}${query(contexto, params)}`} tamano="sm">{tx('atn.reintentar')}</BotonEnlace>}>
                {tx('atn.error')}
              </EstadoError>
            ) : lectura.items.length === 0 ? (
              <EstadoVacio icono={Inbox} titulo={tx('atn.vacio.titulo')}>{tx('atn.vacio.texto')}</EstadoVacio>
            ) : (
              <>
                <TablaBase<ItemAtencion>
                  etiqueta={tx('atn.bandeja')}
                  filas={lectura.items}
                  idFila={(i) => i.clave}
                  altoMaximo={false}
                  tarjetaMovil
                  columnas={[
                    {
                      id: 'bitacora', titulo: tx('atn.col.bitacora'), principal: true,
                      celda: (i) => (
                        <>
                          <strong>{i.bitacora}</strong>
                          <span className="rv-liq-linea">{i.tipos.map((t) => <StatusChip key={t} tono={t === 'retenida' ? 'warn' : t === 'excepcion' ? 'bad' : 'muted'}>{rotuloTipo(t, tx)}</StatusChip>)}</span>
                        </>
                      ),
                    },
                    {
                      id: 'operador', titulo: tx('atn.col.operador'),
                      celda: (i) => (
                        <>
                          <span className="rv-liq-apagado">{i.operadorNombre ?? '—'}</span>
                          {i.numeroEmpleado && <span className="rv-liq-nota">{tx('atn.num', { numero: i.numeroEmpleado })}</span>}
                        </>
                      ),
                    },
                    { id: 'llego', titulo: tx('atn.col.llego'), celda: (i) => <span className="rv-liq-apagado">{fechaHoraMx(i.fecha)}</span> },
                    {
                      id: 'motivo', titulo: tx('atn.col.motivo'),
                      celda: (i) => <ul className="rv-liq-excepciones">{i.motivos.map((m, k) => <li key={k}>{textoMotivo(m, i.moneda, tx, i.neto)}</li>)}</ul>,
                    },
                    { id: 'neto', titulo: tx('atn.col.neto'), alinear: 'der', celda: (i) => <span className="rv-ag-num">{i.neto === null ? '—' : dinero(i.neto, i.moneda)}</span> },
                    {
                      id: 'estado', titulo: tx('atn.col.estado'),
                      celda: (i) => (
                        <>
                          <StatusChip tono={TONO_ESTADO[i.estado]}>{rotuloEstado(i.estado, tx)}</StatusChip>
                          {i.ultima?.nota && <span className="rv-liq-nota">{i.ultima.nota}</span>}
                        </>
                      ),
                    },
                    {
                      id: 'detalle', titulo: tx('atn.col.detalle'),
                      celda: (i) => (
                        <Link href={`${RUTA_ATENCION}${query(contexto, [...params, ['p', String(lectura.pagina)], ['det', i.clave]])}#detalle-atencion`} className="rv-liq-enlace">
                          {tx('atn.ver')}
                        </Link>
                      ),
                    },
                  ]}
                />
                <div className="rv-liq-pagina">
                  <p className="rv-liq-sub">{tx('atn.pagina', { pagina: lectura.pagina, paginas: lectura.paginas, total: numero(lectura.filtradas) })}</p>
                  {lectura.paginas > 1 && (
                    <NavPaginas>
                      {lectura.pagina > 1 && <EnlacePagina href={`${RUTA_ATENCION}${query(contexto, [...params, ['p', String(lectura.pagina - 1)]])}#bandeja`} direccion="anterior" />}
                      {lectura.pagina < lectura.paginas && <EnlacePagina href={`${RUTA_ATENCION}${query(contexto, [...params, ['p', String(lectura.pagina + 1)]])}#bandeja`} direccion="siguiente" />}
                    </NavPaginas>
                  )}
                </div>
              </>
            )}
          </Tarjeta>
        </div>
      </div>
    </EsqueletoTablaMaestra>
  );
}

// ── El detalle ─────────────────────────────────────────────────────────────

export interface PropsDetalleAtencion {
  lectura: LecturaDetalleAtencion;
  /** La acción de servidor que decide (la define la página, que re-valida la sesión). */
  decidir: (fd: FormData) => Promise<void>;
  /** ¿El rol de la sesión puede decidir? Sin permiso no se pinta ni un botón. */
  puedeDecidir: boolean;
  /** Enlace a la ficha del operador (solo si el rol abre /dashboard/operadores). */
  hrefOperador: ((operadorId: string) => string) | null;
  hrefCerrar: string;
  /** Enlace al detalle de otra liquidación de la bandeja (la versión ya guardada de una corrección). */
  hrefLiquidacion: (id: string) => string;
  tr?: TrAgentes;
}

function Historial({ decisiones, tx }: { decisiones: DecisionVista[]; tx: TAgentes }) {
  return (
    <div>
      <h4 className="rv-liq-rotulo">{tx('atn.det.historial')}</h4>
      {decisiones.length === 0 ? <p className="rv-liq-sub">{tx('atn.det.sin_decisiones')}</p> : (
        <ul className="rv-liq-excepciones">
          {decisiones.map((d, k) => (
            <li key={`${d.en}-${k}`}>
              <strong>{tx(`atn.acc.hecho.${d.accion}` as 'atn.acc.hecho.liberar')}</strong>
              <span className="rv-liq-apagado">{' · '}{d.actorNombre ?? tx('atn.det.alguien')}{' · '}{d.en ? fechaHoraMx(d.en) : '—'}</span>
              {d.nota && <span className="rv-liq-nota">{d.nota}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Renglones({ titulo, renglones, moneda, tx }: { titulo: string; renglones: Array<{ descripcion: string; monto: number }>; moneda: 'MXN' | 'USD'; tx: TAgentes }) {
  return (
    <div className="rv-liq-renglones">
      <h4 className="rv-liq-rotulo">{titulo}</h4>
      {renglones.length === 0 ? <p className="rv-liq-sub">{tx('atn.det.sin_renglones')}</p> : (
        <TablaBase<{ descripcion: string; monto: number; k: number }>
          etiqueta={titulo} filas={renglones.map((r, k) => ({ ...r, k }))} idFila={(r) => String(r.k)} densa altoMaximo={false}
          columnas={[
            { id: 'concepto', titulo: tx('atn.det.concepto'), principal: true, celda: (r) => r.descripcion },
            { id: 'monto', titulo: tx('atn.det.monto'), alinear: 'der', celda: (r) => <span className="rv-ag-num">{dinero(r.monto, moneda)}</span> },
          ]}
        />
      )}
    </div>
  );
}

/** El gesto único (con confirmación) para liberar las retenidas cuyo ÚNICO motivo es «tipo de operador sin regla». */
function BloqueSinRegla({ sinRegla, liberar, tx }: { sinRegla: LiberablesSinRegla; liberar: (fd: FormData) => Promise<void>; tx: TAgentes }) {
  const total = sinRegla.ids.length;
  const tipos = Object.entries(sinRegla.porTipo).sort((a, b) => b[1] - a[1]).map(([tipo, n]) => tx('atn.bloque.tipo', { tipo, n })).join(', ');
  return (
    <div id="bloque-sin-regla">
      <Tarjeta titulo={tx('atn.bloque.titulo')}>
        <p className="rv-liq-sub">{tx('atn.bloque.texto', { total: numero(total), tipos })}</p>
        {Object.entries(sinRegla.porTipo).sort((a, b) => b[1] - a[1]).map(([tipo, n], i) => (
          <form key={tipo} action={liberar} className="rv-liq-acciones rv-liq-acciones--forma">
            <input type="hidden" name="tipo" value={tipo} />
            <p className="rv-liq-sub">{tx('atn.bloque.tipo', { tipo, n })}</p>
            <CampoTextarea id={`atn-nota-bloque-${i}`} name="nota" etiqueta={tx('atn.bloque.nota')} maxLength={500} rows={2} />
            <BotonConfirmar
              etiqueta={tx('atn.bloque.boton')} titulo={tx('atn.bloque.boton')}
              descripcion={tx('atn.bloque.desc', { tope: TOPE_LIBERAR_EN_BLOQUE, total: numero(n) })}
              etiquetaConfirmar={tx('atn.bloque.si')} tono="normal" className="rv-btn rv-btn--primary"
            />
          </form>
        ))}
      </Tarjeta>
    </div>
  );
}

/** Las tres decisiones. Pendiente y descartar exigen nota (el navegador y el servidor). */
function Decisiones({ objetivo, bitacora, decidir, liberar, tx }: {
  objetivo: string; bitacora: string; decidir: (fd: FormData) => Promise<void>;
  /** `retenida` = liberar y enviar; `revisar` = marcar revisada (extraordinaria no retenida); `no` = no se ofrece; `bloqueada` = se explica. */
  liberar: 'retenida' | 'revisar' | 'no' | 'bloqueada'; tx: TAgentes;
}) {
  return (
    <div>
      <h4 className="rv-liq-rotulo">{tx('atn.acc.titulo')}</h4>
      {liberar === 'retenida' || liberar === 'revisar' ? (
        <form action={decidir} className="rv-liq-acciones rv-liq-acciones--forma">
          <input type="hidden" name="obj" value={objetivo} />
          <input type="hidden" name="accion" value="liberar" />
          <CampoTextarea id={`atn-nota-lib-${objetivo}`} name="nota" etiqueta={tx('atn.acc.nota_opcional')} maxLength={500} rows={2} />
          <BotonConfirmar
            etiqueta={liberar === 'retenida' ? tx('atn.acc.liberar') : tx('atn.acc.revisada')}
            titulo={liberar === 'retenida' ? tx('atn.acc.liberar') : tx('atn.acc.revisada')}
            descripcion={liberar === 'retenida' ? tx('atn.acc.liberar_desc', { bitacora }) : tx('atn.acc.revisada_desc', { bitacora })}
            etiquetaConfirmar={liberar === 'retenida' ? tx('atn.acc.liberar_si') : tx('atn.acc.revisada_si')} tono="normal"
            className="rv-btn rv-btn--primary"
          />
        </form>
      ) : liberar === 'bloqueada' ? <p className="rv-liq-nota">{tx('atn.acc.no_liberable')}</p> : null}
      <form action={decidir} className="rv-liq-acciones rv-liq-acciones--forma">
        <input type="hidden" name="obj" value={objetivo} />
        <input type="hidden" name="accion" value="pendiente" />
        <CampoTextarea id={`atn-nota-pen-${objetivo}`} name="nota" etiqueta={tx('atn.acc.nota')} obligatorio minLength={3} maxLength={500} rows={2} />
        <Boton type="submit" variante="secondary">{tx('atn.acc.pendiente')}</Boton>
      </form>
      <form action={decidir} className="rv-liq-acciones rv-liq-acciones--forma">
        <input type="hidden" name="obj" value={objetivo} />
        <input type="hidden" name="accion" value="descartar" />
        <CampoTextarea id={`atn-nota-des-${objetivo}`} name="nota" etiqueta={tx('atn.acc.motivo')} obligatorio minLength={3} maxLength={500} rows={2} />
        <BotonConfirmar
          etiqueta={tx('atn.acc.descartar')} titulo={tx('atn.acc.descartar')} descripcion={tx('atn.acc.descartar_desc', { bitacora })}
          etiquetaConfirmar={tx('atn.acc.descartar_si')} tono="peligro" className="rv-btn rv-btn--secondary"
        />
      </form>
    </div>
  );
}

function DetalleLiquidacion({ d, p, tx }: { d: DetalleAtencionLiquidacion; p: PropsDetalleAtencion; tx: TAgentes }) {
  const extraordinaria = d.extraordinaria.length > 0 || d.marcada;
  const motivos = [...d.motivos, ...d.extraordinaria];
  const final = esEstadoFinal(d.estado);
  return (
    <div className="rv-liq-detalle">
      <p className="rv-liq-detalle__bitacora">{tx('atn.det.bitacora', { bitacora: d.bitacora })}</p>
      <span className="rv-liq-linea">
        {d.retenidaMotivo !== null && <StatusChip tono="warn">{rotuloTipo('retenida', tx)}</StatusChip>}
        {extraordinaria && <StatusChip tono="muted">{rotuloTipo('extraordinaria', tx)}</StatusChip>}
        <StatusChip tono={TONO_ESTADO[d.estado]}>{rotuloEstado(d.estado, tx)}</StatusChip>
      </span>
      <dl className="rv-liq-cabecera">
        <div>
          <dt className="rv-liq-rotulo">{tx('atn.det.operador')}</dt>
          <dd>{d.operadorNombre ?? '—'}</dd>
          {d.operadorId && p.hrefOperador && <dd><Link href={p.hrefOperador(d.operadorId)} className="rv-liq-enlace">{tx('atn.det.ver_ficha')}</Link></dd>}
        </div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.periodo')}</dt><dd>{`${fechaCorta(d.periodoDesde)} – ${fechaCorta(d.periodoHasta)}`}</dd></div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.unidad')}</dt><dd>{d.unidad ?? '—'}</dd></div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.terminal')}</dt><dd>{d.terminal ?? '—'}</dd></div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.tipo_op')}</dt><dd>{d.tipoOperador ?? '—'}</dd></div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.llego')}</dt><dd>{fechaHoraMx(d.creadoEn)}</dd></div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.neto')}</dt><dd className="rv-ag-num rv-liq-neto">{dinero(d.neto, d.moneda)}</dd></div>
      </dl>

      <div className="rv-liq-retenido">
        <p className="rv-liq-retenido__titulo">{tx('atn.det.motivos')}</p>
        <ul className="rv-liq-excepciones">{motivos.map((m, k) => <li key={k}>{textoMotivo(m, d.moneda, tx, d.neto)}</li>)}</ul>
        {d.retenidaMotivo && <p className="rv-liq-nota">{tx('atn.det.texto_original', { texto: d.retenidaMotivo })}</p>}
        <p className="rv-liq-sub">{d.retenidaMotivo !== null ? tx('atn.det.explica.retenida') : tx('atn.det.explica.extraordinaria')}</p>
        {d.avisadaEn && <p className="rv-liq-nota">{tx('atn.det.avisada', { fecha: fechaHoraMx(d.avisadaEn) })}</p>}
      </div>

      <div className="rv-liq-renglones__fila">
        <Renglones titulo={tx('atn.det.percepciones')} renglones={d.percepciones} moneda={d.moneda} tx={tx} />
        <Renglones titulo={tx('atn.det.deducciones')} renglones={d.deducciones} moneda={d.moneda} tx={tx} />
      </div>

      <div>
        <h4 className="rv-liq-rotulo">{tx('atn.det.viajes')}</h4>
        {d.viajes.length === 0 ? <p className="rv-liq-sub">{tx('atn.det.sin_viajes')}</p> : <p className="rv-liq-sub">{d.viajes.join(', ')}</p>}
      </div>

      <div>
        <h4 className="rv-liq-rotulo">{tx('atn.det.archivo')}</h4>
        {d.descargaUrl
          ? <div className="rv-liq-acciones"><a href={d.descargaUrl} download={d.descargaNombre} className="rv-btn rv-btn--secondary">{tx('atn.det.descargar')}</a><span className="rv-liq-nota">{d.descargaNombre}</span></div>
          : <p className="rv-liq-sub">{tx('atn.det.sin_descarga')}</p>}
      </div>

      {d.excepciones.length > 0 && (
        <div>
          <h4 className="rv-liq-rotulo">{tx('atn.det.excepciones')}</h4>
          <ul className="rv-liq-excepciones">
            {d.excepciones.map((x) => <li key={x.id}>{tx(`atn.exc.${x.tipo}` as 'atn.exc.sin_poliza')}<span className="rv-liq-apagado">{' · '}{fechaHoraMx(x.primeraVez)}</span></li>)}
          </ul>
        </div>
      )}

      <Historial decisiones={d.decisiones} tx={tx} />

      {final ? <p className="rv-liq-nota">{tx('atn.acc.final')}</p> : p.puedeDecidir ? (
        <Decisiones
          objetivo={`liq:${d.liquidacionId}`} bitacora={d.bitacora} decidir={p.decidir} tx={tx}
          liberar={d.retenidaMotivo !== null ? (d.liberable ? 'retenida' : 'bloqueada') : extraordinaria ? 'revisar' : 'no'}
        />
      ) : <p className="rv-liq-nota">{tx('atn.acc.solo_ver')}</p>}
    </div>
  );
}

function DetalleExcepcion({ d, p, tx }: { d: DetalleAtencionExcepcion; p: PropsDetalleAtencion; tx: TAgentes }) {
  const final = esEstadoFinal(d.estado) || d.resueltaEn !== null;
  return (
    <div className="rv-liq-detalle">
      <p className="rv-liq-detalle__bitacora">{tx('atn.det.bitacora', { bitacora: d.bitacora })}</p>
      <span className="rv-liq-linea">
        <StatusChip tono="bad">{rotuloTipo('excepcion', tx)}</StatusChip>
        <StatusChip tono={TONO_ESTADO[d.estado]}>{rotuloEstado(d.estado, tx)}</StatusChip>
      </span>
      <dl className="rv-liq-cabecera">
        <div>
          <dt className="rv-liq-rotulo">{tx('atn.det.numero')}</dt>
          <dd>{d.numeroEmpleado ?? '—'}</dd>
          {d.operadorId && p.hrefOperador && <dd><Link href={p.hrefOperador(d.operadorId)} className="rv-liq-enlace">{tx('atn.det.ver_ficha')}</Link></dd>}
        </div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.primera')}</dt><dd>{fechaHoraMx(d.primeraVez)}</dd></div>
        <div><dt className="rv-liq-rotulo">{tx('atn.det.ultima')}</dt><dd>{fechaHoraMx(d.ultimaVez)}</dd></div>
        {d.resueltaEn && <div><dt className="rv-liq-rotulo">{tx('atn.det.estado')}</dt><dd>{tx('atn.det.resuelta', { fecha: fechaHoraMx(d.resueltaEn) })}</dd></div>}
      </dl>
      <div className="rv-liq-retenido">
        <p className="rv-liq-retenido__titulo">{tx('atn.det.motivos')}</p>
        <p>{textoMotivo(d.motivo, 'MXN', tx)}</p>
        <p className="rv-liq-sub">{tx('atn.det.explica.excepcion')}</p>
        {d.liquidacionExistenteId && <Link href={p.hrefLiquidacion(d.liquidacionExistenteId)} className="rv-liq-enlace">{tx('atn.det.ver_existente')}</Link>}
      </div>
      {d.datos.length > 0 && (
        <div>
          <h4 className="rv-liq-rotulo">{tx('atn.det.datos')}</h4>
          <dl className="rv-liq-cabecera">
            {d.datos.map(([k, v]) => <div key={k}><dt className="rv-liq-rotulo">{etiquetaDato(k, tx)}</dt><dd>{v}</dd></div>)}
          </dl>
        </div>
      )}
      <Historial decisiones={d.decisiones} tx={tx} />
      {final ? <p className="rv-liq-nota">{tx('atn.acc.final')}</p> : p.puedeDecidir ? (
        <>
          <p className="rv-liq-nota">{tx('atn.acc.exc_no_libera')}</p>
          <Decisiones objetivo={`exc:${d.excepcionId}`} bitacora={d.bitacora} decidir={p.decidir} tx={tx} liberar="no" />
        </>
      ) : <p className="rv-liq-nota">{tx('atn.acc.solo_ver')}</p>}
    </div>
  );
}

export function PanelDetalleAtencion(p: PropsDetalleAtencion) {
  const { t: tx } = p.tr ?? TR_ES;
  const marco = (cuerpo: React.ReactNode) => (
    <div id="detalle-atencion">
      <Tarjeta titulo={tx('atn.det.titulo')} info="atencion.detalle" acciones={<Link href={p.hrefCerrar} className="rv-liq-enlace">{tx('atn.det.cerrar')}</Link>}>
        {cuerpo}
      </Tarjeta>
    </div>
  );
  if (p.lectura.estado === 'error') return marco(<EstadoError compacto>{tx('atn.det.error')}</EstadoError>);
  if (p.lectura.estado === 'no_encontrado') return marco(<p className="rv-liq-sub">{tx('atn.det.no_encontrado')}</p>);
  const d = p.lectura.detalle;
  return marco(d.tipo === 'liquidacion' ? <DetalleLiquidacion d={d} p={p} tx={tx} /> : <DetalleExcepcion d={d} p={p} tx={tx} />);
}
