// ═══════════════════════════════════════════════════════════════════════════
// CORREGIR Y CANCELAR UNA BITÁCORA DESDE EL PANEL (mig. 1040).
//
// CORREGIR. Cuando el sistema de la flota reenvía una bitácora con otras cifras, `recibirDesglose` guarda esa versión en privado y abre
// `correccion_pendiente`. Aquí se arma la comparación (qué vale hoy, qué valdría y a quién le llegaría) y, con motivo y confirmación, se
// aplica por el MISMO camino que la API (`recibirDesglose` con `correccion`): nada se recalcula ni se reescribe aparte.
//   · Se confirma la versión que se VIO: si llegó otra entre tanto, la huella no coincide y no se aplica nada.
//
// CANCELAR. La base (RPC `cancelar_liquidacion_externa`) la saca de totales, omite lo pendiente y deja quién, cuándo y por qué, en una
// transacción. Cancelar aquí NO revierte un pago hecho en otro sistema (la pantalla lo dice). A quien ya la recibió por correo se le avisa,
// sin importes ni motivo, desde el cron (`avisarCancelaciones`): así también cubre un correo que iba saliendo en ese instante.
//
// Permiso de las dos: `puedeMandarCorreccion` (quien administra). Nómina y RH no.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import type { Correo } from '@/lib/correo/plantilla';
import type { OpcionesEnvio, ResultadoEnvio } from '@/lib/correo/enviar';
import { DatoInvalido } from '../errores';
import { ACCION_AVISO_CANCELACION } from './atencion';
import { puedeMandarCorreccion } from './correccion_permiso';
import { conceptosLegibles, type RenglonLegible } from './conceptos_legibles';
import { aLiquidacionExterna, bitacoraVisible, validarDesgloseBitacora, type DesgloseBitacora } from './desglose_contrato';
import type { OpcionesDesglose, ResultadoDesglose } from './desglose_recibir';
import type { LiquidacionExterna, ResultadoCancelacion, TipoEvento } from './repo';
import type { ConfigCorreo, EntregaCorreo, EventoAtencion, PropuestaCorreccion } from './repo_correo';

export const MOTIVO_MINIMO = 3;
export const MOTIVO_MAXIMO = 300;
/** Cuántos días se busca a quién avisar de una cancelación (el correo que iba saliendo termina en minutos; el margen cubre un envío apagado). */
export const DIAS_AVISO_CANCELACION = 15;
const DIA_MS = 24 * 3600_000;

export interface ActorPanel { userId: string; rol: string }

export interface DependenciasCorregir {
  ahora: () => Date;
  leerLiquidacion: (tenantId: string, id: string) => Promise<LiquidacionExterna | null>;
  /** De la original a la corrección más nueva. */
  versiones: (tenantId: string, clave: string) => Promise<LiquidacionExterna[]>;
  leerPropuesta: (tenantId: string, liquidacionId: string) => Promise<PropuestaCorreccion | null>;
  leerConfig: (tenantId: string) => Promise<ConfigCorreo | null>;
  recibir: (tenantId: string, d: DesgloseBitacora, op: OpcionesDesglose) => Promise<ResultadoDesglose>;
  cancelar: (tenantId: string, id: string, actor: string, motivo: string, ahora: Date) => Promise<ResultadoCancelacion>;
}

export async function dependenciasCorregirPorOmision(): Promise<DependenciasCorregir> {
  const [repo, rc, dr] = await Promise.all([import('./repo'), import('./repo_correo'), import('./desglose_recibir')]);
  return {
    ahora: () => new Date(),
    leerLiquidacion: repo.leerPorId,
    versiones: repo.versionesDe,
    leerPropuesta: rc.leerPropuestaCorreccion,
    leerConfig: async (t) => { const c = await rc.leerConfigCorreo(t); return c.ok ? c.valor : null; },
    recibir: (t, d, op) => dr.recibirDesglose(t, d, undefined, op),
    cancelar: repo.cancelarLiquidacionExterna,
  };
}

// ── Vista previa ────────────────────────────────────────────────────────────

/** Un renglón que cambia: `null` = no estaba en esa versión. Los que no cambian no se listan. */
export interface CambioRenglon { tipo: 'percepcion' | 'deduccion'; descripcion: string; antes: number | null; despues: number | null }
type Renglones = { percepciones: RenglonLegible[]; deducciones: RenglonLegible[] };

