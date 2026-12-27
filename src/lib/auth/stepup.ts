import type { SupabaseClient } from '@supabase/supabase-js';
import type { VeredictoMfaSuperadmin } from './mfa';

// ═══════════════════════════════════════════════════════════════════════════
// TOTP ESCALONADO PARA ACCIONES DE RIESGO — F9, CT-SEG-05 / CT-ENT-01.
//
// DECISIÓN PENDIENTE DE JAVIER: D8 («TOTP para dueño y contador», fila 10 de
// TAREAS-JAVIER.md). Lo que esa decisión enciende es la OBLIGACIÓN DE INSCRIBIRSE
// (`LIKIDA_TOTP_ESCALONADO=obligatorio`). Sin la variable rige la política
// incremental (F40): quien YA inscribió un factor verificado lo teclea en las
// acciones sensibles y en las lecturas de dinero —es lo que Mi perfil le promete
// al activarlo—, y a quien no tiene factor no le cambia nada.
//
// QUÉ HACE ENCENDIDO. Para el dueño (`flota_admin`) y el contador:
//   · las cinco acciones de riesgo —emitir CFDI, llaves de API, cambio de
//     roles, exportes de dinero y cambio de RFC / paso a producción del
//     timbrado (`perfil_fiscal`)— exigen: factor TOTP inscrito, sesión en AAL2
//     y que ese AAL2 sea RECIENTE (tope de sesión);
//   · el panel entero (`requireSessionTenant`) exige lo mismo con el mismo
//     tope, salvo Mi perfil (donde se inscribe/verifica el factor).
// El tope vive en `LIKIDA_MFA_TOPE_SESION_MIN` (minutos; por omisión 720, el
// valor propuesto —12 h— es parte de la decisión D8, no un hecho). La cookie de
// sesión sigue durando 400 días: el tope no la acorta, obliga a REPETIR el
// código; con eso un robo de cookie caduca a las horas, no a los 400 días.
//
// POR QUÉ NO SE APOYA EN `exigirAal2SiHayFactor`: esa guarda es incremental
// («solo exige lo que ya optaste por tener»). Aquí, encendida la palanca, no
// tener factor TAMBIÉN bloquea: para eso es obligatorio.
//
// FALLAR CERRADO: si no se pudo preguntar (Supabase Auth caído), no pasa.
//
// ESCAPES QUE SE CERRARON (escaneo de seguridad, 2-dic-2026):
//   · F5/F43/F47/F48/F32/F38: la puerta común de /api por cookie (`tenant-api.ts`) pedía el paso solo a una lista de rutas de
//     exporte; /api/v1 por cookie, el exporte de jornada y el XML timbrado quedaban fuera. Ahora lo pide a TODA petición por cookie
//     de dueño o contador (`acceso_api` para lo que no es dinero). La llave de API (Bearer) no pasa por esa puerta y no cambia.
//   · F4: consentir un acceso MCP (`mcp_consentimiento`) emite una credencial de hasta 60 días y no pedía el paso.
//   · F23: el AAL2 lo daba CUALQUIER factor, también el que inscribe quien solo tiene la cookie. Ahora todo factor TOTP verificado
//     debe ser ANTERIOR al arranque de la sesión (ver `veredictoEscalonado`): el que se inscribe dentro de la sesión no vale en ella.
// ═══════════════════════════════════════════════════════════════════════════

export type AccionRiesgo =
  | 'emitir_cfdi' | 'llave_api' | 'cambio_rol' | 'exporte_dinero' | 'perfil_fiscal' | 'dinero_saas'
  // F5 y familia: cualquier otra petición de API o descarga por cookie (jornada, convenios, carta porte, /api/v1...).
  | 'acceso_api'
  // F4: autorizar la conexión de un asistente externo (token MCP de hasta 60 días).
  | 'mcp_consentimiento';

export const ACCIONES_RIESGO: readonly AccionRiesgo[] = [
  'emitir_cfdi', 'llave_api', 'cambio_rol', 'exporte_dinero', 'perfil_fiscal', 'dinero_saas', 'acceso_api', 'mcp_consentimiento',
];

/** Roles a los que alcanza el escalonado. El superadmin tiene su propia puerta (`mfaSuperadminObligatorio`). */
const ROLES_ESCALONADOS: ReadonlySet<string> = new Set(['flota_admin', 'contador']);

