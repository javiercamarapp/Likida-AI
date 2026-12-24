import { veredictoSalidasDeFlota } from '@/lib/saas/salidas_flota';
import { logger } from '@/lib/logger';
import { armarHtml, armarHtmlSobrio, armarHtmlCorporativo, aTextoPlano, aTextoPlanoSobrio, aTextoPlanoCorporativo, type Correo } from './plantilla';
import { LOGO_PNG_BASE64, LOGO_CID, LOGO_NOMBRE, LOGO_CLIENTE_CID } from './logo';

// ═══════════════════════════════════════════════════════════════════════════
// ENVÍO DE CORREO — Resend, por HTTP directo.
//
// Sin SDK a propósito. El de Resend son tres llamadas `fetch` envueltas; meter
// una dependencia al bundle (con su superficie de CVEs y su versión que
// mantener) para ahorrarse veinte líneas no vale, y el mismo criterio ya se
// aplicó en este repo con el corpus de normas.
//
// LO QUE ESTE MÓDULO NO HACE, Y ES DELIBERADO:
//
//   · No reintenta. Un correo de alerta que se manda dos veces por un reintento
//     ciego es peor que uno que no llegó: enseña a ignorar las alertas. El
//     reintento, cuando haga falta, va en la cola de quien llama, con su llave
//     de idempotencia.
//   · No tira excepción. Devuelve un resultado. Un aviso que no se pudo mandar
//     NO debe tumbar la corrida del agente que lo generó — el trabajo de fondo
//     ya se hizo y perderlo por un 429 sería el peor intercambio posible.
//   · No manda nada si no está configurado, y lo DICE. Es el mismo patrón que
//     WhatsApp en `conexiones.ts`: la ausencia de configuración es un estado
//     declarado, no un fallo silencioso.
// ═══════════════════════════════════════════════════════════════════════════

const API = 'https://api.resend.com/emails';

/**
 * Tope de la llamada a Resend (auditoría prod 22-ago-2026, RES-5).
 *
 * Este `fetch` no tenía señal, así que heredaba el default de undici —300 s—
 * y SE ESPERA en caminos que tienen 120: el `after()` del webhook y los crons
 * lo llaman a través de `alertarOperador`/`interruptores.ts`. O sea: el canal
 * que existe para AVISAR de una avería podía ser el que se llevara la
 * invocación entera, y con ella el trabajo que sí se había hecho.
 *
 * Cinco segundos: la API de Resend contesta en decenas de ms; 5 s ya es "está
 * caído", no "está lento". Un correo que no sale cuesta un aviso; una
 * invocación colgada cuesta la liquidación.
 */
export const TIMEOUT_CORREO_MS = Number(process.env.LIKIDA_TIMEOUT_CORREO_MS) || 5_000;

export type ResultadoEnvio =
  | { ok: true; id: string }
  /** No hay llave: no es un error, es que no está encendido. */
  | { ok: false; motivo: 'sin_configurar' }
  /** `status`: el código HTTP de Resend cuando fue ÉL quien rechazó (429 y 5xx son transitorios; el resto, de configuración o de datos). */
  | {
    ok: false; motivo: 'rechazado'; detalle: string; status?: number;
    /** El 429 es por la CUOTA del plan (diaria o mensual), no por mandar muy rápido: reintentar en minutos no sirve. Ver `reinicioDeCuota`. */
    cuota?: true;
  }
  /** `previoAConexion`: el fallo ocurrió ANTES de hablar con Resend (DNS, conexión rechazada): el correo NO salió. Sin la bandera (timeout, corte a media respuesta) es AMBIGUO. */
  | { ok: false; motivo: 'red'; detalle: string; previoAConexion?: true };

/** Cuándo vuelve a haber cuota diaria: Resend la reinicia a medianoche UTC (18:00 en el centro de México). Con 5 min de margen. */
export function reinicioDeCuota(ahora: Date): Date {
  return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), ahora.getUTCDate() + 1, 0, 5));
}

/** ¿Está el canal encendido? Lo usa la pantalla de Conexiones para decir la
 *  verdad en vez de pintar un semáforo. */
