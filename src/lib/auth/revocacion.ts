import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { DatoInvalido, datoInvalido } from '@/lib/likida/errores';
import { logger } from '@/lib/logger';

// ═══════════════════════════════════════════════════════════════════════════
// LA REVOCACIÓN COMPLETA DE UNA CUENTA — un solo lugar (escaneo 24-dic-2026: F6, F10, F11, F41, F62, F91).
//
// Una cuenta de Likida puede dejar vivas CINCO clases de acceso, y ninguna depende de las demás: sesiones de Auth, conexiones MCP (tokens y
// códigos sin canjear), llaves de API que emitió, el secreto del GPS y la llave del buzón de peajes. Cada pantalla cortaba un subconjunto
// distinto. Aquí se cortan todas las que tocan, cada una por separado (que falle una no detiene a las otras) y se devuelve qué pasó con cada
// una: quien llama lo DICE, nunca afirma un éxito que no ocurrió.
//
// ── LAS INTEGRACIONES VIVAS NO SE CORTAN SOLAS ───────────────────────────
// Las llaves personales (`operacion`, `dinero`, `administracion`) y las de ingesta que nadie ha usado se revocan siempre. Pero una llave de
// ingesta EN USO, el secreto del GPS y el buzón son la operación de la flota: cortarlos sin aviso la detiene. Para esas, quien da la baja
// decide una por una, viendo la lista con su último uso (`exigirDecision`); lo que conserve queda en la bitácora y en el mensaje.
// ═══════════════════════════════════════════════════════════════════════════

/** Un ban «para siempre» en la unidad que GoTrue entiende (100 años). */
export const BAN_PERMANENTE = '876600h';

/** El área de `tenant_api_key` que usa un sistema del cliente para mandar datos, no una persona para leerlos. */
const AREA_INTEGRACION = 'ingesta_liquidaciones';
/** Más integraciones que esto no se pueden decidir en una pantalla: se detiene en vez de decidir sobre una lista incompleta. */
const TOPE_INTEGRACIONES = 300;

export interface IntegracionViva {
  /** Identidad estable para el formulario: `llave:<id>`, `gps:<flota>` o `buzon:<flota>`. */
  id: string;
  tipo: 'llave' | 'gps' | 'buzon';
  tenantId: string;
  /** El nombre de la llave; `null` en el GPS y el buzón. */
  nombre: string | null;
  /** El nombre de la flota, solo cuando la lista abarca varias (personal de Likida). */
  flota: string | null;
  ultimoUsoEn: string | null;
}

export interface DecisionIntegraciones {
  /** Las que la pantalla le enseñó a quien decide. */
  vistas: string[];
  /** De esas, las que pidió cortar. */
  cortar: string[];
}

export function leerDecisionIntegraciones(fd: FormData): DecisionIntegraciones {
  const lista = (campo: string) => fd.getAll(campo).map(String).filter(Boolean).slice(0, TOPE_INTEGRACIONES);
  return { vistas: lista('integracion_vista'), cortar: lista('integracion_cortar') };
}

/** Falta que alguien decida qué hacer con integraciones en uso. No se tocó nada todavía. */
export class FaltaDecisionIntegraciones extends DatoInvalido {
  constructor(public readonly integraciones: IntegracionViva[]) {
    const base = datoInvalido('usuarios_escri.decide_integraciones', { n: integraciones.length });
    super(base.message, base.clave, base.vars);
    this.name = 'DatoInvalido';
  }
}

/** Para el `catch` de una acción de servidor: la lista viaja junto al error y la ficha la pinta con sus casillas. */
export function integracionesPorDecidir(e: unknown): { integraciones?: IntegracionViva[] } {
  return e instanceof FaltaDecisionIntegraciones ? { integraciones: e.integraciones } : {};
}

/** LANZA si alguna integración viva no estaba en la lista que se enseñó (nueva, o sin decisión alguna). */
export function exigirDecision(integraciones: IntegracionViva[], decision?: DecisionIntegraciones): void {
  const vistas = new Set(decision?.vistas ?? []);
  if (integraciones.some((i) => !vistas.has(i.id))) throw new FaltaDecisionIntegraciones(integraciones);
}

