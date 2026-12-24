import { NextResponse } from 'next/server';
import { barridoVigia } from '@/lib/likida/vigia/servicio';
import { crearDepsVigia } from '@/lib/likida/vigia/deps';
import { leerInterruptor } from '@/lib/likida/interruptores';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { alertarOperador } from '@/lib/observability/alerta';
import { puertaCron, registrarLatido } from '@/lib/admin/salud';
import { UMBRAL_FALLIDOS_ALERTA } from '@/lib/likida/vigia/aviso/cola';
import { crearPuertoAvisosCron } from '@/lib/likida/vigia/aviso/puerto_cron';
import { margenUnidadAtomicaMs } from '@/lib/likida/presupuesto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Dos relojes. El ESCALAMIENTO (≤100 conversaciones en espera) sigue cortando antes de los 60 s, como siempre, porque corre cada
// minuto. La pasada de AVISOS DE VIAJE va después, solo en minutos múltiplo de 5, y reserva el peor caso completo de una entrega:
// los 240 s dan ese espacio y quedan por debajo de los 5 min, así que dos pasadas de avisos nunca se enciman.
export const maxDuration = 240;

// ═══════════════════════════════════════════════════════════════════════════
// EL BARRIDO DEL VIGÍA DE SERVICIO AL CLIENTE (0400).
//
// Cada MINUTO, SIN modelo (la alerta de 10 min del cliente crítico sale entre el minuto 10 y el 11; con una pasada cada 5 min
// salía hasta el 15). Es barato: una lectura acotada que casi siempre vuelve vacía, y los avisos están sellados por clave.
// Lo que no corre contra el reloj de un cliente (atorados, ciclos muertos, retención) solo corre en las pasadas de minuto
// múltiplo de 5. Qué hace cada pasada:
//   · mide el tiempo que cada cliente lleva sin respuesta contra el SLA de SU flota
//     y escala por niveles (1: gerente responsable, 2: dueño), una sola vez por
//     ciclo (sello en `vigia_evento.clave`);
//   · sube la molestia por el tiempo aunque el cliente no vuelva a escribir;
//   · marca como fallidos los «aprobados» que se quedaron sin enviar (no se
//     reenvían a ciegas: podrían haber salido);
//   · cierra los hilos de ciclo muerto (7 días) y corre la retención (`vigia_purgar`);
//   · al final, la pasada de avisos de viaje (arma, revisa cambios y entrega los aprobados), con su propio reloj y aislada: si falla,
//     el escalamiento ya corrió y el latido sale `parcial`.
//
// Respeta la palanca `global` y falla CERRADO si no puede leerla, igual que sus
// hermanos. No tiene palanca propia: cada flota enciende o apaga el agente en
// `vigia_config.habilitado` (apagado por omisión) y el barrido solo mira las
// encendidas.
// ═══════════════════════════════════════════════════════════════════════════

/** El escalamiento corta a los 48 s: la corrida del minuto siguiente ya viene. */
const RELOJ_ESCALAMIENTO_MS = 60_000;
const MARGEN_MS = 12_000;
/**
 * Peor caso de UNA entrega, sin poder cortarla a la mitad (el mensaje podría salir y el aviso quedar sin cerrar): contexto (4 lecturas),
 * llave y reclamo (2), contacto (1), ventana de 24 h y cola de salida (2), cierre con reintentos (3); texto y plantilla (2 envíos). Armar
 * un aviso cuesta menos.
 */
const MARGEN_AVISOS_MS = margenUnidadAtomicaMs({ consultas: 12, envios: 2 });

export async function GET(req: Request) {
  const inicio = Date.now();
  const puerta = await puertaCron('vigia', req, 'El barrido del Vigía no corre sin él.');
  if (puerta) return puerta;

  const global = await leerInterruptor('global');
  if (global === 'ilegible') {
    await registrarLatido('vigia', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json({
      corrio: false,
      error: 'No se pudo leer el interruptor global: no se corre sin saber si está apagado.',
      codigo: 'interruptor_ilegible', interruptor: 'global',
    }, { status: 500 });
  }
  if (global === 'apagado') {
    logger.warn('cron.vigia.saltado', { interruptor: 'global' });
    await registrarLatido('vigia', 'saltado', { interruptor: 'global' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor global' });
  }

  try {
    // El Vigía (A4) se encendió para las flotas con perfil el 18-oct-2026: el barrido ya las mira y les escala igual que a cualquier otra.
    // Los avisos de viaje solo corren en las flotas con su llave encendida: una para armarlos y otra para enviarlos sin revisión (`llaves.ts`).
    const vencenAvisos = inicio + maxDuration * 1000 - MARGEN_AVISOS_MS;
    const deps = crearDepsVigia({ avisos: crearPuertoAvisosCron({ sinTiempo: () => Date.now() >= vencenAvisos }) });
    const r = await barridoVigia(deps, {
      vencePorReloj: inicio + RELOJ_ESCALAMIENTO_MS - MARGEN_MS,
      vencenAvisos,
      mantenimiento: new Date(inicio).getUTCMinutes() % 5 === 0,
    });
    logger.info('cron.vigia.ok', { ...r });
    // Trabajo que NO terminó (corte por reloj, envíos fallidos, atorados) no es «ok» limpio.
    const parcial = r.cortadoPorReloj || r.fallosEnvio > 0 || r.atorados > 0 || r.avisosConError || r.avisosFallidos > 0 || r.avisosPendientesViejos > 0;
    await registrarLatido('vigia', parcial ? 'parcial' : 'ok', { ...r });
    // T-A4-42: una racha de avisos fallidos en la misma pasada sí es para el operador (un fallo suelto ya queda en el latido
    // `parcial` y en la bandeja). Sin datos del aviso: solo la cuenta. `alertarOperador` manda a lo más un correo por hora.
    if (r.avisosFallidos >= UMBRAL_FALLIDOS_ALERTA) {
      await alertarOperador('cron.vigia.avisos_fallidos', { avisosFallidos: r.avisosFallidos, avisosEnviados: r.avisosEnviados });
    }
    return NextResponse.json({ corrio: true, ...r });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const codigo = codigoDeError(e);
    logger.error('cron.vigia.fallo', { error, codigo });
    await alertarOperador('cron.vigia', { error, codigo });
    await registrarLatido('vigia', 'fallo', { error, codigo });
    return NextResponse.json({ corrio: false, error, codigo }, { status: 500 });
  }
}
