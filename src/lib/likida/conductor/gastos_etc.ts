import { logger } from '@/lib/logger';
import { parametrosAvisoOficina } from '@/lib/meta/aviso_oficina';
import { opcionesDeEnvio } from '@/lib/meta/plantillas_catalogo';
import type { BotonAcuse } from '@/lib/meta/client';
import { appUrl } from '@/lib/env';
import type { ConfigConductor } from './config';
import type { PuertosConductor } from './ejecutor';
import { puertosReales } from './ejecutor';
import { cerrarAvisoGastos, guardarRespuestaGastos, reclamarAvisoGastos, type ViajeContexto } from './repo';
import type { Salida } from './mensajes';
import type { MensajeSaliente } from './solicitudes';
import { PREFIJO_BOTON } from './tipos';

// ═══════════════════════════════════════════════════════════════════════════
// T-A5-51 — PREGUNTA PRE-VIAJE DE GASTOS / ETC (R07).
//
// Requisito del cliente (reunión 15-oct, audio ~23:09–23:56): «antes de que inicie el viaje, cuando le dan los gastos de viaje, que le llegue
// un mensaje al operador: si va a querer gastos de viaje o ETC, para que se le genere el vale; y si no, no se le genere». Lo pide el coordinador
// y lo DIFIERE él mismo («pero ya vemos ese proceso»): P2, no bloquea nada, y NO emite ni calcula ningún vale.
//
// ── CÓMO ENCAJA ────────────────────────────────────────────────────────────
//   · Salida: al ACEPTAR el viaje (`asignacion.ts → responderAsignacion`, ya con sus instrucciones enviadas) y SOLO si la flota tiene la perilla
//     `gastosEtcActiva`, sale la plantilla N03 `viaje_gastos_etc_v1` con «Sí, necesito gastos» (`gastos_si`) y «No necesito» (`gastos_no`).
//     Un viaje se acepta una sola vez (la base lo decide), así que la pregunta sale una sola vez. Si no sale o el chofer no contesta, NADA se
//     retiene: ni la aceptación, ni las instrucciones, ni la salida del viaje.
//   · Entrada: `atender.ts` lee los dos botones y llama a `responderGastos`, que guarda la respuesta por el puerto `guardar`
//     (`viaje_gastos_respuesta`, 1043: una por viaje; la base comprueba flota, viaje y operador).
//   · Con «sí» la oficina se entera por dos lados: el pendiente «Pidió gastos» en Seguimiento, hasta que alguien lo marca atendido con su
//     motivo, y UN WhatsApp al supervisor de la terminal (nivel 1), con `aviso_operacion_v1` fuera de la ventana de 24 h.
//   · Nunca se pide un monto ni se calcula nada (guardia de la ficha).
//
// ── RULINGS (reversibles) ──────────────────────────────────────────────────
//   · El reclamo del aviso vive en la misma fila de la respuesta (no en `viaje_hito_aviso`, que cuelga de un hito): único por viaje. Si la
//     corrida murió entre guardar y avisar, el siguiente toque del chofer lo retoma; si nadie toca, el pendiente ya está en Seguimiento.
//   · El aviso NO lleva «Ya lo atiendo»: ese botón cierra las escalaciones del viaje, y acusar un retraso no significa haber dado el vale.
//   · Sin la 1043 aplicada se contesta que no se pudo anotar (no se finge) y se le pide avisar a su supervisor.
//   · El botón se atiende aunque la perilla se apague después de mandar N03 (no dejar un botón muerto), igual que T-A5-47.
//   · «Qué es ETC» y cómo se emite el vale es la definición externa D-7: aquí solo se pregunta y se guarda si/no.
// ═══════════════════════════════════════════════════════════════════════════

export type RespuestaGastos = 'si' | 'no';
export type ResultadoGuardarGastos = 'guardado' | 'ya_respondio' | 'sin_almacen' | 'no_encontrado' | 'fallo';

