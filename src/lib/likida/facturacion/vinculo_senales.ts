import { logger } from '@/lib/logger';
import type { InventarioPagina } from './adaptadores/playwright_base';

// ════════════════════════════════════════════════════════════════════════════
// LAS SEÑALES DEL VÍNCULO — puro, sin base de datos y sin navegador.
//
// Vive aparte de `vinculo_portal.ts` a propósito, y no por estética: el piloto
// de visión importa esto y el piloto tiene que poder probarse sin Chromium Y
// sin Supabase. Si estas funciones vivieran junto al repositorio de
// `portal_estado`, cada prueba del piloto arrastraría el cliente de la base
// para preguntarle a un inventario si trae un campo de contraseña.
//
// Aquí no se decide NADA que tenga efecto: se lee lo que la página enseña y se
// dice qué significa. Quien actúa es `vinculo_portal.ts`.
// ════════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// LA DETECCIÓN — con lo que la página de verdad enseña, no con adivinanzas.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * Rutas de login vistas en los portales de este catálogo. La primera sale del
 * pre-vuelo de Megasur del 20-ago-2026 (`/Account/Login`, anotado en
 * `comercios.ts`); las demás son las variantes que usan los portales
 * mexicanos de facturación. Es una lista de EVIDENCIA, no un catálogo
 * cerrado: si un portal usa otra ruta, la señal fuerte —el campo de
 * contraseña— lo caza igual.
 */
