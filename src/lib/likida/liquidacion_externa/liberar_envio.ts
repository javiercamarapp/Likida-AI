// ═══════════════════════════════════════════════════════════════════════════
// LIBERAR EL ENVÍO DE UN DESGLOSE RETENIDO (T-A1-29).
//
// Una guarda previa al envío (neto negativo, tipo de operador sin regla) deja el desglose guardado SIN entregas y con una
// excepción abierta (`desglose_recibir.ts`). Aquí una persona que administra la flota decide mandarlo de todos modos:
//
//   · Solo `puedeDecidirAtencion` (dueño, soporte y Nómina y RH, 30-nov-2026); el actor y su nota quedan en el evento de auditoría.
//   · Solo se liberan las retenciones que una persona puede decidir (`neto_negativo`, `tipo_sin_regla`). Un concepto
//     prohibido o la falta de póliza NO se liberan desde aquí: son datos que hay que corregir en el origen.
//   · Idempotente: sin retención vigente ⇒ rechazo llano y NO se crea nada (dos clics no duplican un pago; además el índice
//     único de las entregas absorbe la carrera). Si una liberación anterior cayó a medias (hay entregas pero sigue
//     retenido), se completa sin volver a insertar.
//   · El archivo es el que `recibirDesglose` ya subió (ruta direccionada por contenido: clave + huella).
//   · Orden de escritura: primero las entregas, luego se quita la retención y se resuelven sus excepciones.
// ═══════════════════════════════════════════════════════════════════════════

import { puedeDecidirAtencion } from '@/lib/auth/permisos';
import { buscarPorClave, leerPorId, registrarEvento, type LiquidacionExterna, type TipoEvento } from './repo';
import {
  entregasDe, insertarEntregas, leerConfigCorreo, leerContactoOperador, leerDesglose, liberarRetencionDesglose,
  leerEventosAtencionDe, listarCoordinadores, listarExcepciones, resolverExcepcion, rutaXlsxDesglose,
  type ConfigCorreo, type ContactoOperador, type Coordinador, type Desglose, type EntregaCorreo, type Excepcion, type NuevaEntrega,
} from './repo_correo';
import { resolverDestinatarios } from './correo_destinatarios';
import { MARCA_RETENIDA_OMITIDA } from './desglose_reglas';
import { esPolizaProvisional } from './poliza_provisional';
import { ACCIONES_DECISION, decisionDeEvento, estadoDeDecisiones, type DecisionRegistrada } from './atencion';

/** Las retenciones que una persona puede decidir enviar. */
export const TIPOS_LIBERABLES = ['neto_negativo', 'tipo_sin_regla'] as const;
const TIPOS_RETENCION = ['neto_negativo', 'tipo_sin_regla', 'concepto_prohibido', 'sin_poliza'] as const;

export type MotivoRechazoLiberar =
  | 'sin_permiso' | 'no_encontrada' | 'no_retenida' | 'no_liberable' | 'sin_destinatarios' | 'no_disponible'
  /** H759-M5: el periodo termina antes de la fecha de corte (o el origen ya lo envió): histórico que no sale. */
  | 'omitido_por_corte'
  /** H759-M5: una corrección (-R<n>) lo reemplazó: lo que se libera es la corrección, no este original. */
  | 'reemplazado'
  /** 30-nov-2026: una persona lo DESCARTÓ desde «Necesitan atención» (decisión final): ya no se libera. */
  | 'descartada'
  /** 1040: alguien la canceló. */
  | 'cancelada';

export type ResultadoLiberar =
  | { estado: 'liberado'; entregas: number; roles: string[] }
  | { estado: 'rechazado'; motivo: MotivoRechazoLiberar; mensaje: string };

export interface DependenciasLiberar {
  leerLiquidacion: (tenantId: string, id: string) => Promise<LiquidacionExterna | null>;
  /** `null` = no se pudo leer; `{ desglose: null }` = no hay encabezado. */
  leerDesglose: (tenantId: string, id: string) => Promise<{ desglose: Desglose | null } | null>;
  leerConfig: (tenantId: string) => Promise<ConfigCorreo | null>;
  leerContacto: (tenantId: string, operadorId: string) => Promise<ContactoOperador | null>;
  leerCoordinador: (tenantId: string, id: string) => Promise<Coordinador | null>;
  entregas: (tenantId: string, liquidacionId: string) => Promise<EntregaCorreo[] | null>;
  excepcionesAbiertas: (tenantId: string, claveExterna: string) => Promise<Excepcion[] | null>;
  insertarEntregas: (tenantId: string, filas: NuevaEntrega[]) => Promise<number>;
  liberarRetencion: (tenantId: string, liquidacionId: string) => Promise<boolean>;
  resolverExcepcion: (tenantId: string, id: number, ahora: Date) => Promise<boolean>;
  /** H759-M5: ¿ya existe la corrección siguiente (`<clave>-R<n+1>`) de este desglose? `null` = no se pudo leer. Opcional (pruebas). */
  existeCorreccionSiguiente?: (tenantId: string, claveExterna: string) => Promise<boolean | null>;
  registrarEvento: (tenantId: string, liquidacionId: string, tipo: TipoEvento, detalle?: Record<string, unknown>) => Promise<void>;
  /** 30-nov-2026: ¿la última decisión sobre esta bitácora fue «descartar»? `null` = no se pudo leer. Opcional (pruebas). */
  descartada?: (tenantId: string, liquidacionId: string) => Promise<boolean | null>;
  ahora: () => Date;
}

