import { ipDeCabeceras } from '@/lib/http/ip_cliente';
import { verificarTurnstile } from '@/lib/seguridad/turnstile';
import { appUrl } from '@/lib/env';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { limiteAgotado, rateLimit } from '@/lib/ratelimit';
import { logger } from '@/lib/logger';
import { guardarCorreoParaReenvio } from '@/lib/auth/reenvio_enlace';
import { esNavegadorConocido, recordarNavegador } from '@/lib/auth/navegador_conocido';
import { registrarLoginFallido } from '@/lib/seguridad/registro_acceso';
import { destinoDeLogin } from '@/lib/auth/destino_login';
import { respuestaOtp, conPisoDeTiempo } from './respuesta_otp';
import { VistaLogin } from './vista-login';
import { getT } from '@/lib/i18n/servidor';
// El sistema del prototipo entra por los layouts del panel; /login no tiene layout propio, así que lo carga aquí. Las páginas públicas no.
import '../ui-proto/proto.css';
import './login.css';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Entrar — Likida' };

/**
 * Sobre esto se arman el `emailRedirectTo` del magic link y el `redirectTo` de
 * Google: es el dominio donde tiene que aterrizar `/auth/callback`.
 *
 * EL SUELO DEJÓ DE SER `likida.ai` el 17-ago-2026. Ese dominio ya no sirve esta
 * app — hoy es la landing de marketing, un proyecto de HTML estático aparte —,
 * así que sin `NEXT_PUBLIC_APP_URL` el correo llegaba, el link abría, y el
 * usuario caía en un sitio que NO TIENE `/auth/callback`: sesión nunca
 * completada, cero errores en ningún log, nadie entra. El suelo tiene que ser
 * el dominio del SOFTWARE (ver CLAUDE.md: la variable debe valer esto mismo).
 */
function siteUrl(): string {
  return appUrl();
}

async function ipDelCliente(): Promise<string> {
  const h = await headers();
  return ipDeCabeceras(h);
}

/**
 * Mismo límite por IP que traía el passcode compartido que este login
 * reemplazó (10 / 5 min; la ruta `/acceso` y `auth/passcode.ts` se borraron
 * el 5-ago-2026, ver auditoría 10 seguridad — llevaban desde que este login
 * los reemplazó sin ningún llamador real): quitar el límite al cambiar de
 * mecanismo habría sido una regresión. Aquí pesa MÁS que allá — cada intento
 * del camino de email manda un correo real por el SMTP de Supabase, que
 * tiene cuota diaria: quemarla deja el panel sin la única vía de entrada que
 * hoy funciona.
 */
async function dentroDelLimite(llave: string): Promise<boolean> {
  const ip = await ipDelCliente();
  // AUDITORÍA 25, SEGURIDAD (ALTO, línea 181, REINCIDENTE). `rateLimit` falla
  // CERRADO por default ante un blip de Redis (SEG-4, auditoría 24) — la
  // decisión correcta para casi todo, pero /login es la ÚNICA vía de entrada
  // al panel: un blip de Upstash, sin esta válvula, negaba TODOS los
  // intentos —Google y correo, de cualquier IP— hasta que Redis volviera, no
  // solo los de quien de verdad se pasó del límite. `fallaCerrado: false`
  // degrada al Map local (por instancia, más débil pero NO cero) en vez de
  // negar de golpe: el mismo trade-off que ya elegía `RATELIMIT_REDIS_FALLA_
  // CERRADO=false` a nivel de despliegue, aquí anclado al único endpoint
  // donde un falso "no" cierra la entrada entera, no solo un intento.
  const dentro = await rateLimit(`${llave}:${ip}`, 10, 5 * 60_000, { fallaCerrado: false });
  // CT-SEG-11: pasarse del límite por IP es un intento que no entra; queda fila (con la huella de red), sin esperar.
  if (!dentro) void registrarLoginFallido({ motivo: 'limite_ip' });
  return dentro;
}

