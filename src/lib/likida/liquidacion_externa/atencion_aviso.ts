// ═══════════════════════════════════════════════════════════════════════════
// LA FASE «NECESITAN ATENCIÓN» DEL CRON DE LIQUIDACIONES (30-nov-2026).
//
// Por cada flota con el desglose por correo, en cada pasada del cron (`/api/cron/liquidaciones-externas`, maxDuration 60 s):
//
//   1. MARCA las extraordinarias de lo que llegó en las últimas `HORAS_MARCA` horas: lee de una vez lo reciente y el historial de
//      SUS operadores (una consulta por tanda de 100 operadores, nunca una por bitácora), evalúa en memoria (`evaluarLote`) y deja
//      la marca como evento (`aviso_oficina` con `detalle.accion = 'marca_extraordinaria'`) SOLO en las que no la tenían. Marcar no
//      retiene: el desglose sigue su envío.
//   2. AVISA al encargado: si hay bitácoras retenidas o extraordinarias (de los últimos `DIAS_AVISO` días) que todavía no se
//      avisaron y no tienen decisión final, manda UN correo de resumen por flota —sin importes: bitácora, operador y motivo— a los
//      administradores de la flota y a los revisores configurados, con el enlace a la bandeja. Cada bitácora avisada deja su evento
//      (`aviso_atencion`): la siguiente pasada no la repite. La llave de idempotencia del proveedor es la huella del conjunto: si
//      el correo salió y anotar falló, el reintento no duplica el correo.
//
// El mecanismo de `avisar` de los agentes (`agentes/notificaciones.ts`) NO se usa aquí: sus eventos los limita un CHECK de la base
// (0097: `corrida_fallida`, `cola_atorada`, `escalado`) y agregar `requiere_atencion` exigía migración; además su anti-ruido es por
// marcas de magnitud y aquí la regla es «una vez por bitácora».
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import type { Correo } from '@/lib/correo/plantilla';
import type { ResultadoEnvio, OpcionesEnvio } from '@/lib/correo/enviar';
import {
  ACCION_AVISO_ATENCION, ACCION_MARCA_EXTRAORDINARIA, ACCIONES_DECISION, UMBRAL_EXTRAORDINARIA, decisionDeEvento, esEstadoFinal,
  estadoDeDecisiones, evaluarLote, motivosDeMarca, motivosDeRetencion,
  type BitacoraHistorial, type DecisionRegistrada, type MotivoAtencion, type MotivoExtraordinaria,
} from './atencion';
import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import type { EventoAtencion, ResumenLiquidacionFila } from './repo_correo';

/** Ventana de lo que se evalúa como «extraordinaria» en cada pasada (lo reciente; lo viejo ya se evaluó). */
export const HORAS_MARCA = 72;
/** Cuánta historia del operador se lee para comparar (el promedio usa las últimas 8; «concepto nuevo» mira todo lo leído). */
export const DIAS_HISTORIAL = 365;
/** Lo que entra al aviso: retenidas/extraordinarias de los últimos N días sin aviso previo. */
export const DIAS_AVISO = 7;
/** Cuántas bitácoras se listan en el correo; las demás se cuentan («y N más»). */
export const MAX_LISTADAS_AVISO = 40;
const HORA_MS = 3600_000;

export interface ItemAviso { liquidacionId: string; bitacora: string; operador: string | null; motivos: MotivoAtencion[] }

/** Un motivo en palabras, SIN importes (el correo no lleva dinero). */
export function motivoSinImporte(m: MotivoAtencion): string {
  switch (m.tipo) {
    case 'neto_negativo': return 'Retenida: neto negativo';
    case 'concepto_prohibido': return `Retenida: concepto prohibido${m.conceptos.length ? ` (${m.conceptos.join(', ')})` : ''}`;
    case 'tipo_sin_regla': return `Retenida: tipo de operador sin regla${m.tipoOperador ? ` (${m.tipoOperador})` : ''}`;
    case 'poliza_provisional': return 'Retenida: póliza provisional';
    case 'sin_poliza': return 'Retenida: sin póliza';
    case 'neto_alto': return `Extraordinaria: neto mayor a ${m.factor} veces su promedio`;
    case 'concepto_nuevo': return `Extraordinaria: concepto nuevo (${m.conceptos.join(', ')})`;
    case 'otro': return `Retenida: ${m.texto}`;
    default: return 'Requiere revisión';
  }
}