export function correoConfigurado(): boolean {
  return Boolean(process.env.RESEND_API_KEY && remitente());
}

/**
 * De qué dirección sale.
 *
 * El dominio viene de `RESEND_EMAIL_DOMAIN`, que la integración de Vercel puso
 * sola. Se usa un SUBDOMINIO (mail.likida.ai) y no el raíz a propósito: aísla
 * la reputación de envío, de modo que un correo marcado como spam no arrastre
 * la entregabilidad del dominio principal.
 */
/**
 * 28-nov-2026: dirección COMPLETA del remitente (p. ej. `ventas@likida.ai` para el lote de desgloses a RH). Solo se acepta si su
 * dominio es el de `RESEND_EMAIL_DOMAIN` o el dominio padre de ese subdominio (mail.likida.ai ⇒ likida.ai): nunca un dominio ajeno.
 * Si Resend no tiene ese dominio verificado responde 403 y el llamador lo trata como «correo no configurado» (no gasta intento).
 */
export function remitenteCompletoValido(correo: string | undefined, dominioGlobal = process.env.RESEND_EMAIL_DOMAIN): string | null {
  const c = (correo ?? '').trim().toLowerCase();
  const m = /^([a-z0-9._+-]+)@([a-z0-9.-]+\.[a-z]{2,})$/.exec(c);
  const g = (dominioGlobal ?? '').trim().toLowerCase();
  if (!m || !g) return null;
  const dominio = m[2];
  return g === dominio || g.endsWith(`.${dominio}`) ? c : null;
}

function remitente(local?: string, nombre = 'Likida', dominioEnvio?: 'liquidaciones', completo?: string): string | null {
  const exacto = remitenteCompletoValido(completo);
  if (exacto) return `${nombre} <${exacto}>`;
  // Dominio DEDICADO del flujo de desgloses (opcional): reputación propia, separada de las campañas en frío. Solo lo
  // activa quien pide `dominioEnvio: 'liquidaciones'` Y define la variable; en cualquier otro caso, el global de siempre.
  const dedicado = dominioEnvio === 'liquidaciones' ? process.env.RESEND_EMAIL_DOMAIN_LIQUIDACIONES?.trim() : undefined;
  const dominio = dedicado || process.env.RESEND_EMAIL_DOMAIN;
  if (!dominio) return null;
  // Con dominio dedicado la parte local por omisión es `desgloses`; sin él, `avisos` como siempre.
  return `${nombre} <${local ?? (dedicado ? 'desgloses' : 'avisos')}@${dominio}>`;
}

/**
 * Sanea el nombre visible del remitente (T-A1-12): sin `<>`, comillas, saltos
 * de línea ni control, colapsa espacios y recorta a 60. Devuelve `null` si queda
 * vacío (se usa el nombre por defecto). Evita inyección de cabeceras y HTML.
 */