type Fila = Record<string, unknown>;
const filas = (data: unknown): Fila[] => (Array.isArray(data) ? (data as Fila[]) : []);
const texto = (v: unknown): string | null => (v == null ? null : String(v));

/**
 * Las integraciones vivas que esta cuenta emitió o cuyo secreto pudo ver. `tenantId` nulo = personal de Likida: todas las flotas.
 * LANZA si la base no contesta: sin la lista no hay decisión posible, y dar la baja a ciegas dejaría accesos vivos sin decirlo.
 */
export async function integracionesVivas(p: { usuarioId: string; tenantId: string | null; rol: string }): Promise<IntegracionViva[]> {
  const db = supabaseAdmin();
  const salida: IntegracionViva[] = [];

  const llaves = db.from('tenant_api_key').select('id, tenant_id, nombre, area, ultimo_uso_en, expira_en')
    .eq('creada_por', p.usuarioId).is('revocada_en', null);
  const rl = await acotada((p.tenantId ? llaves.eq('tenant_id', p.tenantId) : llaves).order('id').limit(TOPE_INTEGRACIONES), 'revocacion.llaves');
  if (rl.error) throw new Error(`revocacion.llaves: ${rl.error.message}`);
  const ahora = Date.now();
  for (const l of filas(rl.data)) {
    const vence = texto(l.expira_en);
    const enUso = l.area === AREA_INTEGRACION && l.ultimo_uso_en != null && (vence === null || Date.parse(vence) > ahora);
    if (enUso) {
      salida.push({
        id: `llave:${String(l.id)}`, tipo: 'llave', tenantId: String(l.tenant_id ?? p.tenantId), nombre: texto(l.nombre), flota: null,
        ultimoUsoEn: texto(l.ultimo_uso_en),
      });
    }
  }

  // El GPS y el buzón enseñan su secreto en pantalla a quien administra: el dueño de la flota y el superadmin (en cualquier flota).
  if (p.rol === 'flota_admin' || p.rol === 'superadmin') {
    const gps = db.from('gps_push_secreto').select('tenant_id, ultima_recepcion_en').eq('activo', true);
    const rg = await acotada((p.tenantId ? gps.eq('tenant_id', p.tenantId) : gps).order('tenant_id').limit(TOPE_INTEGRACIONES), 'revocacion.gps');
    if (rg.error) throw new Error(`revocacion.gps: ${rg.error.message}`);
    for (const g of filas(rg.data)) {
      const t = String(g.tenant_id);
      salida.push({ id: `gps:${t}`, tipo: 'gps', tenantId: t, nombre: null, flota: null, ultimoUsoEn: texto(g.ultima_recepcion_en) });
    }

    const buzon = db.from('peaje_ingesta_config').select('tenant_id').eq('activa', true);
    const rb = await acotada((p.tenantId ? buzon.eq('tenant_id', p.tenantId) : buzon).order('tenant_id').limit(TOPE_INTEGRACIONES), 'revocacion.buzon');
    if (rb.error) throw new Error(`revocacion.buzon: ${rb.error.message}`);
    for (const b of filas(rb.data)) {
      const t = String(b.tenant_id);
      const ru = await acotada(db.from('peaje_ingesta_archivo').select('recibida_en').eq('tenant_id', t).eq('origen', 'api')
        .order('recibida_en', { ascending: false }).order('id').limit(1).maybeSingle(), 'revocacion.buzon_uso');
      if (ru.error) throw new Error(`revocacion.buzon_uso: ${ru.error.message}`);
      salida.push({ id: `buzon:${t}`, tipo: 'buzon', tenantId: t, nombre: null, flota: null, ultimoUsoEn: texto((ru.data as Fila | null)?.recibida_en) });
    }
  }

  if (filas(rl.data).length >= TOPE_INTEGRACIONES || salida.length > TOPE_INTEGRACIONES) {
    throw new Error('revocacion.integraciones: demasiadas para decidir en una pantalla');
  }

  if (p.tenantId === null && salida.length > 0) {
    const rt = await acotada(db.from('tenant').select('id, nombre').in('id', [...new Set(salida.map((i) => i.tenantId))]), 'revocacion.flotas');
    if (rt.error) throw new Error(`revocacion.flotas: ${rt.error.message}`);
    const nombres = new Map(filas(rt.data).map((t) => [String(t.id), texto(t.nombre)]));
    for (const i of salida) i.flota = nombres.get(i.tenantId) ?? null;
  }
  return salida;
}

