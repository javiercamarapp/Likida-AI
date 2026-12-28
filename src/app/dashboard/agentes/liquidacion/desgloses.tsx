import './proto.css';
import { fechaCorta, fechaHoraMx, hoyMx, inicioDiaMx, numero } from '@/lib/formato';
import { importe } from '@/lib/likida/liquidacion_externa/presentacion';
import type { EntregaCorreo, EstadoEntregaCorreo, Excepcion, TipoExcepcion } from '@/lib/likida/liquidacion_externa/repo_correo';
import { MOTIVO_CAMBIO_CORREO, MOTIVO_CORREO_REEMPLAZADO } from '@/lib/likida/liquidacion_externa/atencion';
import { totalRetenidas, type ResumenCorrida } from '@/lib/likida/liquidacion_externa/resumen_corrida';
import type { DetalleDesglose, LecturaDetalle, RolDetalle } from './detalle_desglose';
import { Boton, BotonEnlace as Enlace, Chips, FilaKpi, Insignia, Kpi, SinDato, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { Cifra } from '@/app/ui-proto/cifra';
import { Barras } from '@/app/ui-proto/graficas';
import { Periodos, type PanelPeriodo } from '@/app/ui-proto/graficas-cliente';
import { MARCA_RETENIDA_OMITIDA } from '@/lib/likida/liquidacion_externa/desglose_reglas';
import { DIAS_NETO, type NetoPorDia } from '@/lib/likida/liquidacion_externa/neto_por_dia';
import { Icono } from '@/app/ui-proto/iconos';
import { Aviso, TablaBase, type TonoEstado } from '../piezas/basicas';
import { BotonConfirmar, CampoTexto } from '../piezas/cliente';
import { ReciboUrl } from './recibo-url';
import { trVisual } from './tr-visual';
import { AvisoFuera, SeccionCancelar, SeccionCorreccion } from './corregir-cancelar';
import type { LecturaCorreccion } from '@/lib/likida/liquidacion_externa/corregir_cancelar';
import { getT } from '@/lib/i18n/servidor';
import { type TAgentes, type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';
import { rico as ricoT } from '@/lib/i18n/rico';

// ═══════════════════════════════════════════════════════════════════════════
// «DESGLOSES» — el tablero del desglose de pago por correo.
//
// Cada fila es una bitácora con su póliza: el desglose ya lo calculó el sistema
// de la flota y Likida lo manda por correo al operador, a su coordinador y a RH.
// Lo que esta pantalla tiene que dejar claro, sin abrir nada más:
//
//   · qué se mandó y a quién, con el estado de CADA destinatario;
//   · lo que pide a una persona (no se pudo entregar, retenido, sin póliza);
//   · un conteo que no se pudo leer NO es un cero: se pinta «—» y se dice;
//   · un error de entrega se enseña como frase que dice qué hacer, jamás el
//     cuerpo crudo del proveedor ni el correo completo de nadie.
//
// La lista es de lectura. El detalle de una bitácora (`PanelDetalleDesglose`, T-A1-29) es el cajón del prototipo y trae las acciones:
// descargar, reenviar, corregir el correo del operador y liberar un envío retenido. `SeccionExcepciones` vive en «Necesitan atención».
// ═══════════════════════════════════════════════════════════════════════════

export type RolVisible = 'operador' | 'coordinador' | 'rh';
export const ROLES_VISIBLES: readonly RolVisible[] = ['operador', 'coordinador', 'rh'];

export type EstadoDestino = 'entregado' | 'enviado' | 'pendiente' | 'no_entregado' | 'omitido' | 'sin_correo' | 'no_aplica' | 'retenido' | 'sin_dato';

export interface DestinoVista {
  estado: EstadoDestino;
  /** Cuando es `retenido`: la razón ya clasificada («neto negativo» o «requiere revisión»). */
  retenidoPor?: 'neto' | 'revision' | 'poliza_provisional';
  /** Cuándo pasó el último cambio (entrega o rebote), si lo hay. */
  en?: string | null;
}

export interface FilaDesglose {
  liquidacionId: string;
  bitacora: string;
  operador: string | null;
  periodoDesde: string | null;
  periodoHasta: string | null;
  /** Cuándo llegó del sistema de la flota (ISO). */
  creadoEn?: string | null;
  neto: number | null;
  moneda: 'MXN' | 'USD';
  terminal: string | null;
  /** T-A1-41: consecutivo de liquidación y número de pago del origen; ausentes = desglose de una sola bitácora. */
  numeroLiquidacion?: string | null;
  numeroPago?: string | null;
  /** El operador es de tipo rabón: se marca en la lista. */
  rabon?: boolean;
  /** 1040: cancelada o reemplazada por una corrección: se sigue viendo, pero ya no suma. */
  fuera?: 'cancelada' | 'reemplazada' | null;
  destinos: Record<RolVisible, DestinoVista>;
}

export interface FilaSinPoliza { bitacora: string; desde: string; ultimaVez: string }

export interface FichasDesgloses {
  recibidosHoy: number | null;
  enviados: number | null;
  entregados: number | null;
  rebotados: number | null;
  retenidos: number | null;
  sinPoliza: number | null;
  /** De los retenidos, los que salieron con «póliza provisional» (decisión 3 del dueño): esperan revisión humana antes de enviarse.
   *  `null`/ausente = no se pudo contar: nunca un cero. */
  polizaProvisional?: number | null;
}

export type FiltroDesglose = 'enviado' | 'entregado' | 'rebotado' | 'retenido' | 'sin_poliza';
const FILTROS: readonly FiltroDesglose[] = ['enviado', 'entregado', 'rebotado', 'retenido', 'sin_poliza'];

export type LecturaDesgloses =
  | { ok: false }
  | { ok: true; fichas: FichasDesgloses; filas: FilaDesglose[]; sinPoliza: FilaSinPoliza[]; siguiente: string | null;
      /** A37-S14-03: la lista «sin póliza» se cortó en el tope; hay más de las que se pintan. */
      sinPolizaTruncada?: boolean };

export interface DesglosesProps {
  lectura: Promise<LecturaDesgloses>;
  filtro: FiltroDesglose | null;
  /** Días AAAA-MM-DD ya validados (`leerDia`). */
  desde: string | null;
  hasta: string | null;
  /** Los campos de la query a conservar (`tenant`, `vista`, `rol`). */
  contexto: Array<[string, string]>;
  /** La página de la lista que se está viendo (`des_cursor`): elegir un renglón no regresa a la primera. */
  cursor?: string | null;
  /** El desglose elegido en la URL y su recibo, que la puerta empezó a leer sin esperar a la lista. */
  elegido?: string | null;
  recibo?: React.ReactNode;
  /** El recibo de otro desglose: sin elección se enseña el del primero de la lista. */
  reciboDe?: (id: string) => React.ReactNode;
}

/** Las acciones de servidor del detalle (las define la puerta, que re-valida la sesión en cada una). */
export interface AccionesDetalle {
  reenviar: (fd: FormData) => Promise<void>;
  liberar: (fd: FormData) => Promise<void>;
  /** Solo si el rol administra la flota (`puedeMandarCorreccion`); sin ellas no se ofrecen. */
  corregir?: (fd: FormData) => Promise<void>;
  cancelar?: (fd: FormData) => Promise<void>;
}

export interface PanelDetalleProps {
  lectura: Promise<LecturaDetalle>;
  acciones: AccionesDetalle;
  /** La versión distinta que mandó el sistema de la flota, si hay una por confirmar. Solo se lee para quien puede corregir. */
  correccion?: Promise<LecturaCorreccion> | null;
  /** `false` = nadie lo eligió, es el primero de la lista. */
  elegido?: boolean;
  /** El código del resultado de la última acción (`des_msg`), ya validado con `leerMensajeDesglose`. */
  mensaje: MensajeDesglose | null;
  /** Los campos de la query a conservar (`tenant`, `vista`, `rol`). */
  contexto: Array<[string, string]>;
  /** El filtro y las fechas vigentes de la lista, para que «Cerrar» no los pierda. */
  params: Array<[string, string]>;
  /** El PDF que guarda la base (`/api/export/liquidaciones-externas?pdf=`); solo si el rol puede exportar dinero (la ruta lo vuelve a comprobar). */
  hrefPdf?: ((id: string) => string) | null;
}

/** Cuántas excepciones se pintan; la página pide una más para saber si hay otras sin mostrar (A37-S14-03). */
export const TOPE_EXCEPCIONES = 50;
/** Cuántas bitácoras «sin póliza» se pintan en su lista; la página pide una más (A37-S14-03). */
export const TOPE_SIN_POLIZA = 200;

export interface SeccionExcepcionesProps {
  /** `null` = no se pudo leer. */
  excepciones: Promise<Excepcion[] | null>;
  /** Fase 4a: cuántas abiertas hay por causa, contadas en la base (sin tope). `null` o un tipo en `null` = no se pudo contar. */
  porTipo?: Promise<Partial<Record<TipoExcepcion, number | null>> | null>;
  contexto: Array<[string, string]>;
}

// ── Lo que viene de la URL: se valida aquí, no se confía ───────────────────

export function leerFiltroDesglose(v: string | undefined): FiltroDesglose | null {
  return v && (FILTROS as readonly string[]).includes(v) ? (v as FiltroDesglose) : null;
}

/** Un día AAAA-MM-DD real; cualquier otra cosa es «sin filtro». */
export function leerDia(v: string | undefined): string | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v;
}

// ── De las entregas de la base a lo que se pinta (puro) ────────────────────

const PRIORIDAD: Record<EstadoEntregaCorreo, number> = {
  rebotada: 0, queja: 0, fallida: 0, pendiente: 1, enviando: 1, enviada: 2, entregada: 3, omitida: 4,
};

const ESTADO_DE_ENTREGA: Record<EstadoEntregaCorreo, EstadoDestino> = {
  rebotada: 'no_entregado', queja: 'no_entregado', fallida: 'no_entregado', pendiente: 'pendiente', enviando: 'pendiente',
  enviada: 'enviado', entregada: 'entregado', omitida: 'omitido',
};

/**
 * El estado de CADA destinatario de un desglose. Una reposición (generación más alta) reemplaza a la anterior; si un rol tiene
 * varios correos (RH puede tener hasta tres), manda el peor: una persona que no recibió no se tapa con otra que sí.
 * Un desglose retenido no salió a nadie. Sin entrega del operador y sin retención ⇒ «Sin correo» (no hay a dónde mandarlo), salvo
 * en el modo «solo RH» (C09, `soloRh`): la flota no manda al operador, así que su ausencia es «No aplica», no un problema.
 */
export function destinosDe(entregas: EntregaCorreo[], retenidaMotivo: string | null, opciones: { soloRh?: boolean; siempreRh?: boolean } = {}): Record<RolVisible, DestinoVista> {
  // El histórico omitido no se envía ni espera decisión: no es una retención.
  if (retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA)) return { operador: { estado: 'omitido' }, coordinador: { estado: 'omitido' }, rh: { estado: 'omitido' } };
  if (retenidaMotivo) {
    const retenidoPor = /^póliza provisional/i.test(retenidaMotivo) ? 'poliza_provisional' : /neto/i.test(retenidaMotivo) ? 'neto' : 'revision';
    return { operador: { estado: 'retenido', retenidoPor }, coordinador: { estado: 'retenido', retenidoPor }, rh: { estado: 'retenido', retenidoPor } };
  }
  // Con RH configurado todo envío deja al menos su entrega: sin ninguna, nunca se programó (anterior al arranque). No es «Sin correo».
  if (opciones.siempreRh && entregas.length === 0) return { operador: { estado: 'omitido' }, coordinador: { estado: 'omitido' }, rh: { estado: 'omitido' } };
  const out = {} as Record<RolVisible, DestinoVista>;
  for (const rol of ROLES_VISIBLES) {
    const deRol = entregas.filter((e) => e.rol === rol);
    if (deRol.length === 0) { out[rol] = { estado: rol === 'operador' ? (opciones.soloRh ? 'no_aplica' : 'sin_correo') : 'sin_dato' }; continue; }
    const gen = Math.max(...deRol.map((e) => e.generacion));
    const peor = deRol.filter((e) => e.generacion === gen).sort((a, b) => PRIORIDAD[a.estado] - PRIORIDAD[b.estado])[0];
    out[rol] = { estado: ESTADO_DE_ENTREGA[peor.estado], en: peor.rebotadaEn ?? peor.entregadaEn ?? peor.enviadaEn };
  }
  return out;
}