const RUTAS_DE_LOGIN = /\/(account\/login|login|signin|sign-in|iniciar-?sesion|inicio-?sesion|acceso|autenticar)(\/|\?|#|$)/i;

/**
 * ¿Esta pantalla es la de entrar, o seguimos dentro? Devuelve la EVIDENCIA en
 * palabras (para el reporte y para la pantalla) o `null` si estamos adentro.
 *
 * Tres señales, en orden de qué tan poco se pueden confundir:
 *
 *   1. UN CAMPO DE CONTRASEÑA VISIBLE. Es la más fuerte y la más barata: un
 *      portal de facturación no pide contraseña en ninguna pantalla que no
 *      sea la de entrar. Se exige `visible` a propósito — Megasur trae un
 *      password OCULTO en su formulario (pre-vuelo del 20-ago-2026) y contarlo
 *      diría "login" en pantallas donde no lo hay.
 *   2. LA DIRECCIÓN. Un portal que nos redirigió a `/Account/Login` ya lo dijo
 *      todo, aunque el campo tarde en renderizar.
 *   3. LA SEÑA DE ESTAR DENTRO, AUSENTE. Es la que pide el encargo ("selector
 *      de usuario ausente"): el adaptador declara qué existe SOLO estando
 *      adentro —el nombre de la cuenta, el botón de salir— y si eso no
 *      aparece por ningún lado del inventario, no estamos dentro. Va al final
 *      porque es la más fácil de equivocar: un portal que renombre su botón
 *      la dispara sin que la sesión haya caducado. Por eso es OPCIONAL: sin
 *      seña declarada, esta señal no existe y no se inventa.
 */
export function pantallaDeLogin(inv: InventarioPagina, senaDeAdentro?: string): string | null {
  const pass = inv.campos.find((c) => c.type === 'password' && c.visible);
  if (pass) {
    const seña = pass.id || pass.name || pass.etiqueta || 'sin id';
    return `el portal enseña un campo de contraseña (${seña}), o sea la pantalla de entrar`;
  }

  if (RUTAS_DE_LOGIN.test(inv.url)) {
    return `el portal redirigió a su pantalla de entrar (${inv.url})`;
  }

  const seña = senaDeAdentro?.trim();
  if (seña) {
    const enAlgunLado =
      inv.texto.includes(seña) ||
      inv.botones.some((b) => b.id === seña || b.name === seña || b.texto.includes(seña)) ||
      inv.campos.some((c) => c.id === seña || c.name === seña);
    if (!enAlgunLado) {
      return `no aparece por ningún lado la seña de estar dentro («${seña}»)`;
    }
  }

  return null;
}

/**
 * ¿La página todavía no dibujó NADA? Sin campos, sin botones y con (casi) nada
 * de texto: el cascarón de una SPA que pinta su login con JavaScript.
 *
 * `pantallaDeLogin` dice «no hay login» tanto para una página en la que de
 * verdad estamos dentro como para una que aún no renderiza; quien va a GUARDAR
 * una sesión como «vinculado» no puede tratarlas igual (A37-S45-03). Una página
 * con sesión viva siempre trae algo: un menú, un botón de salir, texto. Por
 * eso este predicado NO se usa dentro de `pantallaDeLogin` (la usa también el
 * camino de facturar, que decide otra cosa): lo usan solo los caminos que
 * guardan sesión, y ante `true` esperan y vuelven a mirar; si al final sigue
 * vacía, NO guardan.
 */
export function paginaSinRenderizar(inv: InventarioPagina): boolean {
  const hayAlgo =
    inv.campos.some((c) => c.visible) ||
    inv.botones.some((b) => b.visible) ||
    inv.texto.trim().length >= 20;
  return !hayAlgo;
}

// ═══════════════════════════════════════════════════════════════════════════
// LA GUARDA DE `type="password"` — UNA, y con UNA sola puerta.
//
// El #146 la escribió dentro de `piloto_vision.ts`: escribir en un campo que
// la PÁGINA declaró como contraseña estaba prohibido, punto. Se sube aquí sin
// cambiarle el criterio, por dos razones:
//
//   1. Ahora hay DOS caminos que escriben en un formulario de portal —el
//      piloto y el re-login automático (`relogin.ts`)— y una guarda copiada
//      en dos sitios es una guarda que alguien relaja en uno solo.
//   2. Este módulo no importa ni Supabase ni el modelo, así que la guarda se
//      prueba sola: es lo que permite tener una prueba que diga «el piloto no
//      puede pasarla ni pidiéndolo».
//
// LA ÚNICA PUERTA es `permitirCampoPassword: true`, y la pasa EXACTAMENTE un
// llamador: `reconectarPortal`, después de haber comprobado el consentimiento
// de la flota y el candado de intentos. No es un booleano de conveniencia: es
// la marca de que ese camino ya pagó las comprobaciones que el resto no puede
// pagar. Cualquier otro llamador omite el parámetro y la guarda sigue dura.
//
// Se mira el INVENTARIO —lo que la página de verdad declaró— y no el texto del
// selector ni la palabra del modelo: un portal puede llamarle `#txt3` a su
// campo de contraseña, y el `type` es lo único que no miente.
// ═══════════════════════════════════════════════════════════════════════════

/** Escapa `\\` y `"` para meter un valor dentro de `[atributo="…"]`. */
export function escaparAtributoCss(v: string): string {
  return v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/** ¿El selector apunta a un campo que la PÁGINA declaró como contraseña? */
export function esCampoDeContrasena(selector: string, inv: InventarioPagina): boolean {
  // Se mira el valor crudo Y el escapado: un selector armado con
  // `escaparAtributoCss` (id con comillas o barras) no debe esquivar la guarda.
  const apunta = (v: string) => selector.includes(v) || selector.includes(escaparAtributoCss(v));
  return inv.campos.some(
    (c) => c.type === 'password' && ((c.id && apunta(c.id)) || (c.name && apunta(c.name))),
  );
}

/**
 * ¿Se puede escribir en este selector? `true` salvo que sea un campo de
 * contraseña y quien pregunta no traiga la autorización explícita.
 *
 * FALLA CERRADO por construcción: el default de `permitirCampoPassword` es
 * `false`, así que un llamador nuevo que no sepa de esto queda del lado duro
 * sin tener que acordarse de nada.
 */
export function escrituraPermitida(
  selector: string,
  inv: InventarioPagina,
  opciones?: { permitirCampoPassword?: boolean },
): boolean {
  if (!esCampoDeContrasena(selector, inv)) return true;
  return opciones?.permitirCampoPassword === true;
}

/** Las tres clases de fallo, cada una con un dueño distinto. */
export type ClaseDeFallo = 'sesion_caducada' | 'requiere_vinculacion' | 'portal_cambio';

export interface FalloDeVinculo {
  clase: ClaseDeFallo;
  /** Qué se vio. Va al log y al reporte tal cual. */
  evidencia: string;
  /** Qué hay que hacer, escrito para la persona que lo va a hacer. */
  queHacer: string;
}

/**
 * Traduce lo que se vio a QUIÉN tiene que actuar.
 *
 * `arrancoConSesion` es lo que separa las dos primeras clases, y por eso entra
 * como dato y no se adivina: caer en el login SIN sesión guardada es el estado
 * normal de un portal que nadie ha vinculado todavía; caer en el login CON una
 * sesión guardada es que esa sesión murió. La pantalla dice cosas distintas y
 * el aviso también.
 */
export function clasificarFallo(args: {
  /** Lo que devolvió `pantallaDeLogin`, o `null` si seguimos dentro. */
  loginVisto: string | null;
  arrancoConSesion: boolean;
  /** Selectores del mapeo que la página ya no tiene. Solo importan si NO es login. */
  selectoresFaltantes?: readonly string[];
}): FalloDeVinculo | null {
  if (args.loginVisto) {
    return args.arrancoConSesion
      ? {
          clase: 'sesion_caducada',
          evidencia: args.loginVisto,
          queHacer:
            'La sesión guardada de este portal ya no sirve: hay que volver a entrar UNA vez desde el panel («Vincular ahora») y a partir de ahí las corridas siguen solas.',
        }
      : {
          clase: 'requiere_vinculacion',
          evidencia: args.loginVisto,
          queHacer:
            'Este portal pide iniciar sesión y Likida no teclea contraseñas: el login lo hace una persona UNA vez desde el panel («Vincular ahora»), y la sesión queda guardada cifrada para las corridas siguientes.',
        };
  }

  const faltan = args.selectoresFaltantes ?? [];
  if (faltan.length > 0) {
    return {
      clase: 'portal_cambio',
      evidencia: `seguimos dentro del portal pero el formulario ya no trae ${faltan.join(', ')}`,
      queHacer:
        'ESTO NO SE ARREGLA VOLVIENDO A ENTRAR: la sesión está viva y lo que cambió es el portal. Lo tiene que corregir Likida (rehacer el mapeo del adaptador).',
    };
  }

  return null;
}

// ═══════════════════════════════════════════════════════════════════════════
// UN CONTEXTO, VARIOS PORTALES — cómo se reparten las cookies.
//
// `SesionNavegador` abre UN BrowserContext por FLOTA (decisión de costo, ver
// `pagina_playwright.ts`), y un contexto tiene UNA bolsa de cookies. Pero las
// sesiones se guardan POR PORTAL, porque caducan y se re-vinculan por
// separado. Las dos cosas se concilian aquí y en ningún otro sitio:
//
//   · AL ENTRAR se UNEN las sesiones de todos los portales de la flota en un
//     solo `storageState`. Las cookies llevan su dominio, así que cada portal
//     solo ve las suyas: unirlas no las mezcla, las pone en la misma bolsa.
//   · AL SALIR se RECORTA por dominio antes de guardar. Sin esto, la fila de
//     G500 acabaría guardando también las cookies de La Gas —y una
//     invalidación de G500 se llevaría por delante la sesión buena de la otra,
//     que es exactamente el bug que `sesion_portal.ts` evitó separando la
//     sesión de la credencial.
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// LA FORMA DE LO QUE SE GUARDA Y SE RESTAURA (F11 del escaneo de seguridad del
// 2-dic-2026).
//
// Recortar por DOMINIO no bastaba: una cookie del dominio del portal pero con la
// forma rota (un `name` que no es texto, un `expires` fuera de rango, un
// `sameSite` inventado, un `path` vacío…) pasaba el filtro, se guardaba cifrada
// y, en la corrida siguiente, Playwright la rechazaba al crear el contexto
// (`newContext({ storageState })`). Ese fallo ocurre ANTES de que el cuerpo del
// lote corra, así que el cron lo leía como «Chromium no arrancó» y dejaba sin
// intentar a TODAS las flotas que venían después — y como la fila rota seguía
// guardada, se repetía en cada corrida: una flota podía dejar sin facturar a las
// demás. (Un JSON guardado que fuera `null` tumbaba además la unión con un
// TypeError, antes de abrir ningún navegador.)
//
// Por eso la forma se valida en los DOS sitios por donde pasa una sesión:
//
//   · AL GUARDAR (`recortarEstadoAlPortal`): lo roto no entra al cofre.
//   · AL RESTAURAR (`unirEstados`): lo roto que YA estaba guardado no llega al
//     navegador. Es el único productor del `storageState` que recibe Chromium.
//
// Cada cookie y cada origen se RECONSTRUYE solo con los campos que Playwright
// conoce (`SetNetworkCookie` / `SetOriginStorage`): nada ajeno sobrevive.
//
// CRITERIO: solo se descarta lo que Playwright o Chromium rechazarían (los tipos
// del esquema, el rango de `expires`, los límites de tamaño y de caracteres de
// una cookie, los prefijos `__Secure-`/`__Host-` y `SameSite=None` sin `Secure`).
// Descartar una cookie utilizable rompería una sesión que una persona pagó con un
// captcha, así que lo dudoso se CONSERVA — y si aun así el navegador rechaza el
// estado, el cron lo aísla por flota (`conNavegadorAislado` en `lote.ts`).
// ═══════════════════════════════════════════════════════════════════════════

type SameSite = 'Strict' | 'Lax' | 'None';

/** Una cookie con la forma que Playwright acepta en `storageState.cookies`. */
interface CookieDeSesion {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: SameSite;
  partitionKey?: string;
}

/** Un origen con la forma que Playwright acepta en `storageState.origins`. */
interface OrigenDeSesion {
  origin: string;
  localStorage: Array<{ name: string; value: string }>;
}

/** Chromium no fija una cookie de más de 4096 bytes entre nombre y valor, ni un atributo de más de 1024. */
const MAX_NOMBRE_Y_VALOR_BYTES = 4_096;
const MAX_ATRIBUTO_BYTES = 1_024;
/** El tope de `expires` que acepta Playwright: 31-dic-9999 en segundos Unix. */
const MAX_EXPIRA_SEGUNDOS = 253_402_300_799;
const MAX_ORIGEN_LARGO = 2_048;

const esObjetoPlano = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const codificador = new TextEncoder();
const bytes = (s: string): number => codificador.encode(s).length;

/** ¿Trae un carácter de control (U+0000–U+001F, U+007F)? `permitirTab` deja pasar el HTAB, que el estándar admite en nombre y valor. */
function conControl(s: string, permitirTab = false): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if ((c < 0x20 && !(permitirTab && c === 0x09)) || c === 0x7f) return true;
  }
  return false;
}

