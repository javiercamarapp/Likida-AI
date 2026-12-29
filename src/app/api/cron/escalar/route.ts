import { NextResponse } from 'next/server';
import { escalarViajesSinAceptar, PLAZO_ESCALACION_MS } from '@/lib/likida/escalar_viaje';
import { ejecutarCobranzaGlobal } from '@/lib/likida/agentes/cobranza';
import { leerInterruptor, type NombreInterruptor } from '@/lib/likida/interruptores';
import { avisarRelojesLegales, avisarVencimientos } from '@/lib/likida/relojes_legales';
import { logger } from '@/lib/logger';
import { codigoDeError } from '@/lib/observability/sentry';
import { alertarOperador } from '@/lib/observability/alerta';
import { errorDeBarrido, motivoDeFallo, motivoSinDestinatario, type MotorConFallo } from '@/lib/observability/escalar_motivos';
import { puertaCron, registrarLatido, leerLatido, type EstadoLatido } from '@/lib/admin/salud';
import { conRelojDuro } from '../_reloj_duro';
import { appUrl } from '@/lib/env';
import { conCorrelacion, nuevaCorrelacion } from '@/lib/observability/correlacion';
import { tenantsConPerfil } from '@/lib/auth/perfil_tenant';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Una corrida toca N viajes y cada uno manda hasta dos mensajes de WhatsApp.
// Con el índice parcial de la 0058 la consulta es corta; el presupuesto es para
// los envíos, no para la lectura.
export const maxDuration = 120;

// ═══════════════════════════════════════════════════════════════════════════
// EL CRON QUE DESTAPA LOS VIAJES QUE NADIE ATIENDE.
//
// Primer cron del repo, y desde el 8-ago-2026 corre DOS chequeos por hora —
// no dos rutas: los dos son "viaje abierto que se está pasando de tiempo",
// misma cadencia, mismo secreto, mismo modo de falla. Separarlos en dos
// URLs hubiera sido ceremonia sin beneficio.
//
//   1. Viajes que el CHOFER no aceptó — le da al jefe de flota la única
//      cosa que él puede resolver y el sistema no: cambiar de chofer
//      (`escalar_viaje.ts`).
//   2. Viajes abiertos con `fecha_inicio` vieja y sin comprobantes — le
//      insiste AL CHOFER directo, sin que nadie tenga que apretar un botón
//      (decisión de Javier el 8-ago-2026: automático, no dependiente del
//      jefe de flota). Desde el 14-ago-2026 lo corre el Agente de Cobranza
//      (`agentes/cobranza.ts`, 0089) con tiers/ventana POR FLOTA —
//      `recordatorio_comprobacion.ts` se borró al quedar supersedido.
//
// Corren en su propio try/catch cada uno: si uno truena, el otro igual
// intenta — dos causas de falla independientes no deberían dejar ciego al
// chequeo que sí funciona.
//
// ── POR QUÉ FALLA CERRADO SIN SECRETO ────────────────────────────────────
//
// Esta ruta MANDA MENSAJES DE WHATSAPP, que cuestan dinero y llegan a personas
// reales. Sin `CRON_SECRET` configurado no se ejecuta y devuelve 500 — y no 200
// con un aviso: un 200 le diría a Vercel que la corrida salió bien, el cron se
// vería verde en el panel para siempre, y nadie se enteraría de que la
// escalación lleva meses sin correr. Es el mismo modo de falla que el repo ya
// documenta en `exigir()`: quedarse ciego se lee igual que "no hay nada".
//
// ── POR QUÉ NO SE PUEDE INVOCAR DESDE EL NAVEGADOR ───────────────────────
//
// Vercel Cron manda `Authorization: Bearer <CRON_SECRET>`. Cualquiera que
// conociera la URL podría disparar avisos a voluntad; el secreto es lo único
// entre eso y un teléfono sonando de madrugada.
// ═══════════════════════════════════════════════════════════════════════════

// ── EL REINTENTO ÚNICO ANTE TIMEOUT (c5-CRON, 27-ago-2026) ────────────────
//
// Tres corridas de esta semana fallaron por la MISMA clase transitoria: un
// TimeoutError de una consulta (la estampida de crons + el tope de 8 s de
// `acotada`). El reintento en caliente es correcto SOLO donde repetir no
// duplica efectos:
//
//   · Las lecturas de interruptor: puras — gratis reintentarlas.
//   · Los dos motores claim-first (`escalarViajesSinAceptar` estampa
//     `escalado_en` ANTES de mandar; `ejecutarCobranzaGlobal` reclama con
//     unique(viaje, tier)): lo ya reclamado queda fuera de la segunda
//     pasada — el reintento no re-manda WhatsApp.
//
// Y donde NO va, EXPLÍCITAMENTE: `avisarRelojesLegales` y
// `avisarVencimientos` sellan DESPUÉS de mandar (patrón 0202) — un timeout
// ahí es ambiguo (el WhatsApp pudo haber salido sin sello) y reintentar en
// caliente REENVÍA a personas reales. Su reintento natural es la corrida
// horaria siguiente, que re-barre lo no sellado.

/** ¿El error tiene forma de timeout? Cubre el abort de `AbortSignal.timeout`
 *  y el mensaje del tope de `acotada` ("sin respuesta en N ms"). */
function esTimeout(e: unknown): boolean {
  const msj = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  return /timeouterror|aborted|abort|timed?\s*out|sin respuesta en \d+ ms/i.test(msj);
}

/** Un solo reintento con backoff corto, SOLO ante timeout. */
async function conReintentoDeTimeout<T>(fn: () => Promise<T>, etiqueta: string): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!esTimeout(e)) throw e;
    logger.warn('cron.escalar.reintento_timeout', { etiqueta });
    await new Promise((r) => setTimeout(r, 1_500));
    return await fn();
  }
}

