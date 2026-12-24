// ═══════════════════════════════════════════════════════════════════════════
// PERFIL DE TENANT (mig. 0770) — la LECTURA y las PUERTAS del recorte.
//
// La LISTA de lo permitido vive en `visibilidad.ts` (RUTAS_PERFIL_CINCO_AGENTES
// y hermanas); aquí vive el dato (`tenant_perfil`) y los guardas que lo aplican
// en cada superficie del servidor:
//
//   · páginas y server actions → `exigirRutaDePerfil` (la llaman
//     `resolverTenantEfectivo` y `requireSessionTenant`),
//   · rutas de API de sesión   → `apiDenegadaPorPerfil` (la llama
//     `resolverTenantApi` y los endpoints de /api/dashboard),
//   · API /v1 por llave        → `apiDenegadaPorPerfil` (la llama `abrir`),
//   · chat y MCP               → `perfilRestringido`,
//   · crons                    → `tenantsSinPerfilParaCron` / `cronSaltaTenant`.
//
// CONTRATO: SIN FILA = comportamiento de siempre. CON FILA = lista cerrada.
// El perfil solo QUITA; nunca da.
//
// FALLA CERRADO EN LA LECTURA: si la tabla no se puede leer, NO se sabe si la
// flota tiene perfil; se usa el último valor conocido y, sin él, se asume el
// perfil restringido. Es la dirección segura: un bache de base oculta de más
// unos segundos, nunca enseña de más. Los errores no se cachean.
// ═══════════════════════════════════════════════════════════════════════════
import { redirect } from 'next/navigation';
import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { logger } from '@/lib/logger';
import { registrarApiNegada, registrarPaginaNegada } from '@/lib/seguridad/registro_acceso';
import { esperarRegistro } from '@/lib/seguridad/esperar_registro';
import {
  PERFILES_TENANT, rutaPermitidaEnPerfil, apiPermitidaEnPerfil, CRONS_PERFIL_CINCO_AGENTES,
  moduloProximamenteDeRuta, rutaProximamente, MODULOS_PROXIMAMENTE_PERFIL, inicioDe, puedeVerRuta,
  agenteProximamenteDeRuta, comoAgentesProximamente,
  type PerfilTenant, type ModuloPerfil,
} from './visibilidad';
import { esRolDeAgente, agenteDeRol, AGENTES_CLIENTE, type AgenteCliente } from './roles';

export type { PerfilTenant };

/** Cuánto vive una lectura en memoria. Corto a propósito: aplicar o quitar un perfil debe notarse en un minuto. */
export const TTL_PERFIL_MS = 30_000;

/** Perfil que se asume cuando no se pudo leer y no hay valor previo: el restrictivo. */
const PERFIL_SI_NO_SE_PUDO_LEER: PerfilTenant = 'cinco_agentes';

interface Entrada { perfil: PerfilTenant | null; hasta: number }
const cache = new Map<string, Entrada>();
const ultimoConocido = new Map<string, PerfilTenant | null>();

/** El ÚNICO punto de acceso a la tabla (un solo acceso directo: ver el techo de frontera_datos_guardiana). */
const tablaPerfil = () => supabaseAdmin().from('tenant_perfil');

/** Solo para pruebas. */
export function reiniciarCachePerfil(): void {
  cache.clear();
  ultimoConocido.clear();
}

function comoPerfil(valor: unknown): PerfilTenant | null {
  if (valor == null) return null;
  // Un valor que el código no conoce (la base ya lo rechaza con CHECK) NO se
  // trata como "sin perfil": se trata como restringido.
  return (PERFILES_TENANT as readonly string[]).includes(String(valor))
    ? (valor as PerfilTenant)
    : PERFIL_SI_NO_SE_PUDO_LEER;
}

/**
 * El perfil de una flota, o `null` si no tiene (comportamiento de siempre).
 * Cacheado por tenant (`TTL_PERFIL_MS`). Nunca lanza.
 */