const ETIQUETA_DE_DOMINIO = /^[a-z0-9_][a-z0-9_-]*$/i;

/** Un nombre de dominio de cookie: etiquetas separadas por puntos, con un punto inicial opcional. */
function dominioValido(dominio: string): boolean {
  const d = dominio.startsWith('.') ? dominio.slice(1) : dominio;
  if (d.length === 0 || d.length > 253) return false;
  return d.split('.').every((et) => et.length > 0 && et.length <= 63 && ETIQUETA_DE_DOMINIO.test(et));
}

/**
 * La cookie reconstruida con SOLO los campos que Playwright conoce, o `null` si
 * Playwright o Chromium la rechazarían. No lanza.
 */
function cookieDeSesion(crudo: unknown): CookieDeSesion | null {
  if (!esObjetoPlano(crudo)) return null;
  const { name, value, domain, path, expires, httpOnly, secure, sameSite, partitionKey } = crudo;

  // Los cuatro obligatorios del esquema, y el contenido que Chromium acepta en cada uno.
  if (typeof name !== 'string' || typeof value !== 'string' || typeof domain !== 'string' || typeof path !== 'string') return null;
  if (conControl(name, true) || conControl(value, true) || name.includes(';') || name.includes('=') || value.includes(';')) return null;
  if (bytes(name) + bytes(value) > MAX_NOMBRE_Y_VALOR_BYTES) return null;
  if (!dominioValido(domain)) return null;
  // Playwright exige «dominio + path» (un path vacío revienta) y Chromium un path absoluto.
  if (!path.startsWith('/') || path.includes(';') || conControl(path) || bytes(path) > MAX_ATRIBUTO_BYTES) return null;

  // Los opcionales del esquema: ausentes valen; presentes, con el tipo exacto (un `null` revienta).
  if (expires !== undefined && !(typeof expires === 'number' && Number.isFinite(expires) && (expires === -1 || (expires > 0 && expires <= MAX_EXPIRA_SEGUNDOS)))) return null;
  if (httpOnly !== undefined && typeof httpOnly !== 'boolean') return null;
  if (secure !== undefined && typeof secure !== 'boolean') return null;
  if (sameSite !== undefined && sameSite !== 'Strict' && sameSite !== 'Lax' && sameSite !== 'None') return null;
  if (partitionKey !== undefined && (typeof partitionKey !== 'string' || conControl(partitionKey) || bytes(partitionKey) > MAX_ATRIBUTO_BYTES)) return null;

  // Lo que Chromium rechaza al fijar la cookie aunque el esquema la deje pasar.
  if (sameSite === 'None' && secure !== true) return null;
  if (/^__secure-/i.test(name) && secure !== true) return null;
  if (/^__host-/i.test(name) && (secure !== true || path !== '/' || domain.startsWith('.'))) return null;

  return {
    name, value, domain, path,
    ...(expires !== undefined ? { expires } : {}),
    ...(httpOnly !== undefined ? { httpOnly } : {}),
    ...(secure !== undefined ? { secure } : {}),
    ...(sameSite !== undefined ? { sameSite } : {}),
    ...(partitionKey !== undefined ? { partitionKey } : {}),
  };
}