// ── HALLAZGO ALTO (21-oct-2026): EL AISLAMIENTO DE ARRIBA SOLO CUBRÍA
// EXCEPCIONES, NO CUELGUES ────────────────────────────────────────────────
//
// Los seis barridos de `correrMotores` corren en una cadena de `await`
// SECUENCIAL. "Corren en su propio try/catch cada uno: si uno truena, el
// otro igual intenta" (comentario de arriba) es verdad para un `throw`, pero
// un `await` sobre una promesa que NUNCA RESUELVE —un `fetch` sin tope, un
// motor que ignoró su `venceEn`— no lanza: se queda ahí, y la ejecución
// JAMÁS llega a los barridos siguientes en esa corrida. El único respaldo
// era `conRelojDuro`/`venceDuro` sobre TODA la invocación: garantizaba que
// la RUTA respondiera a tiempo, no que `reglas`, `orquestador` ni
// `huerfanos` corrieran ni una vez.
//
// La prueba `route.test.ts` ('si un barrido se cuelga…') documentaba el
// hueco: con `avisarVencimientos` colgado, los tres barridos posteriores
// NUNCA se invocaban hasta que el reloj duro de los 110 s cortaba TODA la
// corrida.
//
// El arreglo: cada barrido se envuelve en `conTimeoutIndividual` con SU
// PROPIO presupuesto —menor que `venceDuro`—, y al vencer se registra como
// fallido (mismo criterio que una excepción real: log + alerta + `huboFallo`)
// y la cadena SIGUE con el siguiente. Igual que `conRelojDuro`, esto no
// CANCELA la promesa perdedora —no hay forma de matar un `await` a la mitad
// en JS—: sigue corriendo de fondo hasta que Vercel apague la invocación,
// pero ya sin quitarle el turno a los barridos de después.
//
// Los números son topes CONSERVADORES, no un reparto exacto del minuto.
// `aceptación`, `comprobación` y `calcom` ya reciben su propio `venceEn`
// como parámetro (ESC-3/ESC-4/0323) y lo respetan cuando el motor SÍ mira su
// reloj — este backstop solo entra cuando no lo mira, por eso su presupuesto
// es un poco mayor al que ya tenían asignado. Los barridos de después
// comparten `venceBarridos` como parámetro pero cada uno queda topado
// APARTE, para que uno colgado no se quede con el turno de los otros
// cuatro. Todos quedan muy por arriba de los timeouts de red que ya existen
// DENTRO de cada motor (`acotada` 8 s, correo 5 s, Meta 10-15 s, backstop
// del cliente Supabase 25 s) para no cortar una corrida legítima con varias
// llamadas en secuencia.
const PRESUPUESTO_ACEPTACION_MS = 50_000;
const PRESUPUESTO_COBRANZA_MS = 90_000;
const PRESUPUESTO_CALCOM_MS = 40_000;
const PRESUPUESTO_RELOJES_INCIDENCIAS_MS = 20_000;
const PRESUPUESTO_VENCIMIENTOS_MS = 20_000;
const PRESUPUESTO_REGLAS_MS = 20_000;
const PRESUPUESTO_ORQUESTADOR_MS = 20_000;
const PRESUPUESTO_HUERFANOS_MS = 20_000;
const PRESUPUESTO_SALDO_IA_MS = 18_000;
const PRESUPUESTO_SLA_SOPORTE_MS = 15_000;

/** El testigo del corte individual. Un `Symbol` y no `null`/`undefined` para
 *  que un barrido que legítimamente resolviera a un valor nulo no se
 *  confunda con un corte (mismo patrón que `CORTE_DURO` en `_reloj_duro.ts`). */
const CORTE_INDIVIDUAL = Symbol('cron.escalar.corte_individual');

/** Envuelve UN barrido con su propio presupuesto. Si `trabajo` no contesta a
 *  tiempo, resuelve a `CORTE_INDIVIDUAL` en vez de quedarse esperando para
 *  siempre — la cadena de `await` secuencial de `correrMotores` puede
 *  seguir con el siguiente barrido. Si `trabajo` lanza, la excepción sigue
 *  de largo (la captura el `catch` de cada call site, sin tocar). */
async function conTimeoutIndividual<T>(
  trabajo: Promise<T>,
  presupuestoMs: number,
): Promise<T | typeof CORTE_INDIVIDUAL> {
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race<T | typeof CORTE_INDIVIDUAL>([
      trabajo,
      new Promise<typeof CORTE_INDIVIDUAL>((resolver) => {
        temporizador = setTimeout(() => resolver(CORTE_INDIVIDUAL), presupuestoMs);
      }),
    ]);
  } finally {
    clearTimeout(temporizador);
  }
}

/** La lectura del interruptor, con su reintento: `leerInterruptor` no lanza
 *  (devuelve 'ilegible'), así que el reintento va sobre el VALOR. */
async function leerInterruptorConReintento(nombre: NombreInterruptor): Promise<Awaited<ReturnType<typeof leerInterruptor>>> {
  const primero = await leerInterruptor(nombre);
  if (primero !== 'ilegible') return primero;
  logger.warn('cron.escalar.reintento_timeout', { etiqueta: `interruptor:${nombre}` });
  await new Promise((r) => setTimeout(r, 1_500));
  return leerInterruptor(nombre);
}

/** Cuerpo de respuesta cuando el interruptor no se pudo leer. `codigo`
 *  estable para que el fingerprint y el tablero lo separen de un motor caído. */
function ilegible(interruptor: NombreInterruptor) {
  return {
    corrio: false,
    error: `No se pudo leer el interruptor ${interruptor}: no se corre sin saber si está apagado.`,
    codigo: 'interruptor_ilegible',
    interruptor,
  };
}

