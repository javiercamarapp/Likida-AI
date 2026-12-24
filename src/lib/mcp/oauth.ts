// ═══════════════════════════════════════════════════════════════════════════
// EL MOTOR OAUTH DEL SERVIDOR MCP — emite y valida lo que las rutas firman.
//
// Likida es aquí las DOS cosas del RFC: el servidor de autorización (emite
// códigos y tokens contra la identidad del panel) y el servidor de recurso
// (/api/mcp valida esos tokens). No hay un tercero: la identidad es la de
// Supabase Auth que ya existe, y el consentimiento ocurre en /mcp/autorizar
// con la sesión del panel.
//
// ── LAS TRES REGLAS DE ESTE ARCHIVO ──────────────────────────────────────
//
// 1. NINGÚN secreto se guarda en claro. Códigos y tokens se guardan por su
//    SHA-256 (mismo criterio y mismas funciones que `auth/llave-api.ts`);
//    la migración 0260 tiene un CHECK que hace fallar el insert si alguien
//    intentara guardar el secreto entero.
// 2. TODO nace atado a (tenant, usuario, rol). No existe el token global:
//    el que valida recibe la flota YA resuelta, no una llave para resolverla.
// 3. Fallar cerrado Y DISTINTO: una credencial inválida es `no_valido`
//    (401 con el mismo texto siempre, para no regalar cuál mitad acertó);
//    una base que no contesta es `no_disponible` (503) — confundirlas haría
//    que Claude descartara un token bueno por un bache de red.
//
// PKCE es S256 y es OBLIGATORIO (OAuth 2.1 §7.5.2): sin challenge no hay
// código, y `plain` no se acepta. Claude y ChatGPT lo mandan siempre.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { logger } from '@/lib/logger';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { hashDeLlave } from '@/lib/auth/llave-api';
import { appUrl } from '@/lib/env';
import { rateLimit } from '@/lib/ratelimit';
import { tocaAvisoVisible } from '@/lib/seguridad/aviso_acotado_webhook';

// ── Los tiempos ────────────────────────────────────────────────────────────

/** Un código de autorización vive MINUTOS: es un pase de mano en mano. */
export const CODIGO_TTL_MS = 5 * 60_000;
/** Un token de acceso vive horas: si se filtra, caduca solo el mismo día. */
export const ACCESO_TTL_MS = 8 * 60 * 60_000;
/** El refresco vive semanas y ROTA en cada uso: el robado se detecta al
 *  segundo canje y tumba la familia entera. */
export const REFRESCO_TTL_MS = 60 * 24 * 60 * 60_000;

// ── Las formas ─────────────────────────────────────────────────────────────
//
// Prefijos reconocibles a la vista y por escáneres de secretos, como
// `lk_live_` en las llaves de API. Tres prefijos distintos para que un log o
// un pegado accidental diga QUÉ se filtró sin enseñar el resto.

export const PREFIJO_CODIGO = 'lk_mcp_ac_';
export const PREFIJO_ACCESO = 'lk_mcp_at_';
export const PREFIJO_REFRESCO = 'lk_mcp_rt_';

export const SCOPE_LECTURA = 'likida.lectura';

/** El identificador canónico del recurso protegido (RFC 8707). */
export function recursoCanonico(): string {
  return `${appUrl()}/api/mcp`;
}

function secreto(prefijo: string): string {
  return `${prefijo}${randomBytes(32).toString('base64url')}`;
}

/** El S256 de PKCE: base64url(sha256(verifier)), RFC 7636 §4.2. */
export function retoS256(verifier: string): string {
  return createHash('sha256').update(verifier, 'ascii').digest('base64url');
}

// ── Redirect URIs ──────────────────────────────────────────────────────────

/**
 * ¿Esta redirect_uri se puede registrar?
 *
 * HTTPS para el mundo (Claude manda https://claude.ai/api/mcp/auth_callback;
 * ChatGPT su equivalente), y HTTP solo hacia loopback — Claude Code corre su
 * flujo en la máquina del usuario con un puerto efímero (RFC 8252 §7.3), y
 * exigirle TLS a localhost no protege nada.
 *
 * Nada de esquemas custom (`myapp://`): no hay cliente conocido que lo
 * necesite y son el vector clásico de intercepción en móvil.
 */
export function redirectUriAceptable(cruda: string): boolean {
  let u: URL;
  try {
    u = new URL(cruda);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  if (u.protocol === 'http:') {
    return u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === '[::1]' || u.hostname === '::1';
  }
  return false;
}

// ── Anfitriones conocidos y estado de aprobación del cliente ───────────────
//
// AUDITORÍA OLA 1, #2 (consent phishing). El registro dinámico es abierto, y
// aceptar «cualquier https» dejaba que un atacante registrara un cliente
// llamado «Claude» con SU redirect_uri y mandara a un contralor el enlace de
// consentimiento: el código de autorización llegaba al atacante, que es el
// cliente y por tanto posee el verifier PKCE. PKCE no protege ahí.
//
// Defensa en tres capas (las otras dos viven en la pantalla de consentimiento):
//   1. un cliente solo nace `aprobado` si TODAS sus redirect_uri son uno de los
//      CALLBACKS EXACTOS de esta lista o son loopback; el resto nace `pendiente`
//      y nadie puede consentir ni canjear hasta que el superadmin lo apruebe;
//   2. la lista es de CALLBACKS EXACTOS —origen + ruta, https, puerto por
//      omisión, sin query ni fragmento— y no de hosts (F36, 2-dic-2026): confiar
//      en el host entero aprobaba solo cualquier ruta de `chatgpt.com` o de
//      `chat.openai.com`, y esos hosts sirven callbacks que un tercero crea
//      para su propio GPT (`/aip/g-<id>/oauth/callback`): un cliente anónimo
//      registrado ahí nacía `aprobado`, la pantalla lo llamaba «conocido» y el
//      código viajaba a un destino del atacante. Tampoco pasan los sufijos
//      (`claude.ai.atacante.tld`, `atacante.tld/claude.ai`);
//   3. loopback http se acepta porque el código no sale de la máquina del
//      usuario (RFC 8252 §7.3).
//
// Si Anthropic u OpenAI publican otro callback oficial, se añade AQUÍ con su
// justificación — y mientras tanto el cliente cae en `pendiente`, que falla
// cerrado y se destraba desde /admin/mcp-clientes.

/**
 * Los callbacks EXACTOS (origen + ruta) de los clientes oficiales, los únicos que nacen `aprobado` sin pasar por una
 * persona. Dónde consta cada uno en este repo: el de claude.ai en el comentario de `redirectUriAceptable` y en
 * `supabase/tests/0440…`; el de chatgpt.com en `supabase/tests/0440…`; el de platform.openai.com solo en la prueba de
 * `estadoInicialDe`. El de claude.com NO consta aquí: es el gemelo del de claude.ai y la lista de hosts que esta
 * reemplaza ya le daba confianza a ese host (ahora solo a esta ruta), así que no amplía nada.
 */
export const CALLBACKS_CONOCIDOS: readonly string[] = [
  'https://claude.ai/api/mcp/auth_callback',
  'https://claude.com/api/mcp/auth_callback',
  'https://chatgpt.com/connector_platform_oauth_redirect',
  'https://platform.openai.com/apps-manage/oauth',
];

export type EstadoCliente = 'pendiente' | 'aprobado' | 'rechazado';

function esHostLoopback(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]' || hostname === '::1';
}

