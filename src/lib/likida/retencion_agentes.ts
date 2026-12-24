// ═══════════════════════════════════════════════════════════════════════════
// RETENCIÓN DE LOS AGENTES 1 Y 2 — lo que tenía RPC de purga pero ningún cron.
//
// Cuelga de `/api/cron/purgar` (que ya trae la puerta con secreto, el kill switch
// y el latido). Varias purgas, cada una con SU plazo y su porqué:
//
//   · wa_ventana_contacto      7 días  — el teléfono y la hora del último mensaje
//                                         del chofer: la ventana de Meta dura 24 h.
//   · wa_envio_registro        90 días — por qué cada aviso salió por un canal u
//                                         otro (solo últimos 4 dígitos del teléfono).
//   · liquidacion_externa      60 meses — terminal solamente; el PDF se encola para
//                                         borrado de Storage (mig. 0562).
//   · peaje_ingesta_archivo    30 días — el CONTENIDO de los archivos de peajes que
//                                         fallaron (la fila queda de constancia).
//   · liquidacion_entrega_correo 13 meses — la entrega del desglose por correo (≈1 año,
//                                         piso 12): el Excel se encola para borrado y el
//                                         correo queda en «purgado» (mig. 0788). NO acorta
//                                         la retención de liquidacion_externa.
//   · cuerpo crudo del webhook  90 días — los bytes que mandó el TMS (`<flota>/webhook-tms/…`,
//     del TMS (Storage)                      nómina con nombres e importes, C11): se encolan para
//                                         borrado de Storage (mig. 1020, N3). Lo normalizado
//                                         sigue en liquidacion_externa (60 meses).
//
// UNA purga que falla NO tumba a las demás ni a la corrida: cada una devuelve su
// propio `{ok:false,error}` y el cron lo grita y avisa. `null`/error en el cuerpo
// = no se pudo, dicho; jamás un 0 inventado.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';

export interface ResultadoPurgaAgente {
  nombre: string;
  ok: boolean;
  /** Cuántas filas se borraron o vaciaron (null si no se pudo saber). */
  filas: number | null;
  /** Quedó trabajo: la corrida de mañana lo levanta. */
  parcial: boolean;
  error: string | null;
}

export const PLAZOS_AGENTES = {
  /** A37-A4-07: datos personales del Vigía (captura manual, texto de avisos, comentarios) tras la cita. PROPUESTO: lo fija el aviso de privacidad de cada flota. */
  vigiaDatosPersonalesDias: 90,
  waVentanaDias: 7,
  waEnvioRegistroDias: 90,
  /** 1042: con qué respaldar un envío que Meta reporta fallido después. Los acuses llegan en horas; lleva teléfono. Piso: 2. */
  waEnvioRespaldoDias: 3,
  /** 1044: lo que la oficina le escribió a un operador (texto libre). Piso de la función: 30. */
  mensajeOficinaDias: 180,
  liquidacionExternaMeses: 60,
  peajeFallidosDias: 30,
  liquidacionEntregaCorreoMeses: 13,
  /** Programa de despacho (0890, A37-S62-07): historia de cambios, cargas y comentarios libres. Piso de la función: 6. */
  programaDespachoMeses: 12,
  /** N3 (re-auditoría 1-dic-2026, mig. 1020): copia cruda del cuerpo del webhook del TMS en Storage. Piso de la función: 30. */
  cuerpoWebhookTmsDias: 90,
  /** Tope por purga y corrida. */
  limite: 5000,
} as const;

export type Llamada = {
  nombre: string; rpc: string; args: Record<string, unknown>; leer: (d: unknown) => { filas: number | null; parcial: boolean };
  /** La función puede no estar aplicada aún en la base (migración pendiente): se avisa y no cuenta como fallo. */
  toleraAusencia?: boolean;
};

export const numero = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null);

