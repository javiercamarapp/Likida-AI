import { NextResponse } from 'next/server';
import { puertaCron, registrarLatido } from '@/lib/admin/salud';
import { sanearPayloadWhatsApp } from '@/lib/meta/plantilla_payload';
import { reclamarSalidasWhatsApp, vencerSalidasWhatsApp, finalizarSalidaWhatsApp, reconciliarReceiptsWhatsApp, purgarReceiptsWhatsApp } from '@/lib/likida/wa_outbox';
import { conPool } from '@/lib/likida/lotes';
import { leerInterruptor } from '@/lib/likida/interruptores';
import { logger } from '@/lib/logger';
import { alertarOperador } from '@/lib/observability/alerta';
import { esReintentableMeta, esTokenMetaInvalido, sondearTokenWhatsApp, avisarTokenVencido, separarCanalDePayload } from '@/lib/meta/client';
import type { Canal } from '@/lib/meta/canal';
import { veredictoSalidasHaciaTelefono } from '@/lib/saas/salidas_flota';
import { esTelefonoDemo, esDestinatarioBloqueado, ERROR_TELEFONO_DEMO, ERROR_TELEFONO_NO_ENVIABLE } from '@/lib/meta/telefono_demo';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// RENDIMIENTO-19C2-6: medido en 155.5s reales contra los 60s declarados —
// mismo ajuste de margen que `gps/route.ts` (ver esa nota para el porqué de
// 300 y no una redistribución de fondo).
//
// AUDITORÍA 20 (R-1): este es el TECHO real de la corrida — el lease del
// outbox (`WA_OUTBOX_LEASE_SECONDS`, wa_outbox.ts) tiene que sobrevivirlo con
// margen, no solo cubrir el promedio medido. Si vuelves a subir este número,
// sube también ese lease — `wa_outbox.test.ts` lo verifica leyendo este
// archivo y se pone rojo si se desalinean.
export const maxDuration = 300;

const GRAPH = 'https://graph.facebook.com/v21.0';

/**
 * AUDITORÍA 19 (OP-19c2-3): antes de la 0189 esta llamada no distinguía "va a
 * reintentar sola" de "murió, nadie la va a volver a intentar". Un mensaje al
 * chofer o al jefe que agota sus 8 reintentos (0180) se perdía en silencio: el
 * cron seguía en verde porque procesó la fila con éxito, solo que el
 * resultado fue enterrarla. Mismo patrón que los otros cinco crons
 * (gps/escalar/purgar/facturar/wa-pendientes), que sí avisan.
 */
async function finalizarYAvisarSiMurio(
  s: Awaited<ReturnType<typeof reclamarSalidasWhatsApp>>[number],
  messageId?: string,
  error?: string,
): Promise<{ ok: boolean; muerta: boolean }> {
  const finalizacion = await finalizarSalidaWhatsApp(s, messageId, error);
  if (finalizacion.ok && finalizacion.muerta) {
    const motivo = messageId && !error
      ? `Meta ya había reportado un fallo terminal para ${messageId}; la salida quedó muerta al vincular el receipt.`
      : `Un mensaje de WhatsApp agotó sus reintentos y no se va a volver a enviar: ${error ?? 'sin detalle'}`;
    await alertarOperador('cron.wa_outbox', {
      error: motivo,
      codigo: 'salida_muerta',
    });
  }
  return finalizacion;
}

/** Drena el outbox durable. Solo reintenta la misma carga serializada; el
 * lease hace que dos crons solapados no la envíen simultáneamente. */