/** Función (no constante): las dependencias se arman al llamar, no al importar el módulo. */
export const dependenciasLiberarPorOmision = (): DependenciasLiberar => ({
  leerLiquidacion: leerPorId,
  leerDesglose: async (t, id) => { const l = await leerDesglose(t, id); return l.ok ? { desglose: l.valor } : null; },
  leerConfig: async (t) => { const l = await leerConfigCorreo(t); return l.ok ? l.valor : null; },
  leerContacto: async (t, id) => { const l = await leerContactoOperador(t, id); return l.ok ? l.valor : null; },
  leerCoordinador: async (t, id) => { const l = await listarCoordinadores(t); return l.ok ? (l.valor.find((c) => c.id === id) ?? null) : null; },
  entregas: async (t, id) => { const l = await entregasDe(t, id); return l.ok ? l.valor : null; },
  excepcionesAbiertas: async (t, clave) => { const l = await listarExcepciones(t, { clave, limite: 100 }); return l.ok ? l.valor : null; },
  insertarEntregas,
  liberarRetencion: liberarRetencionDesglose,
  resolverExcepcion,
  existeCorreccionSiguiente: async (t, clave) => {
    return hayCorreccionSiguiente(t, clave);
  },
  registrarEvento,
  descartada: async (t, id) => {
    try {
      const evs = await leerEventosAtencionDe(t, [id], ACCIONES_DECISION);
      const ds = evs.map(decisionDeEvento).filter((d): d is DecisionRegistrada => d !== null);
      return estadoDeDecisiones(ds) === 'descartada';
    } catch { return null; }
  },
  ahora: () => new Date(),
});

/** `<base>` → `<base>-R1`; `<base>-R<n>` → `<base>-R<n+1>` (la clave de la corrección que reemplazaría a ésta). */
export function claveSiguienteCorreccion(clave: string): string {
  const m = /^(.*)-R(\d+)$/.exec(clave);
  return m ? `${m[1]}-R${Number(m[2]) + 1}` : `${clave}-R1`;
}

/**
 * ¿La corrección siguiente existe de verdad? Una fila con esa clave cuenta solo si quedó GUARDADA como corrección (`correccion_n`): si
 * no, cualquier bitácora cuyo número termine en `-R1` impediría liberar o reenviar otra. `null` = no se pudo leer.
 */
export async function hayCorreccionSiguiente(tenantId: string, clave: string): Promise<boolean | null> {
  try {
    const l = await buscarPorClave(tenantId, claveSiguienteCorreccion(clave));
    if (!l) return false;
    const d = await leerDesglose(tenantId, l.id);
    return d.ok ? d.valor?.correccionN !== 0 : null;
  } catch { return null; }
}

const rechazo = (motivo: MotivoRechazoLiberar, mensaje: string): ResultadoLiberar => ({ estado: 'rechazado', motivo, mensaje });