const una = (t: string | null | undefined, n: number): string => (t ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** La pregunta N03: texto con dos botones dentro de la ventana de 24 h, la plantilla `viaje_gastos_etc_v1` si ya cerró. Pura. */
export function armarPreguntaGastos(v: Pick<ViajeContexto, 'id' | 'folio' | 'operadorNombre'>): MensajeSaliente {
  const folio = una(v.folio, 30) || v.id.slice(0, 8);
  const nombre = una(v.operadorNombre, 40).split(' ')[0] || 'chofer';
  const botones: BotonAcuse[] = [
    { id: `${PREFIJO_BOTON.gastosSi}:${v.id}`, titulo: 'Sí, necesito gastos' },
    { id: `${PREFIJO_BOTON.gastosNo}:${v.id}`, titulo: 'No necesito' },
  ];
  return {
    texto: `Hola ${nombre}, antes de iniciar el viaje ${folio} necesitamos saber si requieres gastos de viaje o ETC para generar tu vale. Elige una opción.`,
    botones,
    plantilla: {
      nombre: 'viaje_gastos_etc_v1',
      ...opcionesDeEnvio('viaje_gastos_etc_v1', { cuerpo: [nombre, folio], idsBotones: v.id }),
    },
  };
}

/** El aviso al supervisor: texto libre dentro de la ventana, `aviso_operacion_v1` si ya cerró. Sin montos. Pura. */
export function armarAvisoGastos(v: Pick<ViajeContexto, 'id' | 'folio' | 'operadorNombre'>): MensajeSaliente {
  const chofer = una(v.operadorNombre, 60) || 'El chofer';
  const folio = una(v.folio, 30) || v.id.slice(0, 8);
  const liga = `${appUrl()}/dashboard/agentes/conductores?ver=${v.id}`;
  return {
    texto: `${chofer} pidió gastos de viaje o ETC para el viaje ${folio}. Genera su vale y márcalo atendido en Seguimiento: ${liga}`,
    botones: [],
    plantilla: {
      nombre: 'aviso_operacion_v1',
      ...opcionesDeEnvio('aviso_operacion_v1', { cuerpo: parametrosAvisoOficina(chofer, `pidió gastos o ETC, viaje ${folio}`, liga) }),
    },
  };
}

export interface PuertosGastos extends Pick<PuertosConductor, 'enviar' | 'destinatarios'> {
  /** Guarda la respuesta en el viaje, una sola vez (la primera vale). Puede lanzar: quien llama lo atrapa. */
  guardar(tenantId: string, viajeId: string, operadorId: string, respuesta: RespuestaGastos, ahora: Date): Promise<ResultadoGuardarGastos>;
  /** Toma el aviso a la oficina: uno por viaje, solo si pidió gastos y nadie lo ha atendido. */
  reclamarAviso(tenantId: string, viajeId: string, ahora: Date): Promise<'ganado' | 'perdido' | 'fallo'>;
  cerrarAviso(tenantId: string, viajeId: string, c: { ok: boolean; motivo: string | null }): Promise<void>;
}

/**
 * Manda la pregunta si la flota tiene la perilla. Nunca lanza y nunca retiene nada: devuelve si salió (o quedó en cola).
 * Quien llama (la aceptación del viaje) ignora el resultado más allá del registro.
 */
export async function preguntarGastosAlAceptar(
  enviar: PuertosGastos['enviar'], config: Partial<Pick<ConfigConductor, 'gastosEtcActiva'>>,
  v: Pick<ViajeContexto, 'id' | 'tenantId' | 'folio' | 'operadorNombre'>, telefono: string, ahora: Date,
): Promise<boolean> {
  if (config.gastosEtcActiva !== true) return false;
  try {
    const r = await enviar(telefono, armarPreguntaGastos(v), 'conductor.gastos_etc_pregunta', v.tenantId, ahora);
    if (!r.ok && !r.encolado) logger.warn('conductor.gastos_etc_pregunta_no_salio', { viaje: v.id, motivo: r.motivo });
    return r.ok || !!r.encolado;
  } catch (err) {
    logger.warn('conductor.gastos_etc_pregunta_fallo', { viaje: v.id, err: err instanceof Error ? err.message : String(err) });
    return false;
  }
}

export interface EntradaGastos {
  viaje: Pick<ViajeContexto, 'id' | 'tenantId' | 'folio' | 'operadorId' | 'operadorNombre' | 'terminalId'>;
  respuesta: RespuestaGastos;
  ahora: Date;
}

const FALLO: Salida = { texto: 'No pude anotarlo ahorita. Intenta de nuevo en un momento. 🙏' };

/** Reclamo primero: un solo aviso por viaje. Devuelve si le llegó a alguien (o quedó en cola). Nunca lanza: el pendiente ya está en Seguimiento. */
async function avisarOficinaGastos(p: PuertosGastos, v: EntradaGastos['viaje'], ahora: Date): Promise<boolean> {
  try {
    if (await p.reclamarAviso(v.tenantId, v.id, ahora) !== 'ganado') return false;
  } catch (err) {
    logger.error('conductor.gastos_etc_aviso_fallo', { viaje: v.id, err: err instanceof Error ? err.message : String(err) });
    return false;
  }
  let entregados = 0, encolados = 0, motivo = '';
  try {
    const destinos = await p.destinatarios(v.tenantId, v.terminalId, 1);
    if (destinos.length === 0) motivo = 'sin_destinatario';
    const msg = armarAvisoGastos(v);
    for (const d of destinos) {
      const r = await p.enviar(d.telefono, msg, 'conductor.gastos_etc_pedido', v.tenantId, ahora);
      // Lo reintentable YA quedó en `wa_outbox`: cuenta como en camino y no se vuelve a mandar.
      if (r.ok) entregados++; else if (r.reintentable || r.encolado) encolados++; else motivo = r.mensaje;
    }
  } catch (err) {
    motivo = 'error_inesperado';
    logger.error('conductor.gastos_etc_aviso_fallo', { viaje: v.id, err: err instanceof Error ? err.message : String(err) });
  }
  const ok = entregados + encolados > 0;
  if (!ok) logger.warn('conductor.gastos_etc_aviso_no_salio', { viaje: v.id, motivo });
  await p.cerrarAviso(v.tenantId, v.id, { ok, motivo: ok ? (entregados > 0 ? null : 'en_cola_outbox') : motivo || 'sin_entrega' })
    .catch((err) => logger.warn('conductor.gastos_etc_aviso_sin_cerrar', { viaje: v.id, err: err instanceof Error ? err.message : String(err) }));
  return ok;
}

/** La respuesta del chofer a la pregunta. Nunca lanza. */
export async function responderGastos(p: PuertosGastos, x: EntradaGastos): Promise<Salida[]> {
  const folio = una(x.viaje.folio, 30) || x.viaje.id.slice(0, 8);
  try {
    const r = await p.guardar(x.viaje.tenantId, x.viaje.id, x.viaje.operadorId, x.respuesta, x.ahora);
    switch (r) {
      case 'guardado': {
        if (x.respuesta === 'no') return [{ texto: `Anotado ✅ No necesitas gastos de viaje ni ETC para el viaje ${folio}. 👍` }];
        const avisado = await avisarOficinaGastos(p, x.viaje, x.ahora);
        return [{
          texto: avisado
            ? `Anotado ✅ Pediste gastos de viaje o ETC para el viaje ${folio}. Ya le avisé a tu supervisor. 👍`
            : `Anotado ✅ Pediste gastos de viaje o ETC para el viaje ${folio}. Quedó en los pendientes de la oficina, pero no pude avisarle a tu supervisor por WhatsApp: recuérdaselo tú.`,
        }];
      }
      case 'ya_respondio':
        // Si la primera vez la corrida murió antes de avisar, aquí se retoma; si ya se avisó o contestó «no», el reclamo se pierde y no sale nada.
        if (x.respuesta === 'si') await avisarOficinaGastos(p, x.viaje, x.ahora);
        return [{ texto: `Ya tengo la respuesta de gastos para el viaje ${folio}. Si quieres cambiarla, avísale a tu supervisor. 🙏` }];
      case 'no_encontrado':
        return [{ texto: 'Ese aviso ya no está vigente. 👍' }];
      case 'sin_almacen':
        logger.error('conductor.gastos_etc_sin_almacen', { viaje: x.viaje.id });
        return [{ texto: 'Recibí tu respuesta, pero no la pude guardar. Avísale directo a tu supervisor.' }];
      default:
        return [FALLO];
    }
  } catch (err) {
    logger.error('conductor.gastos_etc_respuesta_fallo', { viaje: x.viaje.id, err: err instanceof Error ? err.message : String(err) });
    return [FALLO];
  }
}

export function puertosGastosReales(): PuertosGastos {
  const base = puertosReales();
  return {
    enviar: base.enviar, destinatarios: base.destinatarios,
    guardar: guardarRespuestaGastos, reclamarAviso: reclamarAvisoGastos, cerrarAviso: cerrarAvisoGastos,
  };
}
