import { supabaseAdmin } from '@/lib/supabase/admin';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { acotada } from '@/lib/likida/presupuesto';
import { datoInvalido } from '@/lib/likida/errores';
import { esUuidValido } from '@/lib/likida/intake/cfdi';
import { enviarCorreo } from '@/lib/correo/enviar';
import { avisoInvitacion } from '@/lib/correo/avisos';
import { logger } from '@/lib/logger';
import { rolesInvitablesPara, type ContextoInvitacion, type RolInvitable, type RolDeAgente } from './invitar';
import { nombreDeRol } from './roles';
import { registrarCambioRol } from '@/lib/seguridad/registro_acceso';
import {
  BAN_PERMANENTE, credencialesDe, detalleCredenciales, exigirDecision, integracionesVivas, revocarAccesos,
  type DecisionIntegraciones, type ResultadoCredenciales,
} from './revocacion';

// ═══════════════════════════════════════════════════════════════════════════
// GESTIÓN DEL EQUIPO DE UNA FLOTA — cambiar rol, dar de baja, reactivar,
// reenviar el acceso. Auditoría 24: SEG-1 (ALTO) + H5.
//
// Hasta hoy `/dashboard/usuarios` solo INVITABA. La pantalla decía, textual:
// «Cambiarle el rol a alguien o darlo de baja desde aquí todavía no existe».
// El contador externo que dejó de trabajar con la flota conservaba su cookie
// (400 días) y sus permisos, y la flota no tenía con qué cortarlo — los
// términos le cargan a la empresa «dar de baja a quien deja de trabajar ahí».
//
// ── LAS REGLAS QUE ESTE MÓDULO NO DEJA ROMPER ─────────────────────────────
//  · El `tenantId` viene de la SESIÓN, por argumento: todo UPDATE va anclado
//    a `tenant_id` y comprueba las filas devueltas (patrón `editarCliente`).
//    Con el id de alguien de OTRA flota toca cero filas y se dice.
//  · Un superadmin (fila con `rol = 'superadmin'`) NO se toca desde el panel
//    del cliente: no pertenece a la flota. Se rechaza aunque comparta tenant.
//  · Nadie se cambia el rol a sí mismo ni se da de baja a sí mismo: el dueño
//    que se degrada o se desactiva deja la cuenta sin quien la administre.
//  · El ÚLTIMO dueño activo de la flota no se degrada ni se da de baja por la
//    misma razón — una flota sin flota_admin es una flota que ya nadie puede
//    operar desde el panel, y arreglarlo exige a Likida.
//  · Los roles asignables son EXACTAMENTE los invitables (`ROLES_INVITABLES`):
//    `superadmin` y `operador` no se reparten desde aquí, ni por POST directo.
//
// ── LA BAJA ES DE VERDAD, EN TRES CAPAS ───────────────────────────────────
//  1. `app_user.activo = false` (0294) → `session.ts` devuelve null y las
//     cuatro funciones de RLS filtran `and activo`: panel y base cierran en
//     la siguiente petición, aunque el JWT siga vigente.
//  2. BAN en Supabase Auth (`updateUserById({ ban_duration })`): es lo que
//     mata el REFRESH del token — la cookie de 400 días muere en la siguiente
//     hora y la persona no puede pedir otro enlace mágico. El SDK no ofrece
//     «signOut por userId» (solo por JWT, que no tenemos), así que el ban es
//     la revocación real disponible; reactivar lo levanta (`'none'`).
//     El ban NO borra las filas de `auth.sessions`: al reactivar, las viejas
//     volvían a servir (F62). Por eso la baja y la reactivación las borran.
//  3. Bitácora por acción, con quién y a quién. La baja SIN rastro era la
//     mitad del hallazgo.
// Todo lo que una cuenta puede dejar vivo se corta en `revocacion.ts`.
// ═══════════════════════════════════════════════════════════════════════════

export { BAN_PERMANENTE };

export interface ActorEquipo {
  id: string;
  email?: string | null;
}

/**
 * La decisión sobre las integraciones, o `nunca_entro`: Auth AFIRMA que la cuenta jamás inició sesión, así que no emitió llaves ni vio
 * ningún secreto y no hay nada que decidir (cancelar o renovar una invitación). Sin esa certeza no se usa.
 */
export type DecisionBaja = DecisionIntegraciones | 'nunca_entro';
const leerPedido = (p?: DecisionBaja): { decision?: DecisionIntegraciones; nuncaEntro: boolean } =>
  (p === 'nunca_entro' ? { nuncaEntro: true } : { decision: p, nuncaEntro: false });