/** El host (con puerto si no es el de omisión) de una redirect_uri, tal como se
 *  le enseña a la persona que consiente. `null` si no es una URL. */
export function anfitrionDeUri(cruda: string): string | null {
  try {
    return new URL(cruda).host || null;
  } catch {
    return null;
  }
}

/** ¿Esta redirect_uri apunta a un destino de confianza sin aprobación manual? */
export function redirectUriDeConfianza(cruda: string): boolean {
  let u: URL;
  try {
    u = new URL(cruda);
  } catch {
    return false;
  }
  if (u.username || u.password) return false;
  if (u.protocol === 'http:') return esHostLoopback(u.hostname);
  if (u.protocol !== 'https:') return false;
  // `u.port` es '' en el puerto por omisión (443): cualquier otro puerto en un
  // host conocido es otro servicio y no hereda la confianza. Y solo la RUTA exacta
  // del callback (F36): `u.origin` ya viene normalizado (host en minúsculas, sin el
  // puerto por omisión) y `u.pathname` conserva mayúsculas y la barra final.
  if (u.port !== '' || u.search !== '' || u.hash !== '') return false;
  return CALLBACKS_CONOCIDOS.includes(`${u.origin}${u.pathname}`);
}

/** El estado con el que nace un cliente según sus redirect_uri. */
export function estadoInicialDe(uris: readonly string[]): EstadoCliente {
  return uris.length > 0 && uris.every(redirectUriDeConfianza) ? 'aprobado' : 'pendiente';
}

/** Lo que hay que leer de la fila del cliente para saber si HOY está aprobado. */
interface FilaEstadoCliente { estado?: unknown; estado_por?: unknown; redirect_uris?: unknown }

/**
 * El estado que vale HOY (F66). Lo que aprobó una persona (`estado_por`) se respeta; una aprobación automática solo vale mientras sus
 * direcciones sigan cumpliendo la regla actual: si la lista de callbacks cambia, las filas viejas no conservan una confianza que ya nadie
 * les da. Falla cerrado: cualquier valor desconocido o ausente cuenta como pendiente.
 */
function estadoVigente(f: FilaEstadoCliente | null | undefined): EstadoCliente {
  if (f?.estado === 'rechazado') return 'rechazado';
  if (f?.estado !== 'aprobado') return 'pendiente';
  if (typeof f.estado_por === 'string' && f.estado_por.length > 0) return 'aprobado';
  return estadoInicialDe(Array.isArray(f.redirect_uris) ? f.redirect_uris.map(String) : []);
}

/** Los hosts DISTINTOS de una lista de redirect_uri, para enseñarlos. */
export function anfitrionesDe(uris: readonly string[]): string[] {
  const vistos = new Set<string>();
  for (const u of uris) {
    const h = anfitrionDeUri(u);
    if (h) vistos.add(h);
  }
  return [...vistos];
}

/**
 * ¿La URI pedida está entre las registradas?
 *
 * Comparación EXACTA, carácter por carácter (OAuth 2.1 §4.1.1), con UNA
 * excepción deliberada: para loopback (RFC 8252 §7.3) el PUERTO es libre,
 * porque Claude Code registra `http://localhost/callback` y luego escucha en
 * el puerto efímero que el sistema le dé. Host, esquema y ruta siguen
 * teniendo que coincidir exactos.
 */
export function redirectUriRegistrada(pedida: string, registradas: readonly string[]): boolean {
  if (registradas.includes(pedida)) return true;
  let p: URL;
  try {
    p = new URL(pedida);
  } catch {
    return false;
  }
  const esLoopback = p.protocol === 'http:' && (p.hostname === 'localhost' || p.hostname === '127.0.0.1' || p.hostname === '[::1]');
  if (!esLoopback) return false;
  return registradas.some((r) => {
    let u: URL;
    try {
      u = new URL(r);
    } catch {
      return false;
    }
    return u.protocol === p.protocol && u.hostname === p.hostname && u.pathname === p.pathname && u.search === p.search;
  });
}

// ── Resultados por valor ───────────────────────────────────────────────────

export type FalloOauth =
  /** La credencial o la petición no valen. Texto único a propósito. */
  | { ok: false; error: 'no_valido'; detalle: string }
  /** La base no contestó: NO es un 401. */
  | { ok: false; error: 'no_disponible'; detalle: string };

// ── Registro dinámico de clientes (RFC 7591) ───────────────────────────────

export interface ClienteRegistrado {
  clientId: string;
  nombre: string | null;
  redirectUris: string[];
  /** 0440: solo un cliente `aprobado` puede consentir y canjear. */
  estado: EstadoCliente;
}

export type ResultadoRegistro = { ok: true; cliente: ClienteRegistrado } | FalloOauth;

// ── Techos GLOBALES del registro anónimo (F18, 2-dic-2026) ──────────────────
//
// El registro (RFC 7591) es abierto y cada llamada inserta una fila. El tope por IP (10/min, en la ruta) no acota nada
// cuando se rotan IPs, y la cola del superadmin (`listarClientesPendientes`) solo enseña `TOPE_PENDIENTES` filas: con más
// pendientes que eso un cliente genuino queda ENTERRADO, sin forma de aprobarlo. Dos techos globales, medidos en la base
// (valen para todas las instancias y no dependen de Redis) y que no comparten cuenta, para que una inundación de un tipo
// no frene al otro:
//   · PENDIENTES: nunca más de `TOPE_PENDIENTES` por revisar a la vez, o sea que todo lo pendiente cabe SIEMPRE en la cola.
//     Al llegar al techo se libera lo que nadie revisó en 7 días y no tiene ningún token (se marca `rechazado`: el UPDATE
//     sí está concedido a la app y el DELETE no; la purga de `mantener_mcp_oauth` lo borra después). Si no alcanza, el
//     registro falla CERRADO (503) y lo dice.
//   · APROBADOS AUTOMÁTICOS (callbacks conocidos y loopback): `TOPE_APROBADOS_POR_HORA` en toda la plataforma. Un conector
//     de Claude o ChatGPT se registra una vez, al darlo de alta: el techo está muy por encima de ese uso real.
//
// F76 (24-dic-2026): un solo origen podía llenar los dos techos. Tres cosas lo evitan:
//   · un registro con los callbacks OFICIALES exactos reutiliza el que ya existe con el MISMO nombre y las MISMAS redirect_uris (un cliente
//     público no tiene secreto: dos registros idénticos son intercambiables) ANTES de mirar ningún cupo y sin sumar fila;
//   · cada origen tiene su propia cuota de altas nuevas, muy por debajo de los techos (`cupoDeOrigen`, la pone la ruta);
//   · el superadmin ve las altas automáticas y puede retirar las que nunca se usaron (/admin/compliance), lo que libera el techo.
//
// Residual que se acepta y se avisa (visible, una vez por minuto): sin una credencial de quien se registra no hay forma de distinguir al
// legítimo del que no lo es, así que muchos orígenes a la vez todavía pueden dejar sin cupo a los registros NUEVOS mientras dure.