/** Cómo se nombra una integración en el mensaje y en la bitácora. */
export function rotuloIntegracion(i: IntegracionViva): string {
  const que = i.tipo === 'llave' ? `llave «${i.nombre ?? 'sin nombre'}»` : i.tipo === 'gps' ? 'secreto del GPS' : 'llave del buzón de peajes';
  return i.flota ? `${que} de ${i.flota}` : que;
}

/** Corre un paso de la revocación: `false` si falló (por valor o lanzando), siempre con log. Un paso que falla no detiene a los demás. */
async function paso(evento: string, usuarioId: string, fn: () => PromiseLike<{ error: { message: string } | null } | boolean>): Promise<boolean> {
  try {
    const r = await fn();
    if (typeof r === 'boolean') {
      if (!r) logger.error(evento, { usuario: usuarioId, err: 'sin_confirmar' });
      return r;
    }
    if (!r.error) return true;
    logger.error(evento, { usuario: usuarioId, err: r.error.message });
  } catch (e) {
    logger.error(evento, { usuario: usuarioId, err: e instanceof Error ? e.message : String(e) });
  }
  return false;
}

/** Tokens MCP vivos y códigos sin canjear (la 1051 borra los códigos en la misma función). `false` = no se pudo confirmar. */
export function revocarConexionesMcp(tenantId: string, usuarioId: string): Promise<boolean> {
  return paso('equipo.mcp_revocar_fallo', usuarioId, () =>
    supabaseAdmin().rpc('revocar_mcp_oauth_usuario', { p_tenant: tenantId, p_usuario: usuarioId }));
}

export interface PedidoRevocacion {
  usuarioId: string;
  /** La flota de la cuenta; `null` = personal de Likida (sus llaves se revocan en todas las flotas). */
  tenantId: string | null;
  /** La baja también bloquea la cuenta en Auth. */
  banear?: boolean;
  /** Presente en la baja y la degradación. Ausente al cerrar sesiones: la persona sigue trabajando y sus llaves también. */
  credenciales?: { integraciones: IntegracionViva[]; decision?: DecisionIntegraciones };
}

export interface ResultadoRevocacion {
  sesiones: boolean;
  /** `true` también cuando no se pidió bloquear. */
  ban: boolean;
  mcp: boolean;
  llavesRevocadas: string[];
  llavesSinRevocar: boolean;
  cortadas: string[];
  sinCortar: string[];
  conservadas: string[];
}