export const TOPE_SESION_MIN_POR_OMISION = 720;
const TOPE_MIN = 15;
const TOPE_MAX = 1440;

/** ¿Está encendido el escalonado? Apagado por omisión (decisión D8 pendiente). */
export function totpEscalonadoActivo(env: Record<string, string | undefined> = process.env): boolean {
  return (env.LIKIDA_TOTP_ESCALONADO ?? '').trim().toLowerCase() === 'obligatorio';
}

/** Minutos que vale un AAL2 antes de pedir el código otra vez. Un valor ilegible cae a la omisión; se acota a 15–1440. */
export function topeSesionMfaMin(env: Record<string, string | undefined> = process.env): number {
  const crudo = Number((env.LIKIDA_MFA_TOPE_SESION_MIN ?? '').trim());
  if (!Number.isFinite(crudo) || crudo <= 0) return TOPE_SESION_MIN_POR_OMISION;
  return Math.min(TOPE_MAX, Math.max(TOPE_MIN, Math.round(crudo)));
}

export function rolConStepUp(rol: string | null | undefined): boolean {
  return !!rol && ROLES_ESCALONADOS.has(rol);
}

/**
 * Roles cuya ASIGNACIÓN (invitar con ese rol) es una escalada de privilegio: dueño y contador ven y mueven dinero. Un encargado o
 * `nomina` no. Cambiar el rol de alguien y reactivar una cuenta (que recupera el rol que tenía) exigen el paso sin mirar el rol.
 */
export function rolAsignableExigeStepUp(rolDestino: string | null | undefined): boolean {
  return rolDestino === 'flota_admin' || rolDestino === 'contador';
}

/**
 * El veredicto del escalonado: el vocabulario de `mfa.ts` más uno propio (F23). Mi perfil (`?exige=`) solo conoce los de `mfa.ts`;
 * `factor_reciente` necesita su aviso allá (ver el reporte del lote: `NECESITA` en `dashboard/mi-perfil/page.tsx`).
 */
export type VeredictoEscalonado = VeredictoMfaSuperadmin | 'factor_reciente';

export interface InstantaneaMfa {
  legible: boolean;
  inscrito: boolean;
  aal: string | null;
  /** Epoch en segundos de la última verificación TOTP de esta sesión; null si no hay o no se pudo leer. */
  totpVerificadoEn: number | null;
  /**
   * F23. Epoch en segundos del ARRANQUE de esta sesión: la marca más antigua de `amr` (la del método con que se entró, que Auth no
   * vuelve a tocar; las del TOTP y las del refresco sí se renuevan). null si no hay marcas legibles (por ejemplo `amr` en formato RFC).
   */
  inicioSesionEn: number | null;
  /**
   * F23. Epoch en segundos de la creación del factor TOTP verificado MÁS NUEVO. null si no hay factores verificados o si la fecha
   * de alguno no se pudo leer: lo que no se puede fechar no se prueba anterior a la sesión.
   */
  factorMasNuevoEn: number | null;
}

/**
 * PURA (F23). ¿Todos los factores TOTP verificados existían ANTES de que arrancara esta sesión?
 *
 * El JWT no dice con cuál factor se subió a AAL2, así que se mira el más nuevo. Un factor que se inscribió DENTRO de la sesión lo pudo
 * inscribir quien solo tiene la cookie (Mi perfil no pide nada más a dueño y contador, y Auth deja inscribir con AAL1): no prueba
 * que quien teclea el código sea el dueño. Uno anterior al arranque se inscribió en una sesión que ya terminó; para tener la sesión
 * actual hizo falta entrar con el enlace del correo, y eso un ladrón de cookie no lo tiene. Igualdad cuenta como «no anterior».
 */
function factoresAnterioresALaSesion(i: InstantaneaMfa): boolean {
  if (i.inicioSesionEn === null || i.factorMasNuevoEn === null) return false;
  return i.factorMasNuevoEn < i.inicioSesionEn;
}

/**
 * PURA. El veredicto de la sesión frente al escalonado. Reutiliza el vocabulario de `VeredictoMfaSuperadmin` para que Mi perfil
 * (`?exige=`) muestre lo que falta sin tablas nuevas de mensajes: `retar` cubre «falta el código» y «el código ya venció».
 * `factor_reciente` (F23) va ANTES de `retar`: pedir un código que seguiría sin valer sería un callejón sin salida.
 */