/** Tope de la cola del superadmin (A37-S60-09) Y techo de clientes pendientes a la vez (F18): una cola de revisión no
 *  necesita 200 filas, y si pudiera haber más pendientes que filas visibles, los de más abajo no se podrían aprobar. */
export const TOPE_PENDIENTES = 50;
/** Altas automáticas (callbacks conocidos y loopback) por hora, en toda la plataforma (F18). */
export const TOPE_APROBADOS_POR_HORA = 120;
/** Cuánto vive un pendiente sin revisar antes de poder liberarse si la cola está llena (F18). */
const VIDA_PENDIENTE_SIN_REVISAR_MS = 7 * 24 * 60 * 60_000;
/** Candidatos que se miran por intento de liberar la cola (con un lote chico la lista de ids cabe de sobra en la URL de PostgREST). */
const LOTE_LIBERACION = 50;

const NO_SE_PUDO_REGISTRAR: FalloOauth = { ok: false, error: 'no_disponible', detalle: 'No se pudo registrar el cliente. Intenta de nuevo.' };

/**
 * Cuántos clientes hay en cada cola, medido en la base (cuenta exacta, solo el conteo): `pendientes` = lo que espera al
 * superadmin; `aprobados_automaticos` = las altas de la última hora que nacieron `aprobado` sin que nadie las decidiera
 * (`estado_por` nulo). `null` = no se pudo medir: el llamador falla cerrado.
 */
async function contarClientes(cola: 'pendientes' | 'aprobados_automaticos'): Promise<number | null> {
  const consulta = supabaseAdmin().from('mcp_oauth_cliente').select('id', { count: 'exact', head: true });
  const { count, error } = await (cola === 'pendientes'
    ? consulta.eq('estado', 'pendiente')
    : consulta.eq('estado', 'aprobado').is('estado_por', null).gte('creado_en', new Date(Date.now() - 60 * 60_000).toISOString()));
  if (error || typeof count !== 'number') {
    logger.error('mcp.oauth.registro_conteo', { cola, err: error?.message ?? 'PostgREST no devolvió el conteo' });
    return null;
  }
  return count;
}

/**
 * Marca `rechazado` a los candidatos que NO tienen ningún token y siguen en `estado`. Si no se puede asegurar que un candidato no tiene
 * tokens, no se toca nada. `null` = no se pudo; si no, cuántos cambió.
 */
async function rechazarSinTokens(ids: string[], estado: 'pendiente' | 'aprobado', porUserId: string | null): Promise<number | null> {
  if (ids.length === 0) return 0;
  const db = supabaseAdmin();
  const LIMITE_FILAS_DE_TOKEN = 1_000; // el tope por omisión de PostgREST: llegar a él es «quizá faltan filas», no «no hay más»
  const { data: conToken, error: errToken } = await db
    .from('mcp_oauth_token')
    .select('cliente_id')
    .in('cliente_id', ids)
    // orden-no-importa: solo se pregunta si ALGÚN token pertenece a esos clientes; al llegar al tope no se actúa y debajo del tope vienen todas las filas
    .limit(LIMITE_FILAS_DE_TOKEN);
  if (errToken || !conToken || conToken.length >= LIMITE_FILAS_DE_TOKEN) return null;
  const usados = new Set(conToken.map((f) => String(f.cliente_id)));
  const liberables = ids.filter((id) => !usados.has(id));
  if (liberables.length === 0) return 0;

  const { data: hechos, error: errActualizar } = await db
    .from('mcp_oauth_cliente')
    .update({ estado: 'rechazado', estado_en: new Date().toISOString(), ...(porUserId ? { estado_por: porUserId } : {}) })
    .in('id', liberables)
    .eq('estado', estado)
    .select('id');
  if (errActualizar) {
    logger.error('mcp.oauth.registro_liberar', { err: errActualizar.message });
    return null;
  }
  return hechos?.length ?? 0;
}

/**
 * Libera cupo en la cola: rechaza lo pendiente que nadie revisó en 7 días y que NO tiene ningún token (un pendiente con tokens es un
 * cliente que el superadmin aún tiene que decidir: ese no se toca). Devuelve cuántos liberó.
 */
async function liberarPendientesViejos(): Promise<number> {
  const corte = new Date(Date.now() - VIDA_PENDIENTE_SIN_REVISAR_MS).toISOString();
  const { data: viejos, error: errViejos } = await supabaseAdmin()
    .from('mcp_oauth_cliente')
    .select('id')
    .eq('estado', 'pendiente')
    .lt('creado_en', corte)
    .order('creado_en', { ascending: true })
    .order('id')
    .limit(LOTE_LIBERACION);
  if (errViejos || !viejos) return 0;
  return (await rechazarSinTokens(viejos.map((f) => String(f.id)), 'pendiente', null)) ?? 0;
}

/** Un alta de hace menos de esto puede estar a media conexión: no se retira. */
const GRACIA_ALTA_NUEVA_MS = 15 * 60_000;
/** Lotes por clic: 20 × 50 = 1,000 altas; si quedan más, la pantalla lo dice y se repite. */
const LOTES_LIMPIEZA = 20;

/**
 * F76: retira las altas automáticas que nunca se usaron (sin consentimiento y sin tokens). Es lo que deja una inundación de registros, y
 * mientras siguen `aprobado` ocupan el techo. No toca lo que aprobó una persona ni lo registrado hace unos minutos.
 */
export async function limpiarAltasAutomaticas(porUserId: string): Promise<{ ok: true; retiradas: number; quedan: boolean } | FalloOauth> {
  const corte = new Date(Date.now() - GRACIA_ALTA_NUEVA_MS).toISOString();
  let retiradas = 0;
  let ultimoId: string | null = null;
  for (let i = 0; i < LOTES_LIMPIEZA; i++) {
    const base = supabaseAdmin()
      .from('mcp_oauth_cliente')
      .select('id')
      .eq('estado', 'aprobado')
      .is('estado_por', null)
      .is('ultimo_uso_en', null)
      .lt('creado_en', corte);
    const { data, error } = await (ultimoId === null ? base : base.gt('id', ultimoId)).order('id').limit(LOTE_LIBERACION);
    const n = error || !data ? null : await rechazarSinTokens(data.map((f) => String(f.id)), 'aprobado', porUserId);
    if (n === null || !data) {
      logger.error('mcp.oauth.limpiar_altas', { err: error?.message ?? 'no se pudo comprobar o retirar un lote', retiradas });
      return { ok: false, error: 'no_disponible', detalle: `No se pudo terminar la limpieza (${retiradas} retiradas). Intenta de nuevo.` };
    }
    retiradas += n;
    if (data.length < LOTE_LIBERACION) return { ok: true, retiradas, quedan: false };
    ultimoId = String(data[data.length - 1].id);
  }
  return { ok: true, retiradas, quedan: true };
}