export async function perfilDeTenant(
  tenantId: string | null | undefined,
  ahora: number = Date.now(),
  /** Qué asumir si la tabla no se puede leer y nunca se leyó: `restringir` (default: falla cerrado) o `permitir`
   *  (solo para el pipeline del chofer, cuya palanca es operativa y NO debe tumbarse por un bache — ver `interruptor_tenant.ts`). */
  siNoSePuedeLeer: 'restringir' | 'permitir' = 'restringir',
): Promise<PerfilTenant | null> {
  if (!tenantId) return null;
  const hit = cache.get(tenantId);
  if (hit && hit.hasta > ahora) return hit.perfil;
  try {
    const { data, error } = await tablaPerfil()
      .select('perfil')
      .eq('tenant_id', tenantId)
      .maybeSingle();
    // La tabla todavía no existe (la 0770 no se ha aplicado en esa base): sin
    // tabla no puede haber perfil, así que es "sin perfil", no un error. Sin esta
    // rama, desplegar el código antes que la migración restringiría a TODAS las
    // flotas por una tabla ausente.
    if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      cache.set(tenantId, { perfil: null, hasta: ahora + TTL_PERFIL_MS });
      return null;
    }
    if (error) throw new Error(error.message);
    const perfil = comoPerfil(data?.perfil);
    cache.set(tenantId, { perfil, hasta: ahora + TTL_PERFIL_MS });
    ultimoConocido.set(tenantId, perfil);
    return perfil;
  } catch (e) {
    logger.warn('perfil_tenant.ilegible', { tenantId, err: e instanceof Error ? e.message : String(e) });
    // Sin caché del error: el siguiente request reintenta.
    if (ultimoConocido.has(tenantId)) return ultimoConocido.get(tenantId) ?? null;
    return siNoSePuedeLeer === 'permitir' ? null : PERFIL_SI_NO_SE_PUDO_LEER;
  }
}

// ── Versión de interfaz (mig. `tenant_ui`) ─────────────────────────────────
// La BANDERA del rediseño vive aquí, junto a la lectura del perfil, para reutilizar el mismo
// punto de acceso a Supabase y la misma disciplina de caché (30 s por tenant). La RESOLUCIÓN
// (env, cookie del superadmin, fila) vive en `version_ui.ts`, que no toca la base.
//
// POR OMISIÓN (30-oct-2026, orden de Javier: v2 para TODAS las cuentas): SIN FILA = v2. Una fila `v1` es la salida
// explícita (opt-out) de una flota concreta. Antes de esa fecha la omisión era v1; el cambio es SOLO el valor de
// `VERSION_UI_POR_OMISION` (un commit aparte, fácil de revertir).
//
// FALLA HACIA LA OMISIÓN: ante un error de lectura se usa el último valor conocido y, sin él, la versión por omisión.
// Una tabla ausente (`42P01`/`PGRST205`: la migración aún no se aplica en esa base) es «sin fila». Los errores no se cachean.

export type VersionUiTenant = 'v1' | 'v2';

/** La interfaz de una flota SIN fila en `tenant_ui` (y la que se usa si la lectura falla sin valor previo). */
export const VERSION_UI_POR_OMISION: VersionUiTenant = 'v2';

interface EntradaUi { version: VersionUiTenant; hasta: number }
const cacheUi = new Map<string, EntradaUi>();
const ultimaUi = new Map<string, VersionUiTenant>();

/** El ÚNICO punto de acceso a `tenant_ui` (un solo acceso directo: ver el techo de frontera_datos_guardiana). La cadena
 *  lleva el filtro por tenant en la misma expresión: la prueba de aislamiento de consultas admin lo exige ahí. */
const leerFilaUi = (tenantId: string) => supabaseAdmin().from('tenant_ui').select('version').eq('tenant_id', tenantId).maybeSingle();

/** Solo para pruebas. */
export function reiniciarCacheUi(): void {
  cacheUi.clear();
  ultimaUi.clear();
}