/** El correo de resumen. Puro. Sin importes en el asunto ni en el cuerpo. */
export function armarCorreoAtencion(items: ReadonlyArray<ItemAviso>, enlace: string): Correo {
  const n = items.length;
  const listadas = items.slice(0, MAX_LISTADAS_AVISO);
  const resto = n - listadas.length;
  return {
    asunto: `Liquidaciones: ${n} ${n === 1 ? 'bitácora necesita' : 'bitácoras necesitan'} atención`,
    avance: `${n} ${n === 1 ? 'bitácora retenida o extraordinaria espera' : 'bitácoras retenidas o extraordinarias esperan'} una decisión.`,
    titulo: 'Bitácoras que necesitan atención',
    parrafos: [
      `En la última corrida quedaron ${n} ${n === 1 ? 'bitácora retenida o extraordinaria' : 'bitácoras retenidas o extraordinarias'}. Una retenida no se envía hasta que alguien la libere; una extraordinaria sí se envía, pero conviene revisarla.`,
      ...listadas.map((i) => `Bitácora ${i.bitacora}${i.operador ? ` · ${i.operador}` : ''} · ${i.motivos.map(motivoSinImporte).join('; ')}`.slice(0, 400)),
      ...(resto > 0 ? [`Y ${resto} más en la bandeja.`] : []),
      'Desde la bandeja puedes liberar y enviar, dejarla pendiente con una nota o descartarla.',
    ],
    boton: { texto: 'Abrir «Necesitan atención»', href: enlace },
    porQueLoRecibes: 'Recibes este correo porque administras la flota o eres revisor de los desgloses de pago.',
  };
}

export interface DependenciasAtencion {
  ahora: () => Date;
  recientes: (tenantId: string, desde: string) => Promise<Array<BitacoraHistorial & { retenidaMotivo: string | null }>>;
  historial: (tenantId: string, operadorIds: string[], desde: string) => Promise<BitacoraHistorial[]>;
  /** Eventos de la flota con esas `detalle.accion` desde `desde`. */
  eventos: (tenantId: string, acciones: readonly string[], desde?: string) => Promise<EventoAtencion[]>;
  registrarEvento: (tenantId: string, liquidacionId: string, tipo: 'aviso_oficina', detalle: Record<string, unknown>) => Promise<void>;
  retenidas: (tenantId: string) => Promise<ResumenLiquidacionFila[]>;
  resumen: (tenantId: string, ids: string[]) => Promise<ResumenLiquidacionFila[]>;
  /** Correos de los administradores activos de la flota y de los revisores configurados (sin repetir). */
  destinatarios: (tenantId: string) => Promise<string[]>;
  enviar: (para: string[], correo: Correo, op: OpcionesEnvio) => Promise<ResultadoEnvio>;
  enlaceBandeja: () => string;
  /**
   * 1-dic-2026: el aviso a la oficina cuando la corrida de hoy solo trajo retenidas y no salió ningún desglose a RH (sin entregas no hay
   * lote ni copia). Best-effort: si lanza, solo se registra. Opcional: sin ella no corre. Ver `avisarCorridaSinEnvios`.
   */
  corridaSinEnvios?: (tenantId: string) => Promise<unknown>;
}

export async function dependenciasAtencionPorOmision(): Promise<DependenciasAtencion> {
  const [rc, repo, notif, correo, url] = await Promise.all([
    import('./repo_correo'), import('./repo'), import('@/lib/likida/agentes/notificaciones'), import('@/lib/correo/enviar'), import('@/lib/env'),
  ]);
  return {
    ahora: () => new Date(),
    recientes: rc.leerDesglosesRecientes,
    historial: rc.leerHistorialOperadores,
    eventos: rc.leerEventosAtencion,
    registrarEvento: (t, id, tipo, d) => repo.registrarEvento(t, id, tipo, d),
    retenidas: rc.leerRetenidasAtencion,
    resumen: rc.leerResumenLiquidaciones,
    destinatarios: async (t) => {
      const [usuarios, config] = await Promise.all([notif.usuariosAvisables(t), rc.leerConfigCorreo(t)]);
      const admins = usuarios.filter((u) => u.rol === 'flota_admin' && u.email).map((u) => String(u.email));
      const revisores = config.ok ? config.valor.revisores.map((r) => r.correo) : [];
      return [...new Set([...admins, ...revisores].map((c) => c.trim().toLowerCase()).filter((c) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c)))].slice(0, 20);
    },
    enviar: correo.enviarCorreo,
    enlaceBandeja: () => `${url.appUrl()}/dashboard/agentes/liquidacion/atencion`,
    corridaSinEnvios: async (t) => {
      const ec = await import('./entrega_correo');
      return ec.avisarCorridaSinEnvios(t, ec.dependenciasEntregaCorreo());
    },
  };
}