export interface UsuarioObjetivo {
  id: string;
  email: string;
  nombre: string | null;
  rol: string;
  activo: boolean;
}

function exigirUuid(usuarioId: string): void {
  if (!esUuidValido(usuarioId)) throw datoInvalido('usuarios_escri.no_se_reconoce_esa_cuenta');
}

/** Los asignables son EXACTAMENTE los invitables para el mismo contexto (quién asigna y el perfil de la flota). */
function esRolAsignable(v: string, ctx?: ContextoInvitacion): v is RolInvitable | RolDeAgente {
  return rolesInvitablesPara(ctx).some((r) => r.valor === v);
}

/**
 * La fila objetivo, ANCLADA a la flota de la sesión. Un id ajeno o inexistente
 * es el mismo «no está en tu equipo»: distinguirlos le diría a quien prueba
 * ids cuáles existen en otra flota.
 */
async function leerObjetivo(tenantId: string, usuarioId: string): Promise<UsuarioObjetivo> {
  const { data, error } = await acotada(supabaseAdmin().from('app_user')
    .select('id, email, nombre, rol, activo')
    .eq('id', usuarioId)
    .eq('tenant_id', tenantId)
    .maybeSingle(), 'equipo.leerObjetivo');
  if (error) throw new Error(`equipo.leerObjetivo: ${error.message}`);
  if (!data) throw datoInvalido('usuarios_escri.esa_cuenta_no_esta_en');
  if (data.rol === 'superadmin') {
    throw datoInvalido('usuarios_escri.esa_cuenta_es_de_likida');
  }
  return {
    id: String(data.id),
    email: String(data.email),
    nombre: (data.nombre as string | null) ?? null,
    rol: String(data.rol),
    // Solo el `false` explícito es baja (base sin la 0294 → todos activos).
    activo: data.activo !== false,
  };
}

async function anotar(
  tenantId: string,
  accion: string,
  usuarioId: string,
  detalle: Record<string, unknown>,
  actor: ActorEquipo,
): Promise<void> {
  await anotarBitacora(
    { tenantId, actor: { id: actor.id, email: actor.email ?? null }, accion, entidad: 'app_user', entidadId: usuarioId, detalle },
    { evento: 'equipo.bitacora_no_escribio', contexto: { usuario: usuarioId } },
  );
}

/**
 * Cambia el rol de alguien del equipo.
 *
 * AUDITORÍA ADVERSARIAL (21-oct-2026), HALLAZGO ALTO #2 — TOCTOU: hasta esta
 * versión, el recuento de "¿hay otro dueño activo?" (`otrosDuenosActivos`,
 * ya retirada) y el UPDATE corrían en DOS peticiones separadas a PostgREST
 * —cada una su PROPIA transacción—, sin nada que las serializara entre sí.
 * Con exactamente dos dueños activos, degradar a los dos A LA VEZ podía
 * dejar que las dos lecturas vieran "sí hay otro" antes de que ninguna de
 * las dos confirmara su UPDATE: las dos pasaban, y la flota se quedaba sin
 * ningún `flota_admin` activo.
 *
 * El candado real vive AHORA en la base (`equipo_cambiar_rol`, migración
 * 0845): recuento y UPDATE en la MISMA función SQL, bajo un
 * `pg_advisory_xact_lock` por tenant — una llamada concurrente para la
 * MISMA flota espera a que la anterior confirme o aborte antes de
 * recontar, así que ve el estado YA actualizado, nunca el viejo. El UPDATE
 * sigue anclado al rol ACTUAL leído aquí (optimista): si otro dueño lo
 * cambió entre la lectura y la llamada, la función devuelve 'conflicto' en
 * vez de 'ok' y se pide recargar, en vez de pisar en silencio.
 */
