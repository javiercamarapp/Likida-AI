import Link from 'next/link';
import '../proto.css';
import { fechaCorta, fechaHoraMx, numero } from '@/lib/formato';
import { importe } from '@/lib/likida/liquidacion_externa/presentacion';
import {
  ESTADOS_DECISION, TIPOS_ATENCION, TIPOS_MOTIVO, TOPE_LIBERAR_EN_BLOQUE, esEstadoFinal,
  type EstadoDecision, type FiltroAtencion, type ItemAtencion, type LiberablesSinRegla, type MotivoAtencion, type TipoAtencion, type TipoMotivo,
} from '@/lib/likida/liquidacion_externa/atencion';
import type {
  DecisionVista, DetalleAtencionExcepcion, DetalleAtencionLiquidacion, LecturaBandeja, LecturaDetalleAtencion,
} from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { BotonEnlace, Chips, FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Cifra } from '@/app/ui-proto/cifra';
import { Icono } from '@/app/ui-proto/iconos';
import { Aviso, Boton } from '../../piezas/basicas';
import { BotonConfirmar, CampoTextarea } from '../../piezas/cliente';
import { CajonBoton, CajonUrl } from '../cajon-url';
import { Franja, type ParteFranja } from '@/app/ui-proto/visual/graficas-visual';
import { trVisual } from '../tr-visual';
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

/** Los tipos llegan sin acento desde la fuente; en pantalla se leen bien escritos. */
const tipoLegible = (t: string, tx: TAgentes) => (t === 'foraneo' ? tx('atn.tipo.foraneo') : t === 'rabon' ? tx('atn.tipo.rabon') : t);

const TONO_ESTADO: Record<EstadoDecision, TonoInsignia> = { sin_revisar: 'critico', pendiente: 'alerta', liberada: 'ok', descartada: 'gris' };
const TONO_TIPO: Record<TipoAtencion, TonoInsignia> = { retenida: 'alerta', excepcion: 'critico', extraordinaria: 'gris' };

export function rotuloEstado(e: EstadoDecision, tx: TAgentes = TR_ES.t): string {
  return tx(`atn.est.${e}` as 'atn.est.sin_revisar');
}

export function rotuloTipo(t: TipoAtencion, tx: TAgentes = TR_ES.t): string {
  return tx(`atn.tipo.${t}` as 'atn.tipo.retenida');
}

/** Un motivo en palabras, COMPLETO (con su dato: el neto, los conceptos, el número de empleado…). */
export function textoMotivo(m: MotivoAtencion, moneda: 'MXN' | 'USD', tx: TAgentes = TR_ES.t, neto: number | null = null): string {
  switch (m.tipo) {
    case 'neto_negativo': return m.neto !== null ? tx('atn.mot.neto_negativo', { neto: importe(m.neto, moneda) }) : tx('atn.mot.neto_negativo_sin');
    case 'concepto_prohibido': return m.conceptos.length > 0 ? tx('atn.mot.concepto_prohibido', { conceptos: m.conceptos.join(', ') }) : tx('atn.mot.concepto_prohibido_sin');
    case 'tipo_sin_regla': return m.tipoOperador ? tx('atn.mot.tipo_sin_regla', { tipo: tipoLegible(m.tipoOperador, tx) }) : tx('atn.mot.tipo_sin_regla_sin');
    case 'poliza_provisional': return tx('atn.mot.poliza_provisional');
    case 'sin_poliza': return tx('atn.mot.sin_poliza');
    case 'neto_alto':
      return m.promedio > 0 && neto !== null
        ? tx('atn.mot.neto_alto', { neto: importe(neto, moneda), factor: m.factor, promedio: importe(m.promedio, moneda), previas: m.previas })
        : tx('atn.mot.neto_alto_sin', { factor: m.factor, previas: m.previas });
    case 'concepto_nuevo': return tx('atn.mot.concepto_nuevo', { conceptos: m.conceptos.join(', ') });
    case 'operador_no_encontrado': {
      const base = m.motivo === 'baja' ? 'op_baja' : m.motivo === 'ambiguo' || m.motivo === 'nombre_ambiguo' ? 'op_ambiguo' : 'op_no_existe';
      return m.numeroEmpleado
        ? tx(`atn.mot.${base}` as 'atn.mot.op_baja', { numero: m.numeroEmpleado })
        : tx(`atn.mot.${base}_sin` as 'atn.mot.op_baja_sin');
    }
    case 'correccion_pendiente': return m.sinOriginal ? tx('atn.mot.correccion_sin_original') : m.cambioElNeto ? tx('atn.mot.correccion_neto') : tx('atn.mot.correccion_pendiente');
    case 'cambio_correo': return m.correo ? tx('atn.mot.cambio_correo', { numero: m.numeroEmpleado ?? '—', correo: m.correo }) : tx('atn.mot.cambio_correo_sin', { numero: m.numeroEmpleado ?? '—' });
    case 'correo_reemplazado': return tx('atn.mot.correo_reemplazado', { numero: m.numeroEmpleado ?? '—', correo: m.correo ?? '—' });
    case 'unidades_mezcladas': return m.unidades.length > 0 ? tx('atn.mot.unidades_mezcladas', { unidades: m.unidades.join(', ') }) : tx('atn.mot.unidades_mezcladas_sin');
    case 'mapeo_invalido': return m.detalle ? tx('atn.mot.mapeo_invalido', { detalle: m.detalle }) : tx('atn.mot.mapeo_invalido_sin');
    default: return tx('atn.mot.otro', { texto: m.texto });
  }
}