/**
 * El origen reconstruido, o `null` si no es una URL http(s). Un `localStorage`
 * ausente o roto sale como `[]` (Playwright lo EXIGE: sin él rechaza el contexto) y
 * sus entradas rotas se descartan. Lo demás que traiga (`indexedDB`, `opfs`…) no se
 * guarda: el navegador de Likida no lo exporta y aquí solo cabe lo conocido.
 */
function origenDeSesion(crudo: unknown): OrigenDeSesion | null {
  if (!esObjetoPlano(crudo)) return null;
  const { origin, localStorage } = crudo;
  if (typeof origin !== 'string' || origin.length > MAX_ORIGEN_LARGO || conControl(origin)) return null;
  try {
    const { protocol } = new URL(origin);
    if (protocol !== 'http:' && protocol !== 'https:') return null;
  } catch {
    return null;
  }
  const entradas: Array<{ name: string; value: string }> = [];
  if (Array.isArray(localStorage)) {
    for (const e of localStorage as unknown[]) {
      if (esObjetoPlano(e) && typeof e.name === 'string' && typeof e.value === 'string') entradas.push({ name: e.name, value: e.value });
    }
  }
  return { origin, localStorage: entradas };
}

/** Lo descartado se cuenta y se dice (solo cifras: ni nombres ni valores, que son la sesión). */
function avisarDescartes(cookies: number, origenes: number): void {
  if (cookies === 0 && origenes === 0) return;
  logger.warn('vinculo_portal.estado_con_forma_rota', { cookiesDescartadas: cookies, origenesDescartados: origenes });
}