/** Cuánto se reutiliza un registro oficial: por debajo de la purga de 90 días de los clientes sin tokens (0265). */
const VIDA_REUTILIZABLE_MS = 60 * 24 * 60 * 60_000;

/**
 * Un alta automática con el MISMO nombre y las MISMAS redirect_uris, en el mismo orden (o `null`). La igualdad la decide la base, así que
 * no hay una ventana de filas que se pueda llenar con otras del mismo nombre. Solo se mira lo nacido `aprobado` sin decisión humana: lo que
 * un superadmin rechazó o aprobó a mano no se reutiliza.
 */
async function altaAutomaticaEquivalente(nombre: string | null, uris: readonly string[]): Promise<ClienteRegistrado | null> {
  const base = supabaseAdmin()
    .from('mcp_oauth_cliente')
    .select('id')
    .eq('estado', 'aprobado')
    .is('estado_por', null)
    .eq('redirect_uris', JSON.stringify(uris))
    .gte('creado_en', new Date(Date.now() - VIDA_REUTILIZABLE_MS).toISOString());
  const { data, error } = await (nombre === null ? base.is('nombre', null) : base.eq('nombre', nombre))
    .order('creado_en', { ascending: false })
    .order('id')
    .limit(1);
  if (error || !Array.isArray(data) || data.length === 0) return null;
  return { clientId: String(data[0].id), nombre, redirectUris: [...uris], estado: 'aprobado' };
}

/** El aviso de un registro sin cupo: lo puede provocar CUALQUIERA, así que el nivel visible (Sentry) sale una vez por ventana. */
function avisarSinCupo(cola: 'pendientes' | 'aprobados_automaticos', tope: number): void {
  const datos = { cola, tope };
  if (tocaAvisoVisible(`mcp.oauth.registro_sin_cupo.${cola}`)) logger.warn('mcp.oauth.registro_sin_cupo', datos);
  else logger.info('mcp.oauth.registro_sin_cupo', datos);
}

/** ¿Todas son callbacks oficiales exactos (no loopback)? */
function sonCallbacksOficiales(uris: readonly string[]): boolean {
  return uris.every((u) => CALLBACKS_CONOCIDOS.includes(u));
}

const SIN_CUPO: FalloOauth = { ok: false, error: 'no_disponible', detalle: 'El registro de clientes está saturado en este momento. Intenta de nuevo más tarde.' };

/** ¿Cabe un cliente más de este estado? Falla CERRADO: si no se puede medir, no se registra. `reutilizar` = ya hay uno idéntico: no se inserta otro. */
async function hayCupoParaRegistrar(
  estado: EstadoCliente,
  nombre: string | null,
  uris: readonly string[],
): Promise<{ ok: true; reutilizar?: ClienteRegistrado } | FalloOauth> {
  if (estado === 'aprobado') {
    const n = await contarClientes('aprobados_automaticos');
    if (n === null) return NO_SE_PUDO_REGISTRAR;
    if (n < TOPE_APROBADOS_POR_HORA) return { ok: true };
    avisarSinCupo('aprobados_automaticos', TOPE_APROBADOS_POR_HORA);
    const igual = await altaAutomaticaEquivalente(nombre, uris);
    return igual ? { ok: true, reutilizar: igual } : SIN_CUPO;
  }
  let pendientes = await contarClientes('pendientes');
  if (pendientes === null) return NO_SE_PUDO_REGISTRAR;
  if (pendientes < TOPE_PENDIENTES) return { ok: true };
  if ((await liberarPendientesViejos()) > 0) {
    pendientes = await contarClientes('pendientes');
    if (pendientes === null) return NO_SE_PUDO_REGISTRAR;
    if (pendientes < TOPE_PENDIENTES) return { ok: true };
  }
  avisarSinCupo('pendientes', TOPE_PENDIENTES);
  return SIN_CUPO;
}

export interface OpcionesRegistro {
  /** F76: ¿a este origen le queda cuota de altas NUEVAS? La pone la ruta (conoce la IP) y se cobra solo si se va a insertar. */
  cupoDeOrigen?: () => Promise<boolean>;
}

export async function registrarCliente(nombre: unknown, redirectUris: unknown, opciones: OpcionesRegistro = {}): Promise<ResultadoRegistro> {
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
    return { ok: false, error: 'no_valido', detalle: 'redirect_uris tiene que ser una lista de 1 a 10 URIs.' };
  }
  const uris: string[] = [];
  for (const cruda of redirectUris) {
    if (typeof cruda !== 'string' || cruda.length > 500 || !redirectUriAceptable(cruda)) {
      return { ok: false, error: 'no_valido', detalle: 'Cada redirect_uri tiene que ser HTTPS (o HTTP solo hacia localhost), sin credenciales en la URL.' };
    }
    uris.push(cruda);
  }
  const nombreLimpio = typeof nombre === 'string' && nombre.trim().length > 0 ? nombre.trim().slice(0, 120) : null;

  const estado = estadoInicialDe(uris);
  // F76: el conector oficial de Claude o ChatGPT no depende de ningún cupo si ya hay un registro idéntico.
  if (sonCallbacksOficiales(uris)) {
    const igual = await altaAutomaticaEquivalente(nombreLimpio, uris);
    if (igual) return { ok: true, cliente: igual };
  }
  if (opciones.cupoDeOrigen && !(await opciones.cupoDeOrigen())) return SIN_CUPO;
  // F18: los techos GLOBALES, antes de escribir nada (ver «Techos GLOBALES del registro anónimo»).
  const cupo = await hayCupoParaRegistrar(estado, nombreLimpio, uris);
  if (!cupo.ok) return cupo;
  if (cupo.reutilizar) return { ok: true, cliente: cupo.reutilizar };
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_cliente')
    .insert({ nombre: nombreLimpio, redirect_uris: uris, estado, estado_en: estado === 'aprobado' ? new Date().toISOString() : null })
    .select('id')
    .single();
  if (error || !data) {
    logger.error('mcp.oauth.registro', { err: error?.message ?? 'sin fila' });
    return NO_SE_PUDO_REGISTRAR;
  }
  return { ok: true, cliente: { clientId: String(data.id), nombre: nombreLimpio, redirectUris: uris, estado } };
}

