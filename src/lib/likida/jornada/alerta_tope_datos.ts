import { z } from 'zod';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { appUrl } from '@/lib/env';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { enviarConFallback } from '@/lib/meta/enviar_con_fallback';
import { enviarCorreo } from '@/lib/correo/enviar';
import { destinatariosEscalacion } from '../conductor/escalamiento';
import { dentroDeVentana } from '../conductor/config';
import { operadorConUnidadDetenida } from '../conductor/compuerta_operador';
import { leerAgenteChoferHabilitado, leerConfigConductor } from '../conductor/repo';
import { esVoluntarioDePiloto, hayEmergenciaDeTelefono } from '../conductor/trabajo';
import { asientosDeJornada, leerPolitica } from './repo';
import type {
  ConfigAlerta, PuertosAlerta, FilaCandidata, NivelAlerta, CanalEncargado, CanalOperador, EstadoDestino, ReclamoAlerta,
} from './alerta_tope';
import type { Procedencia } from './modelo';

// ═══════════════════════════════════════════════════════════════════════════
// LOS PUERTOS REALES DE LA ALERTA DE TOPE (base, WhatsApp y correo) y la
// configuración por flota. Cada consulta por flota lleva `.eq('tenant_id')`; la
// única que cruza flotas es la RPC `jornadas_en_curso_para_alerta` (solo las
// flotas con la alerta ENCENDIDA).
// ═══════════════════════════════════════════════════════════════════════════

const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function aConfig(f: Record<string, unknown>): ConfigAlerta {
  return {
    tenantId: String(f.tenant_id),
    topeHoras: num(f.tope_horas),
    umbralAvisoPct: Number(f.umbral_aviso_pct ?? 80),
    umbralCriticoPct: Number(f.umbral_critico_pct ?? 95),
    canalEncargado: (f.canal_encargado as CanalEncargado) ?? 'whatsapp',
    canalOperador: (f.canal_operador as CanalOperador) ?? 'whatsapp',
    correoEncargado: (f.correo_encargado as string | null) ?? null,
  };
}

