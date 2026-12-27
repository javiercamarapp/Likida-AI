// ═══════════════════════════════════════════════════════════════════════════
// DECIDIR SOBRE LO QUE «NECESITA ATENCIÓN» (30-nov-2026).
//
// Tres decisiones, desde el detalle de la bandeja:
//   · LIBERAR Y ENVIAR. Retenida ⇒ `liberarEnvio` (crea las entregas `manual`; la de RH entra al lote de su flota, y el correo dice
//     «liberada tras revisión»). Extraordinaria no retenida ⇒ queda revisada y su envío sigue su curso (no había nada detenido).
//     Una excepción sin desglose NO se libera: no hay desglose que enviar; se corrige en el origen. Salvo el cambio de correo retenido
//     (`cambio_correo.ts`): liberarlo es APROBARLO, y solo puede quien administra (`puedeAdministrar`).
//   · DEJAR PENDIENTE, con nota obligatoria.
//   · DESCARTAR, con motivo obligatorio: cierra las excepciones abiertas de la bitácora, pasa a `omitida` lo que siguiera en cola
//     (`pendiente`) y no vuelve a aparecer como «sin revisar».
//
// Permiso: `puedeDecidirAtencion` (dueño, soporte y Nómina y RH). Liberada y descartada son FINALES: una segunda decisión se rechaza
// (`ya_decidida`), así dos personas no se pisan; desde la mig. 1026 (N7) la final se toma con un UPDATE condicionado antes de actuar.
// Toda decisión deja su evento (`reintento_manual` con `detalle.accion`) con actor,
// fecha y nota; la de una excepción, en su `detalle.decisiones`.
// ═══════════════════════════════════════════════════════════════════════════

import { puedeAdministrar, puedeDecidirAtencion } from '@/lib/auth/permisos';
import type { LiquidacionExterna, TipoEvento } from './repo';
import type { Desglose, Excepcion } from './repo_correo';
import type { ResultadoLiberar } from './liberar_envio';
import {
  ACCION_EVENTO, ACCIONES_DECISION, ACCION_MARCA_EXTRAORDINARIA, decisionDeEvento, decisionesDeExcepcion, esEstadoFinal, estadoDeDecisiones,
  esCambioDeCorreo, esCorreoReemplazado, esExcepcionSinDesglose, liberablesSinRegla, TIPO_SIN_DATO, TOPE_LIBERAR_EN_BLOQUE, type AccionDecision, type DecisionRegistrada, type ItemAtencion,
} from './atencion';
import { sinCorreoPropuesto } from './cambio_correo';

export type ObjetivoAtencion = { tipo: 'liquidacion'; id: string } | { tipo: 'excepcion'; id: number };

export type MotivoRechazoDecision =
  | 'sin_permiso' | 'correo_no_disponible' | 'nota_obligatoria' | 'no_encontrada' | 'ya_decidida' | 'no_aplica' | 'no_disponible' | 'conflicto'
  | Extract<ResultadoLiberar, { estado: 'rechazado' }>['motivo'];

export type ResultadoDecision =
  | { estado: 'ok'; accion: AccionDecision; /** Se aprobó un cambio de correo, no un envío. */ correo?: true }
  | { estado: 'rechazado'; motivo: MotivoRechazoDecision };

export const NOTA_MAXIMA = 500;
export const MOTIVO_OMISION_DESCARTE = 'omitida: descartada tras revisión';

export interface DependenciasDecision {
  leerLiquidacion: (tenantId: string, id: string) => Promise<LiquidacionExterna | null>;
  /** `null` = no se pudo leer; `{ desglose: null }` = no hay encabezado. */
  leerDesglose: (tenantId: string, id: string) => Promise<{ desglose: Desglose | null } | null>;
  /** Los eventos de decisión y de marca de esta liquidación (`detalle.accion`). `null` = no se pudo leer. */
  eventos: (tenantId: string, id: string) => Promise<Array<{ detalle: Record<string, unknown>; creadoEn: string }> | null>;
  liberar: (tenantId: string, id: string, actor: { userId: string; rol: string; nota?: string | null }) => Promise<ResultadoLiberar>;
  registrarEvento: (tenantId: string, id: string, tipo: TipoEvento, detalle: Record<string, unknown>) => Promise<void>;
  excepcionesAbiertas: (tenantId: string, clave: string) => Promise<Excepcion[] | null>;
  resolverExcepcion: (tenantId: string, id: number, ahora: Date) => Promise<boolean>;
  omitirPendientes: (tenantId: string, ids: string[], motivo: string) => Promise<number>;
  leerExcepcion: (tenantId: string, id: number) => Promise<Excepcion | null>;
  anotarDecisionExcepcion: (tenantId: string, x: Excepcion, decision: Record<string, unknown>, cerrar: boolean, ahora: Date) => Promise<boolean>;
  /** 1040: al descartar una corrección pendiente, borra la versión propuesta. Opcional (pruebas). */
  borrarPropuesta?: (tenantId: string, clave: string, hasta: Date) => Promise<void>;
  /** N7: toma la decisión final con un UPDATE condicionado. `false` = otra persona ya la tomó; `null` = sin candado (base sin 1026). */
  tomarDecisionFinal?: (tenantId: string, id: string, accion: 'liberar' | 'descartar', ahora: Date) => Promise<boolean | null>;
  /** N7: la suelta si la acción tomada no se completó. */
  soltarDecisionFinal?: (tenantId: string, id: string, accion: 'liberar' | 'descartar') => Promise<void>;
  /** ¿El correo propuesto se puede usar? `false` = ya es de otro operador o ya rebotó. Lanza si no se pudo leer. */
  correoDisponible?: (tenantId: string, operadorId: string, correo: string) => Promise<boolean>;
  guardarCorreo?: (tenantId: string, operadorId: string, correo: string) => Promise<void>;
  auditar?: (tenantId: string, operadorId: string, accion: string, detalle: Record<string, unknown>) => Promise<unknown>;
  ahora: () => Date;
}