const centavos = (n: number): number => Math.round(n * 100);

/** Qué renglones cambian entre dos versiones, por tipo y concepto (los repetidos se suman). Pura. */
export function compararVersiones(antes: Renglones, despues: Renglones): CambioRenglon[] {
  const salida: CambioRenglon[] = [];
  for (const [tipo, a, b] of [['percepcion', antes.percepciones, despues.percepciones], ['deduccion', antes.deducciones, despues.deducciones]] as const) {
    const sumar = (xs: RenglonLegible[]) => {
      const m = new Map<string, number>();
      for (const x of xs) m.set(x.descripcion, (m.get(x.descripcion) ?? 0) + centavos(x.monto));
      return m;
    };
    const [ma, mb] = [sumar(a), sumar(b)];
    for (const descripcion of new Set([...ma.keys(), ...mb.keys()])) {
      const [x, y] = [ma.get(descripcion), mb.get(descripcion)];
      if (x !== y) salida.push({ tipo, descripcion, antes: x === undefined ? null : x / 100, despues: y === undefined ? null : y / 100 });
    }
  }
  return salida;
}

export interface VistaCorreccion {
  /** Lo que se confirma: si al aplicar la propuesta ya es otra, no se aplica. */
  huella: string;
  recibidaEn: string;
  moneda: 'MXN' | 'USD';
  netoAntes: number;
  netoDespues: number;
  cambios: CambioRenglon[];
  periodoAntes: { desde: string; hasta: string };
  periodoDespues: { desde: string; hasta: string };
  operadorDespues: string;
  /** A quién le llegaría. Vacío con `retenida` u `omitida`: se guarda y no sale a nadie. */
  destinatarios: Array<{ rol: string; correo: string }>;
  retenida: boolean;
  omitida: boolean;
}

export type LecturaCorreccion =
  | { estado: 'sin_propuesta' }
  /** Hay versión nueva, pero hoy no se puede aplicar. */
  | { estado: 'bloqueada'; por: 'sin_poliza' | 'operador_no_encontrado' }
  | { estado: 'error' }
  | { estado: 'ok'; vista: VistaCorreccion };

/** La propuesta vigente de la bitácora a la que pertenece `id` (cualquiera de sus versiones), revalidada. */
async function leerParaCorregir(tenantId: string, id: string, deps: DependenciasCorregir) {
  const liq = await deps.leerLiquidacion(tenantId, id);
  if (!liq) return { estado: 'no_encontrada' as const };
  const versiones = await deps.versiones(tenantId, liq.claveExterna);
  const original = versiones[0];
  const vigente = versiones[versiones.length - 1];
  if (!original || !vigente) return { estado: 'no_encontrada' as const };
  if (versiones.some((v) => v.fueraDeTotales === 'cancelada')) return { estado: 'cancelada' as const };
  const propuesta = await deps.leerPropuesta(tenantId, original.id);
  if (!propuesta) return { estado: 'sin_propuesta' as const };
  return { estado: 'ok' as const, vigente, propuesta, desglose: validarDesgloseBitacora(propuesta.desglose) };
}

const opcionesDe = (p: PropuestaCorreccion, motivo: string, actor: string): OpcionesDesglose =>
  ({ ...(p.sistemaOrigen ? { sistemaOrigen: p.sistemaOrigen } : {}), correccion: { motivo, actor } });

