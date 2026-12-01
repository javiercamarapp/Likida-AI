import type { SupabaseClient } from '@supabase/supabase-js';

// ═══════════════════════════════════════════════════════════════════════════
// MFA (TOTP) + STEP-UP — fase 7 enterprise (17-ago-2026).
//
// Supabase Auth trae TOTP nativo y funciona server-side con la sesión de la
// cookie (supabaseServer) — cero JS de cliente, mismo patrón de server
// actions del resto del panel. El login sigue siendo magic link (decisión
// 4-ago, NO se reabre): el magic link te deja en AAL1, y el factor sube la
// SESIÓN a AAL2 cuando una acción sensible lo exige.
//
// LA POLÍTICA DE STEP-UP (incremental y honesta):
//  · usuario SIN factor inscrito → las acciones 'doble' pasan como hoy (no
//    se puede exigir lo que no existe), y el panel lo invita a inscribirlo.
//  · usuario CON factor verificado → las acciones 'doble' EXIGEN AAL2: si la
//    sesión sigue en AAL1, se rechaza con la instrucción de verificar el
//    código en Mi perfil. Inscribir el factor es OPTAR por la protección.
// ═══════════════════════════════════════════════════════════════════════════

export interface EstadoMfa {
  /** ¿Se PUDO preguntar? `false` = Supabase no contestó la lista de factores
   *  o el AAL: no se sabe si tiene factor, y "no sé" NO es "no tiene". */
  legible: boolean;
  /** ¿Tiene al menos un factor TOTP VERIFICADO? (`false` también cuando no
   *  fue legible — mira `legible` antes de tratarlo como "sin inscribir"). */
  inscrito: boolean;
  /** El id del factor verificado (para retar) o null. */
  factorId: string | null;
  /** Los ids de TODOS los factores TOTP verificados (N1: el superadmin solo pasa si todos están reconocidos). */
  verificados: string[];
  /** AAL actual de la sesión ('aal1' | 'aal2') — null si no se pudo leer. */
  aal: string | null;
  /** Factores sin verificar que estorban un enroll nuevo. */
  sinVerificar: string[];
  /** Epoch en SEGUNDOS de la verificación TOTP más reciente de esta sesión (`amr` del JWT); null si no hay o no se pudo leer. */
  totpVerificadoEn: number | null;
}

/** La marca TOTP más reciente entre los métodos de autenticación de la sesión. */
function ultimaMarcaTotp(datos: unknown): number | null {
  const metodos = (datos as { currentAuthenticationMethods?: Array<{ method?: string; timestamp?: number }> } | null)
    ?.currentAuthenticationMethods ?? [];
  const marcas = metodos
    .filter((m) => m.method === 'totp' && typeof m.timestamp === 'number' && Number.isFinite(m.timestamp))
    .map((m) => m.timestamp as number);
  return marcas.length > 0 ? Math.max(...marcas) : null;
}