/**
 * FASE 1 · SEG-LIMITE-CUENTA (checklist 31 v2 #13): el límite de arriba es
 * POR IP — alguien con IPs rotadas puede seguir pidiendo magic links a la
 * MISMA cuenta sin tocar ese techo nunca, quemando la cuota de SMTP y
 * martillando el inbox de un tercero. Supabase Auth YA espacia una petición
 * a la vez al MISMO correo (`[auth.email].max_frequency`) — esto es
 * COMPLEMENTARIO, no un reemplazo: una ventana con techo de intentos que
 * EXPIRA, no un espaciador de una sola petición.
 *
 * La VENTANA ES CORTA a propósito (5 min, el mismo número que el límite por
 * IP): un techo largo volvería esto un candado que cualquiera pone sobre la
 * cuenta de OTRO con solo teclear su correo repetidas veces. El peor caso
 * tiene que ser "espera 5 minutos", nunca "bloqueado hasta que alguien de
 * Likida lo revise" — por eso tampoco hay ban ni fila en una tabla: es el
 * mismo contador de `ratelimit.ts` que ya expira solo.
 */
async function dentroDelLimitePorCuenta(email: string): Promise<boolean> {
  // A37-S21-04: el contador por cuenta ya NO es uno solo y global. Con uno solo,
  // un atacante desde UNA IP llenaba el cupo del correo del dueño de una flota
  // (10 solicitudes) y lo dejaba sin su enlace mágico, sin saber por qué, cada
  // 5 min. Ahora:
  //  · por cuenta Y por IP: lo que una IP gasta con un correo ajeno solo cierra
  //    ESA IP para ese correo (y el límite por IP de arriba ya la frena);
  //  · por cuenta global, con techo más alto que el de una IP (30 > 10): una IP
  //    sola no puede llenarlo; solo lo hace tráfico de varias IPs, que es el
  //    abuso para el que existe (martillar el inbox de un tercero).
  const ip = await ipDelCliente();
  const porIp = await rateLimit(`login:cuenta-ip:${email}:${ip}`, 10, 5 * 60_000, { fallaCerrado: false });
  const global = await rateLimit(`login:cuenta:${email}`, 30, 5 * 60_000, { fallaCerrado: false });
  // CT-SEG-11: insistir sobre una cuenta pasado el techo queda registrado; el actor es una huella de la cuenta, nunca el correo.
  if (!(porIp && global)) void registrarLoginFallido({ motivo: 'limite_cuenta', email });
  if (porIp && !global) {
    // F105: con unas cuantas IPs cualquiera llenaba el cupo común y dejaba a la persona sin su enlace mientras quisiera. Un navegador que YA
    // entró con ese correo (cookie firmada, solo se pone tras un acceso real) tiene un cupo propio que los demás no pueden gastar.
    return (await esNavegadorConocido(email)) && await rateLimit(`login:cuenta-conocida:${email}`, 10, 5 * 60_000, { fallaCerrado: false });
  }
  return porIp && global;
}

/**
 * Intentos de CÓDIGO de 6 dígitos (1 en 10^6): techo propio y más estrecho que el de pedir enlaces, porque aquí lo que se
 * protege es que nadie adivine un código. Por cuenta Y por IP (5 / 5 min) y por cuenta global (15 / 5 min, para que varias
 * IPs tampoco lo recorran). La ventana es corta a propósito: el peor caso es «espera 5 minutos», nunca un bloqueo largo.
 */