export async function revocarAccesos(p: PedidoRevocacion): Promise<ResultadoRevocacion> {
  const { usuarioId, tenantId } = p;
  const r: ResultadoRevocacion = {
    sesiones: false, ban: true, mcp: true, llavesRevocadas: [], llavesSinRevocar: false, cortadas: [], sinCortar: [], conservadas: [],
  };

  // El bloqueo antes que las sesiones: al revés, entre un paso y otro podría abrirse una sesión nueva.
  if (p.banear) {
    r.ban = await paso('equipo.ban_fallo', usuarioId, () => supabaseAdmin().auth.admin.updateUserById(usuarioId, { ban_duration: BAN_PERMANENTE }));
  }
  // El personal de Likida no puede tener conexiones MCP (la 0271 las ata a una flota y a sus roles).
  if (tenantId) r.mcp = await revocarConexionesMcp(tenantId, usuarioId);
  r.sesiones = await paso('equipo.sesiones_cerrar_fallo', usuarioId, () => supabaseAdmin().rpc('revocar_sesiones_usuario', { p_usuario: usuarioId }));

  if (!p.credenciales) return r;
  const cortar = new Set(p.credenciales.decision?.cortar ?? []);
  const conservadas = p.credenciales.integraciones.filter((i) => !cortar.has(i.id));
  r.conservadas = conservadas.map(rotuloIntegracion);

  // Un solo UPDATE con todas las llaves vivas que emitió, menos las que se decidió conservar: una creada mientras tanto también cae.
  await paso('equipo.llaves_api_fallo', usuarioId, async () => {
    r.llavesSinRevocar = true;
    let q = supabaseAdmin().from('tenant_api_key').update({ revocada_en: new Date().toISOString() }).eq('creada_por', usuarioId);
    if (tenantId) q = q.eq('tenant_id', tenantId);
    const quedan = conservadas.filter((i) => i.tipo === 'llave').map((i) => i.id.slice('llave:'.length));
    if (quedan.length > 0) q = q.not('id', 'in', `(${quedan.join(',')})`);
    const res = await acotada(q.is('revocada_en', null).select('id, nombre'), 'equipo.llaves_api');
    if (!res.error) {
      r.llavesSinRevocar = false;
      r.llavesRevocadas = filas(res.data).map((l) => String(l.nombre ?? ''));
    }
    return res;
  });

  for (const i of p.credenciales.integraciones) {
    if (i.tipo === 'llave' || !cortar.has(i.id)) continue;
    // Import dinámico: el motor de peajes no tiene por qué viajar con cada pantalla que cierra una sesión.
    const ok = await paso(`equipo.${i.tipo}_cortar_fallo`, usuarioId, async () => (i.tipo === 'gps'
      ? (await import('@/lib/likida/gps_push/datos')).cortarSecretoPush(i.tenantId)
      : (await import('@/lib/likida/peajes/repo')).rotarLlaveBuzon(i.tenantId)));
    (ok ? r.cortadas : r.sinCortar).push(rotuloIntegracion(i));
  }
  return r;
}

/** Lo que pasó con las credenciales que dejó la cuenta. Los campos opcionales solo aparecen cuando hay algo que decir. */
export interface ResultadoCredenciales {
  /** CT-SEG-23: nombres de las llaves de API VIVAS que esa persona había creado y que se revocaron (puede ser `[]`). */
  llavesApiRevocadas: string[];
  /** `true` si no se pudo revocar sus llaves de API: alguien debe revisarlas y revocarlas a mano. */
  llavesApiSinRevocar: boolean;
  /** Sus sesiones abiertas no se pudieron cerrar. */
  sesionesSinCerrar?: true;
  /** Sus conexiones MCP no se pudieron cortar. */
  mcpSinRevocar?: true;
  /** Integraciones en uso que se decidió cortar, las que no se dejaron cortar y las que siguen valiendo por decisión. */
  integracionesCortadas?: string[];
  integracionesSinCortar?: string[];
  integracionesConservadas?: string[];
}

const siHay = (l: string[]) => (l.length > 0 ? l : undefined);

/** Del resultado de la revocación a lo que devuelven la baja y la degradación. */
export function credencialesDe(r: ResultadoRevocacion): ResultadoCredenciales {
  return {
    llavesApiRevocadas: r.llavesRevocadas, llavesApiSinRevocar: r.llavesSinRevocar,
    sesionesSinCerrar: r.sesiones ? undefined : true, mcpSinRevocar: r.mcp ? undefined : true,
    integracionesCortadas: siHay(r.cortadas), integracionesSinCortar: siHay(r.sinCortar), integracionesConservadas: siHay(r.conservadas),
  };
}

/** Lo mismo, para la bitácora: es la constancia de qué quedó vivo y por decisión de quién. */
export function detalleCredenciales(r: ResultadoCredenciales): Record<string, unknown> {
  return {
    llaves_api_revocadas: r.llavesApiRevocadas.length, llaves_api_sin_revocar: r.llavesApiSinRevocar,
    ...(r.sesionesSinCerrar ? { sesiones_sin_cerrar: true } : {}),
    ...(r.mcpSinRevocar ? { mcp_sin_revocar: true } : {}),
    ...(r.integracionesCortadas ? { integraciones_cortadas: r.integracionesCortadas } : {}),
    ...(r.integracionesSinCortar ? { integraciones_sin_cortar: r.integracionesSinCortar } : {}),
    ...(r.integracionesConservadas ? { integraciones_conservadas: r.integracionesConservadas } : {}),
  };
}