export interface ResumenMarcas { evaluadas: number; marcadas: number }

/** Paso 1: marca las extraordinarias recientes de UNA flota. Idempotente: no remarca lo ya marcado. */
export async function marcarExtraordinariasRecientes(tenantId: string, deps: DependenciasAtencion): Promise<ResumenMarcas> {
  const ahora = deps.ahora();
  const desde = new Date(ahora.getTime() - HORAS_MARCA * HORA_MS).toISOString();
  const recientes = (await deps.recientes(tenantId, desde)).filter((r) => !r.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA));
  if (recientes.length === 0) return { evaluadas: 0, marcadas: 0 };
  const [historial, marcas] = await Promise.all([
    deps.historial(tenantId, [...new Set(recientes.map((r) => r.operadorId))], new Date(ahora.getTime() - DIAS_HISTORIAL * 24 * HORA_MS).toISOString()),
    // Las marcas se buscan con margen sobre la ventana: una marca hecha al borde no se repite.
    deps.eventos(tenantId, [ACCION_MARCA_EXTRAORDINARIA], new Date(ahora.getTime() - 2 * HORAS_MARCA * HORA_MS).toISOString()),
  ]);
  const yaMarcadas = new Set(marcas.map((m) => m.liquidacionId));
  const resultado = evaluarLote(recientes, historial);
  let marcadas = 0;
  for (const [id, motivos] of resultado) {
    if (yaMarcadas.has(id)) continue;
    await deps.registrarEvento(tenantId, id, 'aviso_oficina', detalleMarca(motivos));
    marcadas += 1;
  }
  return { evaluadas: recientes.length, marcadas };
}

/** El detalle de la marca: tipos, conceptos nuevos y cuántas previas contaron. Sin importes (el promedio se recalcula al leer). */
export function detalleMarca(motivos: MotivoExtraordinaria[]): Record<string, unknown> {
  const nuevos = motivos.find((m) => m.tipo === 'concepto_nuevo');
  return {
    accion: ACCION_MARCA_EXTRAORDINARIA,
    motivos: motivos.map((m) => m.tipo),
    factor: UMBRAL_EXTRAORDINARIA.factor,
    previas: Math.max(...motivos.map((m) => m.previas)),
    ...(nuevos && nuevos.tipo === 'concepto_nuevo' ? { conceptosNuevos: nuevos.conceptos.slice(0, 20) } : {}),
  };
}

export type ResultadoAvisoAtencion =
  | { estado: 'sin_pendientes' }
  | { estado: 'sin_destinatarios'; bitacoras: number }
  | { estado: 'enviado'; bitacoras: number; destinatarios: number }
  | { estado: 'no_enviado'; bitacoras: number; motivo: string };