export async function cambiarRolUsuario(
  tenantId: string,
  usuarioId: string,
  rolNuevo: string,
  actor: ActorEquipo,
  /** Quién asigna y el perfil de la flota: con él, también los roles de agente (ver `rolesInvitablesPara`). */
  ctx?: ContextoInvitacion,
  /** Qué hacer con las integraciones en uso que deja un dueño (ver `revocacion.ts`), o que nunca entró (`DecisionBaja`). */
  pedido?: DecisionBaja,
): Promise<{ de: string; a: RolInvitable | RolDeAgente } & Partial<ResultadoCredenciales>> {
  exigirUuid(usuarioId);
  if (!esRolAsignable(rolNuevo, ctx)) {
    throw datoInvalido('usuarios_escri.elige_el_rol_de_la');
  }
  if (usuarioId === actor.id) {
    throw datoInvalido('usuarios_escri.no_puedes_cambiarte_el_rol');
  }
  const objetivo = await leerObjetivo(tenantId, usuarioId);
  if (!objetivo.activo) throw datoInvalido('usuarios_escri.esa_cuenta_esta_dada_de');
  if (objetivo.rol === rolNuevo) throw datoInvalido('usuarios_escri.esa_cuenta_ya_es', { v: nombreDeRol(rolNuevo) });

  // Antes de tocar nada: si deja de ser dueño y hay integraciones en uso, quien lo degrada decide sobre ellas (F91).
  const degrada = objetivo.rol === 'flota_admin' && rolNuevo !== 'flota_admin';
  const { decision, nuncaEntro } = leerPedido(pedido);
  const integraciones = degrada && !nuncaEntro ? await integracionesVivas({ usuarioId, tenantId, rol: objetivo.rol }) : [];
  exigirDecision(integraciones, decision);

  // F6: la función de la base borra sus conexiones MCP en la misma transacción, antes de cambiar el rol (migración 1051).

  const { data: motivo, error } = await acotada(supabaseAdmin()
    .rpc('equipo_cambiar_rol', { p_tenant: tenantId, p_usuario: usuarioId, p_rol_actual: objetivo.rol, p_rol_nuevo: rolNuevo }),
    'equipo.cambiarRol');
  if (error) throw new Error(`equipo.cambiarRol: ${error.message}`);
  if (motivo === 'ultimo_dueno') {
    throw datoInvalido('usuarios_escri.es_el_unico_dueno_activo');
  }
  if (motivo !== 'ok') {
    throw datoInvalido('usuarios_escri.el_rol_de_esa_cuenta');
  }

  // CT-SEG-11: el cambio ya está hecho en la base; queda fila en evento_seguridad (alta si sube a dueño). Best-effort, no espera.
  void registrarCambioRol({ tenantId, actorId: actor.id, usuarioId, de: objetivo.rol, a: rolNuevo });

  // CT-SEG-23 / F33 / F91: ni las llaves de API ni el resto de las credenciales consultan el rol vigente de quien las creó o las vio. Al dejar
  // de ser dueño se revoca lo suyo (llaves de TODAS las áreas) y lo que se decidió cortar; sus sesiones se cierran para que ninguna pestaña siga abierta con lo de antes.
  if (degrada) {
    const rev = credencialesDe(await revocarAccesos({ usuarioId, tenantId, credenciales: { integraciones, decision } }));
    await anotar(tenantId, 'usuario.rol_cambiado', usuarioId, { de: objetivo.rol, a: rolNuevo, ...detalleCredenciales(rev) }, actor);
    return { de: objetivo.rol, a: rolNuevo, ...rev };
  }
  await anotar(tenantId, 'usuario.rol_cambiado', usuarioId, { de: objetivo.rol, a: rolNuevo }, actor);
  return { de: objetivo.rol, a: rolNuevo };
}

export interface ResultadoBaja extends ResultadoCredenciales {
  /** `true` si Auth aceptó el ban Y se borraron sus sesiones. `false` = la
   *  fila quedó desactivada (panel y RLS cerrados) pero algo no entró: la
   *  pantalla lo dice para que alguien lo reintente, no lo esconde. */
  sesionRevocada: boolean;
}

/**
 * Da de baja: `activo = false` + ban en Auth + bitácora. NO borra la fila.
 *
 * AUDITORÍA ADVERSARIAL (21-oct-2026), HALLAZGO ALTO #2 — mismo TOCTOU que
 * `cambiarRolUsuario` (ver su comentario) y mismo cierre: el recuento del
 * "último dueño activo" y el UPDATE de la fila corren en una sola llamada
 * (`equipo_desactivar_usuario`, migración 0845), bajo el candado por tenant
 * que serializa cualquier baja/degradación concurrente de la MISMA flota.
 */