/**
 * La versión de interfaz que la BASE dice para una flota (`VERSION_UI_POR_OMISION` si no hay fila, si no hay tenant o si
 * no se pudo leer; una fila `v1` es la salida explícita). Cacheada por tenant (`TTL_PERFIL_MS`). Nunca lanza. No mira
 * env ni cookies: eso es `version_ui.ts`.
 */
export async function versionUiDeTenant(
  tenantId: string | null | undefined,
  ahora: number = Date.now(),
): Promise<VersionUiTenant> {
  if (!tenantId) return VERSION_UI_POR_OMISION;
  const hit = cacheUi.get(tenantId);
  if (hit && hit.hasta > ahora) return hit.version;
  try {
    const { data, error } = await leerFilaUi(tenantId);
    if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      cacheUi.set(tenantId, { version: VERSION_UI_POR_OMISION, hasta: ahora + TTL_PERFIL_MS });
      return VERSION_UI_POR_OMISION;
    }
    if (error) throw new Error(error.message);
    // Solo un `v1` EXPLÍCITO es salida; sin fila (o un valor que el código no conoce: la base ya lo rechaza con CHECK) manda la omisión.
    const version: VersionUiTenant = data?.version === 'v1' ? 'v1' : VERSION_UI_POR_OMISION;
    cacheUi.set(tenantId, { version, hasta: ahora + TTL_PERFIL_MS });
    ultimaUi.set(tenantId, version);
    return version;
  } catch (e) {
    logger.warn('version_ui.ilegible', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return ultimaUi.get(tenantId) ?? VERSION_UI_POR_OMISION;
  }
}

/** ¿La flota tiene un perfil que la restringe? (chat, MCP y demás superficies de "todo o nada".) */
export async function perfilRestringido(tenantId: string | null | undefined): Promise<boolean> {
  return (await perfilDeTenant(tenantId)) !== null;
}

// ── «Próximamente» por flota (mig. 1038) ───────────────────────────────────
// Qué agentes de UNA flota se ven pero todavía no se operan. Misma disciplina que el perfil: caché de 30 s por tenant, una
// tabla ausente (la 1038 sin aplicar) es «ninguno», y ante un error se usa el último valor conocido y, sin él, se FALLA
// CERRADO: los seis agentes en «Próximamente» (un bache oculta de más unos segundos; nunca opera de más). Errores sin caché.

interface EntradaProx { agentes: readonly AgenteCliente[]; hasta: number }
const cacheProx = new Map<string, EntradaProx>();
const ultimoProx = new Map<string, readonly AgenteCliente[]>();

/** El ÚNICO punto de acceso a `tenant_agente_proximamente`; el filtro por tenant va en la misma expresión. */
const leerFilasProx = (tenantId: string) => supabaseAdmin().from('tenant_agente_proximamente').select('agente').eq('tenant_id', tenantId);

/** Solo para pruebas. */
export function reiniciarCacheProximamente(): void {
  cacheProx.clear();
  ultimoProx.clear();
}

/** Para /admin: lo que dice la base AHORA, sin caché. LANZA si no se puede leer: la pantalla lo dice en vez de enseñar un estado inventado. */
export async function leerAgentesProximamente(tenantId: string): Promise<readonly AgenteCliente[]> {
  const { data, error } = await acotada(leerFilasProx(tenantId), 'leerAgentesProximamente');
  if (error) throw new Error(`leerAgentesProximamente: ${error.message}`);
  return comoAgentesProximamente((data ?? []).map((f) => (f as { agente?: unknown }).agente));
}

/** Pone o quita «Próximamente» (1042): la función de la base deja en la bitácora a `actorId`, también al quitar. `false` = ya estaba así.
 *  Quien llama YA validó al superadmin. Las demás instancias toman el cambio al vencer su caché (`TTL_PERFIL_MS`). */
export async function fijarAgenteProximamente(tenantId: string, agente: AgenteCliente, proximamente: boolean, actorId: string): Promise<boolean> {
  const { data, error } = await acotada(supabaseAdmin().rpc('fijar_agente_proximamente', {
    p_tenant: tenantId, p_agente: agente, p_proximamente: proximamente, p_actor: actorId,
  }), 'fijarAgenteProximamente');
  if (error) throw new Error(`fijarAgenteProximamente: ${error.message}`);
  cacheProx.delete(tenantId);
  return data === true;
}