/** El `hostname` de una URL, o `null` si no es una URL. No lanza. */
function anfitrion(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * ¿Esta cookie es de ESTE portal? El dominio de una cookie puede venir con
 * punto por delante (`.megasur.com.mx` = «y sus subdominios») o sin él; las dos
 * formas cubren al host, y ninguna de las dos cubre a un host distinto.
 */
function cookieDelAnfitrion(dominio: string, host: string): boolean {
  const d = dominio.replace(/^\./, '').toLowerCase();
  if (!d) return false;
  return host === d || host.endsWith(`.${d}`);
}

/**
 * El `storageState` recortado a lo que pertenece al portal de esa URL, como
 * JSON en string. `null` si no queda nada que guardar —y eso NO es un error:
 * un portal del que no quedó ninguna cookie simplemente no tiene sesión que
 * conservar, y guardar una bolsa vacía haría que la pantalla dijera
 * «vinculado» sobre un vínculo que no existe.
 *
 * Además del dominio se valida la FORMA (F11): una cookie del portal que
 * Playwright rechazaría no se guarda, y las que se guardan salen reconstruidas
 * solo con los campos conocidos.
 */
export function recortarEstadoAlPortal(storageState: string, urlPortal: string): string | null {
  const host = anfitrion(urlPortal);
  if (!host) return null;

  let v: unknown;
  try {
    v = JSON.parse(storageState);
  } catch {
    return null;
  }
  if (!esObjetoPlano(v) || !Array.isArray(v.cookies) || !Array.isArray(v.origins)) return null;

  const cookiesDelPortal = (v.cookies as unknown[]).filter(
    (c) => esObjetoPlano(c) && typeof c.domain === 'string' && cookieDelAnfitrion(c.domain, host),
  );
  const cookies = cookiesDelPortal.flatMap((c) => {
    const limpia = cookieDeSesion(c);
    return limpia ? [limpia] : [];
  });
  const origenesDelPortal = (v.origins as unknown[]).filter((o) => {
    const h = esObjetoPlano(o) && typeof o.origin === 'string' ? anfitrion(o.origin) : null;
    return h !== null && (h === host || h.endsWith(`.${host}`) || host.endsWith(`.${h}`));
  });
  const origins = origenesDelPortal.flatMap((o) => {
    const limpio = origenDeSesion(o);
    return limpio ? [limpio] : [];
  });

  avisarDescartes(cookiesDelPortal.length - cookies.length, origenesDelPortal.length - origins.length);
  if (cookies.length === 0 && origins.length === 0) return null;
  return JSON.stringify({ cookies, origins });
}

/**
 * Une varios `storageState` en uno. Los ilegibles se saltan con grito: una
 * sesión corrupta no puede dejar sin las suyas a los demás portales del lote.
 *
 * Las cookies se deduplican por `(name, domain, path)` —la llave con la que un
 * navegador las identifica— y gana la ÚLTIMA: si dos filas traen la misma
 * cookie, la del portal que se re-vinculó después es la que sirve.
 *
 * Es el ÚNICO productor del `storageState` que recibe Chromium, así que aquí se
 * valida la forma de cada cookie y de cada origen (F11): lo roto que ya estuviera
 * guardado se descarta y no llega al navegador.
 */
export function unirEstados(estados: readonly string[]): string | null {
  const cookies = new Map<string, CookieDeSesion>();
  const origins = new Map<string, OrigenDeSesion>();
  let cookiesDescartadas = 0;
  let origenesDescartados = 0;

  for (const crudo of estados) {
    let v: unknown;
    try {
      v = JSON.parse(crudo);
    } catch {
      logger.warn('vinculo_portal.estado_ilegible', { detalle: 'un storageState guardado no parsea; se salta' });
      continue;
    }
    if (!esObjetoPlano(v)) {
      logger.warn('vinculo_portal.estado_ilegible', { detalle: 'un storageState guardado no es un objeto; se salta' });
      continue;
    }
    if (Array.isArray(v.cookies)) {
      for (const cruda of v.cookies as unknown[]) {
        const c = cookieDeSesion(cruda);
        if (!c) { cookiesDescartadas += 1; continue; }
        cookies.set(JSON.stringify([c.name, c.domain, c.path]), c);
      }
    }
    if (Array.isArray(v.origins)) {
      for (const crudoOrigen of v.origins as unknown[]) {
        const o = origenDeSesion(crudoOrigen);
        if (!o) { origenesDescartados += 1; continue; }
        origins.set(o.origin, o);
      }
    }
  }

  avisarDescartes(cookiesDescartadas, origenesDescartados);
  if (cookies.size === 0 && origins.size === 0) return null;
  return JSON.stringify({ cookies: [...cookies.values()], origins: [...origins.values()] });
}

/**
 * Con qué empieza el error cuando falla el LANZAMIENTO de Chromium: `SesionNavegador.abrir`
 * (`adaptadores/pagina_playwright.ts`) envuelve ese fallo con este texto. Su dueño es aquel archivo;
 * `vinculo_senales_lanzamiento.test.ts` lo compara contra el error REAL de `abrir`, así que si alguien
 * lo reescribe allá la prueba falla aquí y no se degrada en silencio.
 */
export const PREFIJO_LANZAMIENTO_DE_CHROMIUM = 'No arrancó Chromium';

/**
 * F11 · ¿El fallo fue del LANZAMIENTO de Chromium (la plataforma) y no de restaurar una sesión guardada?
 *
 * La sesión guardada se lee DESPUÉS de lanzar el navegador: si lo que falló fue el lanzamiento, la sesión
 * no pudo ser la causa. Lo usa `conNavegadorAislado` (cron de facturación) para no soltar la sesión de la
 * flota ni reintentar «sin sesión» cuando quien falla es Chromium. Vive aquí, en el módulo puro, y no en
 * el cron: es una lectura del error, no una decisión con efectos.
 */
export function esFalloDeLanzamientoDeChromium(e: unknown): boolean {
  return e instanceof Error && e.message.startsWith(PREFIJO_LANZAMIENTO_DE_CHROMIUM);
}

/**
 * Con qué rechaza Playwright (y Chromium) una sesión guardada que `newContext({ storageState })` no acepta. Son frases del DEPENDIENTE, no
 * nuestras: `vinculo_senales_lanzamiento.test.ts` las busca en el Playwright instalado, así que una versión que las reescriba hace fallar
 * esa prueba en vez de degradar el criterio en silencio.
 */
const SENALES_DE_SESION_RECHAZADA: readonly RegExp[] = [
  // El validador del protocolo nombra la RUTA del campo malo: «storageState.cookies[0].sameSite: expected one of (Strict|Lax|None)»,
  // «storageState.cookies[1].expires: expected float, got string», «storageState.origins[0].localStorage[0].value: expected string…».
  /\bstorageState\b/,
  // `rewriteCookies`: «Cookie should have a url or a domain/path pair», «…either url or domain», «…a valid expires, only -1 or…».
  /\bCookie should (?:not )?have\b/i,
  // `rewriteCookies`: «Blank page can not have cookie "x"», «Data URL page can not have cookie "x"».
  /\bcan not have cookie\b/i,
  // Chromium (`Storage.setCookies`): una cookie con campos que el navegador no acepta.
  /\bInvalid cookie fields\b/i,
];

/**
 * R4-T2 (F11) · ¿El error es el de un navegador que RECHAZÓ la sesión guardada (cookies, sameSite, formato del `storageState`)?
 *
 * Es una LISTA POSITIVA a propósito. `conNavegadorAislado` (cron de facturación) suelta la sesión de la flota y reintenta «sin sesión» solo
 * cuando la causa ES la sesión. Con cualquier otro fallo del arranque —Chromium que muere al crear el contexto, un timeout, un cierre
 * inesperado, el lanzamiento mismo— la sesión puede ser perfectamente válida: soltarla haría que el reintento entrara al portal sin cookies,
 * el portal pidiera vincular y `invalidarVinculo` apagara una sesión que una persona pagó con un captcha. Lo que no se reconoce como rechazo de
 * la sesión es de la plataforma: el error sube y la sesión no se toca. El costo de un texto nuevo que no se reconozca es el de siempre
 * (la corrida se marca de plataforma y se reintenta en la siguiente); el de reconocer de más sería destruir una sesión válida.
 *
 * Vive aquí, en el módulo puro, y no en el cron: es una lectura del error, no una decisión con efectos.
 */
export function esRechazoDeSesionGuardada(e: unknown): boolean {
  if (!(e instanceof Error) || esFalloDeLanzamientoDeChromium(e)) return false;
  return SENALES_DE_SESION_RECHAZADA.some((senal) => senal.test(e.message));
}