export const puertosAlertaReales: PuertosAlerta = {
  async candidatas(ahora, limite) {
    const { data, error } = await acotada(
      supabaseAdmin().rpc('jornadas_en_curso_para_alerta', { p_ahora: ahora.toISOString(), p_limite: limite }),
      'jornada.alerta.candidatas',
    );
    if (error) throw new Error(`jornada.alerta.candidatas: ${error.message}`);
    if (!Array.isArray(data)) throw new Error('jornada.alerta.candidatas: respuesta inválida (¿migración 0502 sin aplicar?)');
    const filas: FilaCandidata[] = (data as Array<Record<string, unknown>>).map((f) => ({
      tenantId: String(f.tenant_id), jornadaId: String(f.jornada_id), operadorId: String(f.operador_id), dia: String(f.dia),
      config: aConfig(f),
    }));
    return { filas, hayMas: filas.length >= limite };
  },
  asientos: asientosDeJornada,
  politica: leerPolitica,
  async datosDelOperador(tenantId, operadorId) {
    const { data, error } = await acotada(
      supabaseAdmin().from('operador').select('nombre, telefono, terminal_id, activo, oposicion_automatizada')
        .eq('tenant_id', tenantId).eq('id', operadorId).maybeSingle(),
      'jornada.alerta.operador',
    );
    if (error) throw new Error(`jornada.alerta.operador: ${error.message}`);
    if (!data) return null;
    // A38-SEG-01: un operador dado de baja NI UNO CON OPOSICIÓN ARCO VIGENTE
    // (`operador.oposicion_automatizada`, mig. 0100) recibe avisos; su
    // expediente sigue siendo evaluable y el encargado sigue recibiendo su
    // escalación. Sin teléfono no hay envío proactivo, que es como ya se
    // trataba la baja. Mismo predicado que los otros dos emisores que honran
    // la regla de oro —`conductor/repo.ts:184` y `convenios/repo.ts:656`—:
    // antes este `select` no pedía la columna, así que la regla era
    // indecidible por construcción y el chofer que ejerció su oposición no
    // recibía la solicitud del Agente 5 pero sí este aviso, el mismo día y al
    // mismo teléfono.
    const avisable = data.activo !== false && !data.oposicion_automatizada;
    return { nombre: String(data.nombre ?? ''), telefono: avisable ? (data.telefono as string | null) ?? null : null, terminalId: (data.terminal_id as string | null) ?? null };
  },
  encargados: (tenantId, terminalId) => destinatariosEscalacion(tenantId, terminalId, 1),
  async reclamar(a) {
    const { data, error } = await acotada(supabaseAdmin().rpc('reclamar_jornada_alerta', {
      p_tenant: a.tenantId, p_jornada: a.jornadaId, p_nivel: a.nivel, p_minutos: a.minutos, p_tope: a.topeMin,
      p_cota: a.cota, p_fuente: a.fuente, p_descanso_abierto: a.descansoSinCierre, p_ahora: a.ahora.toISOString(),
    }), 'jornada.alerta.reclamar');
    if (error) { logger.error('jornada.alerta_reclamar_fallo', { err: error.message }); return 'fallo'; }
    const fila = (Array.isArray(data) ? data[0] : data) as {
      alerta_id?: string; claim_token?: string; ya_enviado?: boolean;
      minutos_registrados?: number; tope_minutos?: number; cota_inferior?: boolean; fuente?: string; descanso_sin_cierre?: boolean;
      encargado_canal?: string | null; encargado_estado?: string; encargado_motivo?: string | null;
      operador_canal?: string | null; operador_estado?: string; operador_motivo?: string | null;
    } | null | undefined;
    if (!fila?.alerta_id || !fila.claim_token) return null;
    const reclamo: ReclamoAlerta = { id: fila.alerta_id, token: fila.claim_token };
    // El candado `enviado_en` (0845): esta retoma ya tuvo un envío real confirmado en un intento
    // anterior. Los datos que siguen son los PRESERVADOS por la base (no los que mandamos nosotros
    // en `a.*`), con los que de verdad salió el primer aviso.
    if (fila.ya_enviado === true) {
      reclamo.yaEnviado = {
        minutos: Number(fila.minutos_registrados ?? a.minutos), topeMin: Number(fila.tope_minutos ?? a.topeMin),
        cota: fila.cota_inferior === true, fuente: (fila.fuente as Procedencia | undefined) ?? a.fuente,
        descansoSinCierre: fila.descanso_sin_cierre === true,
        encargado: { canal: (fila.encargado_canal as CanalEncargado | null) ?? null, estado: (fila.encargado_estado as EstadoDestino | undefined) ?? 'pendiente', motivo: fila.encargado_motivo ?? null },
        operador: { canal: (fila.operador_canal as CanalOperador | null) ?? null, estado: (fila.operador_estado as EstadoDestino | undefined) ?? 'pendiente', motivo: fila.operador_motivo ?? null },
      };
    }
    return reclamo;
  },
  async marcarEnviada(a) {
    const { data, error } = await acotada(supabaseAdmin().rpc('marcar_jornada_alerta_enviada', {
      p_tenant: a.tenantId, p_id: a.reclamo.id, p_claim: a.reclamo.token,
      p_enc_canal: a.encargado.canal, p_enc_estado: a.encargado.estado, p_enc_motivo: a.encargado.motivo,
      p_op_canal: a.operador.canal, p_op_estado: a.operador.estado, p_op_motivo: a.operador.motivo,
      p_ahora: a.ahora.toISOString(),
    }), 'jornada.alerta.marcar_enviada');
    if (error) { logger.error('jornada.alerta_marcar_enviada_fallo', { err: error.message }); return false; }
    return data === true;
  },
  async cerrar(a) {
    const { data, error } = await acotada(supabaseAdmin().rpc('cerrar_jornada_alerta', {
      p_tenant: a.tenantId, p_id: a.reclamo.id, p_claim: a.reclamo.token, p_estado: a.estado,
      p_enc_canal: a.encargado.canal, p_enc_estado: a.encargado.estado, p_enc_motivo: a.encargado.motivo,
      p_op_canal: a.operador.canal, p_op_estado: a.operador.estado, p_op_motivo: a.operador.motivo,
      p_ahora: a.ahora.toISOString(),
    }), 'jornada.alerta.cerrar');
    if (error) throw new Error(`jornada.alerta.cerrar: ${error.message}`);
    return data === true;
  },
  async liberar(tenantId, reclamo) {
    const { data, error } = await acotada(
      supabaseAdmin().rpc('liberar_jornada_alerta', { p_tenant: tenantId, p_id: reclamo.id, p_claim: reclamo.token }),
      'jornada.alerta.liberar',
    );
    if (error) { logger.error('jornada.alerta_liberar_fallo', { err: error.message }); return false; }
    return data === true;
  },
  async enviarWa(telefono, msg, tenantId, ahora, contexto) {
    // A37-A5-05 y A39-A5-03: el aviso AL OPERADOR le escribe con la jornada en curso (conduciendo): misma compuerta que todo envío proactivo al
    // chofer —Agente 5 habilitado (0859, fail-closed), ventana horaria de la flota, sin emergencia abierta, voluntario vigente y UNIDAD DETENIDA—.
    // El del encargado no pasa por aquí.
    if (contexto === 'jornada.alerta_operador') {
      let motivo: string | null = null;
      try {
        const config = await leerConfigConductor(tenantId);
        if (!(await leerAgenteChoferHabilitado(tenantId)).habilitado) motivo = 'el Agente 5 no está habilitado para esta flota (o no se pudo comprobar)';
        else if (!dentroDeVentana(config, ahora)) motivo = 'fuera de la ventana horaria de la flota';
        else if (await hayEmergenciaDeTelefono(tenantId, telefono, ahora)) motivo = 'el operador tiene una emergencia abierta';
        else if (!(await esVoluntarioDePiloto(tenantId, telefono))) motivo = 'el operador no es voluntario vigente del piloto';
        else {
          // A39-A5-03: este aviso sale al 80 % del tope, con la jornada EN CURSO: solo se escribe con la unidad detenida (misma compuerta que todo envío al chofer).
          const g = await operadorConUnidadDetenida(tenantId, telefono, config, ahora);
          if (!g.permitido) motivo = `la unidad del operador no está detenida o no se pudo comprobar (${g.razon})`;
        }
      } catch { motivo = 'no se pudo comprobar la compuerta de seguridad del operador'; }
      if (motivo) {
        logger.warn('jornada.alerta_operador_bloqueada', { tenant: tenantId, motivo });
        return { ok: false, reintentable: true, bloqueadoPorCompuerta: true, motivo: `No se envió: ${motivo}.` };
      }
    }
    const e = await enviarConFallback(telefono, { texto: msg.texto, plantilla: msg.plantilla, contexto, tenantId, ahora });
    // `encolado` (RES-1): Meta ya dejó el mensaje en `wa_outbox` para un rechazo reintentable o con
    // token vencido — se descartaba aquí y causaba un segundo WhatsApp real (HALLAZGO 1, A12).
    return e.ok ? { ok: true, reintentable: false } : { ok: false, reintentable: e.reintentable, encolado: e.encolado, motivo: e.mensaje };
  },
  async enviarCorreo(para, correo, tenantId) {
    // F39 (R4): sale POR CUENTA de la flota; con `tenantId`, `enviarCorreo` consulta su plan (pausada, cancelada o ilegible ⇒ no sale).
    const e = await enviarCorreo(para, correo, { tenantId });
    if (e.ok) return { ok: true, reintentable: false };
    if (e.motivo === 'rechazado' && e.detalle.startsWith('plan_')) {
      // Mismo trato que el WhatsApp de este aviso (503 en `meta/client.ts`): «vuelve más tarde», el nivel no se consume.
      logger.warn('jornada.alerta_correo_frenado_por_plan', { tenant: tenantId, motivo: e.detalle });
      return { ok: false, reintentable: true, motivo: `el plan de la flota frenó el correo (${e.detalle})` };
    }
    return { ok: false, reintentable: e.motivo === 'red', motivo: e.motivo === 'sin_configurar' ? 'el correo no está configurado en este entorno' : `correo ${e.motivo}` };
  },
  appUrl,
};