export async function estadoMfa(sb: SupabaseClient): Promise<EstadoMfa> {
  let factores: Awaited<ReturnType<typeof sb.auth.mfa.listFactors>> | null = null;
  let nivel: Awaited<ReturnType<typeof sb.auth.mfa.getAuthenticatorAssuranceLevel>> | null = null;
  try {
    [factores, nivel] = await Promise.all([
      sb.auth.mfa.listFactors(),
      sb.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
  } catch {
    // Un reventón del SDK es tan "no sé" como un `error` por valor.
  }
  // AUDITORÍA 18, B14: aquí decía «fallar cerrado hacia "sin inscribir"» y
  // hacía lo contrario — `factores.data?.totp ?? []` convertía un
  // `listFactors()` con error en "no tiene factores", y la guarda de abajo
  // dejaba pasar una acción 'doble' sin AAL2 mientras /auth/v1/factors
  // estuviera caído dos segundos. "¿Tiene factor?" y "¿pude preguntarlo?" son
  // dos preguntas; la segunda viaja en `legible`.
  const legible = !!factores && !factores.error && !!factores.data && !!nivel && !nivel.error && !!nivel.data;
  const totp = legible ? (factores!.data!.totp ?? []) : [];
  const verificado = totp.find((f) => f.status === 'verified') ?? null;
  return {
    legible,
    inscrito: verificado !== null,
    factorId: verificado?.id ?? null,
    verificados: totp.filter((f) => f.status === 'verified').map((f) => f.id),
    aal: nivel?.data?.currentLevel ?? null,
    sinVerificar: totp.filter((f) => f.status !== 'verified').map((f) => f.id),
    totpVerificadoEn: legible ? ultimaMarcaTotp(nivel!.data) : null,
  };
}

export type VeredictoStepUp =
  | { ok: true }
  /** Tiene factor y la sesión sigue en AAL1: hay que verificar el código. */
  | { ok: false; motivo: 'verificar' }
  /** No se pudo saber si tiene factor: se rechaza (fallar CERRADO). */
  | { ok: false; motivo: 'no_verificable' };

/**
 * La guarda de las acciones 'doble' (y de lo que el futuro quiera proteger).
 * Solo exige lo que el usuario ya optó por tener — ver la política de arriba.
 * Y si no pudo saber qué optó, NO pasa: una acción que mueve dinero no se
 * autoriza a ciegas porque Supabase Auth tuvo un hipo.
 */
export async function exigirAal2SiHayFactor(sb: SupabaseClient): Promise<VeredictoStepUp> {
  const e = await estadoMfa(sb);
  if (!e.legible) return { ok: false, motivo: 'no_verificable' };
  if (!e.inscrito) return { ok: true };
  if (e.aal === 'aal2') return { ok: true };
  return { ok: false, motivo: 'verificar' };
}

export const MSG_STEP_UP =
  'Esta acción exige tu segundo factor: entra a Mi perfil → Seguridad, escribe el código de tu app y vuelve a intentarlo. Tu sesión queda verificada un rato.';

export const MSG_MFA_NO_VERIFICABLE =
  'No pude comprobar tu segundo factor en este momento (el servicio de autenticación no contestó). Por seguridad la acción no se ejecuta; inténtalo de nuevo en un minuto.';

// ═══════════════════════════════════════════════════════════════════════════
// MFA OBLIGATORIO PARA EL SUPERADMIN — auditoría 24, SEG-3 (MEDIO).
//
// La política de arriba es incremental por diseño: quien NO inscribió factor
// pasa. Para el superadmin eso es demasiado barato. Su cuenta cruza TODOS los
// tenants (`is_superadmin()` abre la RLS entera, `?tenant=` abre el panel de
// cualquier flota y `/api/export/*` sus liquidaciones), y la puerta de entrada
// es un enlace mágico al correo: un phishing que consiga que Javier pegue un
// código de seis dígitos entrega la base de todos los clientes.
//
// En producción la exigencia está encendida por defecto. Mi perfil queda
// exento, así que una cuenta sin factor puede inscribirlo sin abrir antes datos
// de ninguna flota. `desactivado-temporal` es solo una válvula documentada de
// recuperación; fuera de producción se conserva la palanca explícita para no
// estorbar desarrollo y pruebas.
// ═══════════════════════════════════════════════════════════════════════════

/** En producción falla cerrado por defecto. La única excepción es el valor
 * exacto `desactivado-temporal`, pensado para recuperación y redespliegue. */
export function mfaSuperadminObligatorio(): boolean {
  const valor = (process.env.LIKIDA_SUPERADMIN_MFA ?? '').trim().toLowerCase();
  if (process.env.NODE_ENV === 'production') return valor !== 'desactivado-temporal';
  return valor === 'obligatorio';
}

export type VeredictoMfaSuperadmin =
  /** Factor inscrito y la sesión ya está en AAL2. */
  | 'ok'
  /** No tiene factor: hay que inscribirlo antes de seguir. */
  | 'inscribir'
  /** Tiene factor pero la sesión sigue en AAL1: falta el código. */
  | 'retar'
  /** No se pudo preguntar. Se trata como "no cumple" — fail CERRADO, igual
   *  que `exigirAal2SiHayFactor` con `no_verificable`. */
  | 'no_verificable'
  /** N1: tiene un factor verificado que el sistema no reconoce (inscrito fuera de Mi perfil o sin autorización). */
  | 'factor_no_autorizado';

// C17 (auditoría 30-nov-2026, R11-02): el AAL2 del superadmin NO caducaba. Una sesión verificada con TOTP el 1-oct seguía en AAL2
// el 30-nov (cookie de 400 días, sesiones de Auth sin `not_after`): quien se llevara esa cookie heredaba AAL2 sobre todas las flotas
// sin volver a ver el factor. Ahora el TOTP del superadmin tiene antigüedad máxima, sin depender de `LIKIDA_TOTP_ESCALONADO`.
export const TOPE_AAL2_SUPERADMIN_MIN_POR_OMISION = 720;

/** Minutos que vale el TOTP del superadmin (`LIKIDA_SUPERADMIN_MFA_TOPE_MIN`; por omisión 12 h). Ilegible → omisión; acotado a 15–1440. */
// Por omisión se lee la variable POR NOMBRE (no `process.env` entero): así el inventario de `.env.example` (runbook.test.ts) la ve.
export function topeAal2SuperadminMin(
  env: Record<string, string | undefined> = { LIKIDA_SUPERADMIN_MFA_TOPE_MIN: process.env.LIKIDA_SUPERADMIN_MFA_TOPE_MIN },
): number {
  const crudo = Number((env.LIKIDA_SUPERADMIN_MFA_TOPE_MIN ?? '').trim());
  if (!Number.isFinite(crudo) || crudo <= 0) return TOPE_AAL2_SUPERADMIN_MIN_POR_OMISION;
  return Math.min(1440, Math.max(15, Math.round(crudo)));
}

/** Lee cuáles de los ids dados están reconocidos; `null` = no se pudo leer. Inyectable para las pruebas. */
export type LectorFactoresAprobados = (ids: string[]) => Promise<Set<string> | null>;

const leerAprobadosPorOmision: LectorFactoresAprobados = async (ids) =>
  (await import('./superadmin_factor')).leerFactoresAprobados(ids);

// N1 (re-auditoría 1-dic-2026): la autorización del primer factor (C16) solo se revisaba en Mi perfil, y con una sesión AAL1 se podía
// inscribir y verificar un TOTP directo contra la API de Auth (/auth/v1/factors, /challenge, /verify): AAL2 con TOTP fresco y la
// consola abría. Ahora TODO factor verificado del superadmin tiene que estar reconocido (`superadmin_factor.ts`, mig. 1021). Todos, no
// solo el primero: la sesión pudo subir a AAL2 con cualquiera de ellos y el JWT no dice con cuál.
export async function veredictoMfaSuperadmin(
  sb: SupabaseClient,
  opts: { ahoraMs?: number; env?: Record<string, string | undefined>; leerAprobados?: LectorFactoresAprobados } = {},
): Promise<VeredictoMfaSuperadmin> {
  const e = await estadoMfa(sb);
  if (!e.legible) return 'no_verificable';
  if (!e.inscrito) return 'inscribir';
  let reconocidos: Set<string> | null = null;
  try {
    reconocidos = await (opts.leerAprobados ?? leerAprobadosPorOmision)(e.verificados);
  } catch {
    reconocidos = null;
  }
  if (!reconocidos) return 'no_verificable';
  const ajenos = e.verificados.filter((id) => !reconocidos!.has(id));
  if (ajenos.length > 0) {
    const { logger } = await import('@/lib/logger');
    logger.warn('auth.mfa_superadmin.factor_no_autorizado', { factores: ajenos });
    return 'factor_no_autorizado';
  }
  if (e.aal !== 'aal2') return 'retar';
  // AAL2 sin marca TOTP legible: no se puede probar que sea reciente. Cerrado.
  if (e.totpVerificadoEn === null) return 'retar';
  const edadMs = (opts.ahoraMs ?? Date.now()) - e.totpVerificadoEn * 1000;
  // Una marca futura (reloj de Auth adelantado) no es «reciente de sobra»: un minuto de tolerancia, más allá se cierra.
  if (edadMs < -60_000) return 'retar';
  return edadMs <= topeAal2SuperadminMin(opts.env) * 60_000 ? 'ok' : 'retar';
}

// ═══════════════════════════════════════════════════════════════════════════
// C16 (auditoría 30-nov-2026, R11-03): EL PRIMER FACTOR DE UN SUPERADMIN.
//
// Mi perfil está exento del MFA obligatorio para poder inscribir el factor, y eso volvía el primer factor de un superadmin una
// confianza en el primer uso: quien tuviera una sesión AAL1 de esa cuenta (enlace mágico del buzón, código OTP, un refresh token
// viejo) inscribía SU factor y quedaba como superadmin pleno sobre todas las flotas. Ahora el primer factor de un superadmin exige
// una autorización FUERA DE BANDA: el dueño pone el id de la cuenta en `LIKIDA_SUPERADMIN_ALTA_FACTOR` (Vercel, canal que no
// controla quien tenga el correo), la persona lo inscribe y la variable se vacía. Sin autorización, Mi perfil no inscribe ni
// activa (verifica) un primer factor. Los roles de flota no cambian.
// ═══════════════════════════════════════════════════════════════════════════

export function superadminPuedeInscribirPrimerFactor(
  userId: string,
  env: Record<string, string | undefined> = { LIKIDA_SUPERADMIN_ALTA_FACTOR: process.env.LIKIDA_SUPERADMIN_ALTA_FACTOR },
): boolean {
  const lista = (env.LIKIDA_SUPERADMIN_ALTA_FACTOR ?? '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  return !!userId && lista.includes(userId.trim().toLowerCase());
}

export const MSG_PRIMER_FACTOR_SUPERADMIN =
  'El primer segundo factor de una cuenta de Likida no se inscribe desde aquí con solo la sesión: necesita una autorización '
  + 'fuera de banda. Pide a quien administra Likida que la habilite para tu cuenta y vuelve a esta pantalla.';

/** Lo que la pantalla de Mi perfil le dice a un superadmin que llegó rebotado
 *  por esta política. Uno por veredicto: «no se pudo comprobar» y «te falta
 *  inscribirlo» son cosas distintas y decir la segunda por la primera sería
 *  inventar. */
export const MSG_MFA_SUPERADMIN: Record<Exclude<VeredictoMfaSuperadmin, 'ok'>, string> = {
  inscribir: 'Tu cuenta de Likida entra a todas las flotas, así que necesita segundo factor. '
    + 'Inscríbelo aquí abajo con tu app de autenticación y vuelve a la consola.',
  retar: 'Tu sesión todavía no está verificada con el segundo factor, o la verificación ya venció (vale unas horas). '
    + 'Escribe el código de tu app aquí abajo y vuelve a la consola.',
  no_verificable: 'No pude comprobar tu segundo factor en este momento (el servicio de autenticación '
    + 'no contestó). Por seguridad la consola no se abre; vuelve a intentarlo en un minuto.',
  factor_no_autorizado: 'Tu cuenta tiene un segundo factor que no se dio de alta por la vía autorizada, así que la consola no se '
    + 'abre. Pide a quien administra Likida que revise los factores de tu cuenta y, si procede, autorice dar de alta uno nuevo aquí.',
};