/** Los agentes en «Próximamente» para una flota (vacío = todos operan). Cacheado (`TTL_PERFIL_MS`). Nunca lanza. */
export async function agentesProximamenteDeTenant(
  tenantId: string | null | undefined,
  ahora: number = Date.now(),
): Promise<readonly AgenteCliente[]> {
  if (!tenantId) return [];
  const hit = cacheProx.get(tenantId);
  if (hit && hit.hasta > ahora) return hit.agentes;
  try {
    const { data, error } = await leerFilasProx(tenantId);
    if (error && (error.code === '42P01' || error.code === 'PGRST205')) {
      cacheProx.set(tenantId, { agentes: [], hasta: ahora + TTL_PERFIL_MS });
      return [];
    }
    if (error) throw new Error(error.message);
    const agentes = comoAgentesProximamente((data ?? []).map((f) => (f as { agente?: unknown }).agente));
    cacheProx.set(tenantId, { agentes, hasta: ahora + TTL_PERFIL_MS });
    ultimoProx.set(tenantId, agentes);
    return agentes;
  } catch (e) {
    logger.warn('agente_proximamente.ilegible', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return ultimoProx.get(tenantId) ?? AGENTES_CLIENTE;
  }
}

/**
 * ¿El módulo (`vigia` | `conductor`) está en «Próximamente» para esta flota? Es la puerta de las superficies que NO son
 * una ruta (el WhatsApp del chofer y del cliente): con el módulo en «Próximamente», NADA se envía, se escribe ni se lee de
 * ese módulo. Lo decide la lista por flota (1038) y, además, la lista global de código bajo perfil (vacía hoy). Si la lista no
 * se puede leer, falla CERRADO (ver `agentesProximamenteDeTenant`).
 */
export async function moduloEnStandBy(tenantId: string | null | undefined, modulo: ModuloPerfil): Promise<boolean> {
  if (modulo !== 'base' && (await agentesProximamenteDeTenant(tenantId)).includes(modulo)) return true;
  if (!MODULOS_PROXIMAMENTE_PERFIL.includes(modulo)) return false;
  return (await perfilDeTenant(tenantId)) !== null;
}

/**
 * PÁGINAS Y SERVER ACTIONS: si la flota tiene perfil y la ruta no está en su
 * lista, rebota a `/dashboard` (el Resumen, que SIEMPRE está en la lista — por
 * eso no hay bucle). Para `/dashboard` mismo no hace nada. Si la ruta es de un
 * módulo «próximamente» (A4/A5 en fase 1) va a su pantalla «Próximamente».
 *
 * Una server action de una pantalla en stand-by llama a `resolverTenantEfectivo`
 * o a `requireSessionTenant` con la ruta de su pantalla: este rebote la corta
 * antes de que toque un dato.
 *
 * `rol`, cuando se conoce (ambos callers lo pasan), afina el rebote con
 * `inicioDe(rol, perfil)` en vez del `/dashboard` fijo: para un rol que no ve
 * `operacion` —el contador, que solo ve `dinero`— `/dashboard` NO es una
 * pantalla que abra (`resolverTenantEfectivo` lo rebotaría de vuelta a su
 * casa), así que el `/dashboard` fijo producía un bucle de redirecciones
 * entre esa casa y este rebote (T-PER-02, hallazgo del 21-oct-2026). Sin
 * `rol` (callers que no lo tienen a mano) el destino sigue siendo
 * `/dashboard`, igual que siempre.
 */
const RUTA_AVISOS = '/dashboard/notificaciones';

/**
 * La casa de un rol de agente en ESTA flota: la de su agente, salvo que la flota lo tenga en «Próximamente» (1038); entonces sus
 * notificaciones. Sin esto, su casa (la pantalla del agente) mandaría a «Próximamente», cuya puerta (`/dashboard`) el rol no ve, y de
 * vuelta a su casa: un bucle de redirecciones.
 */
async function casaDeRolDeAgente(tenantId: string | null | undefined, rol: string, perfil: PerfilTenant | null): Promise<string> {
  const propio = agenteDeRol(rol);
  if (propio && (await agentesProximamenteDeTenant(tenantId)).includes(propio)) return RUTA_AVISOS;
  return inicioDe(rol, perfil);
}

export async function exigirRutaDePerfil(tenantId: string | null | undefined, destino: string, rol?: string): Promise<void> {
  const perfil = await perfilDeTenant(tenantId);
  // Roles de agente (0949, 1037): además de la lista del perfil, SU lista cerrada, con o sin perfil. `requireSessionTenant` llama a
  // esta función desde las server actions de pantallas que no pasan por `resolverTenantEfectivo` (el otro sitio que compara rol y
  // ruta): aquí también se cierra.
  if (rol && esRolDeAgente(rol) && !puedeVerRuta(rol, destino, perfil)) {
    // `info`, no `warn`: negar una ruta que el perfil no abre es el camino esperado (no una falla). `warn` sale por console.error, que en
    // desarrollo Next reenvía a la consola del navegador como error en cada redirección, y en producción además va a Sentry.
    logger.info('perfil_tenant.ruta_negada_rol_agente', { tenantId, destino, rol });
    redirect(await casaDeRolDeAgente(tenantId, rol, perfil));
  }
  if (perfil && !rutaPermitidaEnPerfil(perfil, destino)) {
    logger.info('perfil_tenant.ruta_negada', { tenantId, destino }); // esperado: la cobertura queda en registrarPaginaNegada
    // CT-SEG-11: la pantalla negada por el perfil de la flota deja fila de cobertura (se espera con tope corto; fail-closed aunque falle).
    await esperarRegistro(registrarPaginaNegada({ ruta: destino, rol: rol ?? 'desconocido', causa: 'perfil', tenantId }));
    redirect(rol ? inicioDe(rol, perfil) : '/dashboard');
  }
  // «Próximamente» por flota (1038), con o sin perfil: el agente se ve pero no se opera. La página real y sus server actions se
  // cortan aquí, antes de tocar un dato, y se sirve la pantalla única «Próximamente» (sin datos, sin acciones).
  const agente = agenteProximamenteDeRuta(destino, await agentesProximamenteDeTenant(tenantId));
  if (agente) {
    logger.info('perfil_tenant.ruta_proximamente', { tenantId, destino, modulo: agente });
    // Un rol de agente no abre la pantalla «Próximamente» (su puerta es `/dashboard`, que no ve): va a sus notificaciones, y su menú
    // enseña el agente con la etiqueta «Próximamente», sin enlace.
    redirect(rol && esRolDeAgente(rol) ? RUTA_AVISOS : rutaProximamente(agente));
  }
  // La lista global de código (fase 1 del perfil; vacía desde el 18-oct-2026).
  const proximamente = perfil ? moduloProximamenteDeRuta(perfil, destino) : null;
  if (proximamente) {
    logger.info('perfil_tenant.ruta_proximamente', { tenantId, destino, modulo: proximamente });
    redirect(rutaProximamente(proximamente));
  }
}

/**
 * API (sesión o llave): ¿esta ruta está negada para la flota? `true` = negar.
 * Sin perfil siempre `false`. Con perfil, solo pasa lo que `apiPermitidaEnPerfil`
 * declara; una ruta nueva sin clasificar se niega.
 */
export async function apiDenegadaPorPerfil(tenantId: string | null | undefined, pathname: string): Promise<boolean> {
  const perfil = await perfilDeTenant(tenantId);
  if (!perfil) return false;
  if (apiPermitidaEnPerfil(perfil, pathname)) return false;
  logger.warn('perfil_tenant.api_negada', { tenantId, pathname });
  // CT-SEG-11: una API negada por el perfil deja fila de cobertura en evento_seguridad (best-effort, no espera).
  void registrarApiNegada({ tenantId, pathname, causa: 'perfil' });
  return true;
}

/** Respuesta estándar de una API negada por el perfil. */
export const MOTIVO_PERFIL_API = 'Esta parte del producto no está incluida en el plan de tu cuenta.';

/**
 * Para los endpoints que arman su propia respuesta (`/api/dashboard/*`, chat):
 * devuelve la 403 lista para regresar, o `null` si el perfil no niega la ruta.
 * `url` es la de la petición (`req.url`).
 */
export async function respuestaSiPerfilNiegaApi(tenantId: string | null | undefined, url: string): Promise<NextResponse | null> {
  if (!(await apiDenegadaPorPerfil(tenantId, new URL(url).pathname))) return null;
  return NextResponse.json({ error: MOTIVO_PERFIL_API }, { status: 403 });
}

// ── Crons ──────────────────────────────────────────────────────────────────

/** El nombre de un cron a partir de su ruta (`/api/cron/vigia` → `vigia`; `/api/cron/facturar/cola` → `facturar`). */
export function nombreDeCron(pathname: string): string {
  const m = /^\/api\/cron\/([^/?#]+)/.exec(pathname);
  return m ? m[1] : pathname;
}

/** ¿Este cron sigue corriendo para las flotas con perfil? (Los de A1–A3 y la plomería, sí; los de «próximamente», no.) */
export function cronAplicaAPerfil(nombreCron: string): boolean {
  return CRONS_PERFIL_CINCO_AGENTES.includes(nombreCron);
}

/**
 * Los tenants con perfil que el cron `nombreCron` debe SALTAR: vacío si el cron
 * es de los permitidos. Se lee UNA vez por corrida. Si la tabla no se puede
 * leer, el cron de stand-by NO corre para nadie esa vuelta (lanza): es un
 * barrido periódico y el siguiente tick reintenta; correr de más sería la
 * dirección insegura.
 */
export async function tenantsConPerfilASaltar(nombreCron: string): Promise<Set<string>> {
  if (cronAplicaAPerfil(nombreCron)) return new Set();
  return tenantsConPerfil();
}

/**
 * TODAS las flotas con perfil, sin mirar el nombre del cron: para los crons
 * MIXTOS (`escalar` corre la escalación del conductor, que sigue viva, y la
 * cobranza y las reglas, que no) — ahí cada sección de stand-by pide esta lista
 * y se salta a esas flotas. Lanza si no puede leer la tabla (falla cerrado). Una
 * tabla que aún no existe (0770 sin aplicar) es "ninguna flota con perfil".
 *
 * AUDITORÍA del orquestador (hallazgo medio): esta era la única consulta de
 * TODA la ruta `/api/cron/escalar` sin `acotada()` — la misma clase de bug que
 * colgó un cron entero (AUDITORÍA 8, ALTO REINCIDENTE, `presupuesto.ts:243-247`).
 * Sin el techo fino de 8 s, un cuelgue aquí solo lo paraba el backstop GLOBAL
 * de 25 s del cliente de Supabase — once segundos más de exposición que el
 * resto del cron, por una consulta que además se repite 3 veces por corrida
 * (ver el caché en `cron/escalar/route.ts`).
 */
export async function tenantsConPerfil(): Promise<Set<string>> {
  const { data, error } = await acotada(tablaPerfil().select('tenant_id'), 'perfil_tenant.tenants_con_perfil');
  if (error && (error.code === '42P01' || error.code === 'PGRST205')) return new Set();
  if (error) throw new Error(`perfil_tenant: no se pudo leer la lista de flotas con perfil (${error.message})`);
  return new Set((data ?? []).map((f) => String(f.tenant_id)));
}

/** Atajo para los crons que iteran flotas: `lista.filter(saltar.has…)`. */
export function sinTenantsDePerfil<T>(filas: readonly T[], saltar: ReadonlySet<string>, idDe: (f: T) => string): T[] {
  if (saltar.size === 0) return [...filas];
  return filas.filter((f) => !saltar.has(idDe(f)));
}