/** Paso 2: UN correo por flota con lo retenido/extraordinario que aún no se avisó. */
export async function avisarAtencionFlota(tenantId: string, deps: DependenciasAtencion): Promise<ResultadoAvisoAtencion> {
  const ahora = deps.ahora();
  const desde = new Date(ahora.getTime() - DIAS_AVISO * 24 * HORA_MS).toISOString();
  const [retenidas, eventos] = await Promise.all([
    deps.retenidas(tenantId),
    deps.eventos(tenantId, [ACCION_MARCA_EXTRAORDINARIA, ACCION_AVISO_ATENCION, ...ACCIONES_DECISION]),
  ]);
  const avisadas = new Set(eventos.filter((e) => e.detalle.accion === ACCION_AVISO_ATENCION).map((e) => e.liquidacionId));
  const decisiones = new Map<string, DecisionRegistrada[]>();
  for (const e of eventos) {
    const d = decisionDeEvento(e);
    if (d) decisiones.set(e.liquidacionId, [...(decisiones.get(e.liquidacionId) ?? []), d]);
  }
  const marcas = new Map<string, MotivoExtraordinaria[]>();
  for (const e of eventos) if (e.detalle.accion === ACCION_MARCA_EXTRAORDINARIA) marcas.set(e.liquidacionId, motivosDeMarca(e.detalle));
  const pide = (id: string) => !avisadas.has(id) && !esEstadoFinal(estadoDeDecisiones(decisiones.get(id) ?? []));

  const items = new Map<string, ItemAviso>();
  for (const r of retenidas) {
    if (!r.retenidaMotivo || r.retenidaMotivo.startsWith(MARCA_RETENIDA_OMITIDA) || r.creadoEn < desde || !pide(r.id)) continue;
    items.set(r.id, {
      liquidacionId: r.id, bitacora: r.bitacora, operador: r.operadorNombre,
      motivos: [...motivosDeRetencion(r.retenidaMotivo, { neto: null, poliza: r.poliza }), ...(marcas.get(r.id) ?? [])],
    });
  }
  const faltan = [...marcas.keys()].filter((id) => !items.has(id) && pide(id));
  if (faltan.length > 0) {
    for (const r of await deps.resumen(tenantId, faltan)) {
      if (r.creadoEn < desde || r.retenidaMotivo?.startsWith(MARCA_RETENIDA_OMITIDA)) continue;
      items.set(r.id, { liquidacionId: r.id, bitacora: r.bitacora, operador: r.operadorNombre, motivos: marcas.get(r.id) ?? [] });
    }
  }
  if (items.size === 0) return { estado: 'sin_pendientes' };

  const lista = [...items.values()].sort((a, b) => (a.operador ?? '').localeCompare(b.operador ?? '', 'es') || a.bitacora.localeCompare(b.bitacora));
  const para = await deps.destinatarios(tenantId);
  if (para.length === 0) {
    logger.warn('liqext.atencion_sin_destinatarios', { tenantId, bitacoras: lista.length });
    return { estado: 'sin_destinatarios', bitacoras: lista.length };
  }
  const huella = createHash('sha256').update(`${tenantId}|${lista.map((i) => i.liquidacionId).sort().join('|')}`).digest('hex').slice(0, 32);
  const res = await deps.enviar(para, armarCorreoAtencion(lista, deps.enlaceBandeja()), { tenantId, idempotencyKey: `liqatencion:${huella}` });
  if (!res.ok) {
    logger.warn('liqext.atencion_aviso_no_enviado', { tenantId, motivo: res.motivo });
    return { estado: 'no_enviado', bitacoras: lista.length, motivo: res.motivo };
  }
  for (const i of lista) {
    await deps.registrarEvento(tenantId, i.liquidacionId, 'aviso_oficina', {
      accion: ACCION_AVISO_ATENCION, destinatarios: para.length, correo: res.id, motivos: i.motivos.map((m) => m.tipo),
    });
  }
  return { estado: 'enviado', bitacoras: lista.length, destinatarios: para.length };
}

export interface ResumenFaseAtencion { flotas: number; marcadas: number; avisos: number; errores: number; cortadasPorReloj?: number }

/** La fase completa del cron: cada flota aislada (una que falla no tumba a las demás) y respetando el reloj de la corrida. */
export async function procesarAtencion(
  flotas: string[], deps: DependenciasAtencion, venceEn?: number,
): Promise<ResumenFaseAtencion> {
  const r: ResumenFaseAtencion = { flotas: 0, marcadas: 0, avisos: 0, errores: 0 };
  for (const tenantId of flotas) {
    if (venceEn !== undefined && Date.now() >= venceEn) { r.cortadasPorReloj = (r.cortadasPorReloj ?? 0) + 1; continue; }
    r.flotas += 1;
    try {
      r.marcadas += (await marcarExtraordinariasRecientes(tenantId, deps)).marcadas;
      if (venceEn !== undefined && Date.now() >= venceEn) { r.cortadasPorReloj = (r.cortadasPorReloj ?? 0) + 1; continue; }
      const a = await avisarAtencionFlota(tenantId, deps);
      if (a.estado === 'enviado') r.avisos += 1;
      // Aislado: que el aviso de la oficina falle no tumba el de la bandeja (ya salió) ni cuenta como error de la flota.
      if (deps.corridaSinEnvios) {
        await deps.corridaSinEnvios(tenantId).catch((err) => logger.warn('liqext.corrida_sin_envios_fallo', { tenantId, err: err instanceof Error ? err.message : String(err) }));
      }
    } catch (e) {
      r.errores += 1;
      logger.error('liqext.atencion_flota_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
  return r;
}