export function veredictoEscalonado(
  i: InstantaneaMfa,
  ahoraMs: number,
  topeMin: number,
): VeredictoEscalonado {
  if (!i.legible) return 'no_verificable';
  if (!i.inscrito) return 'inscribir';
  if (!factoresAnterioresALaSesion(i)) return 'factor_reciente';
  return aal2Vigente(i, ahoraMs, topeMin) ? 'ok' : 'retar';
}

/** PURA. ¿Hay un código tecleado en esta sesión y sigue dentro del tope? AAL2 sin marca legible no se prueba reciente: cerrado. */
function aal2Vigente(i: InstantaneaMfa, ahoraMs: number, topeMin: number): boolean {
  if (i.aal !== 'aal2' || i.totpVerificadoEn === null) return false;
  const edadMs = ahoraMs - i.totpVerificadoEn * 1000;
  // Un reloj adelantado del lado de Auth (marca futura) no es «reciente de sobra»: tolerancia de un minuto, más allá se cierra.
  return edadMs >= -60_000 && edadMs <= topeMin * 60_000;
}

/**
 * PURA (F40). El veredicto cuando la inscripción NO es obligatoria: sin factor pasa; con factor, el código vigente.
 *
 * No aplica `factor_reciente`: ahí la inscripción es optativa, así que un factor dado de alta en esta sesión no abre nada que no
 * estuviera ya abierto, y sumar un segundo factor a una cuenta que ya tiene uno exige AAL2 en Auth. Pedir salir y volver a entrar a
 * quien acaba de activarlo solo estorbaría.
 */
export function veredictoIncremental(i: InstantaneaMfa, ahoraMs: number, topeMin: number): VeredictoEscalonado {
  if (!i.legible) return 'no_verificable';
  if (!i.inscrito) return 'ok';
  return aal2Vigente(i, ahoraMs, topeMin) ? 'ok' : 'retar';
}

/** Las marcas (epoch s) de `amr` en el formato con fecha. El formato RFC (solo nombres) no trae marcas: devuelve []. */
function marcasDeAmr(datos: unknown): Array<{ metodo: string; marca: number }> {
  const metodos = (datos as { currentAuthenticationMethods?: unknown } | null)?.currentAuthenticationMethods;
  if (!Array.isArray(metodos)) return [];
  const marcas: Array<{ metodo: string; marca: number }> = [];
  for (const m of metodos as Array<{ method?: unknown; timestamp?: unknown }>) {
    if (m && typeof m === 'object' && typeof m.method === 'string' && typeof m.timestamp === 'number' && Number.isFinite(m.timestamp)) {
      marcas.push({ metodo: m.method, marca: m.timestamp });
    }
  }
  return marcas;
}

/**
 * Lee, de UNA vez, lo que el veredicto necesita: los factores (con su fecha de creación) y el AAL con las marcas de `amr`.
 * Misma regla de «legible» que `estadoMfa` (mfa.ts): si Auth no contestó, «no sé» no es «no tiene».
 */
export async function leerInstantanea(sb: SupabaseClient): Promise<InstantaneaMfa> {
  let factores: Awaited<ReturnType<typeof sb.auth.mfa.listFactors>> | null = null;
  let nivel: Awaited<ReturnType<typeof sb.auth.mfa.getAuthenticatorAssuranceLevel>> | null = null;
  try {
    [factores, nivel] = await Promise.all([sb.auth.mfa.listFactors(), sb.auth.mfa.getAuthenticatorAssuranceLevel()]);
  } catch {
    // Un reventón del SDK es tan «no sé» como un `error` por valor.
  }
  const legible = !!factores && !factores.error && !!factores.data && !!nivel && !nivel.error && !!nivel.data;
  if (!legible) return { legible: false, inscrito: false, aal: null, totpVerificadoEn: null, inicioSesionEn: null, factorMasNuevoEn: null };

  const verificados = (factores!.data!.totp ?? []).filter((f) => f.status === 'verified');
  const aal = nivel!.data!.currentLevel ?? null;
  const marcas = marcasDeAmr(nivel!.data);
  const marcasTotp = marcas.filter((m) => m.metodo === 'totp').map((m) => m.marca);
  // `String(undefined)` no es una fecha: un factor sin `created_at` legible queda como «no se puede fechar».
  const fechas = verificados.map((f) => Date.parse(String(f.created_at)));
  return {
    legible: true,
    inscrito: verificados.length > 0,
    aal,
    // Solo con AAL2 cuenta la marca del TOTP (como antes: en AAL1 no hay verificación vigente que fechar).
    totpVerificadoEn: aal === 'aal2' && marcasTotp.length > 0 ? Math.max(...marcasTotp) : null,
    inicioSesionEn: marcas.length > 0 ? Math.min(...marcas.map((m) => m.marca)) : null,
    factorMasNuevoEn: verificados.length > 0 && fechas.every((t) => Number.isFinite(t)) ? Math.max(...fechas) / 1000 : null,
  };
}