const rotuloMotivoFiltro = (m: TipoMotivo, tx: TAgentes) => tx(`atn.motf.${m}` as 'atn.motf.otro');

const DATOS_CONOCIDOS = ['bitacora', 'motivo', 'numeroEmpleado', 'desde', 'hasta', 'unidades', 'cambioElNeto', 'cancelada', 'campo', 'error'] as const;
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
  'ok_liberar', 'ok_correo', 'r_correo_no_disponible', 'ok_pendiente', 'ok_descartar', 'r_sin_permiso', 'r_nota_obligatoria', 'r_no_encontrada', 'r_ya_decidida', 'r_no_aplica',
  'r_no_disponible', 'r_conflicto', 'r_error', 'r_entrada', 'r_sin_destinatarios', 'r_omitido_por_corte', 'r_reemplazado', 'r_no_liberable',
  'r_no_retenida', 'r_descartada', 'r_cancelada', 'ok_bloque', 'ok_bloque_resto', 'r_bloque_parcial', 'r_nada_que_liberar',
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
  tr?: TrAgentes;
  /** La acción de servidor de «liberar todas las retenidas por tipo sin regla»; sin ella (rol que no decide) no se pinta el bloque. */
  liberarEnBloque?: (fd: FormData) => Promise<void>;
  /** La acción que decide UNA; sin ella (rol que no decide) la tarjeta solo ofrece el detalle. */
  decidir?: (fd: FormData) => Promise<void>;
}