/** C28 (30-nov): cada corrida corre con su ID de correlación (`rid` en cada línea de log). */
export async function GET(req: Request) {
  // A80-AGE-01 (ALTO): el sello de la ENTRADA, antes de la puerta y del
  // interruptor. Los plazos de la corrida cuelgan de aquí y no de un
  // `Date.now()` posterior al prólogo: ese prólogo puede costar ~11-16 s
  // (`acotada` corta a 9,500 ms y el reintento duerme 1,500 ms más), y con el
  // ancla tardía `venceDuro` caía en t≈126 s, seis segundos DESPUÉS de que
  // Vercel mata la invocación a los 120. El techo duro no alcanzaba a disparar.
  const entrada = Date.now();
  return conCorrelacion(nuevaCorrelacion(), () => correr(req, entrada));
}

async function correr(req: Request, entrada: number) {
  // La puerta común (RES-7). Sin cuerpo en el 401 —a quien no está autorizado
  // no se le dice qué hay detrás— pero CON log y `codigo: 'cron_401'`, y con
  // alerta al operador cuando el secreto no está configurado.
  const puerta = await puertaCron('escalar', req, 'La escalación no corre sin él.');
  if (puerta) return puerta;

  // ── EL KILL SWITCH (0110), DESPUÉS de la puerta y ANTES de trabajar ──────
  //
  // 'global' apaga los dos motores. Responde 200, no 500: apagado A PROPÓSITO
  // no es un fallo — un 500 aquí pintaría el cron rojo en Vercel y dispararía
  // a alguien a investigar exactamente lo que Javier acaba de decidir. El
  // `saltado` en el cuerpo es lo que distingue esta corrida de una sana.
  // El interruptor es GLOBAL por agente (v1), no por tenant: este cron barre
  // todas las flotas en una corrida y la palanca corta el barrido entero.
  // Fail-closed: si el interruptor no se puede LEER no se corre — este cron
  // manda WhatsApp a personas reales, y "no sé si está apagado" no es permiso.
  // AUDITORÍA 18, ALTO (A17): pero ese salto NO comparte código de salida con
  // el apagado a propósito. `ilegible` es un FALLO y contesta 500 con
  // `codigo`, para que Vercel pinte el cron rojo: cinco crons saltándose
  // corridas sobre una base con hipo se veían como cinco crons verdes.
  const global = await leerInterruptorConReintento('global');
  if (global === 'ilegible') {
    // El latido ANTES del 500 (tableros al día, 28-ago-2026): sin él este
    // camino era mudo y /admin/crons decía «No late» sin la causa.
    await registrarLatido('escalar', 'fallo', { codigo: 'interruptor_ilegible' });
    return NextResponse.json(ilegible('global'), { status: 500 });
  }
  if (global === 'apagado') {
    logger.warn('cron.escalar.saltado', { interruptor: 'global' });
    // Sin este latido, el apagado deliberado se pintaba como cron muerto y
    // /api/health alertaba al operador por su propia decisión.
    await registrarLatido('escalar', 'saltado', { interruptor: 'global' });
    return NextResponse.json({ corrio: false, saltado: 'interruptor global' });
  }

  // ── EL REPARTO DEL RELOJ (ESC-3 / ESC-4) ────────────────────────────────
  // Los dos motores comparten UNA invocación de 120 s y hasta hoy ninguno
  // sabía del otro: la escalación podía comerse el presupuesto entero —cuatro
  // llamadas a Meta por viaje, hasta 100 viajes— y la cobranza no llegaba ni a
  // leer su cola, cada hora, sin una sola línea que lo dijera. Ahora la
  // escalación tiene 40 s y la cobranza se queda con lo que sobre, menos un
  // margen de 15 s para los avisos y la bitácora del cierre.
  const inicioCorrida = entrada;
  const venceEscalacion = inicioCorrida + PLAZO_ESCALACION_MS;
  const venceCobranza = inicioCorrida + (maxDuration - 15) * 1000;
  // ── AUDITORÍA 24, BE-7 (ALTO): LOS TRES BARRIDOS DE ABAJO TAMBIÉN VEN EL
  // RELOJ, Y LA CORRIDA TIENE UN TECHO DURO ──────────────────────────────
  //
  // Hasta hoy el presupuesto se repartía entre DOS motores y los tres de
  // después (relojes legales, vencimientos, reglas) corrían con `new Date()`
  // a secas: si la cobranza gastaba sus 105 s, `avisarVencimientos` arrancaba
  // a t=105 mandando un WhatsApp por flota y sellando DESPUÉS de mandar
  // (patrón 0202); a t=120 Vercel mataba la lambda con 7 flotas avisadas sin
  // sello —reenviadas la hora siguiente, por el mismo canal por el que
  // llegan los tickets— y el latido, que era la última línea, nunca se
  // escribía: «escalar no late» a los 80 minutos y sin causa.
  //
  // Tres cosas cambian: (1) los barridos reciben el MISMO `venceEn` que la
  // cobranza y cortan su bucle ANTES de cada envío; (2) la corrida entera
  // corre bajo `conRelojDuro` —la ruta espera a la carrera entre la vuelta y
  // el reloj, como `runner`— con margen para latir y responder; (3) el latido
  // va en un `finally`, así que se escribe aunque un motor reviente o el
  // reloj gane. (4, AUDITORÍA 24 BE-7) El vigilante de reglas también
  // recibe `venceEn` y corta su bucle antes de cada regla.
  const venceBarridos = venceCobranza;
  /** El corte duro: 10 s antes del `maxDuration`, que es lo que cuestan la
   *  racha (`leerLatido`), el latido y la respuesta con margen. */
  const venceDuro = inicioCorrida + (maxDuration - 10) * 1000;

  const resultado: Record<string, unknown> = {};
  // AUDITORÍA 3, OP-C1 (CRÍTICO): este cron respondía 200 con un motor
  // entero reventado — el único con ese vicio (purgar/facturar responden
  // 500/503) — y así fue como el embed roto de la 0075 acumuló ~216 corridas
  // "verdes" sin que Vercel ni Sentry levantaran la mano. Un motor caído =
  // 500, para que la plataforma cuente el cron como FALLIDO.
  let huboFallo = false;
  /** AUDITORÍA 30-nov (C23): QUÉ motor falló y con qué código. `huboFallo`
   *  era un booleano y el latido salía `{cortados:0,cortesSeguidos:0}`: 13 días
   *  en rojo sin causa consultable desde la base, el panel ni el correo. */
  const motoresConFallo: MotorConFallo[] = [];
  const marcarFallo = (motor: string, codigo: string, fallos?: number): void => {
    huboFallo = true;
    motoresConFallo.push({ motor, codigo, ...(fallos !== undefined ? { fallos } : {}) });
  };
  /** Un barrido que TERMINÓ pero con `fallos > 0`: mismo criterio que una
   *  excepción (log de error + alerta + fallo). Antes solo subía `huboFallo`. */
  const fallosEnBarrido = async (motor: string, fallos: number, evento = `cron.${motor}`): Promise<void> => {
    logger.error(`cron.${motor}.fallos`, { fallos, codigo: 'fallos_en_barrido' });
    await alertarOperador(evento, {
      error: errorDeBarrido(motor, fallos),
      codigo: 'fallos_en_barrido', cron: 'escalar', cual: motor, fallos,
    });
    marcarFallo(motor, 'fallos_en_barrido', fallos);
  };
  /** Qué motor estaba corriendo si el reloj duro gana — para que el corte
   *  tenga nombre en el log y en el latido. */
  let enVuelo: string | null = null;
  /** El latido que el `finally` escribe pase lo que pase. Nace como fallo
   *  «sin cerrar»: solo un cierre que llegó al final lo cambia. */
  let latido: { estado: EstadoLatido; detalle: Record<string, unknown> } = {
    estado: 'fallo', detalle: { codigo: 'corrida_sin_cerrar' },
  };

  /** Registra que un barrido excedió SU presupuesto individual: mismo
   *  criterio que una excepción real (log + alerta al operador + `huboFallo`),
   *  pero no hay `catch` que lo intercepte —no lanzó, solo dejó de
   *  contestar— así que cada call site lo llama explícitamente cuando
   *  `conTimeoutIndividual` devuelve `CORTE_INDIVIDUAL`. */
  const timeoutIndividual = async (etiqueta: string, presupuestoMs: number) => {
    logger.error('cron.escalar.timeout_individual', { motor: etiqueta, presupuestoMs });
    await alertarOperador('cron.escalar', {
      error: `El barrido "${etiqueta}" excedió su presupuesto individual (${presupuestoMs} ms) sin responder; se cortó y los barridos siguientes corrieron igual.`,
      codigo: 'timeout_individual',
    });
    marcarFallo(etiqueta, 'timeout_individual');
    return { error: `timeout individual (${presupuestoMs} ms) sin responder`, codigo: 'timeout_individual', motor: etiqueta };
  };

  // AUDITORÍA del orquestador (hallazgo medio): `tenantsConPerfil()` es una lectura PURA sin filtro (gratis reintentarla,
  // igual que los interruptores de arriba) y, dentro de UNA MISMA invocación, cobranza, relojes y reglas piden EXACTAMENTE
  // la misma lista (no cambia entre los tres puntos). Antes se llamaba 3 veces, cruda, sin `conReintentoDeTimeout` ni
  // caché: triple exposición al mismo cuelgue por nada. Se cachea solo en éxito —un fallo (incluso tras el reintento) NO
  // se guarda, así que la siguiente sección sigue intentando fresco en vez de heredar un error ya resuelto.
  let tenantsConPerfilCache: Set<string> | undefined;
  const tenantsConPerfilCacheada = async (): Promise<Set<string>> => {
    if (tenantsConPerfilCache) return tenantsConPerfilCache;
    const r = await conReintentoDeTimeout(() => tenantsConPerfil(), 'tenantsConPerfil');
    tenantsConPerfilCache = r;
    return r;
  };

  const correrMotores = async (): Promise<void> => {

    // El primer motor ES el Agente de Conductores —`escalar_viaje.ts` registra
    // sus corridas como 'conductores' desde la B3—, así que tiene su propia
    // palanca además de la global (Fase 1 del blueprint, 15-ago-2026: el
    // interruptor existía en el catálogo de la 0110 y ningún call site lo
    // preguntaba — era decorativo). Un comentario aquí decía que la escalación
    // "no es un agente del catálogo y no hay nombre honesto que darle": quedó
    // viejo en cuanto la B3 le dio bitácora con nombre propio.
    enVuelo = 'aceptacion';
    const conductores = await leerInterruptorConReintento('agente:conductores');
    if (conductores === 'ilegible') {
      // El grito y el correo ya salieron de `leerInterruptor`; aquí solo se
      // cuenta como fallo para que la corrida NO salga en verde (A17).
      resultado.aceptacion = ilegible('agente:conductores');
      marcarFallo('aceptacion', 'interruptor_ilegible');
    } else if (conductores === 'apagado') {
      logger.warn('cron.conductores.saltado', { interruptor: 'agente:conductores' });
      resultado.aceptacion = { saltado: 'interruptor agente:conductores' };
    } else {
      try {
        // AUDITORÍA A8 ESCALACIÓN (ALTO, hallazgo 2): el Conductor (A5) se encendió para las
        // flotas con perfil el 18-oct-2026 (commit 1395821d5, que actualizó vigia/route.ts y
        // conductor-hitos/route.ts) pero dejó ESTA exclusión intacta — la escalación de viaje
        // no aceptado es parte del propio Agente de Conductores (A5) y no debía seguir
        // saltando esas flotas. Ya no se excluye a nadie aquí; las secciones de stand-by de
        // ESTE MISMO cron (cobranza, relojes legales, reglas, más abajo) siguen pidiendo
        // `tenantsConPerfil()` porque esos módulos SÍ siguen en «Próximamente».
        const r = await conTimeoutIndividual(
          conReintentoDeTimeout(() => escalarViajesSinAceptar({ venceEn: venceEscalacion }), 'escalarViajesSinAceptar'),
          PRESUPUESTO_ACEPTACION_MS,
        );
        if (r === CORTE_INDIVIDUAL) {
          resultado.aceptacion = await timeoutIndividual('aceptacion', PRESUPUESTO_ACEPTACION_MS);
        } else {
          logger.info('cron.escalar.ok', { ...r });
          resultado.aceptacion = r;
          // Había viajes por escalar y NINGUNO se pudo reclamar: la base rechazó todas las escrituras (un aviso que no se entrega sí
          // cuenta como escalado). Salía 200 con latido `ok` y nadie recibió nada.
          const sinReclamar = Number(r.fallos?.length ?? 0);
          if (sinReclamar > 0 && Number(r.escalados ?? 0) === 0) await fallosEnBarrido('aceptacion', sinReclamar, 'cron.escalar');
        }
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        // El `codigo` es lo que separa "token vencido" de "tabla no existe" en el
        // fingerprint de Sentry (`discriminadores`): sin él, la causa nueva caía en
        // el issue viejo y no notificaba (reincidencia de OP-A1). Estable por
        // construcción — misma causa, mismo código, mismo issue. No hay tenant que
        // emitir: el motor corre global, sobre todas las flotas a la vez.
        const codigo = codigoDeError(e);
        void logger.excepcion('cron.escalar.falló', e, { codigo });
        await alertarOperador('cron.escalar', { error, codigo });
        resultado.aceptacion = { error };
        marcarFallo('aceptacion', codigo);
      }
    }

    // El segundo motor ES el Agente de Cobranza, con su propia palanca por la
    // misma razón que el primero.
    enVuelo = 'comprobacion';
    const cobranza = await leerInterruptorConReintento('agente:cobranza');
    if (cobranza === 'ilegible') {
      resultado.comprobacion = ilegible('agente:cobranza');
      marcarFallo('comprobacion', 'interruptor_ilegible');
    } else if (cobranza === 'apagado') {
      logger.warn('cron.cobranza.saltado', { interruptor: 'agente:cobranza' });
      resultado.comprobacion = { saltado: 'interruptor agente:cobranza' };
    } else {
      try {
        // Las flotas con perfil (0770) se saltan: la cobranza es un módulo en stand-by.
        const excluirTenants = await tenantsConPerfilCacheada();
        const r = await conTimeoutIndividual(
          conReintentoDeTimeout(() => ejecutarCobranzaGlobal(new Date(), { venceEn: venceCobranza, excluirTenants }), 'ejecutarCobranzaGlobal'),
          PRESUPUESTO_COBRANZA_MS,
        );
        if (r === CORTE_INDIVIDUAL) {
          resultado.comprobacion = await timeoutIndividual('comprobacion', PRESUPUESTO_COBRANZA_MS);
        } else {
          logger.info('cron.cobranza.ok', { ...r });
          resultado.comprobacion = r;
        }
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        // Mismo criterio que el catch de arriba: código estable para el
        // fingerprint, alerta directa al operador del sistema.
        const codigo = codigoDeError(e);
        void logger.excepcion('cron.cobranza.falló', e, { codigo });
        await alertarOperador('cron.cobranza', { error, codigo });
        resultado.comprobacion = { error };
        marcarFallo('comprobacion', codigo);
      }
    }

    // 0323: CRM corre DESPUÉS de los dos motores operativos. Sus 30 s nunca
    // consumen los 40 s reservados a aceptación ni adelantan el deadline de
    // cobranza. Si queda poco reloj, el cursor durable continúa la hora
    // siguiente. Sigue dentro de este cron y respeta el kill switch global.
    enVuelo = 'calcom';
    try {
      const { ejecutarMantenimientoCalcom } = await import('@/lib/admin/calcom');
      const r = await conTimeoutIndividual(
        ejecutarMantenimientoCalcom({
          callbackUrl: `${appUrl()}/api/webhook/calcom`,
          venceEn: Math.min(Date.now() + 30_000, venceDuro),
        }),
        PRESUPUESTO_CALCOM_MS,
      );
      if (r === CORTE_INDIVIDUAL) {
        resultado.calcom = await timeoutIndividual('calcom', PRESUPUESTO_CALCOM_MS);
      } else {
        logger.info('cron.calcom.ok', { ...r });
        resultado.calcom = r;
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const codigo = codigoDeError(e);
      void logger.excepcion('cron.calcom.falló', e, { codigo });
      await alertarOperador('cron.calcom', { error, codigo });
      resultado.calcom = { error };
      marcarFallo('calcom', codigo);
    }

    // ── EL TERCER BARRIDO: LOS RELOJES LEGALES (Fase 6) ─────────────────────
    // Vencimientos de flota (30/7/0 días, un aviso por umbral — el sello es la
    // 0202) y los relojes colgados de una incidencia de siniestro/robo/bloqueo
    // (sustitución de CFDI, matpel, retén). Va en ESTE cron y no en el de
    // asistencia de 5 min a propósito: los plazos son de días hábiles, no de
    // minutos, y cada corrida extra del barrido de vencimientos son consultas
    // que no cambian nada. Sin palanca propia: no es un agente del catálogo,
    // es un reloj — la global lo apaga con todo lo demás.
    // Mismo criterio de aislamiento que los dos motores: su try/catch propio,
    // su fallo pinta la corrida en 500, y no le quita el turno a nadie (corre
    // al final, con lo que quede del presupuesto).
    enVuelo = 'relojes';
    try {
      // Las flotas con perfil (0770) se saltan los relojes de incidencias (módulo en stand-by).
      const excluirTenants = await tenantsConPerfilCacheada();
      // Cada uno de los dos con SU PROPIO presupuesto (hallazgo 21-oct-2026): si
      // `avisarRelojesLegales` se cuelga ya no se come el turno de
      // `avisarVencimientos`, y viceversa.
      const rIncidencias = await conTimeoutIndividual(
        avisarRelojesLegales(new Date(), { venceEn: venceBarridos, excluirTenants }),
        PRESUPUESTO_RELOJES_INCIDENCIAS_MS,
      );
      const relojes = rIncidencias === CORTE_INDIVIDUAL
        ? await timeoutIndividual('relojes_incidencias', PRESUPUESTO_RELOJES_INCIDENCIAS_MS)
        : rIncidencias;
      const rVencimientos = await conTimeoutIndividual(
        avisarVencimientos(new Date(), { venceEn: venceBarridos }),
        PRESUPUESTO_VENCIMIENTOS_MS,
      );
      const vencimientos = rVencimientos === CORTE_INDIVIDUAL
        ? await timeoutIndividual('vencimientos', PRESUPUESTO_VENCIMIENTOS_MS)
        : rVencimientos;
      logger.info('cron.relojes.ok', { ...relojes, vencimientos });
      resultado.relojes = { incidencias: relojes, vencimientos };
      const fallosIncidencias = Number((relojes as { fallos?: number }).fallos ?? 0);
      const fallosVencimientos = Number((vencimientos as { fallos?: number }).fallos ?? 0);
      if (fallosIncidencias > 0) await fallosEnBarrido('relojes_incidencias', fallosIncidencias, 'cron.relojes');
      if (fallosVencimientos > 0) await fallosEnBarrido('vencimientos', fallosVencimientos, 'cron.relojes');
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const codigo = codigoDeError(e);
      void logger.excepcion('cron.relojes.falló', e, { codigo });
      await alertarOperador('cron.relojes', { error, codigo });
      resultado.relojes = { error };
      marcarFallo('relojes', codigo);
    }

    // ── EL CUARTO BARRIDO: LAS REGLAS DE LA FLOTA (A19, mig. 0229) ──────────
    // Las vigilancias que el dueño o el contador declararon en lenguaje natural
    // y CONFIRMARON. Va aquí y no en un cron propio por la misma razón que los
    // relojes: es un reloj más sobre datos que Likida ya tiene, la cadencia
    // horaria le sobra (nada de esto se mide en minutos), y separarlo sería
    // ceremonia — otra URL, otro secreto, otro latido que vigilar.
    //
    // NO tiene palanca propia: no es un agente del catálogo de la compañía, es
    // una feature del producto que la flota compró. No llama a ningún modelo
    // (el traductor corre UNA vez, al crear la regla, desde el panel), así que
    // no hay techo en dólares que candar aquí. La global lo apaga con todo.
    //
    // Su try/catch propio, como los otros tres: una regla rota de una flota no
    // puede dejar ciegos a los relojes legales de las demás.
    enVuelo = 'reglas';
    try {
      const { vigilarReglas } = await import('@/lib/likida/reglas/vigilante');
      // Las flotas con perfil (0770) se saltan: las reglas son un módulo en stand-by.
      const excluirTenants = await tenantsConPerfilCacheada();
      const r = await conTimeoutIndividual(
        vigilarReglas(new Date(), { venceEn: venceBarridos, excluirTenants }),
        PRESUPUESTO_REGLAS_MS,
      );
      if (r === CORTE_INDIVIDUAL) {
        resultado.reglas = await timeoutIndividual('reglas', PRESUPUESTO_REGLAS_MS);
      } else {
        logger.info('cron.reglas.ok', { ...r });
        resultado.reglas = r;
        if (r.fallos > 0) await fallosEnBarrido('reglas', r.fallos);
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const codigo = codigoDeError(e);
      void logger.excepcion('cron.reglas.falló', e, { codigo });
      await alertarOperador('cron.reglas', { error, codigo });
      resultado.reglas = { error };
      marcarFallo('reglas', codigo);
    }

    // ── EL QUINTO BARRIDO: EL ORQUESTADOR VIVO (P6, mig. 0651-0652) ──────────
    // Barrido de salud de los agentes (con claim por flota: abre/cierra la tarea `falla_de_agente`) y el aviso saliente de las
    // tareas escaladas que esperan a una persona (apagado por defecto: lo enciende la flota en Notificaciones). Va aquí por la
    // misma razón que los relojes y las reglas: cadencia horaria suficiente, una URL y un latido menos. Su try/catch propio: un
    // fallo del barrido no le quita el turno a nadie. Sin palanca propia (la global lo apaga con todo); no llama a ningún modelo.
    enVuelo = 'orquestador';
    try {
      const { correrOrquestadorVivo } = await import('@/lib/likida/orquestador/correr_vivo');
      const orq = await conTimeoutIndividual(correrOrquestadorVivo({ venceEn: venceBarridos }), PRESUPUESTO_ORQUESTADOR_MS);
      if (orq === CORTE_INDIVIDUAL) {
        resultado.orquestador = await timeoutIndividual('orquestador', PRESUPUESTO_ORQUESTADOR_MS);
      } else {
        logger.info('cron.orquestador.ok', { ...orq });
        resultado.orquestador = orq;
        if (orq.fallos > 0) await fallosEnBarrido('orquestador', orq.fallos);
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const codigo = codigoDeError(e);
      void logger.excepcion('cron.orquestador.falló', e, { codigo });
      await alertarOperador('cron.orquestador', { error, codigo });
      resultado.orquestador = { error };
      marcarFallo('orquestador', codigo);
    }

    // ── EL SEXTO BARRIDO: LOS COMPROBANTES HUÉRFANOS (19-oct-2026) ──────────
    // `avisoHuerfanos` (lib/correo/avisos.ts) existía desde el 1-ago-2026 sin
    // un solo llamador: la cuenta de comprobantes sin viaje solo se medía en
    // el render (`contarHuerfanosPendientes`, el badge de Inicio y la bandeja
    // de /dashboard/huerfanos). El catálogo ya declaraba
    // `liquidacion:cola_atorada` sin emisor — el mismo bug que `cola_atorada`/
    // `escalado` tuvieron en los otros agentes. Va aquí por la misma razón que
    // los relojes, las reglas y el orquestador: no es un dato que cambie en
    // minutos, y otra URL/secreto/latido por esto sería ceremonia. Su
    // try/catch propio: un fallo de este barrido no le quita el turno a
    // nadie. Sin palanca propia (la global lo apaga con todo).
    enVuelo = 'huerfanos';
    try {
      const { avisarHuerfanosPendientes } = await import('@/lib/likida/avisar_huerfanos');
      const huerfanos = await conTimeoutIndividual(
        avisarHuerfanosPendientes(new Date(), { venceEn: venceBarridos }),
        PRESUPUESTO_HUERFANOS_MS,
      );
      if (huerfanos === CORTE_INDIVIDUAL) {
        resultado.huerfanos = await timeoutIndividual('huerfanos', PRESUPUESTO_HUERFANOS_MS);
      } else {
        logger.info('cron.huerfanos.ok', { ...huerfanos });
        resultado.huerfanos = huerfanos;
        if (huerfanos.fallos > 0) await fallosEnBarrido('huerfanos', huerfanos.fallos);
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const codigo = codigoDeError(e);
      void logger.excepcion('cron.huerfanos.falló', e, { codigo });
      await alertarOperador('cron.huerfanos', { error, codigo });
      resultado.huerfanos = { error };
      marcarFallo('huerfanos', codigo);
    }

    // ── TICKETS DE SOPORTE CON EL PLAZO VENCIDO ─────────────────────────────
    // `escalarSlasVencidos` (soporte-avisos.ts) existía sin llamador. Avisa al equipo de Likida UNA vez por ticket (su dedup vive en
    // `bitacora_auditoria`); si no salió por ningún canal queda en el log y lo retoma la hora siguiente.
    enVuelo = 'sla_soporte';
    try {
      const { escalarSlasVencidos } = await import('@/lib/likida/soporte-avisos');
      const sla = await conTimeoutIndividual(escalarSlasVencidos(), PRESUPUESTO_SLA_SOPORTE_MS);
      if (sla === CORTE_INDIVIDUAL) {
        resultado.slaSoporte = await timeoutIndividual('sla_soporte', PRESUPUESTO_SLA_SOPORTE_MS);
      } else {
        logger.info('cron.sla_soporte.ok', { ...sla });
        resultado.slaSoporte = sla;
      }
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      const codigo = codigoDeError(e);
      void logger.excepcion('cron.sla_soporte.error', e, { codigo });
      await alertarOperador('cron.sla_soporte', { error, codigo });
      resultado.slaSoporte = { error };
      marcarFallo('sla_soporte', codigo);
    }

    // ── EL SALDO DE LA IA ───────────────────────────────────────────────────
    // Una consulta por hora, sin costo, que avisa ANTES de que se agote. Es un aviso, no un motor: si falla se anota y la corrida
    // sigue en verde (la llave muerta o sin saldo ya tiene su propia alerta en `lib/llm/credencial.ts`).
    enVuelo = 'saldo_ia';
    try {
      const { revisarSaldoIa } = await import('@/lib/llm/saldo');
      const saldo = await conTimeoutIndividual(revisarSaldoIa(), PRESUPUESTO_SALDO_IA_MS);
      resultado.saldoIa = saldo === CORTE_INDIVIDUAL ? { estado: 'inalcanzable' } : { estado: saldo.estado };
      logger.info('cron.saldo_ia.ok', resultado.saldoIa as Record<string, unknown>);
    } catch (e) {
      logger.warn('cron.saldo_ia.fallo', { err: e instanceof Error ? e.message : String(e) });
      resultado.saldoIa = { estado: 'sin_dato' };
    }

    enVuelo = null;
  };

  try {
    // La carrera: la vuelta contra el reloj duro. Si el reloj gana, lo que
    // alcanzó a escribirse en `resultado` es el parte; el motor en vuelo sigue
    // corriendo hasta que Vercel apague la invocación, pero ya sin quitarle a
    // la ruta el latido ni la respuesta.
    const corteDuro = await conRelojDuro(correrMotores().then(() => false), venceDuro, () => true);
    if (corteDuro) {
      logger.error('cron.escalar.corte_duro', { enVuelo, transcurridoMs: Date.now() - inicioCorrida });
      resultado.corteDuro = {
        motorEnVuelo: enVuelo,
        detalle: 'El reloj duro de la corrida venció con este motor en vuelo; lo que alcanzó a mandar y sellar queda, el resto le toca a la corrida siguiente.',
      };
    }

    // Los fallos van en la RESPUESTA, no solo en el log. "Esa flota no tiene
    // teléfono de jefe registrado" es un problema de configuración que se
    // arregla en un minuto — si solo vive en el log, nadie lo ve hasta que
    // alguien pregunta por qué no le avisaron.
    // ── EL CORTE QUE SE REPITE (RES-6) ──────────────────────────────────────
    // Que una corrida deje flotas sin turno es normal en una hora cargada; que
    // TRES SEGUIDAS lo hagan significa que el trabajo ya no cabe en la cadencia
    // y hay que mover la palanca (más lotes, otra cadencia, QStash). La racha se
    // lleva en el latido, que es el único estado que este cron ya persiste.
    const relojesCorte = resultado.relojes as { incidencias?: { cortadasPorReloj?: number }; vencimientos?: { cortadosPorReloj?: number } } | undefined;
    const calcomCorte = Number((resultado.calcom as { cortadasPorReloj?: number } | undefined)?.cortadasPorReloj ?? 0);
    // AUDITORÍA 28 (hallazgo #4 del Orquestador): hasta hoy esta suma no veía
    // un corte repetido en `reglas`, `huerfanos` ni `orquestador` — los tres
    // barridos de abajo SÍ cortan por reloj (BE-7 y la corrección de hoy en
    // `avisarHuerfanosPendientes`), pero esta cuenta nunca los leía, así que
    // una racha de tres cortes seguidos en cualquiera de ellos nunca disparaba
    // la alerta de `corte_por_reloj_repetido`.
    const reglasCorte = Number((resultado.reglas as { cortadasPorReloj?: number } | undefined)?.cortadasPorReloj ?? 0);
    const huerfanosCorte = Number((resultado.huerfanos as { cortadasPorReloj?: number } | undefined)?.cortadasPorReloj ?? 0);
    const orquestadorBarrido = (resultado.orquestador as { barrido?: unknown } | undefined)?.barrido;
    const orquestadorCorte = (typeof orquestadorBarrido === 'object' && orquestadorBarrido !== null
      && (orquestadorBarrido as { cortadoPorReloj?: boolean }).cortadoPorReloj) ? 1 : 0;
    const cortados = Number((resultado.comprobacion as { cortadosPorReloj?: number } | undefined)?.cortadosPorReloj ?? 0)
      + Number((resultado.aceptacion as { cortadosPorReloj?: number } | undefined)?.cortadosPorReloj ?? 0)
      // BE-7: los barridos también cortan, y sus cortes cuentan en la racha.
      + Number(relojesCorte?.incidencias?.cortadasPorReloj ?? 0)
      + Number(relojesCorte?.vencimientos?.cortadosPorReloj ?? 0)
      + calcomCorte
      + reglasCorte
      + huerfanosCorte
      + orquestadorCorte;
    let cortesSeguidos = 0;
    if (cortados > 0 || corteDuro) {
      try {
        const previo = await leerLatido('escalar');
        cortesSeguidos = Number((previo?.detalle as { cortesSeguidos?: number } | undefined)?.cortesSeguidos ?? 0) + 1;
      } catch {
        cortesSeguidos = 1;   // sin historia legible, esta corrida es la primera
      }
      if (cortesSeguidos >= 3) {
        logger.error('cron.escalar.corte_repetido', { cortesSeguidos, cortados });
        await alertarOperador('cron.escalar', {
          error: `Tres corridas seguidas dejaron trabajo sin hacer por falta de reloj (${cortados} en esta). El trabajo ya no cabe en la cadencia actual.`,
          codigo: 'corte_por_reloj_repetido',
        });
      }
    }
    resultado.cortadosPorReloj = cortados;

    // El latido (RES-7): esta corrida existió y así le fue. Un cron que deja de
    // correr —401, secreto ausente, cron borrado del panel— se ve en /api/health
    // como `vencido` a los 20 minutos de su cadencia. Un corte duro es
    // `parcial` con el motor en vuelo nombrado: trabajo que quedó sin hacer.
    // La respuesta se ARMA antes de dar la corrida por cerrada: si no se puede
    // serializar, el latido que queda es «sin cerrar», no un `ok` sobre un 500.
    //
    // OP-C1 (mismo criterio que descarga-sat, health.ts): Cal.com sin API
    // key/webhook secret es un hueco de configuración DECLARADO, no una
    // regresión — `esHuecoDeConfiguracion()` lee `detalle.configAusente`
    // para que /api/health lo publique como `config_ausente`, no `degraded`.
    // Sólo se marca cuando ES la única causa: si además hubo un fallo real
    // en otro motor, `huboFallo` ya manda a `fallo` y no se enmascara nada.
    const calcomSinConfigurar = (resultado.calcom as { configured?: boolean } | undefined)?.configured === false;
    // AUDITORÍA 30-nov (C23): la causa real del rojo desde el 17-nov. Una flota
    // con vencimientos por avisar y sin teléfono de encargado/admin sumaba a
    // `fallos` y dejaba esta corrida en 500 cada hora. Es el mismo tipo de hueco
    // que Cal.com sin llaves: lo destraba quien captura el teléfono, no el código.
    const sinDestinatario = Number(
      (resultado.relojes as { vencimientos?: { sinDestinatario?: number } } | undefined)?.vencimientos?.sinDestinatario ?? 0,
    );
    const motivosHueco = [
      ...(calcomSinConfigurar ? ['Cal.com no configurado: faltan API key o webhook secret'] : []),
      ...(sinDestinatario > 0
        ? [motivoSinDestinatario(sinDestinatario)]
        : []),
    ];
    const configAusente = !huboFallo && motivosHueco.length > 0;
    const respuesta = NextResponse.json(resultado, { status: huboFallo ? 500 : 200 });
    latido = {
      estado: huboFallo ? 'fallo' : (cortados > 0 || corteDuro || configAusente) ? 'parcial' : 'ok',
      detalle: corteDuro
        ? { cortesSeguidos, cortados, corteDuro: enVuelo }
        : configAusente
          ? {
            cortesSeguidos, cortados, configAusente: true, motivo: motivosHueco.join('; '),
            // Ni API key ni secreto = nadie contrató Cal.com (a propósito): visible, sin correo (ver `esIntegracionNoContratada`). Con solo uno puesto, sigue avisando.
            // Una flota sin destinatario SÍ es pendiente: con ella el hueco nunca es «no contratado».
            noContratada: sinDestinatario === 0 && !process.env.CALCOM_API_KEY && !process.env.CALCOM_WEBHOOK_SECRET,
          }
          : { cortesSeguidos, cortados },
    };
    if (huboFallo) {
      // C23: el latido en `fallo` siempre nombra el motor y el código, y su
      // `motivo` viaja tal cual al correo de `cron.estado_no_ok` (health).
      // `configAusente:false` explícito: el motivo es prosa y no debe leerse
      // como hueco de configuración.
      latido.detalle = {
        ...latido.detalle,
        configAusente: false,
        codigo: motoresConFallo[0]?.codigo ?? 'fallo_sin_motor',
        motoresConFallo,
        motivo: motivoDeFallo(motoresConFallo),
      };
    }
    return respuesta;
  } finally {
    // BE-7: en `finally`, y ésa es la corrección. Era la última sentencia del
    // cuerpo: cualquier salida que no fuera «todo terminó» —un motor que
    // lanza fuera de su try, el hachazo del `maxDuration`— la dejaba sin
    // escribir, y el tablero decía «no late» sin la causa.
    await registrarLatido('escalar', latido.estado, latido.detalle);
  }
}