export function sanearNombreRemitente(nombre: string | undefined): string | null {
  if (!nombre) return null;
  const limpio = nombre.replace(/[\u0000-\u001f\u007f<>"\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim();
  return limpio.length > 0 ? limpio : null;
}

export interface OpcionesEnvio {
  /**
   * F20: la flota POR CUENTA DE LA CUAL sale este correo automático. Si su plan está pausado o cancelado, o no se
   * puede leer, el correo NO sale (`rechazado`, detalle `plan_en_pausa`). Los correos de acceso, de seguridad y de
   * Likida hacia sí misma no lo llevan.
   */
  tenantId?: string;
  /**
   * La parte local del remitente. El default es `avisos`, que es lo que dice
   * un correo del sistema; los correos de ACCESO salen de `acceso@` porque no
   * son un aviso — son la llave de la cuenta, y quien archiva "avisos" en una
   * carpeta no puede perder ahí su enlace de entrada. Mismo dominio, misma
   * reputación (SPF/DKIM/DMARC se firman por dominio, no por buzón): esto es
   * legibilidad para quien recibe, no un canal nuevo que verificar.
   */
  remitenteLocal?: string;
  /** Dirección completa del remitente; ver `remitenteCompletoValido` (solo el dominio de envío de Likida o su dominio padre). */
  remitenteCorreo?: string;
  /** Copias ocultas explícitas (además de `copiasOcultas`). Las que no parecen correo o repiten un destinatario se descartan. */
  bcc?: string[];
  /**
   * Dominio de envío DEDICADO para el flujo transaccional de desgloses de liquidación. Con `'liquidaciones'` y la
   * variable `RESEND_EMAIL_DOMAIN_LIQUIDACIONES` definida, el remitente sale de ese dominio (parte local por omisión
   * `desgloses`); sin la variable se usa `RESEND_EMAIL_DOMAIN` exactamente como antes. Ningún otro flujo lo pasa.
   */
  dominioEnvio?: 'liquidaciones';
  /**
   * AUDITORÍA FABLE CICLO 5 (c5-3): la llave de idempotencia que Resend
   * deduplica de su lado. Un timeout de red es AMBIGUO — el POST pudo haber
   * sido aceptado con la respuesta perdida — y sin esta llave un reintento
   * mandaba el MISMO correo frío dos veces al mismo contacto. Quien envía
   * piezas de campaña la pasa (la llave es el id de la pieza); los avisos
   * del operador no la necesitan.
   */
  idempotencyKey?: string;
  /**
   * La URL de `baja.ts`, cuando el correo es de campaña. Viaja como
   * CABECERA DEL MENSAJE (no del POST a Resend) — `List-Unsubscribe` +
   * `List-Unsubscribe-Post: List-Unsubscribe=One-Click` es lo que Gmail y
   * Yahoo exigen desde 2024 de un remitente masivo para no puntuar como
   * spam, y es lo que enciende el botón nativo "Cancelar suscripción" que
   * NUNCA abre el correo (RFC 8058) — la liga visible en el pie
   * (`plantilla.ts`) es para quien no tiene ese botón.
   */
  listaBajaUrl?: string;
  /**
   * Adjuntos del correo (buzón de facturas, entrega al contador): el CSV del lote y el ZIP con XML y PDF.
   * `content` va en BASE64. Resend acepta hasta 40 MB por correo DESPUÉS de codificar (el base64 pesa ~4/3):
   * este módulo rechaza de entrada lo que pasa de 28 MB crudos, para que el fallo sea nuestro y claro y no
   * un 4xx de Resend a media entrega.
   * Fuente: https://resend.com/docs/api-reference/emails/send-email (campo `attachments`: filename,
   * content, content_type).
   */
  adjuntos?: Array<{ filename: string; content: string; contentType?: string }>;
  /**
   * T-A1-12: nombre visible del remitente (`Nombre <avisos@dominio>`). Se sanea
   * (sin `<>`, saltos ni comillas, ≤ 60). Defecto: `Likida`.
   */
  remitenteNombre?: string;
  /** T-A1-12: dirección de respuesta (`reply_to` de Resend). Si no parece un correo, no se manda. */
  replyTo?: string;
  /**
   * T-A1-12: correo SOBRIO (transaccional operativo): sin logo, sin marca, sin
   * pie de campaña y SIN `List-Unsubscribe` aunque venga `listaBajaUrl`.
   */
  sobrio?: boolean;
  /**
   * Plantilla CORPORATIVA (desglose de pago de la flota): cabecera con el logo de Likida a la izquierda y el de la flota a la
   * derecha, tarjeta de datos y archivo destacado. Sigue siendo un correo OPERATIVO: sin `List-Unsubscribe` ni pie de campaña.
   * Ambos logos viajan como adjuntos en línea (`cid:`). Sin `logoCliente`, la cabecera lleva solo el de Likida. Manda sobre `sobrio`.
   */
  corporativo?: { logoCliente?: { base64: string; contentType?: string; nombre?: string }; nombreCliente?: string };
  /**
   * A37-S24-08 (LFPDPPP, minimización): con varios destinatarios, solo el
   * primero va en `to` y el resto en `bcc`, para que en una campaña en frío
   * ningún contacto vea las direcciones de los demás. Defecto: todos en `to`
   * (avisos internos al equipo, donde verse entre sí es lo esperado).
   */
  copiasOcultas?: boolean;
}

/** Tope crudo de los adjuntos de un correo: 28 MB ⇒ ~37.3 MB en base64, debajo de los 40 MB de Resend. */
export const MAX_BYTES_ADJUNTOS_CORREO = 28 * 1024 * 1024;

/** Un destinatario que no parece correo no se manda: la API lo rechazaría
 *  igual, pero así no se gasta la llamada ni se ensucia el log con su error. */
function destinatarioValido(d: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.trim());
}

export async function enviarCorreo(
  para: string | string[],
  correo: Correo,
  op: OpcionesEnvio = {},
): Promise<ResultadoEnvio> {
  if (op.tenantId) {
    const v = await veredictoSalidasDeFlota(op.tenantId);
    if (!v.salen) {
      logger.warn('correo.frenado_por_plan', { estado: v.estado, asunto: correo.asunto });
      return { ok: false, motivo: 'rechazado', detalle: `plan_${v.estado === 'pausada' ? 'en_pausa' : v.estado}`, status: 503 };
    }
  }
  const llave = process.env.RESEND_API_KEY;
  const from = remitente(op.remitenteLocal, sanearNombreRemitente(op.remitenteNombre) ?? undefined, op.dominioEnvio, op.remitenteCorreo);
  if (!llave || !from) {
    // A nivel `info`, no `error`: en un entorno sin correo configurado —el de
    // desarrollo, el de pruebas— esto es lo esperado, y sacarlo como error
    // entrenaría a ignorar los errores de verdad.
    logger.info('correo.sin_configurar', { asunto: correo.asunto });
    return { ok: false, motivo: 'sin_configurar' };
  }

  // base64 → bytes crudos ≈ longitud × 3/4.
  const crudos = (op.adjuntos ?? []).reduce((n, a) => n + Math.floor((a.content.length * 3) / 4), 0);
  if (crudos > MAX_BYTES_ADJUNTOS_CORREO) {
    return { ok: false, motivo: 'rechazado', detalle: 'Los adjuntos pasan del tope de 28 MB.' };
  }

  const destinos = (Array.isArray(para) ? para : [para])
    .map((d) => d.trim())
    .filter(destinatarioValido);
  if (destinos.length === 0) {
    return { ok: false, motivo: 'rechazado', detalle: 'Sin destinatarios válidos.' };
  }

  const replyTo = op.replyTo && destinatarioValido(op.replyTo) && !/[<>\r\n]/.test(op.replyTo) ? op.replyTo.trim() : null;
  const corporativo = op.corporativo;
  const sobrio = op.sobrio === true && !corporativo;
  const marcaCorp = corporativo ? { logoCliente: !!corporativo.logoCliente, ...(corporativo.nombreCliente ? { nombreCliente: corporativo.nombreCliente } : {}) } : null;
  const adjuntosCorreo = (op.adjuntos ?? []).map((a) => ({
    filename: a.filename,
    content: a.content,
    ...(a.contentType ? { content_type: a.contentType } : {}),
  }));

  try {
    const r = await fetch(API, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${llave}`,
        'Content-Type': 'application/json',
        // La llave viaja solo si el llamador la dio (c5-3): Resend rechaza
        // el duplicado de una llave ya usada, volviendo seguro el reintento
        // tras un timeout ambiguo.
        ...(op.idempotencyKey ? { 'Idempotency-Key': op.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from,
        to: op.copiasOcultas ? destinos.slice(0, 1) : destinos,
        ...(() => {
          const ocultas = [
            ...(op.copiasOcultas && destinos.length > 1 ? destinos.slice(1) : []),
            ...(op.bcc ?? []).map((d) => d.trim()).filter((d) => destinatarioValido(d) && !destinos.some((x) => x.toLowerCase() === d.toLowerCase())),
          ];
          return ocultas.length > 0 ? { bcc: [...new Set(ocultas)] } : {};
        })(),
        subject: correo.asunto,
        html: marcaCorp ? armarHtmlCorporativo(correo, marcaCorp) : sobrio ? armarHtmlSobrio(correo) : armarHtml(correo),
        // La parte de texto no es opcional: un correo sin ella puntúa peor en
        // los filtros de spam y hay clientes que solo leen esa.
        text: marcaCorp ? aTextoPlanoCorporativo(correo, marcaCorp) : sobrio ? aTextoPlanoSobrio(correo) : aTextoPlano(correo),
        ...(replyTo ? { reply_to: replyTo } : {}),
        // EL LOGO VIAJA CON EL CORREO. `content_disposition: 'inline'` + el
        // `content_id` que el HTML referencia como `cid:` — así el logo no
        // depende de que el cliente autorice imágenes externas, que es lo que
        // lo rompió la primera vez. No aparece como adjunto descargable.
        // Con `sobrio` el logo NO viaja (T-A1-12): solo los adjuntos del llamador. Con `corporativo` viajan el de Likida y el de la flota.
        attachments: sobrio ? adjuntosCorreo : [{
          filename: LOGO_NOMBRE,
          content: LOGO_PNG_BASE64,
          content_id: LOGO_CID,
          content_disposition: 'inline',
        }, ...(corporativo?.logoCliente ? [{
          filename: corporativo.logoCliente.nombre ?? 'cliente.png',
          content: corporativo.logoCliente.base64,
          content_type: corporativo.logoCliente.contentType ?? 'image/png',
          content_id: LOGO_CLIENTE_CID,
          content_disposition: 'inline',
        }] : []), ...adjuntosCorreo],
        // CABECERAS DEL MENSAJE — distintas de las del POST arriba (esas son
        // HTTP hacia Resend; estas viajan DENTRO del correo hacia el cliente
        // del destinatario). Solo van si el llamador trae la liga de baja.
        ...(op.listaBajaUrl && !sobrio && !corporativo ? {
          headers: {
            'List-Unsubscribe': `<${op.listaBajaUrl}>`,
            'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
          },
        } : {}),
      }),
      signal: AbortSignal.timeout(TIMEOUT_CORREO_MS),
    });

    if (!r.ok) {
      // El cuerpo del error de Resend trae el motivo real (dominio no
      // verificado, cuota, destinatario en la lista de rebotes) y puede traer
      // el correo del destinatario: este log no es el lugar para un dato
      // personal. A37-S24-07: ni recortado a 200 caracteres (la dirección cabe
      // ahí); solo se registra el nombre del error (`name`) de Resend.
      const codigo = await r.json().then((j: unknown) => {
        const n = (j as { name?: unknown } | null)?.name;
        return typeof n === 'string' ? n.replace(/[^\w.-]/g, '').slice(0, 60) : null;
      }).catch(() => null);
      logger.error('correo.rechazado', { status: r.status, codigo, asunto: correo.asunto });
      const cuota = r.status === 429 && (codigo === 'daily_quota_exceeded' || codigo === 'monthly_quota_exceeded');
      return { ok: false, motivo: 'rechazado', detalle: `HTTP ${r.status}`, status: r.status, ...(cuota ? { cuota: true as const } : {}) };
    }

    const json = (await r.json().catch(() => null)) as { id?: string } | null;
    return { ok: true, id: json?.id ?? '' };
  } catch (e) {
    // Red caída, DNS o TOPE AGOTADO: el aviso se pierde, pero la corrida del
    // agente que lo generó NO se cae con él. El timeout entra por aquí a
    // propósito (un `TimeoutError` de `AbortSignal.timeout`): para el llamador
    // es el mismo hecho que un DNS muerto —el correo no salió— y merece el
    // mismo trato, con el motivo en el log para distinguirlos.
    const detalle = e instanceof Error ? e.message : String(e);
    logger.error('correo.red', { detalle, asunto: correo.asunto, topeMs: TIMEOUT_CORREO_MS });
    // A37-S41-07: solo lo que prueba que la petición nunca llegó a Resend se declara «previo a la conexión».
    const codigo = (e as { cause?: { code?: unknown } } | null)?.cause?.code;
    const previo = codigo === 'ENOTFOUND' || codigo === 'EAI_AGAIN' || codigo === 'ECONNREFUSED';
    return { ok: false, motivo: 'red', detalle, ...(previo ? { previoAConexion: true as const } : {}) };
  }
}