export async function leerCliente(clientId: string): Promise<{ ok: true; cliente: ClienteRegistrado } | FalloOauth> {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) {
    return { ok: false, error: 'no_valido', detalle: 'client_id desconocido.' };
  }
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_cliente')
    .select('id, nombre, redirect_uris, estado, estado_por')
    .eq('id', clientId)
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.cliente_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo leer el registro del cliente. Intenta de nuevo.' };
  }
  if (!data) return { ok: false, error: 'no_valido', detalle: 'client_id desconocido.' };
  const uris = Array.isArray(data.redirect_uris) ? data.redirect_uris.map(String) : [];
  const estado = estadoVigente(data);
  return { ok: true, cliente: { clientId: String(data.id), nombre: (data.nombre as string) ?? null, redirectUris: uris, estado } };
}

// ── La identidad congelada al consentir ────────────────────────────────────

export interface Consentimiento {
  clientId: string;
  userId: string;
  userEmail: string | null;
  tenantId: string;
  rol: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string | null;
}

export type ResultadoCodigo = { ok: true; codigo: string } | FalloOauth;

/** Emite el código de autorización. Lo llama SOLO la pantalla de
 *  consentimiento, ya con la sesión verificada y el botón apretado. */
export async function emitirCodigo(c: Consentimiento): Promise<ResultadoCodigo> {
  const codigo = secreto(PREFIJO_CODIGO);
  const { error } = await supabaseAdmin().from('mcp_oauth_codigo').insert({
    codigo_hash: hashDeLlave(codigo),
    cliente_id: c.clientId,
    user_id: c.userId,
    user_email: c.userEmail,
    tenant_id: c.tenantId,
    rol: c.rol,
    redirect_uri: c.redirectUri,
    code_challenge: c.codeChallenge,
    scope: SCOPE_LECTURA,
    resource: c.resource,
    familia: randomUUID(),
    expira_en: new Date(Date.now() + CODIGO_TTL_MS).toISOString(),
  });
  if (error) {
    logger.error('mcp.oauth.codigo_emision', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo emitir la autorización. Intenta de nuevo.' };
  }

  // Sello de último uso del CLIENTE (no del token): best-effort, igual que
  // el de `validarAcceso`. Es lo que la 0260 prometió ("para poder podarlas")
  // y nadie escribía — `mantener_mcp_oauth` (0265) purga por "nunca produjo
  // un token", que no depende de esta columna, pero dejarla en null para
  // siempre en un cliente SÍ usado sería una promesa de la 0260 incumplida.
  void supabaseAdmin()
    .from('mcp_oauth_cliente')
    .update({ ultimo_uso_en: new Date().toISOString() })
    .eq('id', c.clientId)
    .then(({ error: e }) => { if (e) logger.warn('mcp.oauth.cliente_sello', { err: e.message }); });

  return { ok: true, codigo };
}

// ── El canje: código → par de tokens ───────────────────────────────────────

export interface ParTokens {
  acceso: string;
  refresco: string;
  /** Segundos de vida del acceso, para `expires_in`. */
  expiraEnSegundos: number;
  scope: string;
}

export type ResultadoCanje =
  | { ok: true; tokens: ParTokens }
  | FalloOauth
  /** Demasiadas rotaciones de la MISMA conexión en un minuto: no es un token malo, el cliente debe esperar. */
  | { ok: false; error: 'limite'; detalle: string };

/** El texto ÚNICO del 401 de canje. Distinguir «no existe» de «expiró» de
 *  «verifier mal» le diría a quien prueba códigos cuál mitad acertó. */
const CANJE_INVALIDO = 'El código de autorización no es válido, ya se usó o expiró.';

interface FilaCodigo {
  id: string;
  cliente_id: string;
  user_id: string;
  user_email: string | null;
  tenant_id: string;
  rol: string;
  redirect_uri: string;
  code_challenge: string;
  resource: string | null;
  familia: string;
  expira_en: string;
  usado_en: string | null;
  /** 0440: el embed del cliente. Ausente o sin aprobación vigente = se niega. */
  cliente?: FilaEstadoCliente | FilaEstadoCliente[] | null;
}

/** Las columnas del embed que necesita `estadoVigente`. */
const EMBED_CLIENTE = 'cliente:cliente_id(estado, estado_por, redirect_uris)';

/** ¿El cliente del embed está aprobado HOY? Falla cerrado: sin embed, no. */
function clienteAprobado(c: FilaCodigo['cliente']): boolean {
  const uno = Array.isArray(c) ? c[0] : c;
  return estadoVigente(uno) === 'aprobado';
}

/**
 * La emisión de un par, en UNA función de la base (1053): marca usado el código (o revoca el refresco viejo) e inserta el par en la misma
 * transacción, bajo el candado que también toma la revocación (F106). Por eso una revocación nunca deja nacer un par después de cortar, y
 * si el insert falla no se quema nada: el cliente reintenta con lo que tiene (BE-18, BAJO-308).
 *
 * `reuso` y `no_vigente` ya dejaron revocada la familia; para quien llama son el mismo `invalid_grant` opaco de siempre.
 */
async function emitirPar(
  de: { fn: 'mcp_oauth_canjear_codigo'; p_codigo: string } | { fn: 'mcp_oauth_rotar_refresco'; p_token: string },
  invalido: string,
): Promise<ResultadoCanje> {
  const acceso = secreto(PREFIJO_ACCESO);
  const refresco = secreto(PREFIJO_REFRESCO);
  const ahora = Date.now();
  const { fn, ...origen } = de;
  const { data, error } = await supabaseAdmin().rpc(fn, {
    ...origen,
    p_acceso_hash: hashDeLlave(acceso),
    p_acceso_expira: new Date(ahora + ACCESO_TTL_MS).toISOString(),
    p_refresco_hash: hashDeLlave(refresco),
    p_refresco_expira: new Date(ahora + REFRESCO_TTL_MS).toISOString(),
  });
  if (error) {
    logger.error('mcp.oauth.token_emision', { fn, err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudieron emitir los tokens. Intenta de nuevo.' };
  }
  if (data !== 'ok') {
    logger.warn('mcp.oauth.emision_negada', { fn, motivo: String(data) });
    return { ok: false, error: 'no_valido', detalle: invalido };
  }
  return {
    ok: true,
    tokens: { acceso, refresco, expiraEnSegundos: Math.floor(ACCESO_TTL_MS / 1000), scope: SCOPE_LECTURA },
  };
}

/**
 * CORTA TODO EL ACCESO MCP DE UNA PERSONA EN UNA FLOTA (F106), en una sola transacción de la base:
 *   · revoca sus tokens de acceso y de refresco;
 *   · borra sus códigos de autorización sin canjear;
 *   · espera a la emisión que esté en curso y revoca también el par que haya nacido de ella; la que llegue después encuentra el código
 *     borrado o el refresco revocado y no emite nada.
 *
 * `tokens` y `codigos` son lo que seguía sirviendo; 0 y 0 = no había nada. Un error NO es «cortado»: quien llama lo dice y se reintenta
 * (repetirla es inofensivo). La RPC de siempre, `revocar_mcp_oauth_usuario`, hace lo mismo y solo devuelve los tokens.
 */
export async function revocarAccesosMcpDeUsuario(
  tenantId: string,
  userId: string,
): Promise<{ ok: true; tokens: number; codigos: number } | FalloOauth> {
  const { data, error } = await supabaseAdmin().rpc('revocar_accesos_mcp_usuario', { p_tenant: tenantId, p_usuario: userId });
  const r = data as { tokens?: unknown; codigos?: unknown } | null;
  const tokens = Number(r?.tokens ?? NaN);
  const codigos = Number(r?.codigos ?? NaN);
  if (error || !Number.isFinite(tokens) || !Number.isFinite(codigos)) {
    logger.error('mcp.oauth.revocar_usuario', { err: error?.message ?? 'la base no devolvió el conteo' });
    return { ok: false, error: 'no_disponible', detalle: error?.message ?? 'No se pudo confirmar la revocación.' };
  }
  return { ok: true, tokens, codigos };
}

export async function canjearCodigo(
  codigo: string,
  clientId: string,
  redirectUri: string,
  codeVerifier: string,
): Promise<ResultadoCanje> {
  if (!codigo.startsWith(PREFIJO_CODIGO)) {
    return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  }
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_codigo')
    .select(`id, cliente_id, user_id, user_email, tenant_id, rol, redirect_uri, code_challenge, resource, familia, expira_en, usado_en, ${EMBED_CLIENTE}`)
    .eq('codigo_hash', hashDeLlave(codigo))
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.canje_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el código. Intenta de nuevo.' };
  }
  if (!data) return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  const fila = data as unknown as FilaCodigo;

  // Reuso = robo (RFC 6749 §4.1.2): el segundo canje no solo se niega — tumba
  // lo que el primero emitió.
  //
  // A37-S60-08: pero solo si quien reusa PRUEBA ser el cliente de ese código (cliente_id) y
  // conoce el verifier de PKCE. El código viaja en la URL de redirección, el historial y el
  // referrer: con solo el código, cualquiera podía hacer POST sin verifier y tumbar la sesión
  // MCP viva de otra persona. Quien lo reusa sin esa prueba no podría canjear nada de todos
  // modos, así que simplemente se niega (misma respuesta opaca) sin tocar la familia.
  if (fila.usado_en !== null) {
    const pruebaDelReuso = fila.cliente_id === clientId
      && typeof codeVerifier === 'string'
      && codeVerifier.length >= 43 && codeVerifier.length <= 128
      && retoS256(codeVerifier) === fila.code_challenge;
    // La función de la base ve el código usado y revoca la familia, bajo el mismo candado que una rotación en curso.
    if (pruebaDelReuso) return emitirPar({ fn: 'mcp_oauth_canjear_codigo', p_codigo: fila.id }, CANJE_INVALIDO);
    logger.warn('mcp.oauth.reuso_sin_prueba', { cliente: fila.cliente_id === clientId ? 'ok' : 'distinto' });
    return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  }
  if (fila.cliente_id !== clientId) return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  // 0440: un cliente rechazado (o devuelto a pendiente) después de consentir no
  // canjea el código que ya tenía en la mano.
  if (!clienteAprobado(fila.cliente)) return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  if (Date.parse(fila.expira_en) <= Date.now()) return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  if (fila.redirect_uri !== redirectUri) return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  if (typeof codeVerifier !== 'string' || codeVerifier.length < 43 || codeVerifier.length > 128) {
    return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  }
  if (retoS256(codeVerifier) !== fila.code_challenge) {
    return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  }

  // Dos canjes simultáneos del mismo código compiten dentro de la base: solo uno emite; el otro es reuso.
  const par = await emitirPar({ fn: 'mcp_oauth_canjear_codigo', p_codigo: fila.id }, CANJE_INVALIDO);

  // Limpieza best-effort de códigos ya inservibles (expirados hace más de un
  // día). No condiciona la respuesta.
  void supabaseAdmin()
    .from('mcp_oauth_codigo')
    .delete()
    .lt('expira_en', new Date(Date.now() - 24 * 60 * 60_000).toISOString())
    .then(({ error: e }) => { if (e) logger.warn('mcp.oauth.limpieza_codigos', { err: e.message }); });

  return par;
}

// ── El refresco: rotación con detección de reuso ───────────────────────────

/** F144: rotaciones por minuto de UNA conexión. Un cliente sano rota cada 8 horas. */
const TASA_ROTACION_FAMILIA = 30;

const REFRESCO_INVALIDO = 'El token de refresco no es válido, ya rotó o expiró. Vuelve a conectar Likida desde tu cliente.';

export async function refrescarTokens(refresco: string, clientId: string): Promise<ResultadoCanje> {
  if (!refresco.startsWith(PREFIJO_REFRESCO)) {
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }
  const { data: cruda, error } = await supabaseAdmin()
    .from('mcp_oauth_token')
    .select(`id, cliente_id, familia, expira_en, revocado_en, tipo, ${EMBED_CLIENTE}`)
    .eq('token_hash', hashDeLlave(refresco))
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.refresco_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el token. Intenta de nuevo.' };
  }
  const data = cruda as unknown as {
    id: string; cliente_id: string; familia: string; expira_en: string; revocado_en: string | null; tipo: string; cliente: FilaCodigo['cliente'];
  } | null;
  if (!data || data.tipo !== 'refresco') return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  if (data.cliente_id !== clientId) return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  // 0440: el refresco de un cliente que ya no está aprobado no rota.
  if (!clienteAprobado(data.cliente)) {
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }

  // Vencido y sin usar: nada que tumbar. Un refresco YA ROTADO que reaparece sí sigue: la función de la base lo ve revocado y tumba la
  // familia entera (señal de robo, OAuth 2.1 §4.3.1), igual que cuando la identidad congelada en el token (flota, rol, cuenta activa) ya
  // no es la de `app_user` (AUDITORÍA FINAL 2026-08-29, HALLAZGO 1).
  if (data.revocado_en === null) {
    if (Date.parse(data.expira_en) <= Date.now()) return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
    // Por conexión, no por IP: los clientes hospedados salen todos por las mismas direcciones (F144).
    if (!(await rateLimit(`mcp:oauth:familia:${data.familia}`, TASA_ROTACION_FAMILIA, 60_000, { fallaCerrado: false }))) {
      return { ok: false, error: 'limite', detalle: `Máximo ${TASA_ROTACION_FAMILIA} renovaciones por minuto por conexión.` };
    }
  }
  return emitirPar({ fn: 'mcp_oauth_rotar_refresco', p_token: data.id }, REFRESCO_INVALIDO);
}

// ── Validar un acceso (el camino caliente de /api/mcp) ─────────────────────

export interface AccesoMcp {
  tokenId: string;
  tenantId: string;
  userId: string;
  userEmail: string | null;
  rol: string;
}

export type ResultadoAcceso = { ok: true; acceso: AccesoMcp } | FalloOauth;

const ACCESO_INVALIDO = 'Token inválido o expirado.';

export async function validarAcceso(token: string): Promise<ResultadoAcceso> {
  if (!token.startsWith(PREFIJO_ACCESO)) {
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }
  // AUDITORÍA 21 (modelo de datos), ALTO: `app_user:user_id(tenant_id, rol)`
  // revalida la identidad congelada del token EN LA MISMA CONSULTA, anclada a
  // la columna (regla de embeds del repo, `embeds_con_alias.test.ts` — sin
  // ancla, la FK compuesta que la 0271 le agregó a esta misma relación vuelve
  // ambiguo el embed a secas). Es DELIBERADAMENTE más ligera que la RPC
  // `mcp_oauth_usuario_vigente()` (0265, que solo corre en `refrescarTokens`
  // al rotar): no es un viaje extra a la base, es una columna más en la
  // consulta que este camino caliente YA hacía por cada llamada de
  // herramienta MCP. La FK compuesta de la 0271 ya impide que la fila NAZCA
  // desalineada; esto cierra la ventana que la FK no puede cerrar — un
  // `app_user` que cambia de tenant/rol DESPUÉS de emitido el token, sin que
  // nadie llame `revocar_mcp_oauth_usuario` — para que deje de servir en el
  // acto, no solo en el siguiente refresco.
  const { data: cruda, error } = await supabaseAdmin()
    .from('mcp_oauth_token')
    .select(`id, tipo, user_id, user_email, tenant_id, rol, expira_en, revocado_en, app_user:user_id(tenant_id, rol, activo), ${EMBED_CLIENTE}`)
    .eq('token_hash', hashDeLlave(token))
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.acceso_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el token. Intenta de nuevo.' };
  }
  const data = cruda as unknown as {
    id: string; tipo: string; user_id: string; user_email: string | null; tenant_id: string; rol: string; expira_en: string;
    revocado_en: string | null; app_user: { tenant_id: string; rol: string; activo?: boolean } | null; cliente: FilaCodigo['cliente'];
  } | null;
  if (!data || data.tipo !== 'acceso') return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  if (data.revocado_en !== null) return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  if (Date.parse(String(data.expira_en)) <= Date.now()) {
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }
  // A37-S07-02: el acceso de un cliente que ya no está `aprobado` (rechazado,
  // aunque la revocación de sus tokens haya fallado a medias) NO sirve. Falla
  // cerrado: sin embed, no — igual que el canje y el refresco (0440).
  if (!clienteAprobado(data.cliente)) {
    logger.warn('mcp.oauth.cliente_no_aprobado', { tokenId: String(data.id) });
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }
  // PostgREST devuelve un objeto (o null): la FK es de mcp_oauth_token HACIA app_user.
  const identidadActual = data.app_user;

  // AUDITORÍA 25, SEG-A1 (ALTO): la BAJA también cierra el token MCP.
  // `desactivarUsuario` escribe `activo=false`, banea en Auth, y la pantalla
  // promete que «su sesión quedó revocada». Las tres puertas de SEG-1 cumplen
  // —`getSessionTenant`, la RLS de la 0294 y el ban—, pero este camino no pasa
  // por ninguna: la baja NO mueve `tenant_id` ni `rol`, así que la revalidación
  // de identidad de abajo la daba por buena; y las herramientas leen con
  // service_role, que no pasa por RLS, así que el `and activo` de la 0294 nunca
  // se evalúa aquí. El refresco además ROTA y se renueva 60 días en cada uso.
  // Misma raíz que AGEN-C1 de esta ronda, y misma regla: solo el `false`
  // EXPLÍCITO da de baja, para que una base sin la 0294 no se quede sin MCP.
  if (identidadActual && identidadActual.activo === false) {
    logger.warn('mcp.oauth.usuario_de_baja', { tokenId: String(data.id) });
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }

  if (
    !identidadActual ||
    identidadActual.tenant_id !== data.tenant_id ||
    identidadActual.rol !== data.rol
  ) {
    // La fila del token ya no describe a `app_user` tal como es HOY: el
    // usuario se movió de flota, le cambiaron el rol, o (con la FK compuesta
    // de la 0271 ya en pie) esta rama ya casi no debería alcanzarse — y si se
    // alcanza, es la señal de que algo la sorteó.
    logger.warn('mcp.oauth.identidad_desalineada', { tokenId: String(data.id) });
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }

  // Sello de último uso: best-effort, igual que en `resolverLlave`.
  void supabaseAdmin()
    .from('mcp_oauth_token')
    .update({ ultimo_uso_en: new Date().toISOString() })
    .eq('id', data.id)
    .then(({ error: e }) => { if (e) logger.warn('mcp.oauth.sello', { err: e.message }); });

  return {
    ok: true,
    acceso: {
      tokenId: String(data.id),
      tenantId: String(data.tenant_id),
      userId: String(data.user_id),
      userEmail: (data.user_email as string) ?? null,
      rol: String(data.rol),
    },
  };
}

