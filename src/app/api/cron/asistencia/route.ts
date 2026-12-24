import { NextResponse } from 'next/server';
import { escalarAsistenciasPendientes, EXTRA_LATIDO_MS } from '@/lib/likida/asistencia_escalamiento';
import { leerInterruptor } from '@/lib/likida/interruptores';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { alertarOperador } from '@/lib/observability/alerta';
import { puertaCron, registrarLatido } from '@/lib/admin/salud';
import { margenUnidadAtomicaMs } from '@/lib/likida/presupuesto';
import { tenantsConPerfilASaltar } from '@/lib/auth/perfil_tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Cada incidencia escalada son 1-2 llamadas a Meta más 2-4 lecturas cortas.
// Con el índice parcial de la 0198 la consulta es corta; el presupuesto es
// para los envíos. 120 s con margen: el corte por reloj deja el resto a la
// corrida siguiente (5 min después) y el conteo lo dice.
// 240 desde el 24-dic-2026: el aviso lleva respaldo de plantilla (4 consultas y 1 envío más) y el peor caso ya no cabía en 120.
export const maxDuration = 240;

// ═══════════════════════════════════════════════════════════════════════════
// EL CRON DEL RELOJ MUERTO (Fase 5).
//
// El de `escalar` corre cada hora — para una emergencia no sirve: un chofer
// con un choque no puede esperar 59 minutos a que alguien note que su jefe no
// contestó. Este corre CADA 5 MINUTOS y hace una sola cosa: subir de nivel
// las incidencias de asistencia que nadie ha reconocido
// (`asistencia_escalamiento.ts` — claim monótono, ROJO ignora ventana, ámbar
// difiere fuera de horario).
//
// EL PRIMER AVISO NO ES DE ESTE CRON: sale síncrono en el turno del webhook
// (Fase 4). Este cron es el que insiste cuando ese aviso no bastó.
//
// Mismos contratos que los demás crons (RES-7 / A17 / la lección del PR #80):
// fail-closed sin secreto, kill switch global ANTES de trabajar (apagado →
// 200 saltado; ilegible → 500 con código), latido al cerrar, y un motor
// reventado responde 500 — nunca un verde de mentira.
// ═══════════════════════════════════════════════════════════════════════════

export async function GET(req: Request) {
  // El hachazo de Vercel cuenta desde que ENTRÓ la petición, no desde que esta
  // función decide su plazo: con `venceEn` anclado después del prólogo, la
  // corrida se regalaba todo lo que el prólogo tardó (dos consultas, hasta
  // 9.5 s cada una) y el techo medido se iba a 130.2 s contra 120.
  const entrada = Date.now();
  const puerta = await puertaCron('asistencia', req, 'El reloj de emergencias no corre sin él.');
  if (puerta) return puerta;

  const global = await leerInterruptor('global');
  if (global === 'ilegible') {
    // El latido ANTES del 500 (tableros al día, 28-ago-2026): sin él este
    // camino era mudo y el tablero decía «No late» sin la causa.
    await registrarLatido('asistencia', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json({
      corrio: false,
      error: 'No se pudo leer el interruptor global: el escalamiento no corre sin saber si está apagado.',
      codigo: 'interruptor_ilegible',
      interruptor: 'global',
    }, { status: 500 });
  }
  if (global === 'apagado') {
    logger.warn('cron.asistencia.saltado', { interruptor: 'global' });
    await registrarLatido('asistencia', 'saltado', { interruptor: 'global' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor global' });
  }

  // REN-31-C1 (auditoría 31): el margen era el literal `15` y la unidad que
  // este cron despacha vale 91.5 s. `escalarUna` escribe el claim
  // (`nivel_escalado = objetivo`) ANTES de mandar el WhatsApp, y el barrido
  // siguiente filtra `.lt('nivel_escalado', NIVEL_MAXIMO)`: una escalada
  // admitida a 1 s de `venceEn` moría a mitad de camino con el claim ya
  // quemado, y la emergencia desaparecía del barrido para siempre — sin
  // `sendButtons`, sin `alertarOperador` y sin fila de bitácora que dijera que
  // el aviso no salió. Es REN-A4/REN-A5 de la 28 otra vez: el margen se DERIVA
  // de los techos de la cadena real (7 consultas + 2 envíos, contados paso por
  // paso en `route.test.ts`), nunca se teclea.
  //
  // El precio, declarado: la ventana para admitir trabajo baja a ~28.5 s de
  // los 120. Lo que no entra sale en `cortadosPorReloj` y lo toma la corrida
  // de 5 minutos después — que es el contrato que el comentario de arriba ya
  // declaraba. Una emergencia atendida un ciclo tarde se recupera; una que se
  // perdió del barrido, no.
  //
  // PARTE RESTANTE, cerrada aquí (auditoría 31, continuación 2): la cuenta
  // eran 7 consultas y la cadena real tiene 8 — `escalarUna` lee
  // `leerConfigCobranza` en el camino ámbar (`asistencia_escalamiento.ts:278`)
  // ANTES del claim. Con esa octava, más el techo real del latido, el peor caso
  // queda en 120.0 s exactos contra `maxDuration = 120`. El precio declarado:
  // la ventana para admitir trabajo baja a ~14.5 s, y lo que no entra lo toma
  // la corrida de 5 minutos después.
  //
  // 24-dic-2026: el aviso sale por `enviarConFallback`. En el peor caso suma la línea de la flota, la ventana de 24 h, el respaldo del
  // envío y el registro de la decisión (4 consultas) y la plantilla después del mensaje rechazado (1 envío): 12 y 3.
  const MARGEN_MS = margenUnidadAtomicaMs({ consultas: 12, envios: 3, extraMs: EXTRA_LATIDO_MS });
  const venceEn = entrada + maxDuration * 1000 - MARGEN_MS;
  try {
    // Las flotas con perfil (0770) se saltan: la mesa de asistencia es un módulo en stand-by. EXCEPTO lo crítico (A39-S09-01): el cron gps
    // (permitido al perfil) abre siniestros críticos por cámara y el motor los sigue escalando.
    const excluirTenants = await tenantsConPerfilASaltar('asistencia');
    const r = await escalarAsistenciasPendientes(new Date(), { venceEn, excluirTenants });
    logger.info('cron.asistencia.ok', { ...r });
    await registrarLatido(
      'asistencia',
      r.fallosAviso > 0 || r.cortadosPorReloj > 0 ? 'parcial' : 'ok',
      { escaladas: r.escaladas, diferidas: r.diferidas, fallosAviso: r.fallosAviso, cortados: r.cortadosPorReloj },
    );
    return NextResponse.json(r, { status: 200 });
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    const codigo = codigoDeError(e);
    logger.error('cron.asistencia.falló', { error, codigo });
    await alertarOperador('cron.asistencia', { error, codigo });
    await registrarLatido('asistencia', 'fallo', { codigo });
    return NextResponse.json({ error }, { status: 500 });
  }
}
