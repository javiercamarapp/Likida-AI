import { alcanceDePatio, dentroDelAlcance } from '@/lib/auth/patio';
import { puedeAdministrar, puedeAsignar } from '@/lib/auth/permisos';
import { logger } from '@/lib/logger';
import { canalDeEnvio } from '@/lib/meta/canal_envio';
import { conCanal, destinatarioWhatsApp } from '@/lib/meta/client';
import { veredictoSalidasDeFlota } from '@/lib/saas/salidas_flota';
import { anotarBitacora } from '../bitacora_escritura';
import { leerInterruptor } from '../interruptores';
import { ventanaDeContacto } from '../wa_ventana';
import { evaluarCompuertaDeViajes } from './ejecutor';
import { contieneDatoDeSeguridad } from './guardia_seguridad';
import { telefonoAlcanzable } from './preflight_piloto';
import { leerConfigConductor, type ViajeContexto } from './repo';
import {
  encolarMensajeOficina, guardarInterruptorOficina, leerInterruptorOficina, leerViajeParaResponder, type ResultadoEncolar,
} from './repo_conversaciones';
import { viajeEnEmergencia } from './seguridad_chofer';
import { hayEmergenciaDeTelefono, leerEmergenciasAbiertas, leerMuestrasGps, leerSitiosGeometriaDeViajes, leerViajesAbiertosDeTelefono } from './trabajo';

// ═══════════════════════════════════════════════════════════════════════════
// RESPONDER AL OPERADOR DESDE «CONVERSACIONES» (1044).
//
// `evaluarRespuesta` dice si se le puede escribir AHORA y, si no, por qué. La pantalla la usa para explicarlo antes de que alguien
// escriba, y `responderAlOperador` la vuelve a correr al enviar: entre abrir la pantalla y mandar puede cerrarse la ventana, arrancar la
// unidad o abrirse una emergencia. Nada de lo que decide sale del formulario: flota y rol vienen de la sesión; viaje, operador, patio y
// teléfono, de la base por id.
//
// ── FALLA CERRADO ──────────────────────────────────────────────────────────
// Lo que no se pudo leer es un NO (`ilegible`). La ventana «desconocida» también: Meta acepta el texto y lo rechaza después.
//
// ── SOLO TEXTO, SOLO DENTRO DE LA VENTANA ──────────────────────────────────
// No hay en el catálogo una plantilla para un mensaje libre de la oficina al operador (todas piden algo concreto del viaje, y
// `aviso_operacion_v1` es para la oficina), así que fuera de ventana se dice que el operador tiene que escribir primero.
//
// ── DURABLE Y UNA SOLA VEZ ─────────────────────────────────────────────────
// Se guarda el mensaje junto con su salida en `wa_outbox`; la cola lo manda en menos de un minuto. Vive `MINUTOS_VIGENCIA`: si no salió
// para entonces ya no sale, porque las compuertas (unidad detenida, sin emergencia) se comprobaron al escribirlo.
// ═══════════════════════════════════════════════════════════════════════════

export const MAX_TEXTO_AL_OPERADOR = 1000;
export const MINUTOS_VIGENCIA = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type MotivoNoResponder =
  | 'sin_permiso' | 'fuera_de_patio' | 'no_disponible' | 'apagado' | 'viaje_cerrado' | 'operador_baja' | 'oposicion' | 'sin_telefono'
  | 'plan' | 'whatsapp_apagado' | 'linea' | 'emergencia' | 'en_marcha' | 'sin_gps' | 'ventana_cerrada' | 'ventana_desconocida' | 'ilegible';

export type EstadoRespuesta = { puede: true; expiraEn: string | null } | { puede: false; motivo: MotivoNoResponder };

export interface ContextoRespuesta { tenantId: string; rol: string; usuarioId: string; email: string | null }

export interface DepsRespuesta {
  viaje: typeof leerViajeParaResponder;
  alcance: typeof alcanceDePatio;
  interruptorFlota: typeof leerInterruptorOficina;
  interruptorGlobal: () => Promise<'encendido' | 'apagado' | 'ilegible'>;
  salidas: typeof veredictoSalidasDeFlota;
  canal: typeof canalDeEnvio;
  /** ¿El operador, su unidad o el viaje tienen una emergencia abierta? Lanza si no se puede leer. */
  emergencia: (v: ViajeContexto, telefono: string, ahora: Date) => Promise<boolean>;
  /** La compuerta «unidad detenida» sobre este viaje y los demás abiertos del operador. Lanza si no se puede leer. */
  movimiento: (v: ViajeContexto, telefono: string, ahora: Date) => Promise<{ permitido: boolean; razon: string }>;
  ventana: typeof ventanaDeContacto;
  encolar: typeof encolarMensajeOficina;
  bitacora: typeof anotarBitacora;
  guardarInterruptor: typeof guardarInterruptorOficina;
}