// ── La cola del superadmin: aprobar o rechazar clientes ────────────────────

export interface ClienteParaRevision {
  clientId: string;
  nombre: string | null;
  redirectUris: string[];
  anfitriones: string[];
  estado: EstadoCliente;
  creadoEn: string;
  /** `false` = nació aprobado por su dirección de retorno; nadie lo revisó. */
  aprobadoPorPersona: boolean;
  /**
   * Tokens OAuth vivos (acceso y refresco, sin revocar) que tiene este
   * cliente AHORA MISMO — AUDITORÍA ADVERSARIAL, HALLAZGO ALTO #1: el diálogo
   * de "Rechazar" decía QUE iba a revocar tokens, nunca A CUÁNTOS, así que
   * quien confirmaba no sabía el alcance real (potencialmente de varias
   * flotas que ya dieron consentimiento). Se cuenta ANTES de decidir —
   * decidir ya es irreversible — para que el diálogo lo diga explícito.
   */
  tokensVivos: number;
}

/** Cuántos tokens OAuth vivos tiene un cliente AHORA, sin revocar ninguno.
 *  `head: true` + `count: 'exact'`: PostgREST cuenta en la base y no manda
 *  NI UNA fila (mismo patrón que `admin/negocio.ts/contarFilas`) — y por eso
 *  tampoco choca con el recorte silencioso a 1,000 filas de PostgREST que
 *  advierte el CLAUDE.md del repo: un `head` nunca trae filas que recortar. */