/** ¿Este desglose cae en el filtro? (`sin_poliza` no vive aquí: no tiene fila de desglose.) */
export function cumpleFiltro(destinos: Record<RolVisible, DestinoVista>, filtro: FiltroDesglose | null): boolean {
  if (!filtro) return true;
  const estados = ROLES_VISIBLES.map((r) => destinos[r].estado);
  switch (filtro) {
    case 'enviado': return estados.includes('enviado');
    case 'entregado': return estados.includes('entregado');
    case 'rebotado': return estados.includes('no_entregado');
    case 'retenido': return estados.includes('retenido');
    default: return false;
  }
}

// ── Rótulos ────────────────────────────────────────────────────────────────

const ROTULO_ROL: Record<RolVisible, string> = { operador: 'Operador', coordinador: 'Coordinador', rh: 'RH' };
const DE_ROL: Record<RolVisible, string> = { operador: 'del operador', coordinador: 'del coordinador', rh: 'de RH' };

type Tono = Extract<TonoEstado, 'ok' | 'warn' | 'bad' | 'muted'>;

export function rotuloDestino(d: DestinoVista, tx: TAgentes = TR_ES.t): { rotulo: string; tono: Tono } {
  switch (d.estado) {
    case 'entregado': return { rotulo: tx('rest.entregado'), tono: 'ok' };
    case 'enviado': return { rotulo: tx('vigia.vista.est_enviado'), tono: 'ok' };
    case 'pendiente': return { rotulo: tx('rest.por_enviar'), tono: 'warn' };
    case 'no_entregado': return { rotulo: tx('rest.no_se_pudo_entregar'), tono: 'bad' };
    case 'omitido': return { rotulo: tx('rest.no_se_envio'), tono: 'muted' };
    case 'sin_correo': return { rotulo: tx('rest.sin_correo'), tono: 'bad' };
    case 'no_aplica': return { rotulo: tx('rest.no_aplica_solo_rh'), tono: 'muted' };
    case 'retenido': return { rotulo: d.retenidoPor === 'neto' ? 'Retenido: neto negativo' : d.retenidoPor === 'poliza_provisional' ? tx('rest.retenido_poliza_provisional') : tx('rest.retenido_pide_revision'), tono: 'warn' };
    default: return { rotulo: '—', tono: 'muted' };
  }
}

