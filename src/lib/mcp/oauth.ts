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
//     de Claude o ChatGPT se registra una vez, al darlo de alta: el techo está muy por encima de ese uso real. Con el
//     techo lleno no se le cierra la puerta a quien ya se registró: si hay un alta automática de las últimas 24 h con el
//     MISMO nombre y las MISMAS redirect_uris, se le reutiliza (un cliente público no tiene secreto: dos registros idénticos
//     son intercambiables) y no se suma otra fila; solo un cliente NUEVO se queda fuera, con 503.
//
// Residual que se acepta y se avisa (visible, una vez por minuto): sin una credencial de quien se registra no hay forma de
// distinguir al legítimo del que no lo es, así que quien llene un techo puede dejar sin cupo a los registros NUEVOS de ese
// tipo mientras dure. A los pendientes el superadmin los ve todos (caben en la cola) y los rechaza para liberar cupo.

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
 * Libera cupo en la cola: marca `rechazado` lo pendiente que nadie revisó en 7 días y que NO tiene ningún token (un
 * pendiente con tokens es un cliente de antes de la 0440 que el superadmin aún tiene que decidir: ese no se toca). Si
 * no se puede asegurar que un candidato no tiene tokens, no se toca nada. Devuelve cuántos liberó.
 */
async function liberarPendientesViejos(): Promise<number> {
  const db = supabaseAdmin();
  const corte = new Date(Date.now() - VIDA_PENDIENTE_SIN_REVISAR_MS).toISOString();
  const { data: viejos, error: errViejos } = await db
    .from('mcp_oauth_cliente')
    .select('id')
    .eq('estado', 'pendiente')
    .lt('creado_en', corte)
    .order('creado_en', { ascending: true })
    .order('id')
    .limit(LOTE_LIBERACION);
  if (errViejos || !viejos || viejos.length === 0) return 0;
  const ids = viejos.map((f) => String(f.id));

  const LIMITE_FILAS_DE_TOKEN = 1_000; // el tope por omisión de PostgREST: llegar a él es «quizá faltan filas», no «no hay más»
  const { data: conToken, error: errToken } = await db
    .from('mcp_oauth_token')
    .select('cliente_id')
    .in('cliente_id', ids)
    // orden-no-importa: solo se pregunta si ALGÚN token pertenece a esos clientes; al llegar al tope no se actúa y debajo del tope vienen todas las filas
    .limit(LIMITE_FILAS_DE_TOKEN);
  if (errToken || !conToken || conToken.length >= LIMITE_FILAS_DE_TOKEN) return 0;
  const usados = new Set(conToken.map((f) => String(f.cliente_id)));
  const liberables = ids.filter((id) => !usados.has(id));
  if (liberables.length === 0) return 0;

  const { data: hechos, error: errActualizar } = await db
    .from('mcp_oauth_cliente')
    .update({ estado: 'rechazado', estado_en: new Date().toISOString() })
    .in('id', liberables)
    .eq('estado', 'pendiente')
    .select('id');
  if (errActualizar) {
    logger.error('mcp.oauth.registro_liberar', { err: errActualizar.message });
    return 0;
  }
  return hechos?.length ?? 0;
}

/**
 * Un alta automática de las últimas 24 h con el MISMO nombre y las MISMAS redirect_uris, en el mismo orden (o `null`).
 * Solo se mira lo nacido `aprobado` sin decisión humana: lo que un superadmin rechazó o aprobó a mano no se reutiliza.
 * Ventana de 24 h: así la fila reutilizada nunca está cerca de la purga de 90 días de los clientes sin tokens.
 */