export async function desactivarUsuario(
  tenantId: string,
  usuarioId: string,
  actor: ActorEquipo,
  /** Qué hacer con las integraciones en uso que deja (ver `revocacion.ts`). Sin ella, y si las hay, no se da la baja: se pregunta. */
  pedido?: DecisionBaja,
): Promise<ResultadoBaja> {
  exigirUuid(usuarioId);
  if (usuarioId === actor.id) {
    throw datoInvalido('usuarios_escri.no_puedes_darte_de_baja');
  }
  const objetivo = await leerObjetivo(tenantId, usuarioId);
  if (!objetivo.activo) throw datoInvalido('usuarios_escri.esa_cuenta_ya_esta_dada');

  // Antes de tocar nada (F41/F91): lo que está en uso lo decide quien da la baja, con la lista a la vista.
  const { decision, nuncaEntro } = leerPedido(pedido);
  const integraciones = nuncaEntro ? [] : await integracionesVivas({ usuarioId, tenantId, rol: objetivo.rol });
  exigirDecision(integraciones, decision);

  const { data: motivo, error } = await acotada(supabaseAdmin()
    .rpc('equipo_desactivar_usuario', { p_tenant: tenantId, p_usuario: usuarioId, p_rol_actual: objetivo.rol, p_actor: actor.id }),
    'equipo.desactivar');
  if (error) throw new Error(`equipo.desactivar: ${error.message}`);
  if (motivo === 'ultimo_dueno') {
    throw datoInvalido('usuarios_escri.es_el_unico_dueno_activo_2');
  }
  if (motivo !== 'ok') {
    throw datoInvalido('usuarios_escri.esa_cuenta_ya_no_estaba');
  }

  // La revocación REAL, después de la fila (que ya cerró panel y RLS): bloqueo en Auth, sesiones, conexiones MCP, llaves y lo que se decidió
  // cortar. El bloqueo solo NO borra las sesiones: reactivar la cuenta las habría revivido (F62). Si algo falla se dice, no se finge.
  const rev = await revocarAccesos({ usuarioId, tenantId, banear: true, credenciales: { integraciones, decision } });
  const sesionRevocada = rev.ban && rev.sesiones;
  const credenciales = credencialesDe(rev);
  await anotar(tenantId, 'usuario.desactivado', usuarioId, { rol: objetivo.rol, sesion_revocada: sesionRevocada, ...detalleCredenciales(credenciales) }, actor);
  return { sesionRevocada, ...credenciales };
}

export interface ResultadoReactivacion {
  /** `true` si Auth levantó el ban. `false` = la fila quedó activa pero la
   *  persona sigue sin poder iniciar sesión: hay que reintentar. */
  accesoRestaurado: boolean;
}

export async function reactivarUsuario(
  tenantId: string,
  usuarioId: string,
  actor: ActorEquipo,
): Promise<ResultadoReactivacion> {
  exigirUuid(usuarioId);
  const objetivo = await leerObjetivo(tenantId, usuarioId);
  if (objetivo.activo) throw datoInvalido('usuarios_escri.esa_cuenta_ya_esta_activa');

  // F62: lo que quedó abierto ANTES de la baja no vuelve con la cuenta. Se borra primero, y si no se puede confirmar la cuenta sigue de baja.
  const previas = await revocarAccesos({ usuarioId, tenantId });
  if (!previas.sesiones || !previas.mcp) throw datoInvalido('usuarios_escri.no_se_cerraron_las_previas');

  const { data, error } = await acotada(supabaseAdmin().from('app_user')
    .update({ activo: true, desactivado_en: null, desactivado_por: null })
    .eq('id', usuarioId)
    .eq('tenant_id', tenantId)
    .eq('activo', false)
    .select('id'), 'equipo.reactivar');
  if (error) throw new Error(`equipo.reactivar: ${error.message}`);
  if (!Array.isArray(data) || data.length === 0) {
    throw datoInvalido('usuarios_escri.esa_cuenta_ya_estaba_activa');
  }

  let accesoRestaurado = true;
  try {
    const { error: errBan } = await supabaseAdmin().auth.admin.updateUserById(usuarioId, { ban_duration: 'none' });
    if (errBan) {
      accesoRestaurado = false;
      logger.error('equipo.desban_fallo', { usuario: usuarioId, err: errBan.message });
    }
  } catch (e) {
    accesoRestaurado = false;
    logger.error('equipo.desban_fallo', { usuario: usuarioId, err: e instanceof Error ? e.message : String(e) });
  }

  await anotar(tenantId, 'usuario.reactivado', usuarioId, { rol: objetivo.rol, acceso_restaurado: accesoRestaurado }, actor);
  return { accesoRestaurado };
}

export interface ResultadoCierreSesiones {
  /** `true` si se tumbaron las sesiones vivas Y las conexiones MCP (puede
   *  ser 0 de cada una — no es un fallo). `false` = alguna falló: se dice,
   *  no se finge, igual que `sesionRevocada` en la baja. */
  sesionesCerradas: boolean;
}