/** Función (no constante): se arman al llamar, sin tocar la base al importar. */
export async function dependenciasDecisionPorOmision(): Promise<DependenciasDecision> {
  const [repo, rc, lib] = await Promise.all([import('./repo'), import('./repo_correo'), import('./liberar_envio')]);
  return {
    leerLiquidacion: repo.leerPorId,
    leerDesglose: async (t, id) => { const l = await rc.leerDesglose(t, id); return l.ok ? { desglose: l.valor } : null; },
    eventos: async (t, id) => {
      try { return await rc.leerEventosAtencionDe(t, [id], [...ACCIONES_DECISION, ACCION_MARCA_EXTRAORDINARIA]); } catch { return null; }
    },
    liberar: (t, id, actor) => lib.liberarEnvio(t, id, actor),
    registrarEvento: repo.registrarEvento,
    excepcionesAbiertas: async (t, clave) => { const l = await rc.listarExcepciones(t, { clave, limite: 100 }); return l.ok ? l.valor : null; },
    resolverExcepcion: rc.resolverExcepcion,
    omitirPendientes: rc.omitirEntregasPendientes,
    leerExcepcion: rc.leerExcepcionPorId,
    anotarDecisionExcepcion: rc.anotarDecisionExcepcion,
    borrarPropuesta: async (t, clave, hasta) => {
      const l = await repo.buscarPorClave(t, clave);
      if (l) await rc.borrarPropuestaCorreccion(t, l.id, hasta);
    },
    tomarDecisionFinal: rc.tomarDecisionFinal,
    soltarDecisionFinal: rc.soltarDecisionFinal,
    correoDisponible: async (t, operadorId, correo) => {
      const [duenos, rebotados] = await Promise.all([repo.leerOperadoresConCorreo(t, 'correo', [correo]), repo.correosRebotados(t, [correo])]);
      return rebotados.length === 0 && !duenos.some((o) => o.id !== operadorId);
    },
    guardarCorreo: (t, operadorId, correo) => rc.guardarContactoOperador(t, operadorId, { correo }),
    auditar: rc.auditarCorreoOperador,
    ahora: () => new Date(),
  };
}

const rechazo = (motivo: MotivoRechazoDecision): ResultadoDecision => ({ estado: 'rechazado', motivo });

/** Limpia la nota: sin espacios de más, recortada a `NOTA_MAXIMA`. Vacía = `null`. */
export function limpiarNota(nota: string | null | undefined): string | null {
  const t = (nota ?? '').replace(/\s+/g, ' ').trim().slice(0, NOTA_MAXIMA);
  return t === '' ? null : t;
}

export async function decidirAtencion(
  tenantId: string, objetivo: ObjetivoAtencion, accion: AccionDecision, actor: { userId: string; rol: string }, notaCruda: string | null,
  deps: DependenciasDecision,
): Promise<ResultadoDecision> {
  if (!puedeDecidirAtencion(actor.rol)) return rechazo('sin_permiso');
  const nota = limpiarNota(notaCruda);
  if ((accion === 'pendiente' || accion === 'descartar') && !nota) return rechazo('nota_obligatoria');
  return objetivo.tipo === 'liquidacion'
    ? decidirLiquidacion(tenantId, objetivo.id, accion, actor, nota, deps)
    : decidirExcepcion(tenantId, objetivo.id, accion, actor, nota, deps);
}

