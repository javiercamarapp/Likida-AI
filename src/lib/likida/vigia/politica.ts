// ═══════════════════════════════════════════════════════════════════════════
// LA POLÍTICA DE ENVÍO: ¿sale solo, o lo aprueba el gerente con un toque?
//
// Dos modos por flota (`vigia_config.modo_aprobacion`):
//
//   · `siempre` (el default): TODA respuesta del agente espera al gerente.
//   · `autoenviar_bajo_riesgo`: el agente envía SOLO lo que cumple TODO esto:
//       1. la intención es de las de «dato del viaje» o saludo (no queja, no
//          pide humano, no «otro», no baja);
//       2. el borrador salió de PLANTILLA con datos reales (no de un modelo) y
//          sin faltantes ni tareas humanas, riesgo `bajo`;
//       3. la clasificación es confiable (≥ 0.85) y no trae NINGUNA señal
//          (inyección, folio ajeno, spam…);
//       4. la conversación no está molesta ni escalada ni en manos de un humano;
//       5. el gerente YA validó esa intención: aprobó N respuestas de ella sin
//          editarlas (`autoenviar_min_aprobaciones`). Así el autoenvío se
//          GANA con evidencia, intención por intención, y no se enciende de golpe.
//
//   · `directo` (1039): el cliente le escribe al número del agente. Sale solo lo que tiene dato confirmado y salió de PLANTILLA
//     (`respondeDirecto`); lo demás se DERIVA: se le pide que lo solicite en su grupo y se avisa al coordinador. No pide aprobaciones.
//
// Con `solo_avisar` (0798) ninguno de los dos modos aplica: no sale texto libre al cliente.
//
// Ante cualquier duda la respuesta es «aprobar»: equivocarse hacia pedir un
// toque cuesta segundos; equivocarse hacia mandar solo puede costar un cliente.
// ═══════════════════════════════════════════════════════════════════════════
import type { Borrador } from './redactor';
import type { PerfilTenant } from '@/lib/auth/visibilidad';
import type { Clasificacion, ConfigVigia, Conversacion, Intencion } from './tipos';

/** Las intenciones cuya respuesta puede salir sin aprobación (si todo lo demás cumple). */
export const INTENCIONES_AUTOENVIABLES: readonly Intencion[] = ['ubicacion', 'eta', 'documentos', 'saludo'];

export const CONFIANZA_MINIMA_AUTOENVIO = 0.85;

/** En `directo` también los datos de la unidad del viaje del propio cliente (contacto autorizado y con consentimiento). */
export const INTENCIONES_DIRECTAS: readonly Intencion[] = [...INTENCIONES_AUTOENVIABLES, 'datos_unidad'];

export type DecisionEnvio =
  | { accion: 'autoenviar'; motivo: string }
  | { accion: 'aprobar'; motivo: string }
  | { accion: 'derivar'; motivo: string }
  | { accion: 'ninguna'; motivo: string };

export interface EntradaPolitica {
  config: Pick<ConfigVigia, 'habilitado' | 'modoAprobacion' | 'autoenviarMinAprobaciones' | 'soloAvisar'>;
  clasificacion: Pick<Clasificacion, 'intencion' | 'confianza' | 'senales'> & Partial<Pick<Clasificacion, 'secundarias'>>;
  borrador: Pick<Borrador, 'riesgo' | 'faltantes' | 'tareas' | 'requiereHumano' | 'origen'> & Partial<Pick<Borrador, 'respaldo'>>;
  conversacion: Pick<Conversacion, 'control' | 'molestiaNivel' | 'escalamientoNivel'>;
  /**
   * CT-A345-23: perfil de la flota. Bajo `cinco_agentes` no existe el autoenvio: `autoenviar_bajo_riesgo` se trata como `siempre` aunque la fila
   * de config diga otra cosa (defensa en profundidad: `repo.config` ya lo fuerza al leer). Ausente = sin perfil, el comportamiento de siempre.
   */
  perfil?: PerfilTenant | null;
  /** Cuántas respuestas de ESTA intención el gerente aprobó sin editar. */
  aprobacionesSinEditar: number;
}