async function emergenciaReal(v: ViajeContexto, telefono: string, ahora: Date): Promise<boolean> {
  const [porTelefono, abiertas] = await Promise.all([hayEmergenciaDeTelefono(v.tenantId, telefono, ahora), leerEmergenciasAbiertas([v.tenantId], ahora)]);
  return porTelefono || viajeEnEmergencia(v, abiertas);
}

async function movimientoReal(v: ViajeContexto, telefono: string, ahora: Date): Promise<{ permitido: boolean; razon: string }> {
  const config = await leerConfigConductor(v.tenantId);
  if (config.compuertaMovimientoActiva !== true) return { permitido: true, razon: 'compuerta_apagada' };
  const abiertos = await leerViajesAbiertosDeTelefono(v.tenantId, telefono);
  const viajes = abiertos.some((x) => x.id === v.id) ? abiertos : [v, ...abiertos];
  const veredictos = await evaluarCompuertaDeViajes({ muestrasUnidad: leerMuestrasGps, sitiosDe: leerSitiosGeometriaDeViajes }, viajes, new Map([[v.tenantId, config]]), ahora);
  for (const x of viajes) {
    const r = veredictos.get(x.id);
    if (!r) return { permitido: false, razon: 'sin_veredicto' };
    if (!r.permitido) return r;
  }
  return { permitido: true, razon: 'detenida' };
}

export const depsRespuestaReales: DepsRespuesta = {
  viaje: leerViajeParaResponder, alcance: alcanceDePatio, interruptorFlota: leerInterruptorOficina, interruptorGlobal: () => leerInterruptor('global'),
  salidas: veredictoSalidasDeFlota, canal: canalDeEnvio, emergencia: emergenciaReal, movimiento: movimientoReal, ventana: ventanaDeContacto,
  encolar: encolarMensajeOficina, bitacora: anotarBitacora, guardarInterruptor: guardarInterruptorOficina,
};

/** Las razones de la compuerta que afirman que la unidad se mueve; las demás solo dicen que no hay cómo saberlo. */
const EN_MARCHA = new Set(['conduciendo', 'en_movimiento', 'ignicion_encendida']);

type Listo = { viaje: ViajeContexto; telefono: string; canal: Awaited<ReturnType<typeof canalDeEnvio>> & { error?: never }; expiraEn: string | null };
type Evaluacion = { ok: true; listo: Listo } | { ok: false; motivo: MotivoNoResponder };

async function evaluar(ctx: ContextoRespuesta, viajeId: string, ahora: Date, d: DepsRespuesta): Promise<Evaluacion> {
  const no = (motivo: MotivoNoResponder): Evaluacion => ({ ok: false, motivo });
  if (!puedeAsignar(ctx.rol)) return no('sin_permiso');
  try {
    const [interruptor, leido, alcance] = await Promise.all([d.interruptorFlota(ctx.tenantId), d.viaje(ctx.tenantId, viajeId), d.alcance(ctx.tenantId, ctx.usuarioId, ctx.rol)]);
    if (!leido) return no('viaje_cerrado');
    if (!alcance) return no('sin_permiso');
    if (!dentroDelAlcance(alcance, leido.viaje.terminalId)) return no('fuera_de_patio');
    if (interruptor !== 'encendido') return no(interruptor);
    if (!leido.vivo) return no('viaje_cerrado');
    if (!leido.operadorActivo) return no('operador_baja');
    if (leido.operadorConOposicion) return no('oposicion');
    const telefono = leido.viaje.operadorTelefono;
    if (!telefono || !telefonoAlcanzable(telefono)) return no('sin_telefono');

    const [global, salidas, canal, emergencia, movimiento] = await Promise.all([
      d.interruptorGlobal(), d.salidas(ctx.tenantId), d.canal(ctx.tenantId), d.emergencia(leido.viaje, telefono, ahora), d.movimiento(leido.viaje, telefono, ahora),
    ]);
    if (emergencia) return no('emergencia');
    if (global !== 'encendido') return no(global === 'apagado' ? 'whatsapp_apagado' : 'ilegible');
    if (!salidas.salen) return no(salidas.estado === 'ilegible' ? 'ilegible' : 'plan');
    if ('error' in canal) return no('linea');
    if (!movimiento.permitido) return no(EN_MARCHA.has(movimiento.razon) ? 'en_marcha' : 'sin_gps');

    const ventana = await d.ventana(telefono, ahora, canal.canal?.origen === 'tenant' ? canal.canal.phoneNumberId : null);
    if (ventana.estado !== 'abierta') return no(ventana.estado === 'cerrada' ? 'ventana_cerrada' : 'ventana_desconocida');
    return { ok: true, listo: { viaje: leido.viaje, telefono, canal, expiraEn: ventana.expiraEn } };
  } catch (e) {
    logger.error('conversaciones.evaluar_respuesta', { tenant: ctx.tenantId, viaje: viajeId, err: e instanceof Error ? e.message : String(e) });
    return no('ilegible');
  }
}