const LLAMADAS = (ahora: string): Llamada[] => [
  {
    nombre: 'wa_ventana_contacto', rpc: 'purgar_wa_ventana_contacto',
    args: { p_dias: PLAZOS_AGENTES.waVentanaDias, p_limite: PLAZOS_AGENTES.limite },
    leer: (d) => ({ filas: numero(d), parcial: numero(d) !== null && (numero(d) as number) >= PLAZOS_AGENTES.limite }),
  },
  {
    nombre: 'wa_envio_registro', rpc: 'purgar_wa_envio_registro',
    args: { p_dias: PLAZOS_AGENTES.waEnvioRegistroDias, p_limite: PLAZOS_AGENTES.limite },
    leer: (d) => ({ filas: numero(d), parcial: numero(d) !== null && (numero(d) as number) >= PLAZOS_AGENTES.limite }),
  },
  {
    nombre: 'wa_ventana_linea', rpc: 'purgar_wa_ventana_linea',
    args: { p_dias: PLAZOS_AGENTES.waVentanaDias, p_limite: PLAZOS_AGENTES.limite },
    leer: (d) => ({ filas: numero(d), parcial: numero(d) !== null && (numero(d) as number) >= PLAZOS_AGENTES.limite }),
    toleraAusencia: true,
  },
  {
    nombre: 'wa_envio_respaldo', rpc: 'purgar_wa_envio_respaldo',
    args: { p_dias: PLAZOS_AGENTES.waEnvioRespaldoDias, p_limite: PLAZOS_AGENTES.limite },
    leer: (d) => ({ filas: numero(d), parcial: numero(d) !== null && (numero(d) as number) >= PLAZOS_AGENTES.limite }),
    toleraAusencia: true,
  },
  {
    nombre: 'conductor_mensaje_oficina', rpc: 'purgar_conductor_mensaje_oficina',
    args: { p_dias: PLAZOS_AGENTES.mensajeOficinaDias, p_limite: PLAZOS_AGENTES.limite },
    leer: (d) => ({ filas: numero(d), parcial: numero(d) !== null && (numero(d) as number) >= PLAZOS_AGENTES.limite }),
    toleraAusencia: true,
  },
  {
    nombre: 'liquidacion_externa', rpc: 'purgar_liquidacion_externa',
    args: { p_meses: PLAZOS_AGENTES.liquidacionExternaMeses, p_limite: 500, p_ahora: ahora },
    leer: (d) => ({ filas: numero((d as { borradas?: unknown } | null)?.borradas), parcial: (d as { parcial?: unknown } | null)?.parcial === true }),
  },
  {
    nombre: 'peaje_archivos_fallidos', rpc: 'purgar_peaje_archivos_fallidos',
    args: { p_dias: PLAZOS_AGENTES.peajeFallidosDias, p_limite: 500, p_ahora: ahora },
    leer: (d) => ({ filas: numero((d as { vaciados?: unknown } | null)?.vaciados), parcial: (d as { parcial?: unknown } | null)?.parcial === true }),
  },
  {
    nombre: 'liquidacion_entrega_correo', rpc: 'purgar_liquidacion_entrega_correo',
    args: { p_meses: PLAZOS_AGENTES.liquidacionEntregaCorreoMeses, p_limite: 500, p_ahora: ahora },
    leer: (d) => ({ filas: numero((d as { purgadas?: unknown } | null)?.purgadas), parcial: (d as { parcial?: unknown } | null)?.parcial === true }),
  },
  {
    // 0890 (A37-S62-08): lo que la 0788 deja (pedido_por, ultimo_error) y la entrega atascada más de `meses`.
    nombre: 'liquidacion_entrega_correo_residuos', rpc: 'purgar_liquidacion_entrega_correo_residuos',
    args: { p_meses: PLAZOS_AGENTES.liquidacionEntregaCorreoMeses, p_limite: 500, p_ahora: ahora },
    leer: (d) => {
      const o = d as { limpiadas?: unknown; atascadasCerradas?: unknown; parcial?: unknown } | null;
      const a = numero(o?.limpiadas);
      const b = numero(o?.atascadasCerradas);
      return { filas: a === null || b === null ? null : a + b, parcial: o?.parcial === true };
    },
  },
  {
    // 0890 (A37-S62-07): historia de cambios y cargas viejas; comentarios libres de filas viejas.
    nombre: 'programa_despacho', rpc: 'purgar_programa_despacho',
    args: { p_meses: PLAZOS_AGENTES.programaDespachoMeses, p_limite: 1000, p_ahora: ahora },
    leer: (d) => {
      const o = d as { cambios?: unknown; comentariosVaciados?: unknown; cargas?: unknown; parcial?: unknown } | null;
      const partes = [numero(o?.cambios), numero(o?.comentariosVaciados), numero(o?.cargas)];
      return { filas: partes.some((x) => x === null) ? null : (partes as number[]).reduce((x, y) => x + y, 0), parcial: o?.parcial === true };
    },
  },
  {
    // 0892 (A37-A4-07): cada una de las tres tablas topa en `limite`; llegar a 3× el tope nunca pasa de 15,000 filas.
    nombre: 'vigia_datos_personales', rpc: 'purgar_vigia_datos_personales',
    args: { p_dias: PLAZOS_AGENTES.vigiaDatosPersonalesDias, p_limite: PLAZOS_AGENTES.limite },
    leer: (d) => ({ filas: numero(d), parcial: numero(d) !== null && (numero(d) as number) >= PLAZOS_AGENTES.limite }),
    toleraAusencia: true,
  },
  {
    // 1020 (N3, re-auditoría 1-dic-2026): encola para borrado de Storage los cuerpos crudos del webhook del TMS. Tolera que la 1020
    // aún no esté aplicada (avisa, no es fallo), como la del Vigía.
    nombre: 'cuerpo_webhook_tms', rpc: 'purgar_cuerpo_webhook_tms',
    args: { p_dias: PLAZOS_AGENTES.cuerpoWebhookTmsDias, p_limite: 500, p_ahora: ahora },
    leer: (d) => ({ filas: numero((d as { encolados?: unknown } | null)?.encolados), parcial: (d as { parcial?: unknown } | null)?.parcial === true }),
    toleraAusencia: true,
  },
];