async function contarTokensVivos(clientId: string): Promise<number> {
  const { count, error } = await supabaseAdmin()
    .from('mcp_oauth_token')
    .select('id', { count: 'exact', head: true })
    .eq('cliente_id', clientId)
    .is('revocado_en', null);
  if (error) throw new Error(`mcp.oauth.contar_tokens_vivos: ${error.message}`);
  if (typeof count !== 'number') {
    throw new Error('mcp.oauth.contar_tokens_vivos: PostgREST no devolvió el conteo — no se afirma un 0 que nadie midió.');
  }
  return count;
}

/** Concurrencia del conteo de respaldo (solo mientras la 0909 no esté aplicada). */
const CONCURRENCIA_CONTEO = 10;

/** Tokens vivos de varios clientes en UNA consulta agrupada (0909,
 *  `contar_tokens_mcp_vivos`). Un cliente sin tokens no aparece: es 0 medido
 *  por la base. Si la RPC aún no existe (migración sin aplicar: 42883 /
 *  PGRST202) cae al conteo por cliente de antes, acotado; cualquier otro fallo
 *  LANZA — no se afirma un 0 que nadie midió. */
async function contarTokensVivosDe(clientIds: string[]): Promise<Map<string, number>> {
  const vivos = new Map<string, number>();
  if (clientIds.length === 0) return vivos;
  const { data, error } = await supabaseAdmin().rpc('contar_tokens_mcp_vivos', { p_clientes: clientIds });
  if (!error) {
    for (const f of (data ?? []) as Array<{ cliente_id: string; vivos: number | string }>) {
      vivos.set(String(f.cliente_id), Number(f.vivos));
    }
    return vivos;
  }
  const codigo = (error as { code?: string }).code;
  if (codigo !== '42883' && codigo !== 'PGRST202') {
    throw new Error(`mcp.oauth.contar_tokens_vivos: ${error.message}`);
  }
  logger.warn('mcp.oauth.contar_tokens_sin_migracion_0909', { codigo });
  for (let i = 0; i < clientIds.length; i += CONCURRENCIA_CONTEO) {
    const lote = clientIds.slice(i, i + CONCURRENCIA_CONTEO);
    const cuentas = await Promise.all(lote.map((id) => contarTokensVivos(id)));
    lote.forEach((id, k) => vivos.set(id, cuentas[k]));
  }
  return vivos;
}