/** ¿Se le puede escribir ahora al operador de este viaje? Nunca lanza. */
export async function evaluarRespuesta(ctx: ContextoRespuesta, viajeId: string, ahora: Date = new Date(), d: DepsRespuesta = depsRespuestaReales): Promise<EstadoRespuesta> {
  const r = await evaluar(ctx, viajeId, ahora, d);
  return r.ok ? { puede: true, expiraEn: r.listo.expiraEn } : { puede: false, motivo: r.motivo };
}

export type ErrorRespuesta = MotivoNoResponder | 'texto_vacio' | 'texto_largo' | 'dato_seguridad' | 'formulario' | 'limite' | 'fallo';
export type ResultadoRespuesta = { ok: true } | { ok: false; motivo: ErrorRespuesta };

/** Quita caracteres de control (menos el salto de línea) y los espacios de los extremos. */
export function limpiarTexto(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '';
}

const MOTIVO_DE_LA_BASE: Record<Exclude<ResultadoEncolar, 'encolado' | 'repetido'>, ErrorRespuesta> = {
  llave_usada: 'formulario', apagado: 'apagado', viaje_no_disponible: 'viaje_cerrado', operador_no_disponible: 'operador_baja', limite: 'limite',
};

/** Guarda y encola UN mensaje de la oficina. La llave viene del formulario: el mismo envío repetido no manda dos. */
export async function responderAlOperador(
  ctx: ContextoRespuesta, fd: { get(k: string): unknown }, ahora: Date = new Date(), d: DepsRespuesta = depsRespuestaReales,
): Promise<ResultadoRespuesta> {
  const no = (motivo: ErrorRespuesta): ResultadoRespuesta => ({ ok: false, motivo });
  const viajeId = String(fd.get('viajeId') ?? '');
  const llave = String(fd.get('llave') ?? '');
  if (!UUID.test(viajeId) || !UUID.test(llave)) return no('formulario');
  const texto = limpiarTexto(fd.get('texto'));
  if (!texto) return no('texto_vacio');
  // `char_length` de Postgres cuenta caracteres, no unidades UTF-16.
  if ([...texto].length > MAX_TEXTO_AL_OPERADOR) return no('texto_largo');
  if (contieneDatoDeSeguridad(texto)) return no('dato_seguridad');

  const r = await evaluar(ctx, viajeId, ahora, d);
  if (!r.ok) return no(r.motivo);
  const { telefono, canal, expiraEn } = r.listo;
  const limite = ahora.getTime() + MINUTOS_VIGENCIA * 60_000;
  const cierre = expiraEn ? Date.parse(expiraEn) : Number.NaN;
  const venceEn = new Date(Number.isFinite(cierre) ? Math.min(limite, cierre) : limite);
  try {
    const guardado = await d.encolar({
      tenantId: ctx.tenantId, viajeId, autorId: ctx.usuarioId, texto, llave, venceEn,
      payload: conCanal({ messaging_product: 'whatsapp', to: destinatarioWhatsApp(telefono), type: 'text', text: { body: texto } }, canal.canal),
    });
    if (guardado === 'repetido') return { ok: true };
    if (guardado !== 'encolado') return no(MOTIVO_DE_LA_BASE[guardado]);
  } catch (e) {
    logger.error('conversaciones.responder', { tenant: ctx.tenantId, viaje: viajeId, err: e instanceof Error ? e.message : String(e) });
    return no('fallo');
  }
  await d.bitacora({
    tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: 'conductor.respuesta_oficina', entidad: 'viaje', entidadId: viajeId,
    detalle: { caracteres: [...texto].length },
  });
  return { ok: true };
}

/** Enciende o apaga las respuestas de la oficina en la flota. Solo el dueño (y el soporte de Likida). */
export async function cambiarInterruptorOficina(ctx: ContextoRespuesta, responde: boolean, d: DepsRespuesta = depsRespuestaReales): Promise<ResultadoRespuesta> {
  if (!puedeAdministrar(ctx.rol)) return { ok: false, motivo: 'sin_permiso' };
  try {
    const actual = await d.interruptorFlota(ctx.tenantId);
    if (actual === 'no_disponible') return { ok: false, motivo: 'no_disponible' };
    if ((actual === 'encendido') === responde) return { ok: true };
    await d.guardarInterruptor(ctx.tenantId, responde, ctx.usuarioId);
  } catch (e) {
    logger.error('conversaciones.interruptor', { tenant: ctx.tenantId, err: e instanceof Error ? e.message : String(e) });
    return { ok: false, motivo: 'fallo' };
  }
  await d.bitacora({
    tenantId: ctx.tenantId, actor: { id: ctx.usuarioId, email: ctx.email }, accion: responde ? 'conductor.respuestas_oficina_encendidas' : 'conductor.respuestas_oficina_apagadas',
    entidad: 'conductor_config', entidadId: ctx.tenantId,
  });
  return { ok: true };
}