async function dentroDelLimiteCodigo(email: string): Promise<boolean> {
  const ip = await ipDelCliente();
  // C33 (auditoría 30-nov, R11-07): CERRADO ante un blip de Redis. Aquí lo protegido es que nadie adivine el código, y el Map
  // local multiplicaría el techo por instancias; negar de más solo cuesta volver a pedir el código. El envío del enlace sigue abierto.
  const porIp = await rateLimit(`login:codigo-cuenta-ip:${email}:${ip}`, 5, 5 * 60_000, { fallaCerrado: true });
  const global = await rateLimit(`login:codigo-cuenta:${email}`, 15, 5 * 60_000, { fallaCerrado: true });
  // F129: la ventana corta sola se rellena todo el día. Los FALLOS de la cuenta además suman a una ventana de 24 h; pasada, solo queda el
  // enlace del correo (que no usa este contador), así que nadie se queda fuera por lo que otra persona teclee.
  const agotado = await limiteAgotado(llaveFallosCodigo(email), TOPE_FALLOS_CODIGO_DIA, DIA_MS);
  if (!(porIp && global) || agotado) void registrarLoginFallido({ motivo: 'limite_codigo', email });
  return porIp && global && !agotado;
}

/**
 * Intentos de CONTRASEÑA (28-dic-2026): los mismos techos estrechos que el código y por la misma razón, con contadores propios. Pasados, queda
 * el enlace del correo, que no los usa: lo que otra persona teclee no deja a nadie fuera.
 */
async function dentroDelLimiteClave(email: string): Promise<boolean> {
  const ip = await ipDelCliente();
  const porIp = await rateLimit(`login:clave-cuenta-ip:${email}:${ip}`, 5, 5 * 60_000, { fallaCerrado: true });
  const global = await rateLimit(`login:clave-cuenta:${email}`, 15, 5 * 60_000, { fallaCerrado: true });
  const agotado = await limiteAgotado(llaveFallosClave(email), TOPE_FALLOS_CODIGO_DIA, DIA_MS);
  if (!(porIp && global) || agotado) void registrarLoginFallido({ motivo: 'limite_clave', email });
  return porIp && global && !agotado;
}

const TOPE_FALLOS_CODIGO_DIA = 20;
const DIA_MS = 24 * 60 * 60_000;
const llaveFallosCodigo = (email: string) => `login:codigo-fallos-dia:${email}`;
const llaveFallosClave = (email: string) => `login:clave-fallos-dia:${email}`;

// El anti-oráculo de la auditoría 10 vivía aquí y enumeraba el caso "la cuenta
// no existe"; AUDITORÍA 18 (M24) invirtió la regla en `respuesta_otp.ts`: solo
// un conjunto cerrado de fallos que NO dependen de la cuenta sale como error.

