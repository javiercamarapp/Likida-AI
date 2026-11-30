import { NextResponse, type NextRequest } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { detalleLatidos, esHuecoDeConfiguracion, esContrapresionDeclarada, esApagadoPorInterruptor, esIntegracionNoContratada, diasApagado, DIAS_APAGADO_ALERTA, type CronId } from '@/lib/admin/salud';
import { alertarOperador, alertarHuecoConfiguracion } from '@/lib/observability/alerta';
import { resumenWebhookParaHealth, type ResumenWebhookHealth } from '@/lib/likida/liquidacion_externa/alertas_webhook';
import { logger } from '@/lib/logger';
import { resumirErrorDeBase } from '@/lib/likida/error_base';
import { rateLimit, clientIp } from '@/lib/ratelimit';
import { cotejarMigracion } from './migracion';
import { medirRuta } from '@/lib/observability/latencia';
import { timingSafeEqual } from 'node:crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ═══════════════════════════════════════════════════════════════════════════
// /api/health — el pulso para un monitor externo (hallazgo D4, auditoría 4).
//
// Hasta hoy nada podía preguntarle a Likida "¿estás vivo?" desde fuera: el
// cron del camino del dinero tronó cada hora durante nueve días y se
// descubrió porque se cayó una página a la vista. Un UptimeRobot (o el cron
// de un tercero) pegándole a esto cada minuto convierte ese modo de falla en
// una alerta de minutos.
//
// QUÉ MIDE Y QUÉ NO:
//  · la base respondió (consulta real, HEAD + count sobre `tenant`);
//  · qué versión corre (el sha del deploy — es lo que confirma que el último
//    push con [deploy] de verdad llegó, contra el modo de falla silencioso
//    del ignoreCommand);
//  · desde RES-7 (0155) SÍ mide los latidos de los crons. Un cron vencido o
//    una lectura de latidos ilegible degrada el estado agregado a 503 y dispara
//    UNA alerta al operador (piso de una hora). Los nombres y edades concretas
//    quedan únicamente en logs/alerta privados, no en el endpoint público.
//    `sin_latido` mantiene el health degradado hasta que el cron haya probado
//    que está vivo.
//  · un latido no sano (`fallo`/`parcial`/`saltado`) SIEMPRE degrada el
//    status público a 503 — salvo un `saltado` con `{interruptor}` (apagado a
//    propósito por `global` o `agente:*`, OP40-01): ese es estado neutro y se
//    publica como `checks.crons='apagado'` sin tumbar nada. Lo que sí se distingue (auditoría
//    prod 29-ago-2026) es A QUIÉN se lo dice y con qué urgencia: un hueco de
//    configuración que el propio cron ya declaró en prosa (`descarga-sat` sin
//    LIKIDA_SAT_PROVEEDOR, por ejemplo — `esHuecoDeConfiguracion`) manda a lo
//    sumo un correo por semana por `alertarHuecoConfiguracion`, no uno por
//    hora para siempre por cada ping de un monitor externo. Una regresión de
//    verdad sigue mandando el correo "Urgente" de `alertarOperador` sin cambios.
//  · NO mide la ausencia de corridas de cron: con la base en cero flotas,
//    "no hubo corridas con trabajo" es lo normal y alarmaría siempre. Ese
//    monitor llega cuando `agente_corrida` tenga tráfico real que fechar.
//
// DOS NIVELES (CT-SEG-12, F1 lote B):
//  · ANÓNIMO (sin `HEALTH_TOKEN` válido): solo pulso de vida — `ok`, `status`,
//    sha público y hora. NO lista migraciones, NO publica el estado de los
//    crons, NO consulta la base con service role y NO dispara alertas al
//    operador: antes cualquier GET anónimo hacía las tres cosas.
//  · CON TOKEN (cabecera `x-health-token: <HEALTH_TOKEN>` o
//    `Authorization: Bearer <HEALTH_TOKEN>`): el detalle completo de siempre
//    (db, crons, migracion) con status 200 solo si TODO lo medido está bien y
//    503 si hay fallo o degradación. Es lo que usan la compuerta de despliegue,
//    el workflow «Salud de producción» y la guardia. Sin `HEALTH_TOKEN` en el
//    servidor NADIE obtiene el detalle (falla cerrado). Un token en la URL no
//    se acepta a propósito: acaba en logs.
// ═══════════════════════════════════════════════════════════════════════════