/** La instrucción llana de lo que sigue, o null si no pide nada. */
export function ayudaDestino(rol: RolVisible, d: DestinoVista, tx: TAgentes = TR_ES.t): string | null {
  switch (d.estado) {
    case 'no_entregado':
      return rol === 'rh'
        ? tx('rest.el_correo_de_rh_no_llego')
        : tx('rest.el_correo_reboto_corrigelo_y_reenvia', { deRol: DE_ROL[rol] });
    case 'sin_correo': return tx('rest.este_operador_no_tiene_correo_registrado');
    case 'retenido': return d.retenidoPor === 'neto' ? tx('rest.el_neto_salio_negativo_revisalo_antes') : d.retenidoPor === 'poliza_provisional' ? tx('rest.poliza_provisional_una_persona_debe_revisarlo') : tx('rest.una_regla_pidio_revisar_este_desglose');
    default: return null;
  }
}

const rotuloFiltro = (tx: TAgentes = TR_ES.t): Record<FiltroDesglose, string> => ({
  enviado: tx('rest.enviados'), entregado: tx('rest.entregados'), rebotado: tx('rest.no_se_pudieron_entregar'), retenido: tx('rest.retenidos'), sin_poliza: tx('rest.sin_poliza'),
});

// ── La sección ─────────────────────────────────────────────────────────────

function query(contexto: Array<[string, string]>, extra: Array<[string, string]> = []): string {
  return `?${new URLSearchParams([...contexto, ...extra]).toString()}`;
}

const TONO_INSIGNIA: Record<Tono, TonoInsignia> = { ok: 'ok', warn: 'alerta', bad: 'critico', muted: 'gris' };

/** El estado del desglose completo, en una insignia: manda lo que pide a una persona. Puro. */
export function estadoDesglose(destinos: Record<RolVisible, DestinoVista>, tx: TAgentes = TR_ES.t): { rotulo: string; tono: Tono } {
  const vistos = ROLES_VISIBLES.map((r) => destinos[r]);
  const con = (e: EstadoDestino) => vistos.find((d) => d.estado === e);
  const manda = con('retenido') ?? con('no_entregado') ?? con('pendiente');
  if (manda) return rotuloDestino(manda, tx);
  if (con('enviado')) return rotuloDestino({ estado: 'enviado' }, tx);
  if (con('entregado')) return rotuloDestino({ estado: 'entregado' }, tx);
  return rotuloDestino(con('omitido') ?? con('sin_correo') ?? { estado: 'sin_dato' }, tx);
}

/** Quién lo recibió: un renglón por destinatario con algo que decir. Un retenido no salió a nadie. */
function Entrega({ destinos, tx }: { destinos: Record<RolVisible, DestinoVista>; tx: TAgentes }) {
  const roles = ROLES_VISIBLES.filter((r) => destinos[r].estado !== 'sin_dato');
  if (roles.length === 0) return <SinDato texto={tx('liqp.sin_dato')} />;
  if (destinos.operador.estado === 'retenido') return <span className="muted sm">{ayudaDestino('operador', destinos.operador, tx)}</span>;
  return (
    <span className="liqp-entrega">
      {roles.map((rol) => {
        const d = destinos[rol];
        const ayuda = ayudaDestino(rol, d, tx);
        return (
          <span key={rol} className="sm">
            <b>{ROTULO_ROL[rol]}</b>{' '}{rotuloDestino(d, tx).rotulo}
            {d.en && (d.estado === 'entregado' || d.estado === 'enviado' || d.estado === 'no_entregado') ? <span className="muted">{' · '}{fechaHoraMx(d.en)}</span> : null}
            {ayuda ? <span className="muted liqp-ayuda">{ayuda}</span> : null}
          </span>
        );
      })}
    </span>
  );
}