async function altaAutomaticaEquivalente(nombre: string | null, uris: readonly string[]): Promise<ClienteRegistrado | null> {
  const desde = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const base = supabaseAdmin()
    .from('mcp_oauth_cliente')
    .select('id, nombre, redirect_uris')
    .eq('estado', 'aprobado')
    .is('estado_por', null)
    .gte('creado_en', desde);
  const { data, error } = await (nombre === null ? base.is('nombre', null) : base.eq('nombre', nombre))
    .order('creado_en', { ascending: false })
    .order('id')
    .limit(200);
  if (error || !Array.isArray(data)) return null;
  const igual = data.find((f) => {
    const guardadas: unknown = f.redirect_uris;
    return Array.isArray(guardadas) && guardadas.length === uris.length && guardadas.every((u, i) => u === uris[i]);
  });
  return igual ? { clientId: String(igual.id), nombre, redirectUris: [...uris], estado: 'aprobado' } : null;
}

/** El aviso de un registro sin cupo: lo puede provocar CUALQUIERA, así que el nivel visible (Sentry) sale una vez por ventana. */
function avisarSinCupo(cola: 'pendientes' | 'aprobados_automaticos', tope: number): void {
  const datos = { cola, tope };
  if (tocaAvisoVisible(`mcp.oauth.registro_sin_cupo.${cola}`)) logger.warn('mcp.oauth.registro_sin_cupo', datos);
  else logger.info('mcp.oauth.registro_sin_cupo', datos);
}

/** ¿Cabe un cliente más de este estado? Falla CERRADO: si no se puede medir, no se registra. `reutilizar` = ya hay uno idéntico: no se inserta otro. */
async function hayCupoParaRegistrar(
  estado: EstadoCliente,
  nombre: string | null,
  uris: readonly string[],
): Promise<{ ok: true; reutilizar?: ClienteRegistrado } | FalloOauth> {
  const saturado: FalloOauth = { ok: false, error: 'no_disponible', detalle: 'El registro de clientes está saturado en este momento. Intenta de nuevo más tarde.' };
  if (estado === 'aprobado') {
    const n = await contarClientes('aprobados_automaticos');
    if (n === null) return NO_SE_PUDO_REGISTRAR;
    if (n < TOPE_APROBADOS_POR_HORA) return { ok: true };
    avisarSinCupo('aprobados_automaticos', TOPE_APROBADOS_POR_HORA);
    const igual = await altaAutomaticaEquivalente(nombre, uris);
    return igual ? { ok: true, reutilizar: igual } : saturado;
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
  return saturado;
}

export async function registrarCliente(nombre: unknown, redirectUris: unknown): Promise<ResultadoRegistro> {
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
    .select('id, nombre, redirect_uris, estado')
    .eq('id', clientId)
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.cliente_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo leer el registro del cliente. Intenta de nuevo.' };
  }
  if (!data) return { ok: false, error: 'no_valido', detalle: 'client_id desconocido.' };
  const uris = Array.isArray(data.redirect_uris) ? data.redirect_uris.map(String) : [];
  // Fallar cerrado: cualquier valor que no sea EXACTAMENTE un estado conocido
  // (columna ausente en una base sin la 0440 incluida) cuenta como pendiente.
  const estado: EstadoCliente = data.estado === 'aprobado' || data.estado === 'rechazado' ? data.estado : 'pendiente';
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

export type ResultadoCanje = { ok: true; tokens: ParTokens } | FalloOauth;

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
  /** 0440: el embed del cliente. Ausente o distinto de 'aprobado' = se niega. */
  cliente?: { estado?: unknown } | Array<{ estado?: unknown }> | null;
}

/** ¿El cliente del embed está aprobado? Falla cerrado: sin embed, no. */
function clienteAprobado(c: FilaCodigo['cliente']): boolean {
  const uno = Array.isArray(c) ? c[0] : c;
  return uno?.estado === 'aprobado';
}