/**
 * FASE 1 · SEG-SESIONES (checklist 31 v2 #5): cierra TODAS las sesiones
 * vivas de alguien del equipo de un tiro, SIN darlo de baja — el caso real
 * es «sospecho que alguien más tiene su sesión» o «perdió el celular»,
 * donde la persona sigue trabajando y no hay por qué banearla.
 *
 * `revocar_sesiones_usuario` (migración 0840, SOLO LOCAL hoy) borra las
 * filas de `auth.sessions` del usuario — `auth.refresh_tokens.session_id`
 * las referencia con `ON DELETE CASCADE`, así que sus refresh tokens caen
 * con ellas. Es el equivalente de `admin.signOut(jwt, 'global')` para
 * cuando quien actúa NO tiene el JWT de esa sesión (el caso de un admin
 * sobre OTRO usuario) — el SDK de supabase-js no ofrece esa llamada por
 * userId, solo por JWT (ver el comentario de `desactivarUsuario` arriba).
 *
 * Mismo patrón que el ban de `desactivarUsuario`: `leerObjetivo` ancla al
 * tenant y rechaza un superadmin; no se exige `activo` (cerrar sesiones de
 * una cuenta ya de baja es un no-op inofensivo, no un error); best-effort
 * con el resultado DICHO, nunca fingido; bitácora siempre, con el
 * resultado real en el detalle.
 */
export async function cerrarSesionesUsuario(
  tenantId: string,
  usuarioId: string,
  actor: ActorEquipo,
): Promise<ResultadoCierreSesiones> {
  exigirUuid(usuarioId);
  const objetivo = await leerObjetivo(tenantId, usuarioId);

  // F10/F11: un token MCP no depende de la sesión del panel; quien entró con ella pudo dejar uno conectado y seguiría leyendo.
  const rev = await revocarAccesos({ usuarioId, tenantId });
  const sesionesCerradas = rev.sesiones && rev.mcp;

  await anotar(tenantId, 'usuario.sesiones_cerradas', usuarioId, {
    rol: objetivo.rol, sesiones_cerradas: sesionesCerradas, ...(rev.mcp ? {} : { mcp_sin_revocar: true }),
  }, actor);
  return { sesionesCerradas };
}

export interface ContextoAcceso {
  /** El nombre de la flota, para el correo. `null` si no se pudo leer. */
  flotaNombre: string | null;
  /** Quién invita — el correo lo firma una persona. */
  invitaNombre: string | null;
}

export type ResultadoCorreoAcceso =
  | { enviado: true }
  /** Sin RESEND_API_KEY: no es un fallo, es que el canal no está encendido. */
  | { enviado: false; motivo: 'sin_configurar' }
  | { enviado: false; motivo: 'fallo' };

/**
 * El correo de acceso (`avisoInvitacion`, que existía como plantilla y nadie
 * emitía — auditoría 24). Lo usan el alta y «Reenviar acceso». Best-effort:
 * el resultado se DICE en pantalla; nunca se afirma «le llegó» sin `ok`.
 */
export async function enviarCorreoDeAcceso(
  email: string,
  rol: string,
  contexto: ContextoAcceso,
): Promise<ResultadoCorreoAcceso> {
  const r = await enviarCorreo(
    email,
    avisoInvitacion({ flota: contexto.flotaNombre, invitaNombre: contexto.invitaNombre, rol: nombreDeRol(rol) }),
    // De `acceso@`, como el magic link: es la llave de la cuenta, no un aviso.
    { remitenteLocal: 'acceso' },
  );
  if (r.ok) return { enviado: true };
  if (r.motivo === 'sin_configurar') return { enviado: false, motivo: 'sin_configurar' };
  logger.warn('equipo.correo_acceso_fallo', { motivo: r.motivo, detalle: r.detalle });
  return { enviado: false, motivo: 'fallo' };
}

/**
 * Reenvía el correo de acceso a alguien del equipo (solo activos), y lo anota.
 */
export async function reenviarAcceso(
  tenantId: string,
  usuarioId: string,
  actor: ActorEquipo,
  contexto: ContextoAcceso,
): Promise<ResultadoCorreoAcceso & { email: string }> {
  exigirUuid(usuarioId);
  const objetivo = await leerObjetivo(tenantId, usuarioId);
  if (!objetivo.activo) throw datoInvalido('usuarios_escri.esa_cuenta_esta_dada_de_2');

  const r = await enviarCorreoDeAcceso(objetivo.email, objetivo.rol, contexto);
  if (r.enviado) {
    await anotar(tenantId, 'usuario.acceso_reenviado', usuarioId, { rol: objetivo.rol }, actor);
  }
  return { ...r, email: objetivo.email };
}