/** Los motivos por chip y el resto del filtro en un formulario (GET: el filtro vive en la URL). */
function Filtros({ filtro, contexto, tx }: { filtro: FiltroAtencion; contexto: Array<[string, string]>; tx: TAgentes }) {
  const ruta = (cambio: Partial<FiltroAtencion>) => `${RUTA_ATENCION}${query(contexto, paramsDeFiltro({ ...filtro, ...cambio }))}#bandeja`;
  return (
    <div className="toolbar mt">
      <Chips etiqueta={tx('atn.f.tipo')} items={[
        { href: ruta({ tipo: null }), nombre: tx('atn.f.todos'), activo: filtro.tipo === null },
        ...TIPOS_ATENCION.map((t) => ({ href: ruta({ tipo: t }), nombre: rotuloTipo(t, tx), activo: filtro.tipo === t })),
      ]} />
      <span className="sp" />
      <form key={query([], paramsDeFiltro(filtro))} method="get" action={RUTA_ATENCION} className="liqp-fechas" aria-label={tx('atn.f.etiqueta')}>
        {[...contexto, ...(filtro.tipo ? [['tipo', filtro.tipo] as [string, string]] : [])].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <select className="sel" name="motivo" aria-label={tx('atn.f.motivo')} defaultValue={filtro.motivo ?? ''}>
          <option value="">{tx('liqp.atn.todo_motivo')}</option>
          {TIPOS_MOTIVO.map((m) => <option key={m} value={m}>{rotuloMotivoFiltro(m, tx)}</option>)}
        </select>
        <select className="sel" name="estado" aria-label={tx('atn.f.estado')} defaultValue={filtro.estado ?? 'todas'}>
          <option value="abiertas">{tx('atn.est.abiertas')}</option>
          {ESTADOS_DECISION.map((e) => <option key={e} value={e}>{rotuloEstado(e, tx)}</option>)}
          <option value="todas">{tx('atn.est.todas')}</option>
        </select>
        <input className="inp" name="operador" aria-label={tx('atn.f.operador')} placeholder={tx('atn.f.operador')} defaultValue={filtro.operador ?? ''} maxLength={80} autoComplete="off" />
        <input className="inp" type="date" name="desde" aria-label={tx('atn.f.desde')} defaultValue={filtro.desde ?? ''} />
        <input className="inp" type="date" name="hasta" aria-label={tx('atn.f.hasta')} defaultValue={filtro.hasta ?? ''} />
        <Boton type="submit">{tx('atn.f.aplicar')}</Boton>
        <BotonEnlace href={`${RUTA_ATENCION}${query(contexto)}`} variante="g">{tx('atn.f.limpiar')}</BotonEnlace>
      </form>
    </div>
  );
}

/** Una bitácora que espera a una persona: quién, por qué, cuánto y las salidas. */
function TarjetaItem({ i, hrefDetalle, decidir, tx }: { i: ItemAtencion; hrefDetalle: string; decidir?: (fd: FormData) => Promise<void>; tx: TAgentes }) {
  const abierta = !esEstadoFinal(i.estado);
  return (
    <article className="card">
      <div className="card-b liqp-atn">
        <div>
          <div className="row">
            <b className="liqp-nombre">{i.operadorNombre ?? i.bitacora}</b>
            {i.tipos.map((t) => <Insignia key={t} tono={TONO_TIPO[t]}>{rotuloTipo(t, tx)}</Insignia>)}
            <Insignia tono={TONO_ESTADO[i.estado]}>{rotuloEstado(i.estado, tx)}</Insignia>
          </div>
          <p className="muted sm">
            {tx('atn.det.bitacora', { bitacora: i.bitacora })}{i.numeroEmpleado ? ` · ${tx('atn.num', { numero: i.numeroEmpleado })}` : ''}{' · '}{tx('atn.col.llego')} {fechaHoraMx(i.fecha)}
          </p>
          <ul className="liqp-porque">{i.motivos.map((m, k) => <li key={k}>{textoMotivo(m, i.moneda, tx, i.neto)}</li>)}</ul>
          {i.ultima?.nota ? <p className="muted sm">{i.ultima.nota}</p> : null}
        </div>
        <div className="liqp-atn-fin">
          <span className={i.neto !== null && i.neto < 0 ? 'liqp-atn-neto liqp-neg' : 'liqp-atn-neto'}>{i.neto === null ? '—' : importe(i.neto, i.moneda)}</span>
          <div className="row">
            <BotonEnlace href={hrefDetalle} tam="sm" variante="g">{tx('liqp.atn.ver')}</BotonEnlace>
            {decidir && abierta ? (
              <>
                <CajonBoton titulo={tx('atn.acc.descartar')} disparador={tx('atn.acc.descartar')} tam="sm" ancho={460}>
                  <FormaDescartar objetivo={i.clave} bitacora={i.bitacora} decidir={decidir} tx={tx} />
                </CajonBoton>
                {i.estado === 'pendiente' ? null : (
                  <CajonBoton titulo={tx('atn.acc.pendiente')} disparador={tx('atn.acc.pendiente')} tam="sm" ancho={460}>
                    <FormaPendiente objetivo={i.clave} bitacora={i.bitacora} decidir={decidir} tx={tx} />
                  </CajonBoton>
                )}
                {i.tipos.includes('retenida') && !i.motivos.some((m) => m.tipo === 'concepto_prohibido') ? <FormaLiberar objetivo={i.clave} bitacora={i.bitacora} decidir={decidir} retenida tx={tx} /> : null}
              </>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  );
}

const MIN_PARA_REPARTO = 4;

/** De qué están hechas las de esta página: cada una cuenta una vez, por su primer motivo. Con pocas, o con un motivo ya filtrado, no dice nada nuevo. */
function PorMotivo({ items, filtro, contexto, tr }: { items: readonly ItemAtencion[]; filtro: FiltroAtencion; contexto: Array<[string, string]>; tr: TrAgentes }) {
  if (filtro.motivo || items.length < MIN_PARA_REPARTO) return null;
  const v = trVisual(tr.idioma);
  const cuenta = new Map<TipoMotivo, number>();
  for (const i of items) { const m = i.motivos[0]?.tipo ?? 'otro'; cuenta.set(m, (cuenta.get(m) ?? 0) + 1); }
  if (cuenta.size < 2) return null;
  const orden = [...cuenta].sort((a, b) => b[1] - a[1]);
  const visibles = orden.length > 3 ? orden.slice(0, 2) : orden;
  const resto = orden.slice(visibles.length).reduce((a, [, n]) => a + n, 0);
  const tonos = ['tinta', 'medio', 'claro'] as const;
  const partes: ParteFranja[] = visibles.map(([m, n], k) => ({
    etiqueta: rotuloMotivoFiltro(m, tr.t), valor: n, tono: tonos[k], href: `${RUTA_ATENCION}${query(contexto, paramsDeFiltro({ ...filtro, motivo: m }))}#bandeja`,
  }));
  if (resto > 0) partes.push({ etiqueta: v('liq.atn.demas'), valor: resto, tono: 'claro' });
  return (
    <Tarjeta titulo={v('liq.atn.titulo')}>
      <Franja partes={partes} total={items.length} aria={v('liq.atn.titulo')} formato={(x) => numero(x, tr.idioma)} />
      <p className="muted sm liqp-pie">{v('liq.atn.pie', { n: numero(items.length, tr.idioma) })}</p>
    </Tarjeta>
  );
}

export function VistaAtencion({ lectura, filtro, contexto, detalle, mensaje, tr = TR_ES, liberarEnBloque, decidir }: PropsVistaAtencion) {
  const { t: tx } = tr;
  const params = paramsDeFiltro(filtro);
  const enPagina = (p: number, extra: Array<[string, string]> = []) => `${RUTA_ATENCION}${query(contexto, [...params, ['p', String(p)], ...extra])}`;
  const r = lectura.ok ? lectura.resumen ?? null : null;
  return (
    <>
      {mensaje ? <div className="liqp-avisos"><Aviso tono={mensaje.tono === 'ok' ? 'ok' : 'error'}>{mensaje.texto}</Aviso></div> : null}
      <FilaKpi columnas={3}>
        <Kpi tono="dark" icono="alert" etiqueta={tx('atn.est.sin_revisar')} valor={<Cifra valor={r?.sinRevisar ?? null} info="atencion.abiertas" />} sub={tx('liqp.atn.k_sin_revisar')} />
        <Kpi icono="clock" etiqueta={tx('liqp.atn.k_pendientes')} valor={<Cifra valor={r?.pendientes ?? null} info="atencion.abiertas" />} sub={tx('liqp.atn.k_pendientes_sub')} />
        <Kpi icono="book" etiqueta={tx('liqp.atn.k_historicas')} valor={<Cifra valor={r?.historicas ?? null} info="atencion.abiertas" />} sub={tx('liqp.atn.k_historicas_sub')} />
      </FilaKpi>
      <Filtros filtro={filtro} contexto={contexto} tx={tx} />
      {detalle}
      <div className="stack">
        {liberarEnBloque && lectura.ok && lectura.sinRegla && lectura.sinRegla.ids.length > 0 && (
          <BloqueSinRegla sinRegla={lectura.sinRegla} liberar={liberarEnBloque} tx={tx} />
        )}
        <div id="bandeja" className="stack liqp-sec">
          {!lectura.ok ? (
            <Tarjeta><Aviso tono="error" acciones={<BotonEnlace href={`${RUTA_ATENCION}${query(contexto, params)}`} tam="sm">{tx('atn.reintentar')}</BotonEnlace>}>{tx('atn.error')}</Aviso></Tarjeta>
          ) : lectura.items.length === 0 ? (
            <Tarjeta><Vacio icono="checkc" titulo={tx('atn.vacio.titulo')} sub={tx('atn.vacio.texto')} /></Tarjeta>
          ) : (
            <>
              <PorMotivo items={lectura.items} filtro={filtro} contexto={contexto} tr={tr} />
              {lectura.items.map((i) => <TarjetaItem key={i.clave} i={i} hrefDetalle={`${enPagina(lectura.pagina, [['det', i.clave]])}#detalle-atencion`} decidir={decidir} tx={tx} />)}
              <div className="row">
                <span className="muted sm">{tx('atn.pagina', { pagina: lectura.pagina, paginas: lectura.paginas, total: numero(lectura.filtradas) })}</span>
                <span className="sp" />
                {lectura.paginas > 1 ? (
                  <nav className="row" aria-label={tx('liqp.atn.paginas')}>
                    {lectura.pagina > 1 ? <BotonEnlace href={`${enPagina(lectura.pagina - 1)}#bandeja`} tam="sm">{tx('liqp.anteriores')}</BotonEnlace> : null}
                    {lectura.pagina < lectura.paginas ? <BotonEnlace href={`${enPagina(lectura.pagina + 1)}#bandeja`} tam="sm">{tx('liqp.siguientes')}</BotonEnlace> : null}
                  </nav>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ── El detalle ─────────────────────────────────────────────────────────────

export interface PropsDetalleAtencion {
  lectura: LecturaDetalleAtencion;
  /** La acción de servidor que decide (la define la página, que re-valida la sesión). */
  decidir: (fd: FormData) => Promise<void>;
  /** ¿El rol de la sesión puede decidir? Sin permiso no se pinta ni un botón. */
  puedeDecidir: boolean;
  /** ¿Puede aprobar un cambio de correo? Solo quien administra (el servidor lo vuelve a comprobar). */
  puedeAprobarCorreo?: boolean;
  /** Enlace a la ficha del operador (solo si el rol abre /dashboard/operadores). */
  hrefOperador: ((operadorId: string) => string) | null;
  hrefCerrar: string;
  /** Enlace al detalle de otra liquidación de la bandeja (la versión ya guardada de una corrección). */
  hrefLiquidacion: (id: string) => string;
  /** El detalle del desglose en Liquidaciones, donde se compara la versión nueva y se manda la corrección. */
  hrefCorregir?: (liquidacionId: string) => string;
  /** El PDF guardado; solo si el rol puede exportar dinero (la ruta lo vuelve a comprobar). */
  hrefPdf?: ((id: string) => string) | null;
  tr?: TrAgentes;
}

type Accion = (fd: FormData) => Promise<void>;
interface PropsForma { objetivo: string; bitacora: string; decidir: Accion; tx: TAgentes }

const Ocultos = ({ objetivo, accion }: { objetivo: string; accion: 'liberar' | 'pendiente' | 'descartar' }) => (
  <><input type="hidden" name="obj" value={objetivo} /><input type="hidden" name="accion" value={accion} /></>
);

/** Liberar y enviar (retenida) o marcar revisada (extraordinaria que sí salió). `conNota`: en el detalle se puede dejar una nota. */
function FormaLiberar({ objetivo, bitacora, decidir, retenida, conNota = false, tx }: PropsForma & { retenida: boolean; conNota?: boolean }) {
  return (
    <form action={decidir} className={conNota ? 'liqp-bloque' : undefined}>
      <Ocultos objetivo={objetivo} accion="liberar" />
      {conNota ? <CampoTextarea id={`atn-nota-lib-${objetivo}`} name="nota" etiqueta={tx('atn.acc.nota_opcional')} maxLength={500} rows={2} /> : null}
      <BotonConfirmar
        etiqueta={retenida ? tx('atn.acc.liberar') : tx('atn.acc.revisada')} titulo={retenida ? tx('atn.acc.liberar') : tx('atn.acc.revisada')}
        descripcion={retenida ? tx('atn.acc.liberar_desc', { bitacora }) : tx('atn.acc.revisada_desc', { bitacora })}
        etiquetaConfirmar={retenida ? tx('atn.acc.liberar_si') : tx('atn.acc.revisada_si')} tono="normal" className={conNota ? 'btn btn-p' : 'btn btn-p btn-sm'}
      />
    </form>
  );
}

/** Aprobar el correo que propuso el sistema de origen. */
function FormaAprobarCorreo({ objetivo, correo, decidir, tx }: { objetivo: string; correo: string; decidir: Accion; tx: TAgentes }) {
  return (
    <form action={decidir} className="liqp-bloque">
      <Ocultos objetivo={objetivo} accion="liberar" />
      <BotonConfirmar
        etiqueta={tx('atn.acc.aprobar_correo')} titulo={tx('atn.acc.aprobar_correo')} descripcion={tx('atn.acc.aprobar_correo_desc', { correo })}
        etiquetaConfirmar={tx('atn.acc.aprobar_correo_si')} tono="normal" className="btn btn-p"
      />
    </form>
  );
}

/** Pendiente exige nota (el navegador y el servidor). */
function FormaPendiente({ objetivo, decidir, tx }: PropsForma) {
  return (
    <form action={decidir} className="liqp-bloque">
      <Ocultos objetivo={objetivo} accion="pendiente" />
      <CampoTextarea id={`atn-nota-pen-${objetivo}`} name="nota" etiqueta={tx('atn.acc.nota')} obligatorio required minLength={3} maxLength={500} rows={2} />
      <Boton type="submit">{tx('atn.acc.pendiente')}</Boton>
    </form>
  );
}

/** Descartar exige motivo y confirmación. */
function FormaDescartar({ objetivo, bitacora, decidir, tx, descripcion }: PropsForma & { descripcion?: string }) {
  return (
    <form action={decidir} className="liqp-bloque">
      <Ocultos objetivo={objetivo} accion="descartar" />
      <CampoTextarea id={`atn-nota-des-${objetivo}`} name="nota" etiqueta={tx('atn.acc.motivo')} obligatorio required minLength={3} maxLength={500} rows={2} />
      <BotonConfirmar
        etiqueta={tx('atn.acc.descartar')} titulo={tx('atn.acc.descartar')} descripcion={descripcion ?? tx('atn.acc.descartar_desc', { bitacora })}
        etiquetaConfirmar={tx('atn.acc.descartar_si')} tono="peligro" className="btn btn-d"
      />
    </form>
  );
}

function Historial({ decisiones, tx }: { decisiones: DecisionVista[]; tx: TAgentes }) {
  return (
    <section>
      <h3 className="liqp-h">{tx('atn.det.historial')}</h3>
      {decisiones.length === 0 ? <p className="muted sm">{tx('atn.det.sin_decisiones')}</p> : (
        <ol className="tl">
          {decisiones.map((d, k) => (
            <li key={`${d.en}-${k}`} className="ok">
              <b>{tx(`atn.acc.hecho.${d.accion}` as 'atn.acc.hecho.liberar')}</b>
              <span className="muted sm">{d.actorNombre ?? tx('atn.det.alguien')}{' · '}{d.en ? fechaHoraMx(d.en) : '—'}{d.nota ? ` · ${d.nota}` : ''}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** El gesto único (con confirmación) para liberar las retenidas cuyo ÚNICO motivo es «tipo de operador sin regla». */
function BloqueSinRegla({ sinRegla, liberar, tx }: { sinRegla: LiberablesSinRegla; liberar: Accion; tx: TAgentes }) {
  const total = sinRegla.ids.length;
  const porTipo = Object.entries(sinRegla.porTipo).sort((a, b) => b[1] - a[1]);
  const tipos = porTipo.map(([tipo, n]) => tx('atn.bloque.tipo', { tipo: tipoLegible(tipo, tx), n })).join(', ');
  return (
    <Tarjeta id="bloque-sin-regla" titulo={tx('atn.bloque.titulo')}>
      <p>{tx('atn.bloque.texto', { total: numero(total), tipos })}</p>
      {porTipo.map(([tipo, n], i) => (
        <form key={tipo} action={liberar} className="liqp-bloque">
          <input type="hidden" name="tipo" value={tipo} />
          <b>{tx('atn.bloque.tipo', { tipo: tipoLegible(tipo, tx), n })}</b>
          <CampoTextarea id={`atn-nota-bloque-${i}`} name="nota" etiqueta={tx('atn.bloque.nota')} maxLength={500} rows={2} />
          <BotonConfirmar
            etiqueta={tx('atn.bloque.boton')} titulo={tx('atn.bloque.boton')}
            descripcion={n > TOPE_LIBERAR_EN_BLOQUE ? tx('atn.bloque.desc', { tope: TOPE_LIBERAR_EN_BLOQUE, total: numero(n) }) : tx('atn.bloque.desc_todas', { total: numero(n) })}
            etiquetaConfirmar={tx('atn.bloque.si')} tono="normal" className="btn btn-p"
          />
        </form>
      ))}
    </Tarjeta>
  );
}

/** Las tres decisiones, dentro del detalle. */
function Decisiones({ liberar, ...f }: PropsForma & {
  /** `retenida` = liberar y enviar; `revisar` = marcar revisada (extraordinaria no retenida); `no` = no se ofrece; `bloqueada` = se explica. */
  liberar: 'retenida' | 'revisar' | 'no' | 'bloqueada';
}) {
  return (
    <section>
      <h3 className="liqp-h">{f.tx('atn.acc.titulo')}</h3>
      {liberar === 'retenida' || liberar === 'revisar' ? <FormaLiberar {...f} retenida={liberar === 'retenida'} conNota /> : liberar === 'bloqueada' ? <p className="muted sm">{f.tx('atn.acc.no_liberable')}</p> : null}
      <FormaPendiente {...f} />
      <FormaDescartar {...f} />
    </section>
  );
}

const Dato = ({ rotulo, children }: { rotulo: string; children: React.ReactNode }) => <div><dt>{rotulo}</dt><dd>{children}</dd></div>;

function DetalleLiquidacion({ d, p, tx }: { d: DetalleAtencionLiquidacion; p: PropsDetalleAtencion; tx: TAgentes }) {
  const extraordinaria = d.extraordinaria.length > 0 || d.marcada;
  const motivos = [...d.motivos, ...d.extraordinaria];
  const renglon = (r: { descripcion: string; monto: number }, clave: string, tipo: string, signo: 1 | -1) => ({
    clave, celdas: [r.descripcion, <span key="t" className="muted">{tipo}</span>, importe(signo * r.monto, d.moneda)],
  });
  return (
    <>
      <div className="row liqp-det-h">
        <b className="liqp-nombre">{d.operadorNombre ?? '—'}</b>
        {d.retenidaMotivo !== null && <Insignia tono="alerta">{rotuloTipo('retenida', tx)}</Insignia>}
        {extraordinaria && <Insignia tono="gris">{rotuloTipo('extraordinaria', tx)}</Insignia>}
        <Insignia tono={TONO_ESTADO[d.estado]}>{rotuloEstado(d.estado, tx)}</Insignia>
        {d.tipoOperador === 'rabon' && <Insignia tono="gris">{tx('atn.insignia.rabon')}</Insignia>}
        <span className="muted sm">{tx('atn.det.llego')} {fechaHoraMx(d.creadoEn)}</span>
        {d.operadorId && p.hrefOperador ? <Link href={p.hrefOperador(d.operadorId)} className="ag-enlace sm">{tx('atn.det.ver_ficha')}</Link> : null}
      </div>
      <Tarjeta variante="soft">
        <b>{tx('liqp.det.por_que')}</b>
        <ul className="liqp-porque">{motivos.map((m, k) => <li key={k}>{textoMotivo(m, d.moneda, tx, d.neto)}</li>)}</ul>
        {d.retenidaMotivo && <p className="muted sm">{tx('atn.det.texto_original', { texto: d.retenidaMotivo })}</p>}
        <p className="sm">{d.retenidaMotivo !== null ? tx('atn.det.explica.retenida') : tx('atn.det.explica.extraordinaria')}</p>
        {d.avisadaEn && <p className="muted sm">{tx('atn.det.avisada', { fecha: fechaHoraMx(d.avisadaEn) })}</p>}
      </Tarjeta>
      <dl className="liqp-datos">
        <Dato rotulo={tx('atn.det.periodo')}>{`${fechaCorta(d.periodoDesde)} – ${fechaCorta(d.periodoHasta)}`}</Dato>
        <Dato rotulo={tx('atn.det.unidad')}>{d.unidad ?? '—'}</Dato>
        <Dato rotulo={tx('atn.det.terminal')}>{d.terminal ?? '—'}</Dato>
        <Dato rotulo={tx('atn.det.tipo_op')}>{d.tipoOperador ? tipoLegible(d.tipoOperador, tx) : '—'}</Dato>
        <Dato rotulo={tx('atn.det.viajes')}>{d.viajes.length === 0 ? tx('atn.det.sin_viajes') : d.viajes.join(', ')}</Dato>
      </dl>
      <section>
        <h3 className="liqp-h">{tx('liqp.det.desglose')}</h3>
        <Tabla etiqueta={tx('liqp.det.desglose')}
          columnas={[{ titulo: tx('atn.det.concepto') }, { titulo: tx('liqp.det.detalle') }, { titulo: tx('liqp.det.importe'), num: true }]}
          filas={[
            ...d.percepciones.map((r, k) => renglon(r, `p${k}`, tx('liqp.det.percepcion'), 1)),
            ...d.deducciones.map((r, k) => renglon(r, `d${k}`, tx('liqp.det.deduccion'), -1)),
            ...(d.percepciones.length + d.deducciones.length === 0 ? [{ clave: 'nada', celdas: [<span key="s" className="muted">{tx('atn.det.sin_renglones')}</span>, '', ''] }] : []),
            { clave: 'neto', celdas: [<b key="n">{tx('atn.det.neto')}</b>, '', <b key="m" className={d.neto < 0 ? 'liqp-neg' : undefined}>{importe(d.neto, d.moneda)}</b>] },
          ]} />
        <p className="muted sm">{d.descargaUrl ? tx('liqp.det.vigencia', { nombre: d.descargaNombre }) : d.sinArchivo ? tx('liqp.det.sin_archivo') : tx('atn.det.sin_descarga')}</p>
      </section>
      {d.excepciones.length > 0 && (
        <section>
          <h3 className="liqp-h">{tx('atn.det.excepciones')}</h3>
          <ul className="liqp-lista">
            {d.excepciones.map((x) => <li key={x.id}>{tx(`atn.exc.${x.tipo}` as 'atn.exc.sin_poliza')}<span className="muted">{' · '}{fechaHoraMx(x.primeraVez)}</span></li>)}
          </ul>
        </section>
      )}
      <Historial decisiones={d.decisiones} tx={tx} />
      {d.fueraDeTotales ? <p className="muted sm">{tx(d.fueraDeTotales === 'cancelada' ? 'liqc.msg.r_cancelada' : 'liqc.reemplazada_sub')}</p>
        : esEstadoFinal(d.estado) ? <p className="muted sm">{tx('atn.acc.final')}</p> : p.puedeDecidir ? (
        <Decisiones
          objetivo={`liq:${d.liquidacionId}`} bitacora={d.bitacora} decidir={p.decidir} tx={tx}
          liberar={d.retenidaMotivo !== null ? (d.liberable ? 'retenida' : 'bloqueada') : extraordinaria ? 'revisar' : 'no'}
        />
      ) : <p className="muted sm">{tx('atn.acc.solo_ver')}</p>}
    </>
  );
}

function DetalleExcepcion({ d, p, tx }: { d: DetalleAtencionExcepcion; p: PropsDetalleAtencion; tx: TAgentes }) {
  const final = esEstadoFinal(d.estado) || d.resueltaEn !== null;
  const reemplazado = d.motivo.tipo === 'correo_reemplazado';
  const cambioCorreo = d.motivo.tipo === 'cambio_correo' ? d.motivo : null;
  return (
    <>
      <div className="row liqp-det-h">
        <Insignia tono="critico">{rotuloTipo('excepcion', tx)}</Insignia>
        <Insignia tono={TONO_ESTADO[d.estado]}>{rotuloEstado(d.estado, tx)}</Insignia>
        {d.operadorId && p.hrefOperador ? <Link href={p.hrefOperador(d.operadorId)} className="ag-enlace sm">{tx('atn.det.ver_ficha')}</Link> : null}
      </div>
      <Tarjeta variante="soft">
        <b>{tx('liqp.det.por_que')}</b>
        <p>{textoMotivo(d.motivo, 'MXN', tx)}</p>
        <p className="sm">{tx(cambioCorreo ? 'atn.det.explica.cambio_correo' : reemplazado ? 'atn.det.explica.correo_reemplazado' : 'atn.det.explica.excepcion')}</p>
        {d.liquidacionExistenteId && <Link href={p.hrefLiquidacion(d.liquidacionExistenteId)} className="ag-enlace">{tx('atn.det.ver_existente')}</Link>}
        {d.liquidacionExistenteId && d.tipoExcepcion === 'correccion_pendiente' && !final && p.hrefCorregir
          ? <p><Link href={p.hrefCorregir(d.liquidacionExistenteId)} className="ag-enlace">{tx('liqc.comparar')}</Link></p> : null}
      </Tarjeta>
      <dl className="liqp-datos">
        <Dato rotulo={tx('atn.det.numero')}>{d.numeroEmpleado ?? '—'}</Dato>
        <Dato rotulo={tx('atn.det.primera')}>{fechaHoraMx(d.primeraVez)}</Dato>
        <Dato rotulo={tx('atn.det.ultima')}>{fechaHoraMx(d.ultimaVez)}</Dato>
        {d.resueltaEn ? <Dato rotulo={tx('atn.det.estado')}>{tx('atn.det.resuelta', { fecha: fechaHoraMx(d.resueltaEn) })}</Dato> : null}
      </dl>
      {d.datos.length > 0 && (
        <section>
          <h3 className="liqp-h">{tx('atn.det.datos')}</h3>
          <dl className="liqp-datos">{d.datos.map(([k, v]) => <Dato key={k} rotulo={etiquetaDato(k, tx)}>{v}</Dato>)}</dl>
        </section>
      )}
      <Historial decisiones={d.decisiones} tx={tx} />
      {final ? <p className="muted sm">{tx('atn.acc.final')}</p> : reemplazado && p.puedeDecidir ? (
        <form action={p.decidir} className="liqp-bloque">
          <Ocultos objetivo={`exc:${d.excepcionId}`} accion="liberar" />
          <Boton type="submit" variante="primary">{tx('atn.acc.visto')}</Boton>
        </form>
      ) : cambioCorreo && p.puedeDecidir ? (
        <section>
          <h3 className="liqp-h">{tx('atn.acc.titulo')}</h3>
          {p.puedeAprobarCorreo && cambioCorreo.correo
            ? <FormaAprobarCorreo objetivo={`exc:${d.excepcionId}`} correo={cambioCorreo.correo} decidir={p.decidir} tx={tx} /> : <p className="muted sm">{tx('atn.acc.correo_solo_admin')}</p>}
          <FormaPendiente objetivo={`exc:${d.excepcionId}`} bitacora={d.bitacora} decidir={p.decidir} tx={tx} />
          {p.puedeAprobarCorreo ? <FormaDescartar objetivo={`exc:${d.excepcionId}`} bitacora={d.bitacora} decidir={p.decidir} tx={tx} descripcion={tx('atn.acc.descartar_correo_desc')} /> : null}
        </section>
      ) : p.puedeDecidir ? (
        <>
          <p className="muted sm">{tx('atn.acc.exc_no_libera')}</p>
          <Decisiones objetivo={`exc:${d.excepcionId}`} bitacora={d.bitacora} decidir={p.decidir} tx={tx} liberar="no" />
        </>
      ) : <p className="muted sm">{tx('atn.acc.solo_ver')}</p>}
    </>
  );
}

export function PanelDetalleAtencion(p: PropsDetalleAtencion) {
  const { t: tx } = p.tr ?? TR_ES;
  const marco = (cuerpo: React.ReactNode, titulo = tx('atn.det.titulo'), pie?: React.ReactNode) => (
    <CajonUrl titulo={titulo} hrefCerrar={p.hrefCerrar} pie={pie}><div id="detalle-atencion" className="liqp-det">{cuerpo}</div></CajonUrl>
  );
  if (p.lectura.estado === 'error') return marco(<Aviso tono="error">{tx('atn.det.error')}</Aviso>);
  if (p.lectura.estado === 'no_encontrado') return marco(<p className="muted">{tx('atn.det.no_encontrado')}</p>);
  const d = p.lectura.detalle;
  const titulo = tx('atn.det.bitacora', { bitacora: d.bitacora });
  if (d.tipo !== 'liquidacion') return marco(<DetalleExcepcion d={d} p={p} tx={tx} />, titulo);
  return marco(<DetalleLiquidacion d={d} p={p} tx={tx} />, titulo, (
    <>
      {p.hrefPdf && d.pdf ? <a href={p.hrefPdf(d.liquidacionId)} className="btn btn-s"><Icono nombre="eye" />{tx('liqp.det.pdf')}</a> : null}
      {d.descargaUrl ? <a href={d.descargaUrl} download={d.descargaNombre} title={d.descargaNombre} className="btn btn-s"><Icono nombre="download" />{tx('liqp.det.excel')}</a> : null}
    </>
  ));
}