/** Clientes pendientes (los más nuevos primero, hasta 50). LANZA si la base falla: «no hay
 *  nada por revisar» pintado sobre una base caída es la mentira que evitamos.
 *  Trae también, por cliente, sus tokens vivos (ver `ClienteParaRevision`) con
 *  UN conteo agrupado, no uno por fila (A37-S60-09). */
export async function listarClientesPendientes(limite = TOPE_PENDIENTES): Promise<ClienteParaRevision[]> {
  return listarClientes('pendiente', limite);
}

/**
 * F66/F76: los clientes con acceso concedido, los más nuevos primero (hasta 50) y cuántos hay en total. Sin esta lista, un cliente aprobado
 * solo no se podía ver ni retirar. LANZA si la base falla, igual que la cola.
 */
export async function listarClientesAprobados(limite = TOPE_PENDIENTES): Promise<{ clientes: ClienteParaRevision[]; total: number }> {
  const clientes = await listarClientes('aprobado', limite);
  const { count, error } = await supabaseAdmin().from('mcp_oauth_cliente').select('id', { count: 'exact', head: true }).eq('estado', 'aprobado');
  if (error || typeof count !== 'number') throw new Error(`mcp_oauth_cliente: ${error?.message ?? 'PostgREST no devolvió el conteo'}`);
  return { clientes, total: count };
}

async function listarClientes(estado: 'pendiente' | 'aprobado', limite: number): Promise<ClienteParaRevision[]> {
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_cliente')
    .select('id, nombre, redirect_uris, estado, estado_por, creado_en')
    .eq('estado', estado)
    .order('creado_en', { ascending: false })
    .order('id')
    .limit(Math.max(1, Math.min(limite, TOPE_PENDIENTES)));
  if (error) throw new Error(`mcp_oauth_cliente: ${error.message}`);
  const filas = data ?? [];
  const vivos = await contarTokensVivosDe(filas.map((f) => String(f.id)));
  return filas.map((f) => {
    const uris = Array.isArray(f.redirect_uris) ? f.redirect_uris.map(String) : [];
    const clientId = String(f.id);
    return {
      clientId,
      nombre: (f.nombre as string) ?? null,
      redirectUris: uris,
      anfitriones: anfitrionesDe(uris),
      estado,
      creadoEn: String(f.creado_en),
      aprobadoPorPersona: estado === 'aprobado' && f.estado_por != null,
      tokensVivos: vivos.get(clientId) ?? 0,
    };
  });
}

/**
 * El superadmin decide. `rechazado` además REVOCA todo token vivo del cliente
 * (acceso y refresco): rechazar un cliente que ya tenía conexiones tiene que
 * cortarlas, no solo impedir las nuevas. Solo se decide sobre `pendiente` (o se
 * revierte un `aprobado` a `rechazado`); el UPDATE lleva la condición en la base.
 */
export async function decidirCliente(
  clientId: string,
  decision: 'aprobado' | 'rechazado',
  porUserId: string,
): Promise<{ ok: true; revocados: number } | FalloOauth> {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) {
    return { ok: false, error: 'no_valido', detalle: 'client_id desconocido.' };
  }
  const antes = decision === 'aprobado' ? ['pendiente', 'rechazado'] : ['pendiente', 'aprobado', 'rechazado'];
  const revocarVivos = () => supabaseAdmin()
    .from('mcp_oauth_token')
    .update({ revocado_en: new Date().toISOString() })
    .eq('cliente_id', clientId)
    .is('revocado_en', null)
    .select('id');
  let revocados = 0;
  if (decision === 'rechazado') {
    // A37-S07-02: PRIMERO se cortan los tokens vivos y SOLO después se marca el
    // cliente. Si la revocación falla, el cliente sigue `pendiente` (visible en
    // la cola) y el rechazo se puede reintentar; antes quedaba rechazado, fuera
    // de la pantalla, con accesos vivos hasta 8 h.
    const rev = await revocarVivos();
    if (rev.error) {
      logger.error('mcp.oauth.cliente_revocar_tokens', { err: rev.error.message });
      return { ok: false, error: 'no_disponible', detalle: 'No se pudieron revocar los tokens vivos del cliente; no se marcó como rechazado. Reintenta el rechazo.' };
    }
    revocados = rev.data?.length ?? 0;
  }
  const marcado = await supabaseAdmin()
    .from('mcp_oauth_cliente')
    .update({ estado: decision, estado_en: new Date().toISOString(), estado_por: porUserId })
    .eq('id', clientId)
    .in('estado', antes)
    .select('id');
  if (marcado.error) {
    logger.error('mcp.oauth.cliente_decision', { err: marcado.error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo guardar la decisión. Intenta de nuevo.' };
  }
  if (!marcado.data || marcado.data.length === 0) {
    return { ok: false, error: 'no_valido', detalle: 'El cliente no existe o ya tenía esa decisión.' };
  }
  if (decision === 'rechazado') {
    // Barrido final: cualquier token emitido entre la primera revocación y la
    // marca (el canje/refresco ya no emiten a un cliente no aprobado).
    const rev2 = await revocarVivos();
    if (rev2.error) {
      logger.error('mcp.oauth.cliente_revocar_tokens', { err: rev2.error.message });
      return { ok: false, error: 'no_disponible', detalle: 'El cliente quedó rechazado y sus accesos ya no validan, pero el barrido final de tokens falló; reintenta el rechazo.' };
    }
    revocados += rev2.data?.length ?? 0;
  }
  return { ok: true, revocados };
}