export const MSG_STEP_UP_ESCALONADO: Record<AccionRiesgo, string> = {
  emitir_cfdi: 'Emitir o cancelar un CFDI exige tu segundo factor.',
  llave_api: 'Emitir o revocar llaves de API exige tu segundo factor.',
  cambio_rol: 'Cambiar roles del equipo exige tu segundo factor.',
  exporte_dinero: 'Descargar exportes de dinero exige tu segundo factor.',
  perfil_fiscal: 'Cambiar el RFC o pasar el timbrado a producción exige tu segundo factor.',
  // Lo que Likida le cobra a una flota (precio del plan, mensualidad, conciliación, alta/cambio/pausa/baja de suscripción): /admin.
  dinero_saas: 'Cambiar precios, emitir cobros, conciliar pagos o mover la suscripción de una flota exige tu segundo factor.',
  // F5/F32/F38: el resto de lo que se pide a /api por cookie (no es dinero: jornada, convenios, carta porte, /api/v1...).
  acceso_api: 'Usar la API del panel o descargar archivos con tu sesión exige tu segundo factor.',
  // F4: el consentimiento OAuth convierte esta sesión en una credencial de hasta 60 días para un asistente externo.
  mcp_consentimiento: 'Conectar un asistente externo (MCP) con tu cuenta exige tu segundo factor.',
};

/** F23: el aviso que Mi perfil pinta cuando una acción rebota por `factor_reciente` (`?exige=factor_reciente`). */
export const MSG_FACTOR_RECIENTE = 'Tu segundo factor se inscribió durante esta misma sesión y, por seguridad, no vale en ella: cierra sesión, entra de nuevo con tu enlace y escribe el código de tu app.';

const COLA: Record<Exclude<VeredictoEscalonado, 'ok'>, string> = {
  inscribir: ' Inscríbelo en Mi perfil → Seguridad y vuelve a intentarlo.',
  retar: ' Escribe el código de tu app en Mi perfil → Seguridad (la verificación vale unas horas) y vuelve a intentarlo.',
  no_verificable: ' No pude comprobarlo ahora (el servicio de autenticación no contestó); por seguridad no se ejecuta. Inténtalo en un minuto.',
  // N1 (re-auditoría 1-dic): veredicto de la consola del superadmin; el step-up escalonado no lo produce, pero el tipo es el mismo.
  factor_no_autorizado: ' Tu cuenta tiene un segundo factor que no se dio de alta por la vía autorizada; pide que lo revisen.',
  // F23: el factor se inscribió durante esta sesión (o no se pudo fechar). No vale en ella; en una sesión nueva sí.
  factor_reciente: ` ${MSG_FACTOR_RECIENTE}`,
};

export function mensajeStepUp(accion: AccionRiesgo, veredicto: Exclude<VeredictoEscalonado, 'ok'>): string {
  return MSG_STEP_UP_ESCALONADO[accion] + COLA[veredicto];
}

/**
 * Qué se está abriendo:
 *  · `sensible`: una acción de riesgo o una lectura de dinero. Rige siempre, también para quien se inscribió por su cuenta (F40).
 *  · `panel`: el resto del panel. Solo pide el factor cuando es obligatorio (D8).
 */
export type AlcanceStepUp = 'sensible' | 'panel';

export interface OpcionesStepUp {
  env?: Record<string, string | undefined>;
  ahoraMs?: number;
  /** Se inyecta para las pruebas; en producción es el cliente de la cookie. */
  sbDe?: () => Promise<SupabaseClient>;
  /** Por omisión `sensible`: quien no lo diga queda del lado cerrado. */
  alcance?: AlcanceStepUp;
  /**
   * `SessionTenant.factorInscrito`: lo que Auth contestó al leer la sesión de ESTA petición. `false` ahorra la segunda ida a Auth de
   * quien no tiene factor; `undefined` = no se sabe, y entonces se pregunta.
   */
  factorInscrito?: boolean;
}