/** `null` = se puede contestar solo; si no, por qué se deriva. Ante la duda, deriva: el cliente siempre tiene su grupo. */
function motivoParaDerivar(e: EntradaPolitica): string | null {
  const c = e.clasificacion;
  if (![c.intencion, ...(c.secundarias ?? [])].every((i) => INTENCIONES_DIRECTAS.includes(i))) return 'pregunta_para_una_persona';
  if (c.senales.length > 0) return 'clasificacion_con_senales';
  if (c.confianza < CONFIANZA_MINIMA_AUTOENVIO) return 'confianza_baja';
  if (e.borrador.requiereHumano || e.borrador.faltantes.length > 0 || e.borrador.tareas.length > 0) return 'faltan_datos_o_hay_tareas';
  if (e.borrador.origen !== 'plantilla') return 'redaccion_de_modelo';
  // «medio» solo por lo que en este modo sí se contesta: los datos de la unidad, o preguntar de cuál de SUS viajes habla.
  const r = e.borrador.respaldo ?? {};
  // La cita ya pasó o el viaje lleva días sin cierre: lo que diríamos puede ser viejo.
  if (r.vigenciaDudosa) return String(r.vigenciaDudosa);
  if (e.borrador.riesgo === 'alto' || r.recortada === true) return 'riesgo_no_bajo';
  if (e.borrador.riesgo === 'medio' && !r.datosUnidad && !Array.isArray(r.viajes)) return 'riesgo_no_bajo';
  if (e.conversacion.molestiaNivel > 0) return 'conversacion_con_molestia';
  return null;
}

export function decidirEnvio(e: EntradaPolitica): DecisionEnvio {
  if (!e.config.habilitado) return { accion: 'ninguna', motivo: 'agente_apagado' };
  if (e.conversacion.control === 'humano') return { accion: 'ninguna', motivo: 'conversacion_en_manos_de_un_humano' };
  // 0798 «solo avisar»: el Vigía no le escribe al cliente (ni autoenvía ni deja borradores por aprobar); sigue clasificando y escalando.
  if (e.config.soloAvisar === true) return { accion: 'ninguna', motivo: 'solo_avisar' };
  if (e.config.modoAprobacion === 'directo') {
    const motivo = motivoParaDerivar(e);
    return motivo ? { accion: 'derivar', motivo } : { accion: 'autoenviar', motivo: 'dato_confirmado' };
  }
  if (e.perfil === 'cinco_agentes' || e.config.modoAprobacion !== 'autoenviar_bajo_riesgo') return { accion: 'aprobar', motivo: 'modo_siempre_aprobar' };

  if (!INTENCIONES_AUTOENVIABLES.includes(e.clasificacion.intencion)) return { accion: 'aprobar', motivo: 'intencion_no_autoenviable' };
  if (e.clasificacion.senales.length > 0) return { accion: 'aprobar', motivo: 'clasificacion_con_senales' };
  if (e.clasificacion.confianza < CONFIANZA_MINIMA_AUTOENVIO) return { accion: 'aprobar', motivo: 'confianza_baja' };
  if (e.borrador.riesgo !== 'bajo') return { accion: 'aprobar', motivo: 'riesgo_no_bajo' };
  if (e.borrador.respaldo?.vigenciaDudosa) return { accion: 'aprobar', motivo: String(e.borrador.respaldo.vigenciaDudosa) };
  if (e.borrador.requiereHumano) return { accion: 'aprobar', motivo: 'requiere_humano' };
  if (e.borrador.faltantes.length > 0 || e.borrador.tareas.length > 0) return { accion: 'aprobar', motivo: 'faltan_datos_o_hay_tareas' };
  if (e.borrador.origen !== 'plantilla') return { accion: 'aprobar', motivo: 'redaccion_de_modelo' };
  if (e.conversacion.molestiaNivel > 0 || e.conversacion.escalamientoNivel > 0) return { accion: 'aprobar', motivo: 'conversacion_con_molestia' };
  if (e.aprobacionesSinEditar < e.config.autoenviarMinAprobaciones) return { accion: 'aprobar', motivo: 'intencion_aun_no_validada' };
  return { accion: 'autoenviar', motivo: 'bajo_riesgo_validado' };
}