export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; enviado?: string; reenviado?: string; error?: string; metodo?: string }>;
}) {
  const sp = await searchParams;
  const next = destinoDeLogin(sp?.next) ?? '/dashboard';
  // Idioma de la pantalla (i18n P1): cookie > preferencia > es. Nunca lanza: ante cualquier fallo, español.
  const tr = await getT('login');

  async function entrarConGoogle(formData: FormData) {
    'use server';
    const rawNext = String(formData.get('next') ?? '/dashboard');
    const dest = destinoDeLogin(rawNext) ?? '/dashboard';
    if (!(await dentroDelLimite('login:google'))) {
      redirect(`/login?next=${encodeURIComponent(dest)}&error=1`);
    }
    const sb = await supabaseServer();
    const { data, error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${siteUrl()}/auth/callback?next=${encodeURIComponent(dest)}` },
    });
    if (error || !data.url) {
      void registrarLoginFallido({ motivo: 'oauth_error' });
      redirect(`/login?next=${encodeURIComponent(dest)}&error=1`);
    }
    redirect(data.url);
  }

  async function entrarConEmail(formData: FormData) {
    'use server';
    const rawNext = String(formData.get('next') ?? '/dashboard');
    const dest = destinoDeLogin(rawNext) ?? '/dashboard';
    // AUDITORÍA 31 v2 · SEG-LOGIN-MAYUSCULAS: `.toLowerCase()` además de
    // `.trim()`, igual que `invitar.ts:81` al crear la cuenta — sin esto,
    // ENTRAR y DAR DE ALTA normalizaban el correo de forma distinta. Se lee
    // ANTES de los límites porque el de abajo (SEG-LIMITE-CUENTA) necesita
    // la versión normalizada: MAYUSCULA@x y minuscula@x tienen que gastar
    // EL MISMO contador, no dos separados que duplicarían el techo real.
    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    if (!email) redirect(`/login?next=${encodeURIComponent(dest)}&error=1`);
    // Al exceder cualquiera de los dos límites se responde el error
    // GENÉRICO, no "vas muy rápido": la diferencia le diría a quien prueba
    // correos cuándo dejó de contar. SEG-LIMITE-CUENTA (checklist 31 v2
    // #13): por IP (de siempre) Y por CUENTA (ventana corta, ver
    // `dentroDelLimitePorCuenta`) — rotar de IP no sirve si la cuenta es la
    // misma.
    if (!(await dentroDelLimite('login:email'))) {
      redirect(`/login?next=${encodeURIComponent(dest)}&error=1`);
    }
    // S-03: Turnstile (APAGADO por omision, `lib/seguridad/turnstile.ts`). Va DESPUES del limite por IP —el reto cuesta una
    // llamada a Cloudflare— y ANTES del contador por cuenta: un token invalido no debe gastar el cupo del correo de otro.
    // Mismo error generico que los limites: no le dice a quien prueba cual control lo paro.
    const reto = await verificarTurnstile({ token: String(formData.get('cf-turnstile-response') ?? ''), superficie: 'login' });
    if (!reto.ok || !(await dentroDelLimitePorCuenta(email))) {
      redirect(`/login?next=${encodeURIComponent(dest)}&error=1`);
    }
    // Deja dicho a quién reenviar si este enlace muere (reenvio_enlace.ts).
    // ANTES de saber si el correo tiene cuenta, a propósito: guardarlo solo
    // para los que existen reabriría el oráculo de enumeración por cookie.
    await guardarCorreoParaReenvio(email);
    const sb = await supabaseServer();
    // AUDITORÍA 18 (M24): la respuesta tiene que ser idéntica en TEXTO y en
    // TIEMPO para un correo con cuenta y uno sin ella. Mandar el correo tarda
    // más que rechazar una cuenta inexistente; el piso iguala la duración mínima.
    const { error } = await conPisoDeTiempo(() => sb.auth.signInWithOtp({
      email,
      options: {
        emailRedirectTo: `${siteUrl()}/auth/callback?next=${encodeURIComponent(dest)}`,
        // Nadie se da de alta solo (decisión 1 del spec): las cuentas las crea
        // `provisionarUsuario`. Sin esto, Supabase por default crea el
        // `auth.users` de CUALQUIER correo que alguien teclee aquí.
        shouldCreateUser: false,
      },
    }));
    // Un correo sin cuenta, uno con cuota de envío agotada (`over_email_send_
    // rate_limit`, que SOLO ocurre si la cuenta existe) y un SMTP caído se
    // responden EXACTAMENTE igual que "te mandamos el link": si cualquiera se
    // viera distinto, esta pantalla sería un oráculo para enumerar qué correos
    // son contralores reales. Solo el correo malformado —que GoTrue rechaza
    // antes de buscar la cuenta— sale como error (`respuesta_otp.ts`).
    if (respuestaOtp(error) === 'error') {
      void registrarLoginFallido({ motivo: 'correo_invalido' });
      redirect(`/login?next=${encodeURIComponent(dest)}&error=1`);
    }
    if (error) {
      // El usuario ve "enviado"; el motivo real solo queda aquí. Sin correo en el
      // log: el código y el status bastan para distinguir cuenta inexistente
      // de cuota agotada o infraestructura.
      logger.warn('login.otp_no_enviado', { code: error.code, status: error.status });
    }
    redirect(`/login?next=${encodeURIComponent(dest)}&enviado=1`);
  }

  /**
   * Entrar con el CÓDIGO de 6 dígitos del correo (mismo correo que el enlace, `{{ .Token }}` en la plantilla de Auth).
   * Existe porque el enlace de un solo uso falla justo donde más pesa: se abre en otro navegador que el que lo pidió (la
   * cookie PKCE no está) o un correo de empresa lo abre antes que la persona y lo gasta. El código se escribe en /login,
   * en el navegador de quien entra, y no se gasta al ser leído. Cualquier fallo —formato, límite, código malo, cuenta
   * inexistente— sale como el MISMO error `codigo`: no enseña si la cuenta existe.
   */
  async function entrarConCodigo(formData: FormData) {
    'use server';
    const rawNext = String(formData.get('next') ?? '/dashboard');
    const dest = destinoDeLogin(rawNext) ?? '/dashboard';
    const volver = (): never => redirect(`/login?next=${encodeURIComponent(dest)}&error=codigo`);
    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    const codigo = String(formData.get('codigo') ?? '').replace(/\s+/g, '');
    if (!email || !/^[0-9]{6}$/.test(codigo)) volver();
    if (!(await dentroDelLimite('login:codigo')) || !(await dentroDelLimiteCodigo(email))) volver();
    const sb = await supabaseServer();
    // Mismo piso de tiempo que el envío: acertar y fallar tardan lo mismo para quien prueba.
    const { error } = await conPisoDeTiempo(() => sb.auth.verifyOtp({ email, token: codigo, type: 'email' }));
    if (error) {
      void registrarLoginFallido({ motivo: 'codigo_invalido', email });
      await rateLimit(llaveFallosCodigo(email), TOPE_FALLOS_CODIGO_DIA, DIA_MS, { fallaCerrado: true });
      volver();
    }
    await recordarNavegador(email);
    redirect(dest);
  }

  /**
   * Entrar con la contraseña que la persona creó en Mi perfil (opcional; el enlace sigue siendo lo normal). Correo sin cuenta, cuenta sin
   * contraseña, contraseña mala y límite salen como el MISMO error y tardan lo mismo. El segundo factor lo exige el panel, como con el enlace.
   */
  async function entrarConClave(formData: FormData) {
    'use server';
    const dest = destinoDeLogin(String(formData.get('next') ?? '/dashboard')) ?? '/dashboard';
    const volver = (): never => redirect(`/login?next=${encodeURIComponent(dest)}&metodo=contrasena&error=clave`);
    const email = String(formData.get('email') ?? '').trim().toLowerCase();
    const clave = String(formData.get('clave') ?? '');
    if (!email || !clave || clave.length > 200) volver();
    if (!(await dentroDelLimite('login:clave'))) volver();
    const reto = await verificarTurnstile({ token: String(formData.get('cf-turnstile-response') ?? ''), superficie: 'login' });
    if (!reto.ok || !(await dentroDelLimiteClave(email))) volver();
    const sb = await supabaseServer();
    const { error } = await conPisoDeTiempo(() => sb.auth.signInWithPassword({ email, password: clave }));
    if (error) {
      void registrarLoginFallido({ motivo: 'clave_invalida', email });
      await rateLimit(llaveFallosClave(email), TOPE_FALLOS_CODIGO_DIA, DIA_MS, { fallaCerrado: true });
      volver();
    }
    await recordarNavegador(email);
    redirect(dest);
  }

  // TEMA: esta pantalla es SIEMPRE clara (`color-scheme: light` en `login.css`); el script de
  // `layout.tsx` solo aplica el tema guardado bajo /dashboard. La presentación vive en `vista-login.tsx`; aquí
  // solo queda la lógica de arriba, que no se tocó.
  // Se llama como función (es solo marcado, sin hooks) para que las pruebas recorran el árbol de formularios.
  return VistaLogin(
    {
      next,
      enviado: !!sp?.enviado,
      reenviado: !!sp?.reenviado,
      error: sp?.error,
      entrarConGoogle,
      entrarConEmail,
      entrarConCodigo,
      entrarConClave,
      conClave: sp?.metodo === 'contrasena',
      tr,
    },
  );
}
