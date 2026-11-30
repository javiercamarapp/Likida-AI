import { NextResponse } from 'next/server';
import { rateLimit, clientIp } from '@/lib/ratelimit';
import { leerTextoAcotado } from '@/lib/http/cuerpo_acotado';
import { logger } from '@/lib/logger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// ═══════════════════════════════════════════════════════════════════════════
// EL DESTINO de `reportarAlServidor` (logger.ts) — el único puente entre un
// fallo SOLO-DE-CLIENTE (el layout raíz truena después de hidratar) y
// CUALQUIER rastro fuera del navegador del contralor (auditoría 25, ALTO
// REINCIDENTE — ver la cabecera de `reportarAlServidor` en logger.ts).
//
// SIN AUTH A PROPÓSITO, mismo criterio que /api/health: un error boundary de
// cliente corre ANTES o DESPUÉS de que la sesión se pueda leer (el layout
// raíz que truena puede ser el que iba a resolverla), así que este endpoint
// no puede depender de sesión. No devuelve nada de negocio — solo confirma
// que se registró — y todo lo que entra pasa por el MISMO redactor de PII
// que el resto del logger antes de tocar un log o Sentry.
//
// `msg` y `meta` son texto de un cliente que ya falló: nunca se confía en su
// forma. `msg` se sanea a una cadena corta sin saltos de línea (evita que un
// nombre de evento arbitrario contamine el nombre del evento de log/Sentry);
// `meta` se acepta solo si es un objeto plano, o se descarta.
// ═══════════════════════════════════════════════════════════════════════════

const MAX_BODY = 4 * 1024;
const NIVELES = new Set(['warn', 'error']);

function sanear(valor: unknown, maxLargo: number): string {
  if (typeof valor !== 'string') return '';
  return valor.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLargo);
}

// A37-S08-05: el nombre de evento lo controla quien llama. Solo se aceptan
// identificadores con punto (`app.global_error`), cortos; cualquier otra forma
// cae a un nombre fijo para no inflar la cardinalidad de logs/Sentry.
const SEGMENTO_EVENTO = /^[a-z][a-z0-9_]{0,39}$/i;
function eventoValido(nombre: string): boolean {
  const partes = nombre.split('.');
  return partes.length <= 4 && partes.every((p) => SEGMENTO_EVENTO.test(p));
}
const MAX_CLAVES_META = 16;
const MAX_LARGO_VALOR = 200;

// AUDITORÍA 30-nov (C28, H16-07): llaves que `discriminadores` (sentry.ts) suma
// al fingerprint. Viniendo del navegador, cada valor nuevo abría un issue y una
// notificación: un cliente anónimo podía inundar Sentry. Se guardan con prefijo
// `cliente_` (quedan en el log; Sentry las descarta por no estar en su lista
// blanca) y el issue se agrupa solo por evento y nivel.
const LLAVES_QUE_AGRUPAN = new Set(['tenant', 'tenantId', 'codigo', 'code', 'status']);

/** Meta acotada: máx. 16 claves, solo escalares (sin anidar), cadenas ≤200. */
function acotarMeta(meta: Record<string, unknown>): Record<string, string | number | boolean> {
  const salida: Record<string, string | number | boolean> = {};
  for (const [clave, valor] of Object.entries(meta)) {
    if (Object.keys(salida).length >= MAX_CLAVES_META) break;
    if (clave.length > 40) continue;
    const destino = LLAVES_QUE_AGRUPAN.has(clave) ? `cliente_${clave}` : clave;
    if (typeof valor === 'string') salida[destino] = valor.slice(0, MAX_LARGO_VALOR);
    else if (typeof valor === 'number' && Number.isFinite(valor)) salida[destino] = valor;
    else if (typeof valor === 'boolean') salida[destino] = valor;
  }
  return salida;
}

export async function POST(req: Request) {
  // Best-effort para el que llama (el cliente ya está en medio de un fallo),
  // pero SÍ acotado: sin techo, un cliente en bucle de render-error podría
  // martillar este endpoint sin límite.
  if (!(await rateLimit(`client-error:${clientIp(req)}`, 20, 60_000))) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const lectura = await leerTextoAcotado(req, MAX_BODY);
  if (!lectura.ok) {
    return NextResponse.json({ ok: false }, { status: lectura.motivo === 'demasiado_grande' ? 413 : 400 });
  }
  // CT-SEG-20: tope GLOBAL, DESPUES de leer el cuerpo acotado (4 KB): el limite por IP va antes de tocar el cuerpo y un cuerpo
  // excesivo se cancela contabilizando solo ese limite; el tope global protege lo que de verdad cuesta (logs y Sentry).
  // CT-SEG-20 (detalle): El de IP no frena a quien rota direcciones (o una /64 entera de IPv6);
  // sin esto, logs y Sentry se inflan sin limite. 300/min en total es holgura de sobra para el
  // trafico legitimo de un boundary de cliente. `fallaCerrado:false`: si Upstash parpadea, vale el
  // conteo local; este endpoint es best-effort y no debe romper la pantalla de error de nadie.
  if (!(await rateLimit('client-error:global', 300, 60_000, { fallaCerrado: false }))) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }

  let cuerpo: unknown;
  try {
    const crudo = lectura.texto;
    cuerpo = crudo ? JSON.parse(crudo) : {};
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }

  const { level, msg, meta } = (cuerpo && typeof cuerpo === 'object' ? cuerpo : {}) as {
    level?: unknown; msg?: unknown; meta?: unknown;
  };
  const nivel = NIVELES.has(level as string) ? (level as 'warn' | 'error') : 'error';
  const nombre = sanear(msg, 80);
  const evento = `client.${nombre ? (eventoValido(nombre) ? nombre : 'evento_no_reconocido') : 'sin_evento'}`;
  const detalle = meta && typeof meta === 'object' && !Array.isArray(meta)
    ? acotarMeta(meta as Record<string, unknown>)
    : {};

  // `logger[nivel]` ya redacta y ya replica a Sentry si SENTRY_DSN está
  // puesto — el mismo camino que un fallo de servidor. `origen: 'cliente'`
  // distingue esta línea de una equivalente que sí vino del servidor.
  // A37-S08-05: sin IP del visitante en log/Sentry (dato personal innecesario;
  // el tope por IP vive en rateLimit, no en el log).
  logger[nivel](evento, { ...detalle, origen: 'cliente' });

  return NextResponse.json({ ok: true });
}