export async function GET(req: Request) {
  const puerta = await puertaCron('wa-outbox', req, 'El outbox de WhatsApp no se drena sin CRON_SECRET.');
  if (puerta) return puerta;

  // AUDITORÍA 19, BACK-19-1 (CRÍTICO): este cron era el ÚNICO que no
  // preguntaba por la palanca, y es el que de verdad manda — no encola,
  // hace POST a graph.facebook.com. Con el kill switch abajo, `wa-pendientes`
  // dejaba de encolar y este seguía vaciando a teléfonos reales lo que ya
  // estaba dentro, cada minuto. La compuerta va ANTES de reclamar: un lease
  // tomado con el sistema apagado secuestra la salida hasta que expire.
  // Mismo contrato que `wa-pendientes`, palabra por palabra — dos formas de
  // obedecer la misma palanca es una palanca que no se puede razonar.
  const global = await leerInterruptor('global');
  if (global === 'ilegible') {
    // El latido ANTES del 500 (tableros al día, 28-ago-2026): sin él este
    // camino era mudo y el tablero decía «No late» sin la causa.
    await registrarLatido('wa-outbox', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json({
      corrio: false,
      error: 'No se pudo leer el interruptor global: el outbox no se drena sin saber si está apagado.',
      codigo: 'interruptor_ilegible',
      interruptor: 'global',
    }, { status: 500 });
  }
  if (global === 'apagado') {
    logger.warn('cron.wa_outbox.saltado', { interruptor: 'global' });
    // Sin este latido, el apagado deliberado se pintaba como cron muerto y
    // /api/health alertaba al operador por su propia decisión.
    await registrarLatido('wa-outbox', 'saltado', { interruptor: 'global' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor global' });
  }

  // AUDITORÍA 24, BE-15: el check del canal iba DENTRO del pool, por fila y
  // DESPUÉS de reclamar. Un token de Meta rotado en Preview y no en
  // Production quemaba un intento de cada salida reclamada (`intentos + 1`
  // en el claim, 0180) cada minuto: con backoff 15·2^n, a la hora todo lo
  // encolado —acuses de POD, «tu viaje se reasignó», cobranza— estaba
  // `dead` por una condición que no es de la fila. Se comprueba ANTES de
  // reclamar y se sale con latido `fallo`: nada se toca hasta que el canal
  // exista.
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  if (!token || !phoneId) {
    logger.error('cron.wa_outbox.sin_config', { token: Boolean(token), phoneId: Boolean(phoneId), codigo: 'canal_no_configurado' });
    await alertarOperador('cron.wa_outbox', {
      error: 'El canal de WhatsApp no está configurado (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID): el outbox no se drena y nada se reclama hasta que esté.',
      codigo: 'canal_no_configurado',
    });
    await registrarLatido('wa-outbox', 'fallo', { codigo: 'canal_no_configurado' });
    return NextResponse.json({
      corrio: false,
      error: 'El canal de WhatsApp no está configurado; el outbox queda intacto para cuando lo esté.',
      codigo: 'canal_no_configurado',
    }, { status: 500 });
  }

  // AUDITORÍA OLA 1, #27: el token VENCIDO tampoco quema intentos. Se sondea
  // (GET barato, cacheado 5 min) ANTES de reclamar: con el token malo no se toca
  // nada —lo encolado espera— y se avisa a Javier (piso de una hora en
  // `alertarOperador`). Un sondeo `indeterminado` (Meta caído, red) NO bloquea:
  // no es un veredicto sobre el token, y el envío real dirá la verdad.
  const sondeo = await sondearTokenWhatsApp();
  if (sondeo.estado === 'vencido') {
    await avisarTokenVencido('sondeo', sondeo.codigo, sondeo.status);
    await registrarLatido('wa-outbox', 'fallo', { codigo: 'token_vencido' });
    return NextResponse.json({
      corrio: false,
      error: 'El token de WhatsApp está vencido (Meta contesta 190): el outbox no se drena y nada se reclama hasta que se renueve.',
      codigo: 'token_vencido',
    }, { status: 500 });
  }

  try {
    const fallosBackstop: string[] = [];
    try {
      await reconciliarReceiptsWhatsApp();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      fallosBackstop.push(`reconciliacion: ${error}`);
      logger.warn('wa.receipts.reconciliacion_fallo', { error });
    }
    try {
      await purgarReceiptsWhatsApp();
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      fallosBackstop.push(`purga: ${error}`);
      logger.warn('wa.receipts.purga_fallo', { error });
    }
    // A37-L-05: ANTES de reclamar, lo que ya venció (token vencido un fin de semana, etc.) se entierra y se
    // avisa — nunca sale de golpe, días tarde, con instrucciones caducas. Su fallo no tumba el drenado.
    try {
      const vencidas = await vencerSalidasWhatsApp();
      if (vencidas !== null && vencidas.length > 0) {
        logger.warn('cron.wa_outbox.vencidas', { n: vencidas.length });
        await alertarOperador('cron.wa_outbox', {
          error: `${vencidas.length} mensaje(s) de WhatsApp vencieron en la cola sin enviarse (instrucciones caducas): se marcaron muertos y NO se enviarán. La más antigua se creó el ${vencidas.map((v) => v.creadaEn).sort()[0]}.`,
          codigo: 'salida_vencida',
        });
      }
    } catch (e) {
      logger.warn('cron.wa_outbox.vencer_fallo', { error: e instanceof Error ? e.message : String(e) });
    }
    const salidas = await reclamarSalidasWhatsApp();
    let enviadas = 0;
    let fallidas = 0;
    let frenadas = 0;
    // Líneas PROPIAS de tenant cuyo token ya se vio vencido en ESTA corrida: sus demás filas no llaman a Meta. El veredicto es
    // por línea: no frena la cola global ni las salidas de otros tenants.
    const lineasVencidas = new Set<string>();
    await conPool(salidas, 4, async (s) => {
      // El tenant demo nunca escribe a nadie: una salida con la marca de demo (28999…) muere aquí, sin llamar a Meta.
      // (No cuenta como `fallidas`: no es un fallo del canal, y volvería el latido «parcial» por algo esperado.)
      const destino = (s.payload as { to?: unknown } | null)?.to;
      if (esDestinatarioBloqueado(destino)) {
        // A37-L-02: demo, anonimizado por ARCO o sin forma de teléfono: terminal.
        await finalizarYAvisarSiMurio(s, undefined, `terminal:${esTelefonoDemo(destino) ? ERROR_TELEFONO_DEMO : ERROR_TELEFONO_NO_ENVIABLE}`);
        return;
      }
      // F20: la pausa/cancelación del plan frena la salida. Pausa/cancelación = terminal (no sale nunca, ni al reanudar:
      // instrucciones caducas). No leer el plan = reintentable con backoff. En ambos casos no se llama a Meta ni se alerta por fila.
      if (typeof destino === 'string') {
        const v = await veredictoSalidasHaciaTelefono(destino, s.tenantId);
        if (!v.salen) {
          frenadas++;
          await finalizarSalidaWhatsApp(s, undefined, `${v.estado === 'ilegible' ? 'retryable' : 'terminal'}:plan_${v.estado}`);
          return;
        }
      }
      // LÍNEA de la salida: la fijó el productor al encolar (`_canal` en el payload, o las columnas de la fila), de modo que
      // un reintento sale por la MISMA línea aunque el tenant cambie de número. Sin línea fijada = entorno global, igual que
      // siempre. Una línea que no se puede resolver NUNCA cae a otra: se reintenta con backoff (y muere avisando).
      const { payload: payloadMeta, lineaFijada } = separarCanalDePayload(s.payload);
      const phoneNumberIdFila = lineaFijada?.phoneNumberId ?? s.phoneNumberId ?? null;
      let canal: Canal | undefined;
      if (phoneNumberIdFila || s.tenantId) {
        try {
          const modCanal = await import('@/lib/meta/canal');
          if (phoneNumberIdFila) {
            canal = (await modCanal.canalPorPhoneNumberId(phoneNumberIdFila))?.canal;
            if (!canal) {
              frenadas++;
              await finalizarSalidaWhatsApp(s, undefined, 'retryable:linea_no_resuelta');
              return;
            }
          } else {
            const c = await modCanal.resolverCanal(s.tenantId);
            canal = c.origen === 'tenant' ? c : undefined;
          }
        } catch (e) {
          frenadas++;
          logger.warn('cron.wa_outbox.linea_no_disponible', { id: s.id, error: e instanceof Error ? e.message : String(e) });
          await finalizarSalidaWhatsApp(s, undefined, 'retryable:linea_no_disponible');
          return;
        }
      }
      if (canal) {
        const llaveLinea = canal.lineaId ?? canal.phoneNumberId;
        let vencida = lineasVencidas.has(llaveLinea);
        if (!vencida) {
          const sondeoLinea = await sondearTokenWhatsApp(Date.now(), canal);
          if (sondeoLinea.estado === 'vencido') {
            await avisarTokenVencido('sondeo', sondeoLinea.codigo, sondeoLinea.status, canal);
            lineasVencidas.add(llaveLinea);
            vencida = true;
          }
        }
        if (vencida) {
          frenadas++;
          await finalizarSalidaWhatsApp(s, undefined, 'retryable:linea_token_vencido');
          return;
        }
      }
      const urlPhoneId = canal ? canal.phoneNumberId : phoneId;
      const tokenEnvio = canal ? canal.token : token;
      try {
        const r = await fetch(`${GRAPH}/${urlPhoneId}/messages`, {
          method: 'POST', headers: { Authorization: `Bearer ${tokenEnvio}`, 'Content-Type': 'application/json' },
          // Última defensa del 132018: filas viejas del outbox con parámetros crudos.
          body: JSON.stringify(sanearPayloadWhatsApp(payloadMeta)), signal: AbortSignal.timeout(10_000),
        });
        const body = await r.text();
        if (!r.ok) {
          fallidas++;
          let metaCodigo: number | undefined;
          try { metaCodigo = Number((JSON.parse(body) as { error?: { code?: number } }).error?.code); } catch { /* cuerpo no JSON */ }
          const codigoMeta = Number.isFinite(metaCodigo) ? metaCodigo : undefined;
          // El 190 NO es terminal para la fila: es del token, y se arregla renovándolo.
          const tokenInvalido = esTokenMetaInvalido(codigoMeta, r.status);
          const retryable = esReintentableMeta(codigoMeta, r.status) || tokenInvalido;
          if (tokenInvalido && canal) {
            // 190 en una línea PROPIA: se marca ESA línea (y se avisa); las demás filas de otros tenants siguen saliendo.
            lineasVencidas.add(canal.lineaId ?? canal.phoneNumberId);
            await avisarTokenVencido('envio', codigoMeta, r.status, canal);
          }
          const codigo = retryable ? 'retryable:' : 'terminal:';
          await finalizarYAvisarSiMurio(s, undefined, `${codigo}HTTP ${r.status}: ${body.slice(0, 300)}`);
          return;
        }
        let id: string | undefined;
        try { id = (JSON.parse(body) as { messages?: Array<{ id?: string }> }).messages?.[0]?.id; } catch { /* no wamid */ }
        // SEG-A1 (auditoría 28): defensa en profundidad. Un `id` con prefijo
        // `qa_` nunca lo emite Meta (sus wamid empiezan `wamid.`) — solo
        // puede venir del interceptor sintético de qa-motor.ts si, pese al
        // aislamiento por AsyncLocalStorage, este `fetch` real se coló por
        // ese parche. Tratarlo como sin wamid: nunca sellar como entregado.
        if (id?.startsWith('qa_')) {
          logger.error('wa.outbox_id_sintetico_qa', { id: s.id, wamid: id, cuerpo: body.slice(0, 300) });
          id = undefined;
        }
        if (!id) {
          // `r.ok` prueba aceptación HTTP, pero sin wamid no existe una
          // identidad que el webhook pueda reconciliar. Reenviar duplicaría un
          // mensaje posiblemente aceptado y marcarlo sent inventaría entrega:
          // queda dead/manual-review y alerta al operador.
          logger.warn('wa.outbox_sin_wamid', { id: s.id, cuerpo: body.slice(0, 300) });
          // Un 200 sin wamid confirma aceptación HTTP pero no deja una
          // identidad reconciliable. No se puede marcar sent: queda dead para
          // revisión manual y se alerta, evitando retry infinito o silencio.
          fallidas++;
          await finalizarYAvisarSiMurio(s, undefined, `sin_wamid:${s.id}`);
          return;
        }
        // Puede existir ya un receipt terminal para este wamid. El trigger lo
        // aplica al crear el vínculo y la RPC devuelve muerta=true: eso es una
        // fallida observable, aunque el POST de Meta haya sido 200.
        const finalizacion = await finalizarYAvisarSiMurio(s, id);
        if (!finalizacion.ok || finalizacion.muerta) fallidas++;
        else enviadas++;
      } catch (e) {
        fallidas++;
        await finalizarYAvisarSiMurio(s, undefined, e instanceof Error ? e.message : String(e));
      }
    });
    const parcial = fallidas > 0 || fallosBackstop.length > 0;
    const detalleLatido = { enviadas, fallidas, frenadas, ...(fallosBackstop.length ? { fallosBackstop } : {}) };
    await registrarLatido('wa-outbox', parcial ? 'parcial' : 'ok', detalleLatido);
    return NextResponse.json(
      { corrio: true, tomadas: salidas.length, enviadas, fallidas, frenadas, ...(fallosBackstop.length ? { fallosBackstop } : {}) },
      { status: parcial ? 500 : 200 },
    );
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    logger.error('cron.wa_outbox.fallo', { error });
    await registrarLatido('wa-outbox', 'fallo', {});
    return NextResponse.json({ error }, { status: 500 });
  }
}