/** Veredicto de la sesión actual para un rol. `ok` sin preguntar a Auth cuando el rol o la política no lo alcanzan. */
export async function veredictoStepUp(
  rol: string | null | undefined,
  opts: OpcionesStepUp = {},
): Promise<VeredictoEscalonado> {
  const env = opts.env ?? process.env;
  if (!rolConStepUp(rol)) return 'ok';
  const obligatorio = totpEscalonadoActivo(env);
  if (!obligatorio && (opts.alcance === 'panel' || opts.factorInscrito === false)) return 'ok';
  const sbDe = opts.sbDe ?? (async () => (await import('@/lib/supabase/server')).supabaseServer());
  let instantanea: InstantaneaMfa;
  try {
    instantanea = await leerInstantanea(await sbDe());
  } catch {
    return 'no_verificable';
  }
  const evaluar = obligatorio ? veredictoEscalonado : veredictoIncremental;
  return evaluar(instantanea, opts.ahoraMs ?? Date.now(), topeSesionMfaMin(env));
}

/** El código estable con que las rutas de API dicen «falta tu segundo factor» (la interfaz ramifica sobre él, no sobre el texto). */
export { CODIGO_SEGUNDO_FACTOR } from './segundo_factor_codigo';

/** A dónde se manda a la persona a inscribir o teclear su código. */
export function rutaVerificacion(veredicto: Exclude<VeredictoEscalonado, 'ok'>): string {
  return `/dashboard/mi-perfil?exige=${veredicto}`;
}

export interface RechazoStepUp {
  veredicto: Exclude<VeredictoEscalonado, 'ok'>;
  mensaje: string;
  verificar: string;
}

/**
 * La guarda de una acción de riesgo, con lo que una API necesita para mandar a verificar: `null` si pasa. Deja huella
 * `step_up_rechazado` (best-effort, sin esperar) para que el rechazo sea visible en Trust & Safety.
 */
export async function evaluarStepUpAccion(
  rol: string | null | undefined,
  accion: AccionRiesgo,
  ctx: { tenantId?: string | null; userId?: string | null } = {},
  opts: OpcionesStepUp = {},
): Promise<RechazoStepUp | null> {
  const v = await veredictoStepUp(rol, opts);
  if (v === 'ok') return null;
  void (async () => {
    try {
      const { registrarEventoSeguridad } = await import('@/lib/seguridad/eventos');
      await registrarEventoSeguridad({
        origen: 'auth', tipo: 'step_up_rechazado', severidad: 'media',
        tenantId: ctx.tenantId ?? null, actor: ctx.userId ?? null,
        detalle: { accion, veredicto: v },
      });
    } catch { /* best-effort total */ }
  })();
  return { veredicto: v, mensaje: mensajeStepUp(accion, v), verificar: rutaVerificacion(v) };
}

/** Lo mismo para una server action: `null` si pasa, o el texto para la pantalla si no. */
export async function exigirStepUpAccion(
  rol: string | null | undefined,
  accion: AccionRiesgo,
  ctx: { tenantId?: string | null; userId?: string | null } = {},
  opts: OpcionesStepUp = {},
): Promise<string | null> {
  return (await evaluarStepUpAccion(rol, accion, ctx, opts))?.mensaje ?? null;
}

/**
 * PURA (R7-A3). ¿Guardar este perfil fiscal pide segundo factor? Sí cuando el RFC cambia (o no había uno) o cuando el ambiente pasa
 * a PRODUCCIÓN desde cualquier otro estado. Si no se pudo leer el perfil vigente (`actual === undefined`) se cierra: no se puede probar
 * que no sea un cambio. Cambiar razón social, régimen, CP o serie, o volver a sandbox, no es la escalada que cubre esta guarda.
 */
export function cambioFiscalExigeStepUp(
  actual: { rfc?: string | null; modo?: string | null } | null | undefined,
  nuevo: { rfc: string | null; modo: string },
): boolean {
  if (actual === undefined) return true;
  const rfcAntes = (actual?.rfc ?? '').trim().toUpperCase();
  const rfcDespues = (nuevo.rfc ?? '').trim().toUpperCase();
  if (rfcAntes !== rfcDespues) return true;
  return nuevo.modo === 'produccion' && actual?.modo !== 'produccion';
}