/** PostgREST PGRST202 / Postgres 42883: la función aún no existe en la base. */
const AUSENTE = new Set(['PGRST202', '42883']);

/** Corre una lista de purgas, una tras otra. Nunca lanza: cada una devuelve su propio resultado. */
export async function correrPurgas(llamadas: Llamada[], clavesLog = 'agentes'): Promise<ResultadoPurgaAgente[]> {
  const salida: ResultadoPurgaAgente[] = [];
  for (const l of llamadas) {
    try {
      const r = await supabaseAdmin().rpc(l.rpc, l.args);
      if (r.error && l.toleraAusencia && AUSENTE.has((r.error as { code?: string }).code ?? '')) {
        logger.warn(`cron.purgar.${clavesLog}_sin_migrar`, { purga: l.nombre });
        salida.push({ nombre: l.nombre, ok: true, filas: 0, parcial: false, error: null });
        continue;
      }
      if (r.error) {
        logger.error(`cron.purgar.${clavesLog}_fallo`, { purga: l.nombre, err: r.error.message });
        salida.push({ nombre: l.nombre, ok: false, filas: null, parcial: false, error: r.error.message });
        continue;
      }
      const { filas, parcial } = l.leer(r.data);
      if (filas === null) {
        // Una respuesta que no se entiende NO se lee como «cero filas».
        salida.push({ nombre: l.nombre, ok: false, filas: null, parcial: false, error: 'respuesta_invalida' });
        continue;
      }
      salida.push({ nombre: l.nombre, ok: true, filas, parcial, error: null });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      logger.error(`cron.purgar.${clavesLog}_excepcion`, { purga: l.nombre, err: error });
      salida.push({ nombre: l.nombre, ok: false, filas: null, parcial: false, error });
    }
  }
  return salida;
}

/** Corre las purgas de los agentes (nueve). Nunca lanza. */
export async function mantenerDatosAgentes(ahora: Date = new Date()): Promise<ResultadoPurgaAgente[]> {
  return correrPurgas(LLAMADAS(ahora.toISOString()), 'agentes');
}