async function decidirLiquidacion(
  tenantId: string, id: string, accion: AccionDecision, actor: { userId: string; rol: string }, nota: string | null, deps: DependenciasDecision,
): Promise<ResultadoDecision> {
  const liq = await deps.leerLiquidacion(tenantId, id);
  if (!liq) return rechazo('no_encontrada');
  if (liq.fueraDeTotales) return rechazo(liq.fueraDeTotales === 'cancelada' ? 'cancelada' : 'reemplazado');
  const [cab, eventos] = await Promise.all([deps.leerDesglose(tenantId, id), deps.eventos(tenantId, id)]);
  if (!cab || !eventos) return rechazo('no_disponible');
  if (!cab.desglose) return rechazo('no_encontrada');
  const decisiones = eventos.map(decisionDeEvento).filter((d): d is DecisionRegistrada => d !== null);
  if (esEstadoFinal(estadoDeDecisiones(decisiones))) return rechazo('ya_decidida');
  const retenida = cab.desglose.retenidaMotivo !== null;
  const extraordinaria = eventos.some((e) => e.detalle.accion === ACCION_MARCA_EXTRAORDINARIA);
  if (!retenida && !extraordinaria) return rechazo('no_aplica');
  const base = { canal: 'correo', actor: actor.userId, rol: actor.rol, ...(nota ? { nota } : {}) };

  if (accion === 'pendiente') {
    await deps.registrarEvento(tenantId, id, 'reintento_manual', { ...base, accion: ACCION_EVENTO.pendiente });
    return { estado: 'ok', accion };
  }

  // N7 (re-auditoría 1-dic-2026): la decisión FINAL se toma con un UPDATE condicionado ANTES de cualquier efecto. Un «liberar» y un
  // «descartar» simultáneos ya no pasan los dos: el que llega segundo recibe `ya_decidida`.
  const abiertas = accion === 'descartar' ? await deps.excepcionesAbiertas(tenantId, liq.claveExterna) : null;
  if (accion === 'descartar' && !abiertas) return rechazo('no_disponible');
  if (deps.tomarDecisionFinal) {
    const tomada = await deps.tomarDecisionFinal(tenantId, id, accion, deps.ahora());
    if (tomada === false) return rechazo('ya_decidida');
  }
  const soltar = async () => { if (deps.soltarDecisionFinal) await deps.soltarDecisionFinal(tenantId, id, accion).catch(() => undefined); };

  if (accion === 'liberar') {
    if (retenida) {
      let r: ResultadoLiberar;
      try { r = await deps.liberar(tenantId, id, { ...actor, nota }); } catch (err) { await soltar(); throw err; }
      if (r.estado !== 'liberado') await soltar();
      return r.estado === 'liberado' ? { estado: 'ok', accion } : rechazo(r.motivo);
    }
    // Extraordinaria no retenida: su envío nunca se detuvo; la decisión la deja revisada.
    await deps.registrarEvento(tenantId, id, 'reintento_manual', { ...base, accion: ACCION_EVENTO.liberar, extraordinaria: true });
    return { estado: 'ok', accion };
  }

  // Descartar: primero lo que sigue en cola NO sale; luego se cierran sus excepciones; al final el evento (la decisión visible).
  const omitidas = await deps.omitirPendientes(tenantId, [id], MOTIVO_OMISION_DESCARTE);
  const ahora = deps.ahora();
  let cerradas = 0;
  for (const x of abiertas ?? []) if (await deps.resolverExcepcion(tenantId, x.id, ahora)) cerradas += 1;
  await deps.registrarEvento(tenantId, id, 'reintento_manual', { ...base, accion: ACCION_EVENTO.descartar, omitidas, excepcionesCerradas: cerradas });
  return { estado: 'ok', accion };
}

async function decidirExcepcion(
  tenantId: string, id: number, accion: AccionDecision, actor: { userId: string; rol: string }, nota: string | null, deps: DependenciasDecision,
): Promise<ResultadoDecision> {
  const x = await deps.leerExcepcion(tenantId, id);
  if (!x || !esExcepcionSinDesglose(x)) return rechazo('no_encontrada');
  if (x.resueltaEn !== null || esEstadoFinal(estadoDeDecisiones(decisionesDeExcepcion(x.detalle)))) return rechazo('ya_decidida');
  if (esCambioDeCorreo(x)) return decidirCambioDeCorreo(tenantId, x, accion, actor, nota, deps);
  // Sin desglose no hay nada que enviar: se corrige en el sistema de origen y vuelve a llegar.
  // El aviso de correo reemplazado tampoco envía nada: «liberar» es darlo por visto.
  const visto = accion === 'liberar' && esCorreoReemplazado(x);
  if (accion === 'liberar' && !visto) return rechazo('no_aplica');
  const decision = { accion, actor: actor.userId, rol: actor.rol, nota, en: deps.ahora().toISOString() };
  const ok = await deps.anotarDecisionExcepcion(tenantId, x, decision, visto || accion === 'descartar', deps.ahora());
  if (ok && accion === 'descartar' && x.tipo === 'correccion_pendiente' && deps.borrarPropuesta) await deps.borrarPropuesta(tenantId, x.claveExterna, deps.ahora());
  return ok ? { estado: 'ok', accion } : rechazo('conflicto');
}