export async function SeccionDesgloses(p: DesglosesProps) {
  const { t: tx } = await getT('agentes');
  const lectura = await p.lectura;
  const enRecibo = p.elegido ?? (p.reciboDe && lectura.ok ? lectura.filas[0]?.liquidacionId : undefined) ?? null;
  // Los filtros van fuera de la lista, a todo el ancho: estados y fechas caben en una sola fila aunque el recibo ocupe su columna.
  const conRecibo = (lista: React.ReactNode, filtros: React.ReactNode = null) => (
    <div id="desgloses" className="liqp-des mt" data-elegido={p.elegido ? '' : undefined}>
      {filtros}
      {enRecibo === null ? lista : (
        <div className="liqp-maestro" data-elegido={p.elegido ? '' : undefined}>
          {lista}
          <div className="liqp-recibo-w">{p.elegido ? p.recibo : p.reciboDe?.(enRecibo)}</div>
        </div>
      )}
    </div>
  );
  const params: Array<[string, string]> = [
    ...(p.filtro ? [['des_estado', p.filtro] as [string, string]] : []),
    ...(p.desde ? [['des_desde', p.desde] as [string, string]] : []),
    ...(p.hasta ? [['des_hasta', p.hasta] as [string, string]] : []),
  ];

  if (!lectura.ok) {
    // Primaria: una lista que no se pudo leer enseña su error, jamás «ningún desglose».
    return conRecibo(
      <div>
        <Tarjeta>
          <Aviso tono="error" acciones={<Enlace href={`${query(p.contexto, params)}#desgloses`} tam="sm">{tx('rest.reintentar')}</Enlace>}>{tx('rest.no_se_pudieron_leer_los_desgloses')}</Aviso>
        </Tarjeta>
      </div>,
    );
  }

  const { fichas, filas, sinPoliza, siguiente, sinPolizaTruncada } = lectura;
  const hoy = hoyMx();
  const filtrando = !!(p.filtro || p.desde || p.hasta);
  const fechas = params.filter(([k]) => k !== 'des_estado');
  // Los chips con número son los que se cuentan por DESGLOSE (retenidos, sin póliza); las entregas se cuentan por correo y van en la cifra de arriba.
  const n = (f: FiltroDesglose): number | null => (f === 'retenido' ? fichas.retenidos : f === 'sin_poliza' ? fichas.sinPoliza : null);
  const barra = (
    <div className="toolbar">
      <Chips etiqueta={tx('rest.periodo_y_filtros_de_desgloses')} items={[
        { href: `${query(p.contexto, fechas)}#desgloses`, nombre: tx('rest.todos'), activo: p.filtro === null },
        ...FILTROS.map((f) => ({ href: `${query(p.contexto, [['des_estado', f], ...fechas])}#desgloses`, nombre: rotuloFiltro(tx)[f], n: n(f), activo: p.filtro === f })),
      ]} />
      <span className="sp" />
      <form method="get" action="#desgloses" className="liqp-fechas" aria-label={tx('liqp.fechas')}>
        {[...p.contexto, ...(p.filtro ? [['des_estado', p.filtro] as [string, string]] : [])].map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <input className="inp" type="date" name="des_desde" aria-label={tx('cobranza.estrategia.desde')} defaultValue={p.desde ?? ''} max={hoy} />
        <input className="inp" type="date" name="des_hasta" aria-label={tx('cobranza.estrategia.hasta')} defaultValue={p.hasta ?? ''} max={hoy} />
        <Boton type="submit">{tx('liqp.filtrar')}</Boton>
        {fechas.length > 0 ? <Enlace href={`${query(p.contexto, p.filtro ? [['des_estado', p.filtro]] : [])}#desgloses`} variante="g">{tx('liqp.quitar_fechas')}</Enlace> : null}
      </form>
    </div>
  );

  return conRecibo(
    <div className="liqp-lista-des">
      <Tarjeta variante="flush">
        {p.filtro === 'sin_poliza' ? (
          sinPoliza.length === 0 ? (
            <Vacio icono="receipt" titulo={tx('rest.ninguna_espera_poliza')} sub={tx('rest.ninguna_bitacora_esta_esperando_poliza')} />
          ) : (
            <Tabla etiqueta={tx('rest.bitacoras_esperando_poliza')}
              columnas={[{ titulo: tx('vigia.vista.bitacora') }, { titulo: tx('rest.esperando_desde') }, { titulo: tx('rest.ultima_revision') }]}
              filas={sinPoliza.map((s) => ({ clave: s.bitacora, celdas: [<b key="b">{s.bitacora}</b>, fechaHoraMx(s.desde), fechaHoraMx(s.ultimaVez)] }))} />
          )
        ) : filas.length === 0 ? (
          <Vacio icono="receipt" titulo={filtrando ? tx('rest.ningun_desglose_con_ese_filtro') : tx('rest.aun_sin_desgloses')}
            sub={filtrando ? tx('rest.ningun_desglose_cae_en_ese_filtro') : tx('rest.aun_no_hay_desgloses_llegan_cuando')} />
        ) : (
          <Tabla etiqueta={tx('rest.desgloses_de_liquidacion')}
            columnas={[
              { titulo: tx('vigia.vista.bitacora'), movil: 'c' }, { titulo: tx('liqp.col.fecha') }, { titulo: tx('conductores.forma.operador'), movil: 'a' },
              { titulo: tx('liqp.col.neto'), num: true, movil: 'b' }, { titulo: tx('proveedores.vista.estado'), movil: 'd' }, { titulo: tx('liqp.col.entrega'), movil: 'no' },
            ]}
            filas={filas.map((f) => {
              const e = f.fuera ? { rotulo: tx(f.fuera === 'cancelada' ? 'liqc.cancelada' : 'liqc.reemplazada'), tono: 'muted' as const } : estadoDesglose(f.destinos, tx);
              return {
                clave: f.liquidacionId,
                href: `${query(p.contexto, [...params, ...(p.cursor ? [['des_cursor', p.cursor] as [string, string]] : []), ['des_det', f.liquidacionId]])}#detalle-desglose`,
                celdas: [
                  <b key="b" aria-current={f.liquidacionId === enRecibo ? 'true' : undefined}>{f.bitacora}</b>,
                  f.creadoEn ? fechaHoraMx(f.creadoEn) : <SinDato key="f" texto={tx('liqp.sin_dato')} />,
                  <span key="o" className="row">{f.operador ?? <SinDato texto={tx('liqp.sin_dato')} />}{f.rabon ? <Insignia tono="gris">{tx('atn.insignia.rabon')}</Insignia> : null}</span>,
                  f.neto === null ? <span key="n">—</span> : <b key="n" className={f.neto < 0 ? 'liqp-neg' : undefined}>{importe(f.neto, f.moneda)}</b>,
                  <Insignia key="e" tono={TONO_INSIGNIA[e.tono]}>{e.rotulo}</Insignia>,
                  <Entrega key="d" destinos={f.destinos} tx={tx} />,
                ],
              };
            })} />
        )}
      </Tarjeta>
      {p.filtro === 'sin_poliza' && sinPoliza.length > 0 ? (
        <p className="muted sm liqp-pie">
          {sinPolizaTruncada ? `${tx('rest.se_muestran_las_mas_recientes_hay', { length: sinPoliza.length })} ` : ''}{tx('rest.estas_bitacoras_no_se_enviaran_hasta')}
        </p>
      ) : null}
      {p.filtro === 'retenido' ? <p className="muted sm liqp-pie">{tx('f26d2.liq.nota_poliza_provisional')}</p> : null}
      {p.filtro !== 'sin_poliza' && filas.length > 0 ? (
        <div className="row liqp-pie">
          <span className="muted sm">{tx('rest.de_la_mas_nueva_a_la')}</span>
          <span className="sp" />
          {siguiente ? (
            <nav aria-label={tx('liqp.paginacion')}><Enlace href={`${query(p.contexto, [...params, ['des_cursor', siguiente]])}#desgloses`} tam="sm">{tx('liqp.siguientes')}</Enlace></nav>
          ) : null}
        </div>
      ) : null}
    </div>,
    barra,
  );
}

// ── Las cifras y el cuadre del día ─────────────────────────────────────────

export interface CifrasLiquidaciones {
  fichas: FichasDesgloses;
  /** Retenidas que esperan decisión y, aparte, las del histórico omitido (no se envían ni piden nada). `null` = no se pudo leer. */
  retenidas: { esperan: number; historicas: number } | null;
  /** Personas activas sin correo. `null` = no se pudo contar. */
  sinCorreo: number | null;
}

/** Qué parte de los correos que salieron en 30 días llegó. Sin correos en la ventana no hay porcentaje (no es 0 %). Puro. */
export function porcentajeEntregado(f: Pick<FichasDesgloses, 'enviados' | 'entregados' | 'rebotados'>): { pct: number; de: number } | null {
  if (f.enviados === null || f.entregados === null || f.rebotados === null) return null;
  const de = f.enviados + f.entregados + f.rebotados;
  return de === 0 ? null : { pct: (f.entregados / de) * 100, de };
}

/** Las cuatro cifras de `22 §4`. Un conteo `null` se pinta «sin dato» y se dice; jamás un cero sin medir. */
export function CifrasDesgloses({ cifras, contexto, hrefSinCorreo, tr = TR_ES }: {
  cifras: CifrasLiquidaciones; contexto: Array<[string, string]>; hrefSinCorreo: string | null; tr?: TrAgentes;
}) {
  const { t: tx } = tr;
  const { fichas, retenidas, sinCorreo } = cifras;
  const pct = porcentajeEntregado(fichas);
  const noContado = tx('conductores.vista.no_se_pudo_contar');
  const desde30 = hoyMx(new Date(Date.parse(inicioDiaMx(hoyMx())) - 29 * 24 * 3600 * 1000));
  return (
    <FilaKpi>
      <Kpi tono="dark" icono="receipt" etiqueta={tx('rest.recibidos_hoy')} valor={<Cifra valor={fichas.recibidosHoy} info="desgloses.lista" />}
        sub={fichas.recibidosHoy === null ? noContado : tx('rest.desgloses_que_llegaron_hoy_del_sistema')} />
      <Kpi icono="send" etiqueta={tx('liqp.k.entregadas')} valor={<Cifra valor={pct?.pct ?? null} formato="pct" info="desgloses.lista" />}
        href={`${query(contexto, [['des_estado', 'entregado'], ['des_desde', desde30]])}#desgloses`}
        sub={pct ? tx('liqp.k.entregadas_sub', { e: numero(fichas.entregados ?? 0), s: numero(fichas.enviados ?? 0), t: numero(pct.de), r: numero(fichas.rebotados ?? 0) })
          : fichas.entregados === null ? noContado : tx('liqp.k.sin_correos_30')} />
      <Kpi icono="pause" etiqueta={tx('liqp.k.retenidas')} valor={<Cifra valor={retenidas?.esperan ?? null} info="atencion.abiertas" />}
        href={`${query(contexto, [['des_estado', 'retenido']])}#desgloses`}
        // Decisión 3 del dueño: los retenidos por póliza provisional se cuentan aparte; sin ese conteo no se dice nada.
        sub={fichas.polizaProvisional ? tx('f26d2.liq.nota_retenidos_provisional', { n: numero(fichas.polizaProvisional) })
          : retenidas === null ? noContado : tx('liqp.k.retenidas_sub', { n: numero(retenidas.historicas) })} />
      <Kpi icono="mail" etiqueta={tx('liqp.k.sin_correo')} valor={<Cifra valor={sinCorreo} info="desgloses.lista" />} href={hrefSinCorreo}
        sub={sinCorreo === null ? noContado : tx('liqp.k.sin_correo_sub')} />
    </FilaKpi>
  );
}

/** El «Cuadre» del día en una fila: lo que llegó, lo que salió a RH y lo retenido con su motivo. `null` = no se pudo leer. */
export function TarjetaCuadre({ resumen, enviadas, tr = TR_ES }: { resumen: ResumenCorrida | null; enviadas: number | null; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const dato = (rotulo: string, valor: number | null) => (
    <span className="liqp-cuadre-d"><span className="muted">{rotulo}</span> <b>{valor === null ? <SinDato texto={tx('liqp.sin_dato')} /> : numero(valor)}</b></span>
  );
  return (
    <section className="card liqp-cuadre mt" aria-label={tx('liqp.cuadre.titulo')}>
      <h3>{tx('liqp.cuadre.titulo')}</h3>
      {resumen === null ? <span className="muted sm" role="alert">{tx('liqp.cuadre.error')}</span> : (
        <>
          {dato(tx('liqp.cuadre.llegaron'), resumen.recibidasHoy)}
          {dato(tx('liqp.cuadre.enviadas'), enviadas)}
          {dato(tx('liqp.cuadre.retenidas'), totalRetenidas(resumen))}
          {resumen.retenidas.map((m) => <Insignia key={m.motivo} tono="alerta">{`${numero(m.n)} · ${m.motivo}`}</Insignia>)}
        </>
      )}
    </section>
  );
}

/**
 * «Neto enviado por día»: lo que salió cada día (primer envío de cada liquidación), en pesos, los últimos 14 días. La última barra con envíos
 * va en tinta. No la mueven los filtros de la lista: por eso va arriba de ellos y dice su ventana. `null` = no se pudo leer (no son ceros).
 */
export function TarjetaNetoPorDia({ neto, tr = TR_ES, periodos = [] }: {
  neto: NetoPorDia | null; tr?: TrAgentes;
  /** Semanas, meses y años ya dibujados, cuando la historia alcanza (`periodos-liquidado.tsx`); sin ellos queda solo la de días. */
  periodos?: PanelPeriodo[];
}) {
  const { t: tx } = tr;
  const notas = neto === null ? [] : [
    ...(neto.enDolares > 0 ? [tx('liqp.neto.dolares', { n: numero(neto.enDolares) })] : []),
    ...(neto.sinNeto > 0 ? [tx('liqp.neto.sin_neto', { n: numero(neto.sinNeto) })] : []),
  ];
  const ultimo = neto === null ? -1 : neto.dias.reduce((u, d, i) => (d.n > 0 ? i : u), -1);
  const porDia = neto !== null && neto.n > 0 ? (
    <Barras valores={neto.dias.map((d) => d.neto)} etiquetas={neto.dias.map((d) => d.dia.slice(8, 10))} ancho={820} alto={140} hi={ultimo}
      aria={tx('liqp.neto.aria', { d: neto.dias.length, monto: importe(neto.total, 'MXN') })} formato={(v) => importe(v, 'MXN')} />
  ) : null;
  if (periodos.length > 1) {
    return (
      <Tarjeta titulo={tx('liqp.neto.titulo_p')} clase="mt liqp-neto">
        <Periodos paneles={periodos} inicial="dia" etiqueta={tx('liqp.neto.periodo')} />
        {notas.length > 0 ? <p className="muted sm liqp-pie">{notas.join(' ')}</p> : null}
      </Tarjeta>
    );
  }
  return (
    <Tarjeta titulo={tx('liqp.neto.titulo')} clase="mt liqp-neto"
      accion={<span className="muted sm">{neto !== null && neto.n > 0 ? tx('liqp.neto.ventana_total', { d: neto.dias.length, monto: importe(neto.total, 'MXN') }) : tx('liqp.neto.ventana', { d: DIAS_NETO })}</span>}>
      {neto === null ? <Aviso tono="error">{tx('liqp.neto.error')}</Aviso>
        : neto.n === 0 ? <Vacio icono="receipt" titulo={tx('liqp.neto.vacio')} sub={tx('liqp.neto.vacio_sub')} />
          : porDia}
      {notas.length > 0 ? <p className="muted sm liqp-pie">{notas.join(' ')}</p> : null}
    </Tarjeta>
  );
}

// ── Resultado de una acción (el código viaja en la URL, el texto NO) ───────

export interface MensajeDesglose { texto: string; tono: 'ok' | 'bad' }

const mensajes = (tx: TAgentes = TR_ES.t): Record<string, MensajeDesglose> => ({
  reenvio_ok: { texto: tx('rest.listo_el_desglose_quedo_en_la'), tono: 'ok' },
  liberado_ok: { texto: tx('rest.listo_el_envio_se_libero_y'), tono: 'ok' },
  r_entrada: { texto: tx('rest.no_entendi_que_desglose_reenviar_vuelve'), tono: 'bad' },
  r_error: { texto: tx('rest.no_se_pudo_completar_vuelve_a'), tono: 'bad' },
  r_sin_permiso: { texto: tx('rest.solo_quien_administra_la_flota_puede'), tono: 'bad' },
  r_no_encontrada: { texto: tx('rest.no_encontre_ese_desglose_en_tu'), tono: 'bad' },
  r_correo_invalido: { texto: tx('rest.el_correo_nuevo_no_parece_un'), tono: 'bad' },
  r_correo_nuevo_no_aplica: { texto: tx('rest.el_correo_nuevo_es_del_operador'), tono: 'bad' },
  r_en_curso: { texto: tx('rest.la_entrega_anterior_todavia_se_esta'), tono: 'bad' },
  r_limite_diario: { texto: tx('rest.ya_se_reenvio_este_desglose_el'), tono: 'bad' },
  r_sin_destinatarios: { texto: tx('rest.no_hay_a_quien_enviarlo_falta'), tono: 'bad' },
  r_sin_archivo: { texto: tx('rest.este_desglose_no_tiene_archivo_para'), tono: 'bad' },
  r_no_disponible: { texto: tx('rest.no_pude_leer_el_estado_de'), tono: 'bad' },
  r_no_retenida: { texto: tx('rest.este_desglose_ya_no_esta_retenido'), tono: 'bad' },
  r_omitido_por_corte: { texto: tx('rest.este_desglose_es_anterior_a_la'), tono: 'bad' },
  r_reemplazado: { texto: tx('rest.este_desglose_ya_fue_reemplazado_por'), tono: 'bad' },
  r_no_liberable: { texto: tx('rest.este_desglose_trae_un_concepto_que'), tono: 'bad' },
  r_descartada: { texto: tx('atn.msg.r_descartada'), tono: 'bad' },
  corregido_ok: { texto: tx('liqc.msg.corregido_ok'), tono: 'ok' },
  corregido_retenido: { texto: tx('liqc.msg.corregido_retenido'), tono: 'ok' },
  cancelado_ok: { texto: tx('liqc.msg.cancelado_ok'), tono: 'ok' },
  cancelado_avisa: { texto: tx('liqc.msg.cancelado_avisa'), tono: 'ok' },
  ya_cancelada: { texto: tx('liqc.msg.ya_cancelada'), tono: 'ok' },
  r_cancelada: { texto: tx('liqc.msg.r_cancelada'), tono: 'bad' },
  r_solo_administra: { texto: tx('liqc.msg.r_solo_administra'), tono: 'bad' },
  r_motivo_obligatorio: { texto: tx('liqc.msg.r_motivo_obligatorio'), tono: 'bad' },
  r_sin_propuesta: { texto: tx('liqc.msg.r_sin_propuesta'), tono: 'bad' },
  r_version_cambio: { texto: tx('liqc.msg.r_version_cambio'), tono: 'bad' },
  r_ya_reemplazada: { texto: tx('liqc.msg.r_ya_reemplazada'), tono: 'bad' },
  r_sin_poliza: { texto: tx('liqc.bloqueada_poliza'), tono: 'bad' },
  r_operador_no_encontrado: { texto: tx('liqc.bloqueada_operador'), tono: 'bad' },
  r_dato_invalido: { texto: tx('liqc.msg.r_dato_invalido'), tono: 'bad' },
});

/** Solo los códigos conocidos: un texto inventado en la URL no se pinta. */
export function leerMensajeDesglose(v: string | undefined, tx: TAgentes = TR_ES.t): MensajeDesglose | null {
  const m = mensajes(tx);
  return v && Object.prototype.hasOwnProperty.call(m, v) ? m[v]! : null;
}

// ── El detalle de una bitácora ─────────────────────────────────────────────

const ROTULO_ROL_DETALLE: Record<RolDetalle, string> = { operador: 'Operador', coordinador: 'Coordinador', rh: 'RH', archivo: 'Archivo', revisor: 'Revisor (primer mes)' };
const origenGeneracion = (tx: TAgentes = TR_ES.t) => ({ auto: tx('rest.envio_automatico'), reclamo: tx('rest.reclamo_del_operador'), manual: tx('rest.envio_manual') } as const);

const excepcion = (tx: TAgentes = TR_ES.t): Record<TipoExcepcion, { titulo: string; ayuda: string }> => ({
  sin_poliza: { titulo: tx('rest.sin_poliza'), ayuda: tx('rest.no_se_enviara_hasta_tener_poliza') },
  operador_no_encontrado: { titulo: tx('rest.operador_sin_alta'), ayuda: tx('rest.este_operador_no_esta_dado_de') },
  operador_sin_correo: { titulo: tx('rest.operador_sin_correo'), ayuda: tx('rest.el_operador_no_recibio_su_desglose') },
  coordinador_sin_correo: { titulo: tx('rest.coordinador_sin_correo'), ayuda: tx('rest.este_operador_no_tiene_coordinador_con') },
  total_no_cuadra: { titulo: tx('rest.el_total_no_cuadra'), ayuda: tx('rest.la_suma_de_los_renglones_no') },
  concepto_prohibido: { titulo: tx('rest.concepto_prohibido'), ayuda: tx('rest.trae_un_concepto_que_la_empresa') },
  neto_negativo: { titulo: tx('rest.retenido_neto_negativo'), ayuda: tx('rest.el_neto_salio_negativo_revisalo_y') },
  tipo_sin_regla: { titulo: tx('rest.retenido_tipo_de_operador_sin_regla'), ayuda: tx('rest.no_hay_regla_para_este_tipo') },
  correccion_pendiente: { titulo: tx('rest.correccion_pendiente'), ayuda: tx('rest.llego_una_version_distinta_de_este') },
  mapeo_invalido: { titulo: tx('rest.datos_invalidos'), ayuda: tx('rest.el_sistema_de_tu_empresa_mando') },
  unidades_mezcladas: { titulo: tx('rest.unidades_mezcladas'), ayuda: tx('rest.la_liquidacion_es_por_unidad_y') },
});

function Mensaje({ m }: { m: MensajeDesglose }) {
  return <Aviso tono={m.tono === 'ok' ? 'ok' : 'error'}>{m.texto}</Aviso>;
}

/** Percepciones y deducciones en UNA tabla, como en el prototipo: la deducción resta y el neto cierra. */
function TablaRenglones({ d, tx }: { d: DetalleDesglose; tx: TAgentes }) {
  const fila = (r: { descripcion: string; monto: number }, clave: string, tipo: string, signo: 1 | -1) => ({
    clave, celdas: [r.descripcion, <span key="t" className="muted">{tipo}</span>, importe(signo * r.monto, d.moneda)],
  });
  const neto = d.totalOrigen === 'calculado' ? tx('rest.neto_calculado_de_los_renglones') : tx('rest.neto_de_tu_sistema');
  return (
    <Tabla etiqueta={tx('liqp.det.desglose')}
      columnas={[{ titulo: tx('proveedores.vista.concepto') }, { titulo: tx('liqp.det.detalle') }, { titulo: tx('liqp.det.importe'), num: true }]}
      filas={[
        ...d.percepciones.map((r, i) => fila(r, `p${i}`, tx('liqp.det.percepcion'), 1)),
        ...d.deducciones.map((r, i) => fila(r, `d${i}`, tx('liqp.det.deduccion'), -1)),
        ...(d.percepciones.length + d.deducciones.length === 0 ? [{ clave: 'nada', celdas: [<span key="s" className="muted">{tx('rest.sin_renglones')}</span>, '', ''] }] : []),
        { clave: 'neto', celdas: [<b key="n">{neto}</b>, '', <b key="m" className={d.neto < 0 ? 'liqp-neg' : undefined}>{importe(d.neto, d.moneda)}</b>] },
      ]} />
  );
}

function Reenviar({ d, accion, tr = TR_ES }: { d: DetalleDesglose; accion: AccionesDetalle['reenviar']; tr?: TrAgentes }) {
  const { t: tx } = tr;
  const sinArchivo = d.retenido !== null;
  const opciones: Array<{ a: 'operador' | 'coordinador' | 'todos'; etiqueta: string; que: string; curso: boolean }> = [
    { a: 'operador', etiqueta: tx('rest.reenviar_al_operador'), que: tx('liqp.que.operador'), curso: d.enCurso.operador },
    { a: 'coordinador', etiqueta: tx('rest.reenviar_al_coordinador'), que: tx('liqp.que.coordinador'), curso: d.enCurso.coordinador },
    { a: 'todos', etiqueta: tx('rest.reenviar_a_todos'), que: tx('rest.al_operador_a_su_coordinador_y'), curso: d.enCurso.operador || d.enCurso.coordinador || d.enCurso.rh },
  ];
  const hayCurso = opciones.some((o) => o.curso);
  return (
    <section>
      <h3 className="liqp-h">{tx('rest.reenviar')}</h3>
      <div className="row">
        {opciones.map((o) => (
          <form key={o.a} action={accion}>
            <input type="hidden" name="id" value={d.liquidacionId} />
            <input type="hidden" name="a" value={o.a} />
            <input type="hidden" name="motivo" value="reclamo" />
            <BotonConfirmar
              etiqueta={o.etiqueta} titulo={tx('rest.reenviar_el_desglose')} etiquetaConfirmar={tx('rest.si_reenviar')} tono="normal"
              descripcion={tx('rest.se_volvera_a_mandar_el_desglose', { bitacora: d.bitacora, que: o.que })}
              deshabilitado={o.curso || sinArchivo} className="btn btn-s btn-sm"
            />
          </form>
        ))}
      </div>
      {hayCurso ? <p className="muted sm">{tx('rest.hay_un_envio_en_curso_espera')}</p> : null}
      {sinArchivo ? <p className="muted sm">{tx('rest.este_desglose_esta_retenido_primero_libera')}</p> : null}

      <form action={accion} className="liqp-forma">
        <input type="hidden" name="id" value={d.liquidacionId} />
        <input type="hidden" name="a" value="operador" />
        <input type="hidden" name="motivo" value="correccion_de_correo" />
        <CampoTexto tipo="email" etiqueta={tx('rest.correo_nuevo_del_operador')} name="correo_nuevo" required maxLength={254} autoComplete="off" placeholder={tx('rest.correo_del_operador')} />
        <BotonConfirmar
          etiqueta={tx('rest.corregir_correo_del_operador_y_reenviar')} titulo={tx('rest.corregir_el_correo_y_reenviar')} etiquetaConfirmar={tx('rest.si_corregir_y_reenviar')} tono="normal"
          descripcion={tx('rest.se_guarda_el_correo_nuevo_en')}
          deshabilitado={d.enCurso.operador || sinArchivo} className="btn btn-s btn-sm"
        />
      </form>
    </section>
  );
}

/** El recorrido real: llegada, cada envío y cómo le fue a cada destinatario. Sin hora de corte: la base no la guarda. */
function Recorrido({ d, tx }: { d: DetalleDesglose; tx: TAgentes }) {
  return (
    <section>
      <h3 className="liqp-h">{tx('liqp.det.recorrido')}</h3>
      <ol className="tl">
        {d.recibidaEn ? <li className="ok"><b>{tx('liqp.det.recibida')}</b><span className="muted sm">{fechaHoraMx(d.recibidaEn)}</span></li> : null}
        {[...d.generaciones].reverse().map((g) => (
          <li key={g.generacion} className="ok">
            {ricoT(tx('rest.strong_envio_strong', { generacion: g.generacion }), { strong: (c) => <b>{c}</b> })}
            <span className="muted sm">{origenGeneracion(tx)[g.origen]} · {fechaHoraMx(g.creadaEn)} · {g.entregas === 1 ? tx('liqp.det.un_correo') : tx('liqp.det.n_correos', { n: g.entregas })}</span>
          </li>
        ))}
        {d.destinatarios.map((x) => (
          <li key={`${x.rol}-${x.correo}`} className={x.destino.estado === 'entregado' || x.destino.estado === 'enviado' ? 'ok' : undefined}>
            <b>{ROTULO_ROL_DETALLE[x.rol]}: {rotuloDestino(x.destino, tx).rotulo}</b>
            <span className="muted sm">{x.correo}{x.en ? ` · ${fechaHoraMx(x.en)}` : ''}</span>
          </li>
        ))}
      </ol>
      {d.destinatarios.length === 0 ? <p className="muted sm">{d.retenido ? tx('rest.aun_no_se_manda_a_nadie') : tx('rest.este_desglose_no_tiene_correos_programados')}</p> : null}
    </section>
  );
}

/** CT-A12-09: «operador sin alta» tiene tres causas distintas y cada una se arregla distinto; la ayuda sigue a `detalle.motivo`. */
export function ayudaExcepcion(tipo: TipoExcepcion, detalle: Record<string, unknown> = {}, tx: TAgentes = TR_ES.t): string {
  if (tipo === 'operador_no_encontrado') {
    if (detalle.motivo === 'baja') return tx('rest.este_operador_esta_dado_de_baja');
    // Formato por nombre (supuesto hasta la especificación oficial): el sistema de tu empresa manda al operador solo por nombre.
    if (detalle.motivo === 'nombre_ambiguo') return tx('rest.el_sistema_de_tu_empresa_manda');
    if (detalle.motivo === 'nombre_sin_alta') return tx('rest.el_sistema_de_tu_empresa_manda_2');
    if (detalle.motivo === 'ambiguo') return tx('rest.el_numero_de_empleado_el_telefono');
    // Formato con NumeroEmpleado (piloto, 11-nov): el número manda sobre el nombre.
    if (detalle.motivo === 'numero_sin_alta') return tx('rest.el_numero_de_empleado_de_la_bitacora_no_existe');
    if (detalle.motivo === 'numero_no_coincide') return tx('rest.el_numero_de_empleado_y_el_nombre_no_coinciden');
  }
  if (tipo === 'correccion_pendiente' && detalle.motivo === MOTIVO_CAMBIO_CORREO) return tx('atn.det.explica.cambio_correo');
  if (tipo === 'correccion_pendiente' && detalle.motivo === MOTIVO_CORREO_REEMPLAZADO) return tx('atn.det.explica.correo_reemplazado');
  return excepcion(tx)[tipo]?.ayuda ?? '';
}

function ListaExcepciones({ items, tr = TR_ES }: { items: Array<{ tipo: TipoExcepcion; desde: string; detalle?: Record<string, unknown> }>; tr?: TrAgentes }) {
  const { t: tx } = tr;
  return (
    <ul className="liqp-lista">
      {items.map((x, i) => (
        <li key={`${x.tipo}-${i}`}>
          <b>{excepcion(tx)[x.tipo].titulo}</b>{ricoT(tx('rest.e0_desde_e0', { fechaHoraMx: fechaHoraMx(x.desde) }), { e0: (c) => <span className="muted">{c}</span> })}<span className="muted sm liqp-ayuda">{ayudaExcepcion(x.tipo, x.detalle, tx)}</span>
        </li>
      ))}
    </ul>
  );
}

export async function PanelDetalleDesglose(p: PanelDetalleProps) {
  const { t: tx, idioma } = await getT('agentes');
  const v = trVisual(idioma);
  const lectura = await p.lectura;
  const cerrar = `${query(p.contexto, p.params)}#desgloses`;
  const marco = (cuerpo: React.ReactNode, titulo = tx('liqp.det.titulo'), pie?: React.ReactNode) => (
    <div id="detalle-desglose" className="liqp-ancla">
      <ReciboUrl clave={titulo} titulo={titulo} hrefCerrar={cerrar} cerrar={v('liq.recibo.cerrar')} elegido={p.elegido ?? true} pie={pie}>
        <div className="liqp-det">
          {p.mensaje ? <Mensaje m={p.mensaje} /> : null}
          {cuerpo}
        </div>
      </ReciboUrl>
    </div>
  );

  if (lectura.estado === 'error') {
    return marco(
      <Aviso tono="error" acciones={<Enlace href={`${query(p.contexto, p.params)}#detalle-desglose`} tam="sm">{tx('rest.reintentar')}</Enlace>}>{tx('rest.no_se_pudo_leer_este_desglose')}</Aviso>,
    );
  }
  if (lectura.estado === 'no_encontrado') return marco(<p className="muted">{tx('rest.no_encontre_ese_desglose_en_tu')}</p>);

  const d = lectura.detalle;
  const correccion = d.fuera || !p.acciones.corregir || !p.correccion ? null : await p.correccion;
  const motivo = d.retenido
    ? (d.retenido.por === 'neto' ? tx('liqp.det.retenido_neto') : d.retenido.por === 'poliza_provisional' ? tx('rest.retenido_poliza_provisional') : tx('rest.retenido_pide_revision'))
    : null;
  const pie = (
    <>
      {p.hrefPdf && d.pdf ? <a href={p.hrefPdf(d.liquidacionId)} className="btn btn-s"><Icono nombre="eye" />{tx('liqp.det.pdf')}</a> : null}
      {d.descargaUrl ? <a href={d.descargaUrl} download={d.descargaNombre} title={d.descargaNombre} className="btn btn-s"><Icono nombre="download" />{tx('liqp.det.excel')}</a> : null}
      {d.retenido?.liberable ? (
        <form action={p.acciones.liberar}>
          <input type="hidden" name="id" value={d.liquidacionId} />
          <BotonConfirmar
            etiqueta={tx('rest.liberar_envio')} titulo={tx('rest.liberar_el_envio')} etiquetaConfirmar={tx('rest.si_liberar_y_enviar')} tono="normal"
            descripcion={tx('rest.se_enviara_el_desglose_de_la', { bitacora: d.bitacora })} className="btn btn-p"
          />
        </form>
      ) : null}
    </>
  );
  return marco(
    <>
      <div className="row liqp-det-h">
        <b className="liqp-nombre">{d.operador ?? <SinDato texto={tx('liqp.sin_dato')} />}</b>
        {motivo ? <Insignia tono="alerta">{motivo}</Insignia> : null}
        <span className="muted sm">
          {tx('vigia.vista.bitacora')} {d.bitacora} · {`${fechaCorta(d.periodoDesde)} – ${fechaCorta(d.periodoHasta)}`}{d.terminal ? ` · ${d.terminal}` : ''}
        </span>
      </div>
      {d.fuera ? <AvisoFuera fuera={d.fuera} tx={tx} hrefVersion={(id) => `${query(p.contexto, [...p.params, ['des_det', id]])}#detalle-desglose`} /> : null}
      {correccion && p.acciones.corregir ? (
        <SeccionCorreccion lectura={correccion} liquidacionId={d.liquidacionId} bitacora={d.bitacora} corregir={p.acciones.corregir} rotuloRol={ROTULO_ROL_DETALLE} tx={tx} />
      ) : null}
      {d.retenido ? (
        <Tarjeta variante="soft">
          <b>{tx('liqp.det.por_que')}</b><br />
          {tx('rest.este_desglose_no_se_ha_enviado')} {d.retenido.liberable ? tx('rest.si_el_monto_esta_bien_puedes') : tx('rest.corrigelo_en_el_sistema_de_tu')}
        </Tarjeta>
      ) : null}
      <section className="liqp-renglones">
        <h3 className="liqp-h">{tx('liqp.det.desglose')}</h3>
        <TablaRenglones d={d} tx={tx} />
        {d.totalOrigen === 'calculado' ? <p className="muted sm">{tx('rest.tu_sistema_no_mando_su_propio')}</p> : null}
        <p className="muted sm">{d.descargaUrl ? tx('liqp.det.vigencia', { nombre: d.descargaNombre }) : d.sinArchivo ? tx('liqp.det.sin_archivo') : tx('rest.no_se_pudo_preparar_la_descarga')}</p>
      </section>
      <Recorrido d={d} tx={tx} />
      {d.fuera ? null : <Reenviar d={d} accion={p.acciones.reenviar} />}
      {d.excepciones.length > 0 ? (
        <section>
          <h3 className="liqp-h">{tx('vigia.vista.excepciones')}</h3>
          <ListaExcepciones items={d.excepciones} />
        </section>
      ) : null}
      {!d.fuera && p.acciones.cancelar ? <SeccionCancelar liquidacionId={d.liquidacionId} bitacora={d.bitacora} cancelar={p.acciones.cancelar} tx={tx} /> : null}
    </>,
    `${tx('vigia.vista.bitacora')} ${d.bitacora}`, (p.hrefPdf && d.pdf) || d.descargaUrl || d.retenido?.liberable ? pie : null,
  );
}

/** Lo que pide a una persona, de toda la flota, por causa: sin póliza, operador sin alta o sin correo, correcciones pendientes. Vive en «Necesitan atención». */
export async function SeccionExcepciones(p: SeccionExcepcionesProps) {
  const { t: tx } = await getT('agentes');
  const [todas, porTipo] = await Promise.all([p.excepciones, p.porTipo ? p.porTipo.catch(() => null) : Promise.resolve(null)]);
  const lista = todas === null ? null : todas.slice(0, TOPE_EXCEPCIONES);
  const hayMas = todas !== null && todas.length > TOPE_EXCEPCIONES;
  if (lista === null) {
    return (
      <Tarjeta id="excepciones" titulo={tx('f4a.liq.exc_por_causa')} clase="mt">
        <Aviso tono="error" acciones={<Enlace href={`${query(p.contexto)}#excepciones`} tam="sm">{tx('rest.reintentar')}</Enlace>}>{tx('rest.no_se_pudieron_leer_las_excepciones')}</Aviso>
      </Tarjeta>
    );
  }
  const causas = filasPorCausa(porTipo, lista, tx);
  const total = causas.medido ? causas.filas.reduce((a, c) => a + (c.n ?? 0), 0) : null;
  if (lista.length === 0 && (total === null || total === 0)) {
    return (
      <Tarjeta id="excepciones" titulo={tx('f4a.liq.exc_por_causa')} clase="mt">
        <Vacio icono="checkc" titulo={tx('rest.todo_al_corriente')} sub={tx('rest.sin_excepciones_abiertas')} />
      </Tarjeta>
    );
  }
  return (
    <Tarjeta id="excepciones" titulo={tx('f4a.liq.exc_por_causa')} clase="mt"
      accion={<span className="muted sm">{total !== null ? tx('f4a.liq.exc_total', { n: numero(total) }) : tx('f4a.liq.exc_sin_conteo')}</span>}>
      {causas.filas.length > 0 ? (
        <TablaBase<FilaCausa>
          etiqueta={tx('f4a.liq.exc_por_causa')} filas={causas.filas} idFila={(c) => c.tipo}
          columnas={[
            { id: 'causa', titulo: tx('f4a.liq.exc_causa'), principal: true, celda: (c) => <b>{c.titulo}</b> },
            { id: 'n', titulo: tx('f4a.liq.exc_abiertas'), alinear: 'der', celda: (c) => (c.n === null ? '—' : numero(c.n)) },
            { id: 'hacer', titulo: tx('f4a.liq.exc_que_hacer'), celda: (c) => <span className="muted">{c.ayuda}</span> },
          ]}
        />
      ) : null}
      {lista.length > 0 ? (
        <details className="liqp-mas">
          <summary>{tx('f4a.liq.exc_recientes', { n: numero(lista.length) })}</summary>
          {hayMas ? <p className="muted sm">{tx('rest.se_muestran_las_mas_recientes_hay_2', { topeExcepciones: TOPE_EXCEPCIONES })}</p> : null}
          <ul className="liqp-lista">
            {lista.map((x) => {
              const bitacora = typeof x.detalle.bitacora === 'string' ? x.detalle.bitacora : x.claveExterna;
              return (
                <li key={x.id}>
                  <b>{excepcion(tx)[x.tipo]?.titulo ?? x.tipo}</b>{ricoT(tx('rest.e0_bitacora_e0_e1_desde_e1', { bitacora, fechaHoraMx: fechaHoraMx(x.primeraVez) }), { e0: (c) => <span>{c}</span>, e1: (c) => <span className="muted">{c}</span> })}
                  <span className="muted sm liqp-ayuda">{ayudaExcepcion(x.tipo, x.detalle, tx)}</span>
                </li>
              );
            })}
          </ul>
        </details>
      ) : null}
    </Tarjeta>
  );
}

interface FilaCausa { tipo: TipoExcepcion; titulo: string; ayuda: string; n: number | null }

/** Las causas con excepciones abiertas, de más a menos. Con el conteo de la base (`porTipo`), cada causa lleva su total real; sin él,
 *  se agrupan las más recientes y la cifra queda en «—» (no se presenta un recorte como total). */
export function filasPorCausa(porTipo: Partial<Record<TipoExcepcion, number | null>> | null, recientes: ReadonlyArray<{ tipo: TipoExcepcion }>, tx: TAgentes = TR_ES.t): { medido: boolean; filas: FilaCausa[] } {
  const textos = excepcion(tx);
  const medido = porTipo !== null && Object.values(porTipo).every((v) => typeof v === 'number');
  const tipos = porTipo !== null
    ? (Object.keys(porTipo) as TipoExcepcion[]).filter((t) => porTipo[t] !== 0)
    : [...new Set(recientes.map((x) => x.tipo))];
  const filas = tipos.filter((t) => textos[t]).map((t) => ({ tipo: t, titulo: textos[t].titulo, ayuda: textos[t].ayuda, n: porTipo ? (porTipo[t] ?? null) : null }));
  filas.sort((a, b) => (b.n ?? -1) - (a.n ?? -1));
  return { medido, filas };
}