// ── Configuración por flota ────────────────────────────────────────────────

export async function leerConfigAlerta(tenantId: string): Promise<ConfigAlerta & { activa: boolean } | null> {
  const { data, error } = await acotada(
    supabaseAdmin().from('jornada_alerta_config')
      .select('tenant_id, activa, tope_horas, umbral_aviso_pct, umbral_critico_pct, canal_encargado, canal_operador, correo_encargado')
      .eq('tenant_id', tenantId).maybeSingle(),
    'jornada.alerta.config',
  );
  if (error) throw new Error(`jornada.alerta.config: ${error.message}`);
  return data ? { ...aConfig(data as Record<string, unknown>), activa: (data as { activa: boolean }).activa === true } : null;
}

export const EntradaConfigAlerta = z.object({
  activa: z.boolean(),
  // Mínimo en el SERVIDOR (ronda 15): el HTML ya pone min=0.25, pero un POST con 0.005 pasaba `gt(0)` y generaba alertas inmediatas a todos
  // los operadores de la propia flota (la columna es numeric(4,2): 0.005 se guarda como 0.01). Un cuarto de hora es lo mínimo con sentido.
  topeHoras: z.number().min(0.25, 'El tope propio debe ser de al menos 0.25 horas (un cuarto de hora)').max(12).nullable(),
  umbralAvisoPct: z.number().int().min(1).max(98),
  umbralCriticoPct: z.number().int().min(2).max(99),
  canalEncargado: z.enum(['whatsapp', 'correo', 'ambos', 'ninguno']),
  canalOperador: z.enum(['whatsapp', 'ninguno']),
  correoEncargado: z.string().trim().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/).nullable(),
}).refine((v) => v.umbralAvisoPct < v.umbralCriticoPct, { message: 'El umbral de aviso debe ser menor que el crítico', path: ['umbralAvisoPct'] })
  .refine((v) => (v.canalEncargado !== 'correo' && v.canalEncargado !== 'ambos') || v.correoEncargado !== null, { message: 'Con canal de correo hace falta la dirección del encargado', path: ['correoEncargado'] });