/** E1-A: la latencia de esta ruta (p50/p95 en /admin/observabilidad). Muestreada y sin riesgo: ver `medirRuta`. */
/** El «por qué» que el propio cron dejó en su latido (`motivo`, `codigo` o `error`), recortado, para que el correo de `cron.estado_no_ok` diga qué pasó y no solo quién. Vacío si no dejó nada. */
function causaDeLatido(detalle: Record<string, unknown>): string {
  for (const llave of ['motivo', 'codigo', 'error']) {
    const v = detalle[llave];
    if (typeof v === 'string' && v.trim() !== '') return `: ${resumirErrorDeBase(v, 120)}`;
  }
  return '';
}

export function GET(req: NextRequest) {
  return medirRuta('health', () => manejarGET(req));
}

/** CT-SEG-12: ¿la petición trae el HEALTH_TOKEN correcto? Comparación en tiempo constante. */
function traeTokenValido(req: NextRequest): boolean {
  const esperado = process.env.HEALTH_TOKEN;
  if (!esperado || esperado.length < 16) return false;
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get('authorization') ?? '')?.[1];
  const dado = req.headers.get('x-health-token') || bearer || '';
  if (!dado) return false;
  const a = new TextEncoder().encode(dado);
  const b = new TextEncoder().encode(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function manejarGET(req: NextRequest) {
  const iniciado = Date.now();
  // OPERABILIDAD-19C2-3 (barrido MEDIO/BAJO): sin auth a propósito (ver
  // arriba), esta ruta hace 2 consultas reales a Supabase por petición, sin
  // ningún techo. 30/min por IP deja de sobra a un monitor externo (que le
  // pega "cada minuto", según el comentario original) y frena un scraper.
  // A37-L-12: `fallaCerrado:false` — si Upstash parpadea, el health degrada al
  // conteo local en vez de contestar 429 sin checks (eso pintaba rojo el pulso
  // y dejaba ciega a la guardia aunque la app estuviera sana).
  if (!(await rateLimit(`health:${clientIp(req)}`, 30, 60_000, { fallaCerrado: false }))) {
    return NextResponse.json({ ok: false, status: 'fail', error: 'demasiadas peticiones' }, {
      status: 429,
      headers: { 'cache-control': 'no-store' },
    });
  }
  // CT-SEG-12: sin token, solo pulso de vida. Nada de service role, alertas ni detalle.
  if (!traeTokenValido(req)) {
    return NextResponse.json({
      ok: true,
      status: 'ok',
      acceso: 'publico',
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
      hora: new Date().toISOString(),
    }, { status: 200, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
  }
  let db: 'ok' | 'fallo' = 'fallo';
  try {
    const { error } = await acotada(
      supabaseAdmin().from('tenant').select('id', { count: 'exact', head: true }),
      'health.db',
    );
    if (!error) db = 'ok';
  } catch {
    db = 'fallo';
  }

  // Solo el agregado, sin detalle: el health es público y esto no filtra
  // nombres de cron ni datos de negocio. Una lectura caída degrada el pulso.
  // ── AUDITORÍA 22, OP-C1 (CRÍTICO): TRES ESTADOS, NO DOS ──────────────────
  // `config_ausente` es NUEVO y es el hallazgo entero. Este endpoint ya
  // distinguía por dentro un hueco de configuración DECLARADO (el cron dice qué
  // le falta y quién lo destraba) de una regresión real, y luego colapsaba los
  // dos en `degraded`. El watchdog de producción exige `estado=ok`, así que
  // `descarga-sat` sin LIKIDA_SAT_PROVEEDOR lo dejaba rojo PARA SIEMPRE: 30
  // corridas seguidas en failure, y una muerte real de cron se veía idéntica al
  // ruido conocido. Un detector que no puede cambiar de color no detecta.
  //
  // Se publica el tercer estado para que el watchdog pueda tratarlos distinto:
  // un hueco declarado se anota y no tumba el job; una regresión sí.
  let cronCheck: 'ok' | 'degraded' | 'config_ausente' | 'apagado' | 'unknown' = 'unknown';
  // H759-9: la antigüedad (días) del apagado por interruptor más viejo; `null` si nada está apagado o no se sabe desde cuándo.
  let apagadoDias: number | null = null;
  // Webhook de liquidaciones de entrada: informativo, NO entra al `status` (un cliente que falla o calla no degrada la plataforma).
  let webhooks: ResumenWebhookHealth = resumenWebhookParaHealth(null);
  try {
    const latidos = await detalleLatidos();
    webhooks = resumenWebhookParaHealth(latidos.guardia?.detalle);
    const ids = Object.keys(latidos) as CronId[];
    const vencidos = ids.filter((c) => latidos[c].estado === 'vencido');
    const sinLatido = ids.filter((c) => latidos[c].estado === 'sin_latido');
    const noOk = ids.filter((c) => latidos[c].estado === 'ok' && latidos[c].ultimoEstado !== 'ok');
    // OP40-01 (cierre100, ola 10): lo apagado A PROPÓSITO por un interruptor
    // (`global` o `agente:*`) es estado neutro: no tumba el status, no manda el
    // correo «Urgente» y no esconde un cron muerto de verdad. Queda visible
    // como `checks.crons='apagado'`.
    const apagados = noOk.filter((c) => esApagadoPorInterruptor(latidos[c].ultimoEstado, latidos[c].detalle));
    const noSanos = noOk.filter((c) => !apagados.includes(c));

    // ── AUDITORÍA 24, OP-P4 / OP-C2 (ALTO): EL QUE NUNCA LATIÓ SE JUZGA PRIMERO ──
    // `sinLatido` se consultaba en la TERCERA rama, después de `noSanos`: con
    // `cron_latido` vacía salvo un `descarga-sat` en `parcial` por hueco de
    // configuración, el health contestaba `config_ausente` → 200 `ok` con
    // diez crons sin haber latido jamás. El escenario real del piloto es una
    // base restaurada (OP-P2): `wa-outbox` no manda, `facturar` no factura y
    // el watchdog pasa. Un cron muerto (vencido o sin latido) es `degraded`
    // ANTES de mirar si otro tiene un hueco declarado.
    const muertos = [...vencidos, ...sinLatido];
    if (muertos.length > 0) {
      cronCheck = 'degraded';
      logger.error('health.cron_vencido', {
        crons: vencidos, haceMin: vencidos.map((c) => latidos[c].haceMin), sinLatido,
      });
      const partes = [
        ...vencidos.map((c) => `${c} (hace ${latidos[c].haceMin} min)`),
        ...sinLatido.map((c) => `${c} (nunca latió)`),
      ];
      await alertarOperador('cron.sin_latido', {
        error: `Sin latido: ${partes.join(', ')}`,
        codigo: 'cron_sin_latido',
      });
    }
    if (noSanos.length > 0) {
      // Fresco no significa sano: un cron que acaba de reportar `fallo`,
      // `parcial` o `saltado` debe tumbar el health aunque su reloj esté al día.
      // Un hueco de configuración YA declarado (el propio cron dice qué falta
      // y quién lo destraba) no es lo mismo que una regresión real — separarlo
      // ANTES de decidir a quién avisar y con qué urgencia (auditoría prod
      // 29-ago-2026: `descarga-sat` sin LIKIDA_SAT_PROVEEDOR mandaba el mismo
      // correo "Urgente" en cada ping de un monitor externo, para siempre).
      const configAusente = noSanos.filter((c) => esHuecoDeConfiguracion(latidos[c].detalle));
      // Contrapresión de la bandeja con el runner vivo: freno por diseño, no regresión (ver `esContrapresionDeclarada`).
      const contrapresion = noSanos.filter((c) => !configAusente.includes(c) && esContrapresionDeclarada(latidos[c].detalle));
      const regresiones = noSanos.filter((c) => !configAusente.includes(c) && !contrapresion.includes(c));
      // OP-C1: si TODO lo no-sano es hueco declarado (y nadie está muerto), el
      // estado es `config_ausente` — visible, pero distinguible de una regresión.
      if (regresiones.length > 0) cronCheck = 'degraded';
      else if (cronCheck !== 'degraded') cronCheck = configAusente.length > 0 ? 'config_ausente' : 'ok';
      if (configAusente.length > 0) {
        for (const c of configAusente) {
          // Integración opcional que nadie ha contratado: estado correcto, visible en `checks.crons` y en el panel, sin correo ni warn en cada ping.
          if (esIntegracionNoContratada(latidos[c].detalle)) {
            logger.info('health.cron_integracion_no_contratada', { codigo: `cron_integracion_no_contratada:${c}`, ruta: `/api/cron/${c}` });
            continue;
          }
          // Código controlado por el catálogo: sobrevive al saneador sin
          // enviar la prosa potencialmente privada del motivo a Sentry.
          logger.warn('health.cron_config_ausente', {
            codigo: `cron_config_ausente:${c}`, ruta: `/api/cron/${c}`,
          });
          await alertarHuecoConfiguracion(`cron.config_ausente:${c}`, String(latidos[c].detalle.motivo), {
            cron: c,
            estado: latidos[c].ultimoEstado,
          });
        }
      }
      for (const c of contrapresion) {
        logger.warn('health.cron_contrapresion', {
          cron: c,
          agentesFrenados: (latidos[c].detalle.contrapresion as { agentesFrenados?: number } | undefined)?.agentesFrenados ?? null,
        });
        await alertarHuecoConfiguracion(
          `cron.contrapresion:${c}`,
          // El motivo lo declara el propio runner en su latido (contrapresión de la bandeja): no se duplica prosa aquí.
          String(latidos[c].detalle.motivo ?? 'contrapresion_bandeja'),
          { cron: c, estado: latidos[c].ultimoEstado },
        );
      }
      if (regresiones.length > 0) {
        logger.error('health.cron_estado_no_ok', {
          crons: regresiones,
          estados: regresiones.map((c) => latidos[c].ultimoEstado),
        });
        // AUDITORÍA 30-nov (C23, H17-02): una alerta POR CRON. Con una sola
        // llave (`codigo=cron_estado_no_ok`) el piso de una hora lo tomaba el
        // rojo crónico de un cron y la regresión nueva de otro no avisaba.
        // `cron` entra a la huella del piso (`huellaDeDetalle`).
        for (const c of regresiones) {
          await alertarOperador('cron.estado_no_ok', {
            error: `Cron con resultado no sano: ${c} (${latidos[c].ultimoEstado}${causaDeLatido(latidos[c].detalle)})`,
            codigo: 'cron_estado_no_ok',
            cron: c,
          });
        }
      }
    } else if (muertos.length === 0) {
      cronCheck = 'ok';
    }
    // Solo apagados (nada muerto, nada en regresión ni con hueco declarado):
    // el estado visible es `apagado`, que NO degrada el status.
    if (apagados.length > 0 && cronCheck === 'ok') cronCheck = 'apagado';
    // H759-9: «apagado» es neutro, pero NO para siempre: un `global` olvidado apagaba todo y el pulso seguía verde sin que nadie lo notara. Se publica la
    // antigüedad (solo un número: el health es público) y, pasados `DIAS_APAGADO_ALERTA` días, se avisa por el canal de huecos (con piso de repetición).
    if (apagados.length > 0) {
      const dias = apagados.map((c) => diasApagado(latidos[c].detalle)).filter((d): d is number => d !== null);
      apagadoDias = dias.length > 0 ? Math.max(...dias) : null;
      if (apagadoDias !== null && apagadoDias >= DIAS_APAGADO_ALERTA) {
        for (const c of apagados) {
          if ((diasApagado(latidos[c].detalle) ?? 0) < DIAS_APAGADO_ALERTA) continue;
          logger.warn('health.cron_apagado_prolongado', { codigo: 'cron_apagado_prolongado', ruta: `/api/cron/${c}`, dias: diasApagado(latidos[c].detalle) });
          await alertarHuecoConfiguracion(`cron.apagado_prolongado:${c}`, `El cron lleva ${diasApagado(latidos[c].detalle)} días apagado por un interruptor: confirma que es a propósito o enciéndelo.`, {
            cron: c, interruptor: String(latidos[c].detalle.interruptor ?? ''),
          });
        }
      }
    }
  } catch (e) {
    cronCheck = 'unknown';
    logger.warn('health.latidos_ilegibles', { err: e instanceof Error ? e.message : String(e) });
  }

  // ── AUDITORÍA 24, OP-P1 (BLOQUEANTE): ¿LA BASE VA A LA PAR DEL CÓDIGO? ─────
  // Ver `./migracion.ts`. Una base atrás del código es `degraded` con motivo:
  // el export de póliza pide la forma 0272 de una RPC que la base 0271 no
  // tiene, y hasta hoy nada lo decía desde fuera. La compuerta de despliegue
  // (`scripts/ci/compuerta-deploy.mjs`, que corren el `ignoreCommand` de Vercel
  // y `salud-produccion.yml`) lee este mismo campo y no deja pasar un `[deploy]`
  // con `atras > 0`.
  const migracion = db === 'ok'
    ? await cotejarMigracion(() => acotada(supabaseAdmin().rpc('migraciones_aplicadas'), 'health.migracion'))
    : { base: null, codigo: null, atras: null, adelante: null, aplicados: null, motivo: 'base caída: no se cotejó' };
  // AUDITORÍA 28 (OP-C1): la deriva cuenta en LOS DOS SENTIDOS. `adelante > 0`
  // es el esquema aplicado sin publicar el código, que antes se leía como sano.
  if (migracion.atras !== 0 || migracion.adelante !== 0) {
    logger.error('health.migracion', { base: migracion.base, codigo: migracion.codigo, atras: migracion.atras, adelante: migracion.adelante, motivo: migracion.motivo });
  }

  // OP-C1: `config_ausente` NO tumba el status global. No es benevolencia: es
  // que un hueco declarado ya tiene su propio canal (alertarHuecoConfiguracion)
  // y dejarlo aquí en rojo permanente destruye la única señal que distingue un
  // cron muerto de uno sin configurar. El estado sigue publicado en
  // `checks.crons` para quien quiera exigirlo.
  const status: 'ok' | 'degraded' | 'fail' =
    db !== 'ok' ? 'fail'
      : cronCheck === 'degraded' || cronCheck === 'unknown' || migracion.atras !== 0 || migracion.adelante !== 0 ? 'degraded'
        : 'ok';
  // Métrica de baja cardinalidad para logs/drains. El detalle de qué cron fue
  // vencido queda en el log privado y no se publica en este endpoint.
  logger.info('metric.health', { status, db, cron: cronCheck, migracionAtras: migracion.atras, migracionAdelante: migracion.adelante, ms: Date.now() - iniciado });
  const cuerpo = {
    ok: status === 'ok',
    status,
    checks: { db, crons: cronCheck, ...(apagadoDias !== null ? { apagadoDias } : {}) },
    // Vercel la inyecta en build; en local es "local" y eso también es verdad.
    version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local',
    // OP-P1: `{ base, codigo, atras }` — números de migración, no datos de
    // negocio. `motivo` solo cuando algo no cuadra, y dice qué aplicar.
    migracion,
    webhooks: { liquidaciones: webhooks },
    hora: new Date().toISOString(),
  };
  return NextResponse.json(cuerpo, {
    status: cuerpo.ok ? 200 : 503,
    headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