/** La comparación que se confirma. Solo lee: `recibirDesglose` corre en simulación, con las mismas reglas que al aplicar. */
export async function prepararCorreccion(tenantId: string, id: string, depsEntrada?: DependenciasCorregir): Promise<LecturaCorreccion> {
  try {
    const deps = depsEntrada ?? await dependenciasCorregirPorOmision();
    const l = await leerParaCorregir(tenantId, id, deps);
    if (l.estado !== 'ok') return { estado: 'sin_propuesta' };
    const { vigente, propuesta, desglose } = l;
    const r = await deps.recibir(tenantId, desglose, { ...opcionesDe(propuesta, 'vista previa', 'panel'), simular: true });
    if (r.estado === 'sin_poliza' || r.estado === 'operador_no_encontrado') return { estado: 'bloqueada', por: r.estado };
    if (r.estado !== 'simulada') return { estado: 'sin_propuesta' };
    const nueva = aLiquidacionExterna(desglose, { sistemaOrigen: propuesta.sistemaOrigen ?? 'panel' }).liquidacion;
    const config = await deps.leerConfig(tenantId);
    const tipo = desglose.tipoOperador ?? null;
    return {
      estado: 'ok',
      vista: {
        huella: propuesta.huella, recibidaEn: propuesta.recibidaEn, moneda: vigente.moneda, netoAntes: vigente.total, netoDespues: nueva.total,
        cambios: compararVersiones(conceptosLegibles(vigente.conceptos, tipo, config), conceptosLegibles(nueva.conceptos, tipo, config)),
        periodoAntes: { desde: vigente.periodoDesde, hasta: vigente.periodoHasta }, periodoDespues: { desde: desglose.desde, hasta: desglose.hasta },
        operadorDespues: desglose.operador.nombre ?? desglose.operador.numeroEmpleado,
        destinatarios: r.destinatarios ?? [], retenida: r.retenida, omitida: r.omitida !== null,
      },
    };
  } catch (e) {
    logger.error('liqcorreo.correccion_vista_previa', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return { estado: 'error' };
  }
}

// ── Aplicar y cancelar ──────────────────────────────────────────────────────

export type MotivoRechazoPanel =
  | 'sin_permiso' | 'motivo_obligatorio' | 'no_encontrada' | 'sin_propuesta' | 'version_cambio' | 'cancelada' | 'reemplazado' | 'sin_poliza'
  | 'operador_no_encontrado' | 'dato_invalido';

export type ResultadoCorregir =
  | { estado: 'corregida'; liquidacionId: string; retenida: boolean; entregas: number }
  | { estado: 'rechazado'; motivo: MotivoRechazoPanel };
export type ResultadoCancelar =
  | ({ estado: 'cancelada' } & Omit<ResultadoCancelacion, 'resultado'>)
  | { estado: 'ya_cancelada' }
  | { estado: 'rechazado'; motivo: MotivoRechazoPanel };

/** El motivo sin espacios de más; `null` si no alcanza el mínimo. */
export function limpiarMotivo(crudo: string | null | undefined): string | null {
  const t = (crudo ?? '').replace(/\s+/g, ' ').trim().slice(0, MOTIVO_MAXIMO).trim();
  return t.length >= MOTIVO_MINIMO ? t : null;
}

/** La base rechazó la corrección porque alguien canceló la bitácora en ese instante (disparador de la 1040). */
const esCancelada = (e: unknown): boolean => /liquidacion_cancelada/.test(e instanceof Error ? e.message : String(e));

export async function aplicarCorreccion(
  tenantId: string, id: string, huellaVista: string, motivoCrudo: string | null, actor: ActorPanel, depsEntrada?: DependenciasCorregir,
): Promise<ResultadoCorregir> {
  const no = (motivo: MotivoRechazoPanel): ResultadoCorregir => ({ estado: 'rechazado', motivo });
  if (!puedeMandarCorreccion(actor.rol)) return no('sin_permiso');
  const motivo = limpiarMotivo(motivoCrudo);
  if (!motivo) return no('motivo_obligatorio');
  const deps = depsEntrada ?? await dependenciasCorregirPorOmision();
  const l = await leerParaCorregir(tenantId, id, deps);
  if (l.estado !== 'ok') return no(l.estado);
  if (l.propuesta.huella !== huellaVista) return no('version_cambio');
  let r: ResultadoDesglose;
  try {
    r = await deps.recibir(tenantId, l.desglose, opcionesDe(l.propuesta, motivo, actor.userId));
  } catch (e) {
    if (esCancelada(e)) return no('cancelada');
    if (!(e instanceof DatoInvalido)) throw e;
    // Cancelada entre la lectura y la recepción, o tope de correcciones: se vuelve a mirar para decir cuál.
    return no((await deps.versiones(tenantId, l.vigente.claveExterna)).some((v) => v.fueraDeTotales === 'cancelada') ? 'cancelada' : 'dato_invalido');
  }
  switch (r.estado) {
    case 'creada': return { estado: 'corregida', liquidacionId: r.liquidacionId, retenida: r.retenida, entregas: r.entregas };
    // Doble clic, o la misma corrección por la API: ya está aplicada y no se duplicó.
    case 'idempotente': return { estado: 'corregida', liquidacionId: r.liquidacionId, retenida: false, entregas: 0 };
    case 'sin_poliza': case 'operador_no_encontrado': return no(r.estado);
    default: return no('sin_propuesta');
  }
}

export async function cancelarLiquidacion(
  tenantId: string, id: string, motivoCrudo: string | null, actor: ActorPanel, depsEntrada?: DependenciasCorregir,
): Promise<ResultadoCancelar> {
  if (!puedeMandarCorreccion(actor.rol)) return { estado: 'rechazado', motivo: 'sin_permiso' };
  const motivo = limpiarMotivo(motivoCrudo);
  if (!motivo) return { estado: 'rechazado', motivo: 'motivo_obligatorio' };
  const deps = depsEntrada ?? await dependenciasCorregirPorOmision();
  const { resultado, ...cuentas } = await deps.cancelar(tenantId, id, actor.userId, motivo, deps.ahora());
  switch (resultado) {
    case 'cancelada': return { estado: 'cancelada', ...cuentas };
    case 'ya_cancelada': return { estado: 'ya_cancelada' };
    case 'reemplazada': return { estado: 'rechazado', motivo: 'reemplazado' };
    default: return { estado: 'rechazado', motivo: 'no_encontrada' };
  }
}

// ── El aviso a quien ya la recibió ──────────────────────────────────────────

export interface DependenciasAvisoCancelacion {
  ahora: () => Date;
  leerConfig: (tenantId: string) => Promise<ConfigCorreo | null>;
  canceladasDesde: (tenantId: string, desde: string) => Promise<LiquidacionExterna[]>;
  versiones: (tenantId: string, clave: string) => Promise<LiquidacionExterna[]>;
  /** `null` = no se pudo leer. */
  entregas: (tenantId: string, liquidacionId: string) => Promise<EntregaCorreo[] | null>;
  /** El número de bitácora que conoce el operador. */
  bitacora: (tenantId: string, l: LiquidacionExterna) => Promise<string>;
  avisos: (tenantId: string, ids: string[]) => Promise<EventoAtencion[]>;
  registrarEvento: (tenantId: string, liquidacionId: string, tipo: TipoEvento, detalle?: Record<string, unknown>) => Promise<void>;
  enviar: (para: string[], correo: Correo, op: OpcionesEnvio) => Promise<ResultadoEnvio>;
  /** Remitente y «Responder a» de los desgloses de la flota. */
  opcionesEnvio: (c: ConfigCorreo) => Partial<OpcionesEnvio>;
  /** ¿Ya abrió la ventana de envío de hoy? */
  enVentana: (ahora: Date, c: ConfigCorreo) => boolean;
}

export async function dependenciasAvisoCancelacionPorOmision(): Promise<DependenciasAvisoCancelacion> {
  const [repo, rc, ec, envio, rem] = await Promise.all([
    import('./repo'), import('./repo_correo'), import('./entrega_correo'), import('@/lib/correo/enviar'), import('./remitente_flota_correo'),
  ]);
  return {
    ahora: () => new Date(),
    leerConfig: async (t) => { const c = await rc.leerConfigCorreo(t); return c.ok ? c.valor : null; },
    canceladasDesde: repo.leerCanceladasDesde,
    versiones: repo.versionesDe,
    entregas: async (t, id) => { const l = await rc.entregasDe(t, id); return l.ok ? l.valor : null; },
    bitacora: async (t, l) => {
      const d = await rc.leerDesglose(t, l.id);
      return d.ok && d.valor ? bitacoraVisible(d.valor) : ec.bitacoraDeClave(l.claveExterna);
    },
    avisos: (t, ids) => rc.leerEventosAtencionDe(t, ids, [ACCION_AVISO_CANCELACION]),
    registrarEvento: repo.registrarEvento,
    enviar: envio.enviarCorreo,
    opcionesEnvio: (c) => {
      const remitente = rem.correoEmisorDeFlota(c.remitenteCorreo) ?? ec.REMITENTE_LOTE_RH;
      return { remitenteCorreo: remitente, replyTo: ec.responderADeFlota(c) ?? ec.REMITENTE_LOTE_RH, sobrio: true, ...ec.opcionNombreRemitente(c) };
    },
    enVentana: (ahora, c) => { const abre = ec.inicioVentanaHoy(ahora, c.enviarDesdeHora); return !abre || ahora.getTime() >= abre.getTime(); },
  };
}

/** El correo de cancelación: sin importes y sin el motivo (es de la oficina). Puro. */
export function armarCorreoCancelacion(bitacora: string): Correo {
  return {
    asunto: `CANCELACIÓN: desglose de pago de la bitácora ${bitacora}`,
    avance: `El desglose de la bitácora ${bitacora} quedó sin efecto.`,
    titulo: 'Desglose de pago cancelado',
    parrafos: [
      `El desglose de pago de la bitácora ${bitacora} que recibiste antes quedó sin efecto. No lo tomes en cuenta.`,
      'Si tienes dudas, responde a este correo.',
    ],
    porQueLoRecibes: 'Recibes este correo porque antes se te envió el desglose de esta bitácora.',
  };
}

const LLEGO = new Set<EntregaCorreo['estado']>(['enviada', 'entregada', 'queja']);
const huellaCorreo = (correo: string): string => createHash('sha256').update(correo).digest('hex').slice(0, 12);

export interface ResumenAvisoCancelacion { avisados: number; fallidos: number }

/**
 * Avisa UNA vez a cada dirección que recibió la bitácora cancelada (cualquiera de sus versiones). Corre en cada pasada del cron: el evento
 * guarda la huella de la dirección avisada (nunca el correo) y la llave de idempotencia del proveedor cubre el corte entre enviar y anotar.
 */
export async function avisarCancelaciones(tenantId: string, depsEntrada?: DependenciasAvisoCancelacion): Promise<ResumenAvisoCancelacion> {
  const r: ResumenAvisoCancelacion = { avisados: 0, fallidos: 0 };
  const deps = depsEntrada ?? await dependenciasAvisoCancelacionPorOmision();
  const ahora = deps.ahora();
  const canceladas = await deps.canceladasDesde(tenantId, new Date(ahora.getTime() - DIAS_AVISO_CANCELACION * DIA_MS).toISOString());
  if (canceladas.length === 0) return r;
  const config = await deps.leerConfig(tenantId);
  if (!config || !config.activa || config.canal === 'whatsapp' || !deps.enVentana(ahora, config)) return r;
  const avisados = new Set((await deps.avisos(tenantId, canceladas.map((c) => c.id))).map((e) => `${e.liquidacionId}|${String(e.detalle.destino ?? '')}`));
  for (const c of canceladas) {
    const correos = new Set<string>();
    for (const v of await deps.versiones(tenantId, c.claveExterna)) {
      const entregas = await deps.entregas(tenantId, v.id);
      if (!entregas) throw new Error('liqcorreo.cancelacion: no se pudieron leer las entregas');
      for (const e of entregas) if (LLEGO.has(e.estado)) correos.add(e.correo.trim().toLowerCase());
    }
    const faltan = [...correos].filter((x) => !avisados.has(`${c.id}|${huellaCorreo(x)}`));
    if (faltan.length === 0) continue;
    const correo = armarCorreoCancelacion(await deps.bitacora(tenantId, c));
    for (const para of faltan) {
      const destino = huellaCorreo(para);
      const res = await deps.enviar([para], correo, { ...deps.opcionesEnvio(config), tenantId, idempotencyKey: `liqcancel:${c.id}:${destino}` });
      if (!res.ok) {
        r.fallidos += 1;
        logger.warn('liqcorreo.cancelacion_no_avisada', { tenantId, liquidacion: c.id, motivo: res.motivo });
        // Sin cuota no sale ninguna más hoy: la siguiente pasada continúa donde se quedó.
        if (res.motivo === 'rechazado' && res.cuota) return r;
        continue;
      }
      await deps.registrarEvento(tenantId, c.id, 'aviso_oficina', { accion: ACCION_AVISO_CANCELACION, destino, correo: res.id });
      r.avisados += 1;
    }
  }
  return r;
}