export type EntradaConfigAlertaT = z.infer<typeof EntradaConfigAlerta>;

/** Valida y guarda (upsert por flota). Devuelve el primer motivo de rechazo en palabras, o `null` si guardó. */
export async function guardarConfigAlerta(tenantId: string, entrada: unknown, actor: { id?: string; email: string }): Promise<string | null> {
  const v = EntradaConfigAlerta.safeParse(entrada);
  if (!v.success) return v.error.issues[0]?.message ?? 'Configuración inválida';
  const c = v.data;
  const { error } = await acotada(
    supabaseAdmin().from('jornada_alerta_config').upsert({
      tenant_id: tenantId, activa: c.activa, tope_horas: c.topeHoras, umbral_aviso_pct: c.umbralAvisoPct,
      umbral_critico_pct: c.umbralCriticoPct, canal_encargado: c.canalEncargado, canal_operador: c.canalOperador,
      correo_encargado: c.correoEncargado, declarada_por: actor.id ?? null, declarada_por_email: actor.email,
      actualizada_en: new Date().toISOString(),
    }, { onConflict: 'tenant_id' }),
    'jornada.alerta.guardar_config',
  );
  if (error) { logger.error('jornada.alerta_config_no_guardada', { tenantId, err: error.message }); return 'No se pudo guardar la configuración. Vuelve a intentar.'; }
  return null;
}

// ── Lectura para el tablero y la exportación ───────────────────────────────

export interface AlertaDeJornada {
  jornadaId: string; nivel: NivelAlerta; minutos: number; topeMin: number; cotaInferior: boolean;
  fuente: string; estado: string; encargadoEstado: string; operadorEstado: string; creadaEn: string;
}

/** Las alertas de un conjunto de jornadas (por id), de ESTA flota. Lanza si la base no contesta. */
export async function alertasDeJornadas(tenantId: string, jornadaIds: readonly string[]): Promise<AlertaDeJornada[]> {
  const salida: AlertaDeJornada[] = [];
  for (let i = 0; i < jornadaIds.length; i += 150) {
    const { data, error } = await acotada(
      supabaseAdmin().from('jornada_alerta')
        .select('jornada_id, nivel, minutos_registrados, tope_minutos, cota_inferior, fuente, estado, encargado_estado, operador_estado, creada_en')
        .eq('tenant_id', tenantId).in('jornada_id', jornadaIds.slice(i, i + 150)).order('creada_en').range(0, 999),
      'jornada.alerta.de_jornadas',
    );
    if (error) throw new Error(`jornada.alerta.de_jornadas: ${error.message}`);
    for (const f of data ?? []) {
      salida.push({
        jornadaId: String(f.jornada_id), nivel: f.nivel as NivelAlerta, minutos: Number(f.minutos_registrados), topeMin: Number(f.tope_minutos),
        cotaInferior: f.cota_inferior === true, fuente: String(f.fuente), estado: String(f.estado),
        encargadoEstado: String(f.encargado_estado), operadorEstado: String(f.operador_estado), creadaEn: String(f.creada_en),
      });
    }
  }
  return salida;
}