export async function liberarEnvio(
  tenantId: string, liquidacionId: string, actor: { userId: string; rol: string; nota?: string | null },
  deps: DependenciasLiberar = dependenciasLiberarPorOmision(),
): Promise<ResultadoLiberar> {
  // 30-nov-2026: decide quien administra la flota y también Nómina y RH (`puedeDecidirAtencion`); el contador sigue fuera.
  if (!puedeDecidirAtencion(actor.rol)) return rechazo('sin_permiso', 'Solo quien administra la flota o Nómina y RH puede liberar un envío.');

  const liq = await deps.leerLiquidacion(tenantId, liquidacionId);
  if (!liq) return rechazo('no_encontrada', 'No encontré ese desglose en tu flota.');
  if (liq.fueraDeTotales === 'cancelada') return rechazo('cancelada', 'Esta bitácora se canceló: ya no se envía.');
  if (liq.fueraDeTotales === 'reemplazada') return rechazo('reemplazado', 'Este desglose ya fue reemplazado por una corrección: libera la corrección, no el original.');

  const [cab, config, entregas, excepciones] = await Promise.all([
    deps.leerDesglose(tenantId, liquidacionId), deps.leerConfig(tenantId), deps.entregas(tenantId, liquidacionId),
    deps.excepcionesAbiertas(tenantId, liq.claveExterna),
  ]);
  if (!cab || !config || !entregas || !excepciones) {
    return rechazo('no_disponible', 'No pude leer el estado de este desglose. Intenta de nuevo en unos minutos.');
  }
  if (!cab.desglose) return rechazo('no_encontrada', 'No encontré ese desglose en tu flota.');
  if (!cab.desglose.retenidaMotivo) return rechazo('no_retenida', 'Este desglose ya no está retenido: no hay nada que liberar.');
  if (deps.descartada) {
    const d = await deps.descartada(tenantId, liquidacionId);
    if (d === null) return rechazo('no_disponible', 'No pude leer el estado de este desglose. Intenta de nuevo en unos minutos.');
    if (d) return rechazo('descartada', 'Este desglose se descartó tras revisión: ya no se envía.');
  }

  // H759-M5: un histórico omitido (periodo anterior a la fecha de corte, o ya enviado por el origen) NO se libera: saldría como correo real.
  if (cab.desglose.retenidaMotivo.startsWith(MARCA_RETENIDA_OMITIDA) || (config.noEnviarAntes !== null && liq.periodoHasta < config.noEnviarAntes)) {
    return rechazo('omitido_por_corte', 'Este desglose es anterior a la fecha de corte (o el sistema de origen ya lo envió): no se libera desde aquí.');
  }
  // H759-M5: un original ya reemplazado por una corrección tampoco: la que sale es la corrección (liberarla a ella, si está retenida).
  if (deps.existeCorreccionSiguiente) {
    const hay = await deps.existeCorreccionSiguiente(tenantId, liq.claveExterna);
    if (hay === null) return rechazo('no_disponible', 'No pude leer el estado de este desglose. Intenta de nuevo en unos minutos.');
    if (hay) return rechazo('reemplazado', 'Este desglose ya fue reemplazado por una corrección: libera la corrección, no el original.');
  }

  const retenciones = excepciones.filter((x) => (TIPOS_RETENCION as readonly string[]).includes(x.tipo));
  // Póliza provisional: la falta de póliza SÍ se libera, pero solo en un desglose guardado como provisional (decisión del dueño); la
  // revisión humana es justamente esta acción. En cualquier otro desglose la falta de póliza no se libera desde aquí.
  const provisional = esPolizaProvisional(cab.desglose.poliza);
  if (retenciones.some((x) => !(TIPOS_LIBERABLES as readonly string[]).includes(x.tipo) && !(x.tipo === 'sin_poliza' && provisional))) {
    return rechazo('no_liberable', 'Este desglose trae un concepto que la empresa prohibió enviar: corrígelo en su sistema; no se libera desde aquí.');
  }

  let creadas = 0;
  let roles: string[] = [];
  // 0933: la copia al revisor del primer mes sí existe en una retenida; no cuenta como «ya se envió al operador».
  if (entregas.filter((e) => e.rol !== 'revisor').length === 0) {
    const contacto = await deps.leerContacto(tenantId, liq.operadorId);
    const coordinador = contacto?.coordinadorId ? await deps.leerCoordinador(tenantId, contacto.coordinadorId) : null;
    // C09 · modo «solo RH»: la liberación respeta la config igual que la recepción; el operador no recibe el desglose.
    const soloRh = config.enviaOperador === false;
    const { destinos } = resolverDestinatarios({
      operador: { correo: soloRh ? null : (contacto?.correo ?? null), rebotadoEn: soloRh ? null : (contacto?.correoRebotadoEn ?? null) },
      coordinador: coordinador ? { correo: coordinador.correo, activo: coordinador.activo } : null,
      config: {
        rhCorreos: config.rhCorreos, archivoCorreo: config.archivoCorreo,
        enviaCoordinador: config.enviaCoordinador, enviaRh: config.enviaRh,
      },
    });
    if (destinos.length === 0) return rechazo('sin_destinatarios', 'No hay a quién enviarlo: faltan los correos del operador, su coordinador y RH.');
    const xlsxRuta = rutaXlsxDesglose(tenantId, liq.claveExterna, liq.huella);
    creadas = await deps.insertarEntregas(tenantId, destinos.map((d) => ({
      liquidacionExternaId: liquidacionId, generacion: 1, rol: d.rol, correo: d.correo, xlsxRuta, xlsxSha256: null,
      disparo: 'manual' as const, pedidoPor: actor.userId,
    })));
    roles = destinos.map((d) => d.rol);
  }

  const quitada = await deps.liberarRetencion(tenantId, liquidacionId);
  if (!quitada) return rechazo('no_retenida', 'Este desglose ya no está retenido: no hay nada que liberar.');
  const ahora = deps.ahora();
  for (const x of retenciones) await deps.resolverExcepcion(tenantId, x.id, ahora);

  await deps.registrarEvento(tenantId, liquidacionId, 'reintento_manual', {
    canal: 'correo', accion: 'liberar_envio', actor: actor.userId, motivos: retenciones.map((x) => x.tipo), roles, entregas: creadas,
    ...(actor.nota && actor.nota.trim() !== '' ? { nota: actor.nota.trim().slice(0, 500) } : {}),
  });
  return { estado: 'liberado', entregas: creadas, roles };
}