async function emitirPar(
  f: Pick<FilaCodigo, 'cliente_id' | 'user_id' | 'user_email' | 'tenant_id' | 'rol' | 'familia'>,
): Promise<ResultadoCanje> {
  const acceso = secreto(PREFIJO_ACCESO);
  const refresco = secreto(PREFIJO_REFRESCO);
  const ahora = Date.now();
  const base = {
    cliente_id: f.cliente_id,
    user_id: f.user_id,
    user_email: f.user_email,
    tenant_id: f.tenant_id,
    rol: f.rol,
    familia: f.familia,
  };
  const { error } = await supabaseAdmin().from('mcp_oauth_token').insert([
    { ...base, token_hash: hashDeLlave(acceso), tipo: 'acceso', expira_en: new Date(ahora + ACCESO_TTL_MS).toISOString() },
    { ...base, token_hash: hashDeLlave(refresco), tipo: 'refresco', expira_en: new Date(ahora + REFRESCO_TTL_MS).toISOString() },
  ]);
  if (error) {
    logger.error('mcp.oauth.token_emision', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudieron emitir los tokens. Intenta de nuevo.' };
  }
  return {
    ok: true,
    tokens: { acceso, refresco, expiraEnSegundos: Math.floor(ACCESO_TTL_MS / 1000), scope: SCOPE_LECTURA },
  };
}

/** Revoca la familia entera. Best-effort: se usa al detectar reuso, y el
 *  fallo se loguea sin tumbar la respuesta (que ya va a ser un 401). */
async function revocarFamilia(familia: string, motivo: string): Promise<void> {
  const { error } = await supabaseAdmin()
    .from('mcp_oauth_token')
    .update({ revocado_en: new Date().toISOString() })
    .eq('familia', familia)
    .is('revocado_en', null);
  if (error) logger.error('mcp.oauth.revocar_familia', { motivo, err: error.message });
  else logger.warn('mcp.oauth.familia_revocada', { motivo });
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
    .select('id, cliente_id, user_id, user_email, tenant_id, rol, redirect_uri, code_challenge, resource, familia, expira_en, usado_en, cliente:cliente_id(estado)')
    .eq('codigo_hash', hashDeLlave(codigo))
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.canje_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el código. Intenta de nuevo.' };
  }
  if (!data) return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  const fila = data as FilaCodigo;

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
    if (pruebaDelReuso) await revocarFamilia(fila.familia, 'codigo_reusado');
    else logger.warn('mcp.oauth.reuso_sin_prueba', { cliente: fila.cliente_id === clientId ? 'ok' : 'distinto' });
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

  // Marcar usado con la condición EN la base: dos canjes simultáneos del mismo
  // código compiten por este UPDATE y solo uno encuentra la fila con
  // `usado_en` null. El perdedor recibe cero filas y se niega.
  const selloUso = new Date().toISOString();
  const marcado = await supabaseAdmin()
    .from('mcp_oauth_codigo')
    .update({ usado_en: selloUso })
    .eq('id', fila.id)
    .is('usado_en', null)
    .select('id');
  if (marcado.error) {
    logger.error('mcp.oauth.canje_marca', { err: marcado.error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo canjear el código. Intenta de nuevo.' };
  }
  if (!marcado.data || marcado.data.length === 0) {
    await revocarFamilia(fila.familia, 'codigo_carrera');
    return { ok: false, error: 'no_valido', detalle: CANJE_INVALIDO };
  }

  // Limpieza best-effort de códigos ya inservibles (expirados hace más de un
  // día). No condiciona la respuesta.
  void supabaseAdmin()
    .from('mcp_oauth_codigo')
    .delete()
    .lt('expira_en', new Date(Date.now() - 24 * 60 * 60_000).toISOString())
    .then(({ error: e }) => { if (e) logger.warn('mcp.oauth.limpieza_codigos', { err: e.message }); });

  const par = await emitirPar(fila);

  // BAJO-308 (auditoría 25): mismo BE-18 que `refrescarTokens`, aplicado a la
  // mitad del archivo que la 24 no revisó. Si `emitirPar` falla (parpadeo del
  // insert), el código ya quedó quemado (`usado_en` puesto arriba) y el 503
  // que el RFC le dice al cliente que puede reintentar entraba por el camino
  // de "código reusado": `revocarFamilia` de una familia que nunca emitió
  // nada, e `invalid_grant` — el contralor tiene que rehacer el flujo de
  // autorización completo. Se destraba SOLO si sigue siendo el sello que
  // pusimos aquí (`usado_en` = `selloUso`): si otro canje ganó la carrera en
  // medio, no se toca nada.
  if (!par.ok) {
    const vuelta = await supabaseAdmin()
      .from('mcp_oauth_codigo')
      .update({ usado_en: null })
      .eq('id', fila.id)
      .eq('usado_en', selloUso)
      .select('id');
    if (vuelta.error) {
      logger.error('mcp.oauth.canje_sin_deshacer', { err: vuelta.error.message });
    } else if (!vuelta.data || vuelta.data.length === 0) {
      logger.warn('mcp.oauth.canje_sin_deshacer', { motivo: 'la fila ya no traía nuestro sello' });
    }
  }
  return par;
}

// ── El refresco: rotación con detección de reuso ───────────────────────────

const REFRESCO_INVALIDO = 'El token de refresco no es válido, ya rotó o expiró. Vuelve a conectar Likida desde tu cliente.';

export async function refrescarTokens(refresco: string, clientId: string): Promise<ResultadoCanje> {
  if (!refresco.startsWith(PREFIJO_REFRESCO)) {
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_token')
    .select('id, cliente_id, user_id, user_email, tenant_id, rol, familia, expira_en, revocado_en, tipo, cliente:cliente_id(estado)')
    .eq('token_hash', hashDeLlave(refresco))
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.refresco_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el token. Intenta de nuevo.' };
  }
  if (!data || data.tipo !== 'refresco') return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  if (data.cliente_id !== clientId) return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  // 0440: el refresco de un cliente que ya no está aprobado no rota.
  if (!clienteAprobado(data.cliente as FilaCodigo['cliente'])) {
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }

  // Un refresco YA ROTADO que vuelve a aparecer es la señal de robo: tumba la
  // familia entera (OAuth 2.1 §4.3.1).
  if (data.revocado_en !== null) {
    await revocarFamilia(String(data.familia), 'refresco_reusado');
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }
  if (Date.parse(String(data.expira_en)) <= Date.now()) {
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }

  // AUDITORÍA FINAL 2026-08-29, HALLAZGO 1: la identidad congelada en el
  // token (tenant_id, rol) puede llevar meses sin ser cierta — un usuario
  // dado de baja o con el rol cambiado en `app_user` no borra su fila (el FK
  // cascade sí la borraría, pero nada en el producto hace la baja hoy). Sin
  // esto, cada rotación renovaba el refresco otros 60 días para siempre.
  // Se revalida contra la base ANTES de rotar, y un desajuste se trata
  // EXACTAMENTE como el reuso de un refresco: se tumba la familia entera y
  // se contesta el mismo `invalid_grant` (mcp_oauth_usuario_vigente, 0265).
  const vigente = await supabaseAdmin().rpc('mcp_oauth_usuario_vigente', {
    p_user_id: data.user_id,
    p_tenant_id: data.tenant_id,
    p_rol: data.rol,
  });
  if (vigente.error) {
    logger.error('mcp.oauth.revalidacion', { err: vigente.error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el usuario. Intenta de nuevo.' };
  }
  if (vigente.data !== true) {
    await revocarFamilia(String(data.familia), 'usuario_no_vigente');
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }

  // Rotar = revocar ESTE refresco con condición en la base (mismo patrón de
  // carrera que el canje del código) y emitir el par nuevo.
  const selloRotacion = new Date().toISOString();
  const marcado = await supabaseAdmin()
    .from('mcp_oauth_token')
    .update({ revocado_en: selloRotacion })
    .eq('id', data.id)
    .is('revocado_en', null)
    .select('id');
  if (marcado.error) {
    logger.error('mcp.oauth.refresco_marca', { err: marcado.error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo rotar el token. Intenta de nuevo.' };
  }
  if (!marcado.data || marcado.data.length === 0) {
    await revocarFamilia(String(data.familia), 'refresco_carrera');
    return { ok: false, error: 'no_valido', detalle: REFRESCO_INVALIDO };
  }

  const par = await emitirPar({
    cliente_id: String(data.cliente_id),
    user_id: String(data.user_id),
    user_email: (data.user_email as string) ?? null,
    tenant_id: String(data.tenant_id),
    rol: String(data.rol),
    familia: String(data.familia),
  });

  // AUDITORÍA 24, BE-18: el refresco viejo quedaba revocado aunque el par
  // nuevo NO llegara a existir. El cliente recibía `no_disponible` (503),
  // reintentaba con el ÚNICO refresco que tiene —el viejo—, y arriba lo leía
  // como reuso: `revocarFamilia('refresco_reusado')` e `invalid_grant`. Un
  // parpadeo de la base le costaba al contralor reautorizar el MCP desde el
  // panel, justo lo contrario de lo que promete `token/route.ts`.
  //
  // El insert de `emitirPar` es UNA sola sentencia de dos renglones: si falló,
  // no hay par nuevo y devolver el refresco viejo a la vida no deja dos
  // refrescos vivos. Se devuelve SOLO si sigue siendo el que revocamos aquí
  // (`revocado_en` = el sello que pusimos): si otra rotación ganó la carrera
  // en medio, no se toca nada.
  if (!par.ok) {
    const vuelta = await supabaseAdmin()
      .from('mcp_oauth_token')
      .update({ revocado_en: null })
      .eq('id', data.id)
      .eq('revocado_en', selloRotacion)
      .select('id');
    if (vuelta.error) {
      logger.error('mcp.oauth.rotacion_sin_deshacer', { err: vuelta.error.message });
    } else if (!vuelta.data || vuelta.data.length === 0) {
      logger.warn('mcp.oauth.rotacion_sin_deshacer', { motivo: 'la fila ya no traía nuestro sello' });
    }
  }
  return par;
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
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_token')
    .select('id, tipo, user_id, user_email, tenant_id, rol, expira_en, revocado_en, app_user:user_id(tenant_id, rol, activo), cliente:cliente_id(estado)')
    .eq('token_hash', hashDeLlave(token))
    .maybeSingle();
  if (error) {
    logger.error('mcp.oauth.acceso_lectura', { err: error.message });
    return { ok: false, error: 'no_disponible', detalle: 'No se pudo verificar el token. Intenta de nuevo.' };
  }
  if (!data || data.tipo !== 'acceso') return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  if (data.revocado_en !== null) return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  if (Date.parse(String(data.expira_en)) <= Date.now()) {
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }
  // A37-S07-02: el acceso de un cliente que ya no está `aprobado` (rechazado,
  // aunque la revocación de sus tokens haya fallado a medias) NO sirve. Falla
  // cerrado: sin embed, no — igual que el canje y el refresco (0440).
  if (!clienteAprobado(data.cliente as FilaCodigo['cliente'])) {
    logger.warn('mcp.oauth.cliente_no_aprobado', { tokenId: String(data.id) });
    return { ok: false, error: 'no_valido', detalle: ACCESO_INVALIDO };
  }
  // supabase-js sin tipos generados infiere el embed como arreglo por
  // default; en runtime, PostgREST devuelve un objeto (o null) porque la FK
  // es de mcp_oauth_token HACIA app_user (muchos-a-uno) — de ahí el paso por
  // `unknown` que el propio compilador pide.
  const identidadActual = data.app_user as unknown as { tenant_id: string; rol: string; activo?: boolean } | null;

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
  const { data, error } = await supabaseAdmin()
    .from('mcp_oauth_cliente')
    .select('id, nombre, redirect_uris, estado, creado_en')
    .eq('estado', 'pendiente')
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
      estado: 'pendiente' as const,
      creadoEn: String(f.creado_en),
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