/** Aprobar guarda el correo que se vio en pantalla; descartar deja el registrado. Las dos borran el propuesto de la excepción. */
async function decidirCambioDeCorreo(
  tenantId: string, x: Excepcion, accion: AccionDecision, actor: { userId: string; rol: string }, nota: string | null, deps: DependenciasDecision,
): Promise<ResultadoDecision> {
  const ahora = deps.ahora();
  const decision = { accion, actor: actor.userId, rol: actor.rol, nota, en: ahora.toISOString() };
  if (accion === 'pendiente') return (await deps.anotarDecisionExcepcion(tenantId, x, decision, false, ahora)) ? { estado: 'ok', accion } : rechazo('conflicto');
  if (!puedeAdministrar(actor.rol)) return rechazo('sin_permiso');
  const operadorId = typeof x.detalle.operadorId === 'string' ? x.detalle.operadorId : '';
  const correo = typeof x.detalle.correoPropuesto === 'string' ? x.detalle.correoPropuesto : '';
  if (accion === 'liberar') {
    if (!operadorId || !correo || !deps.correoDisponible || !deps.guardarCorreo) return rechazo('no_aplica');
    if (!(await deps.correoDisponible(tenantId, operadorId, correo))) return rechazo('correo_no_disponible');
  }
  // La decisión se toma primero (condicionada a que siga abierta e igual): dos personas no se pisan. Si guardar fallara, el siguiente
  // envío del origen vuelve a proponer el cambio.
  if (!(await deps.anotarDecisionExcepcion(tenantId, sinCorreoPropuesto(x), decision, true, ahora))) return rechazo('conflicto');
  if (accion === 'liberar') await deps.guardarCorreo!(tenantId, operadorId, correo);
  await deps.auditar?.(tenantId, operadorId, accion === 'liberar' ? 'operador.cambio_correo_aprobado' : 'operador.cambio_correo_descartado',
    { excepcion: x.id, actor: actor.userId, rol: actor.rol });
  return { estado: 'ok', accion, ...(accion === 'liberar' ? { correo: true as const } : {}) };
}

export type ResultadoBloque =
  | { estado: 'ok'; liberadas: number; rechazadas: number; restantes: number }
  | { estado: 'rechazado'; motivo: 'sin_permiso' | 'nada_que_liberar' };

/**
 * Liberar y enviar, de un solo gesto, TODAS las retenidas cuyo único motivo es «tipo de operador sin regla» (hasta `TOPE_LIBERAR_EN_BLOQUE`
 * por gesto). No cambia la política: es el mismo `decidirAtencion(…, 'liberar')` de una en una —mismo permiso, mismo candado de decisión
 * final N7, mismos destinatarios, mismo evento con actor y nota—, así que una que ya no se puede liberar (sin destinatarios, ya decidida,
 * omitida por corte) solo se cuenta como rechazada y NO frena a las demás. El llamador pasa los renglones recién leídos de la bandeja:
 * la elegibilidad se recalcula aquí, nunca viene del navegador.
 */
export async function liberarSinReglaEnBloque(
  tenantId: string, tipo: string, items: ReadonlyArray<ItemAtencion>, actor: { userId: string; rol: string }, notaCruda: string | null, deps: DependenciasDecision,
): Promise<ResultadoBloque> {
  if (!puedeDecidirAtencion(actor.rol)) return { estado: 'rechazado', motivo: 'sin_permiso' };
  // R4: el tipo es OBLIGATORIO y explícito; «(sin tipo)» o vacío no libera nada.
  if (tipo.trim() === '' || tipo === TIPO_SIN_DATO) return { estado: 'rechazado', motivo: 'nada_que_liberar' };
  const { ids } = liberablesSinRegla(items, tipo);
  if (ids.length === 0) return { estado: 'rechazado', motivo: 'nada_que_liberar' };
  const lote = ids.slice(0, TOPE_LIBERAR_EN_BLOQUE);
  const nota = limpiarNota(notaCruda) ?? `Liberada en bloque: tipo de operador sin regla (${tipo})`;
  let liberadas = 0;
  let rechazadas = 0;
  for (const id of lote) {
    try {
      const r = await decidirAtencion(tenantId, { tipo: 'liquidacion', id }, 'liberar', actor, nota, deps);
      if (r.estado === 'ok') liberadas += 1; else rechazadas += 1;
    } catch {
      rechazadas += 1;
    }
  }
  return { estado: 'ok', liberadas, rechazadas, restantes: ids.length - lote.length };
}
