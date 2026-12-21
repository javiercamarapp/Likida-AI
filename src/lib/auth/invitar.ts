// ═══════════════════════════════════════════════════════════════════════════
// INVITAR A ALGUIEN DEL EQUIPO DESDE EL PANEL DEL CLIENTE (D6, auditoría 4).
//
// `provisionarUsuario` ya hace el alta completa (Auth + app_user + teléfono
// normalizado). Lo que faltaba era la puerta del DUEÑO: hasta hoy todo usuario
// nuevo pasaba por Javier (/admin/usuarios/nuevo). Este módulo es la parte
// PURA de esa puerta — validar lo capturado y traducir los errores duros — y
// vive aparte de la página por dos razones:
//
//   1. Se prueba sin sesión y sin Supabase (invitar.test.ts).
//   2. No importa `supabaseAdmin`, así que el catálogo `ROLES_INVITABLES`
//      puede viajar como PROP al formulario cliente sin riesgo de arrastrar
//      la llave de servicio al bundle (el mismo patrón que `MODOS_TARIFA` en
//      /dashboard/clientes).
//
// ── POR QUÉ VALIDAR ANTES **Y** TRADUCIR DESPUÉS, y no solo una de las dos ─
//
// `provisionarUsuario` lanza `Error` genérico, no `DatoInvalido`, así que
// `mensajeParaPantalla` convertiría "ese correo ya existe" en "falla del
// sistema" — mentira doble: acusa al sistema y no dice qué corregir.
//
//   · El TELÉFONO CORTO se valida AQUÍ, antes de llamar: la regla es
//     determinista (menos de 10 dígitos rechaza, el mismo piso que
//     `normalizarTelefonoOficina`) y atajarla antes evita hasta la
//     posibilidad de un alta a medias. El piso es EL MISMO a propósito y no
//     más estricto: `destinatarioWhatsApp` acepta 10, 12 (52+10) y 13 (521+10)
//     dígitos, y rechazar aquí lo que provisionar aceptaría sería inventar
//     una regla.
//   · El CORREO DUPLICADO no se puede saber antes sin consultar dos almacenes
//     (auth.users y app_user) y aun así quedaría la carrera entre consultar y
//     crear. La fuente de verdad es el error de Supabase, así que ese se
//     TRADUCE después, por patrón (`descifrarErrorProvision`).
// ═══════════════════════════════════════════════════════════════════════════
import { DatoInvalido, datoInvalido } from '@/lib/likida/errores';
import { ROTULOS_ROL, AGENTE_DE_ROL } from './roles';
import { RUTAS_POR_AGENTE, rutaPermitidaEnPerfil } from './visibilidad';

/**
 * Los roles que un dueño puede invitar, con la verdad de qué ve cada uno —
 * los `detalle` salen de `AREAS_POR_ROL` (visibilidad.ts), que es quien de
 * verdad decide, no de lo que suene bien en un formulario.
 *
 * `superadmin` NO está y también se rechaza en el servidor (`validarInvitacion`
 * cae al fail-closed del catálogo): el select no lo ofrece, pero una server
 * action es un endpoint POST alcanzable sin pasar por el select — el mismo
 * agujero que la auditoría 13 cerró en /admin/usuarios/nuevo. `operador`
 * tampoco: ya no tiene login (7-ago-2026, solo WhatsApp). Y `vendedor`
 * (0105) tampoco: es un rol de LIKIDA (tenant null, panel /vendedor) y su
 * única puerta es /admin/vendedores — ver `validarInvitacionVendedor`.
 */
//
// Los rótulos salen de `roles.ts` (auditoría 24, H18): una sola fuente para
// esta forma, la de /admin/usuarios/nuevo, la lista del equipo y la cinta de
// «ver como». Antes cada pantalla tenía su copia y no decían lo mismo.
export const ROLES_INVITABLES = [
  { valor: 'contador', rotulo: ROTULOS_ROL.contador.nombre, detalle: ROTULOS_ROL.contador.detalle },
  { valor: 'encargado', rotulo: ROTULOS_ROL.encargado.nombre, detalle: ROTULOS_ROL.encargado.detalle },
  { valor: 'flota_admin', rotulo: ROTULOS_ROL.flota_admin.nombre, detalle: ROTULOS_ROL.flota_admin.detalle },
] as const;

/** Los roles de agente (0949 + 1037): cada uno ve SOLO su agente. */
export type RolDeAgente = 'nomina' | 'finanzas' | 'captura_cp' | 'servicio_cliente' | 'monitoreo' | 'comprobantes';

const ROLES_DE_AGENTE_INVITABLES: readonly RolDeAgente[] = ['nomina', 'finanzas', 'captura_cp', 'servicio_cliente', 'monitoreo', 'comprobantes'];

/**
 * Los roles de agente, con su descripción corta (`ROTULOS_ROL`). NO están en `ROLES_INVITABLES` a propósito: esa lista es la de los
 * roles de oficina; un rol de agente solo se ofrece (y se acepta en el servidor) con `rolesInvitablesPara`, que mira quién invita y
 * el perfil de la flota.
 */
export const OPCIONES_ROL_AGENTE = ROLES_DE_AGENTE_INVITABLES.map((valor) => ({
  valor, rotulo: ROTULOS_ROL[valor].nombre, detalle: ROTULOS_ROL[valor].detalle,
}));

/** Compatibilidad: la opción de `nomina` (0949). */
export const OPCION_NOMINA = OPCIONES_ROL_AGENTE[0];

export type RolInvitable = (typeof ROLES_INVITABLES)[number]['valor'];
export type OpcionRol = (typeof ROLES_INVITABLES)[number] | (typeof OPCIONES_ROL_AGENTE)[number];

/** Desde dónde se invita: el rol de quien invita y el perfil de LA FLOTA a la que se invita (sesión, nunca el formulario). */
export interface ContextoInvitacion {
  rolInvitador: string;
  perfil: string | null | undefined;
}

/**
 * Los roles que ESTA persona puede invitar (o asignar) en ESTA flota. La lista de oficina y, solo si quien invita es el dueño de la
 * flota (`flota_admin`: ni el superadmin, ni contador ni encargado), también los roles de agente cuyo agente la flota tiene: con el
 * perfil `cinco_agentes`, solo los agentes que el perfil deja ver (Comprobantes y facturas queda en stand-by y no se ofrece). Sin
 * contexto, la lista de oficina: ninguna llamada existente cambia.
 */
export function rolesInvitablesPara(ctx?: ContextoInvitacion): readonly OpcionRol[] {
  if (!ctx || ctx.rolInvitador !== 'flota_admin') return ROLES_INVITABLES;
  const agentes = OPCIONES_ROL_AGENTE.filter((o) => {
    if (!ctx.perfil) return true;
    return rutaPermitidaEnPerfil(ctx.perfil, RUTAS_POR_AGENTE[AGENTE_DE_ROL[o.valor]][0]);
  });
  return [...ROLES_INVITABLES, ...agentes];
}

export interface InvitacionValida {
  email: string;
  nombre?: string;
  rol: RolInvitable | RolDeAgente;
  /** Como se tecleó (recortado): `provisionarUsuario` lo normaliza adentro. */
  telefono?: string;
}

/** El mismo criterio superficial que `validarCliente`: forma de correo, no
 *  existencia — comprobar que existe requeriría mandarle algo. */
const CORREO_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Minúsculas a propósito: Supabase Auth guarda el correo en minúsculas, y
 *  si `app_user.email` quedara como se tecleó ("Ana@Flota.mx"), las dos
 *  tablas dirían correos distintos de la misma cuenta. Compartido entre las
 *  DOS puertas de invitación (flota y vendedor) para que las reglas del
 *  correo no puedan divergir. */
function correoDeInvitacion(crudo: string): string {
  const email = crudo.trim().toLowerCase();
  if (email === '') throw datoInvalido('invitar.falta_el_correo_es_con');
  if (email.length > 160) throw datoInvalido('invitar.el_correo_no_puede_pasar');
  if (!CORREO_RE.test(email)) {
    throw datoInvalido('invitar.no_se_ve_como_un', { email });
  }
  return email;
}

function nombreDeInvitacion(crudo: string): string | undefined {
  const nombre = crudo.trim();
  if (nombre.length > 120) throw datoInvalido('invitar.el_nombre_no_puede_pasar');
  return nombre || undefined;
}

export function validarInvitacion(c: {
  email: string;
  nombre: string;
  rol: string;
  telefono: string;
}, ctx?: ContextoInvitacion): InvitacionValida {
  const email = correoDeInvitacion(c.email);
  const nombre = nombreDeInvitacion(c.nombre);

  // Fail closed contra el catálogo: cualquier valor que no esté en la lista
  // rebota — `superadmin` incluido, aunque el select nunca lo ofrezca.
  const rol = rolesInvitablesPara(ctx).find((r) => r.valor === c.rol)?.valor;
  if (!rol) {
    throw datoInvalido('invitar.elige_el_rol_de_la');
  }

  const telefono = c.telefono.trim();
  if (telefono !== '') {
    const digitos = telefono.replace(/[^\d]/g, '');
    if (digitos.length < 10) {
      throw datoInvalido('invitar.el_whatsapp_tiene_digitos_y', { telefono, length: digitos.length });
    }
  }

  return { email, nombre: nombre || undefined, rol, telefono: telefono || undefined };
}

/**
 * Los errores DUROS de `provisionarUsuario` que sí son culpa de lo capturado,
 * traducidos a `DatoInvalido` para que `mensajeParaPantalla` los enseñe
 * VERBATIM en vez de generizarlos a "falla del sistema".
 *
 * Devuelve `null` para todo lo demás: un error desconocido NO es de captura y
 * debe seguir su camino (log completo + mensaje genérico honesto).
 */
const CORREO_YA_REGISTRADO_RE = /already (been )?registered|email_exists|app_user_email/i;
const TELEFONO_YA_IDENTIFICADO_RE = /app_user_telefono_uniq|telefono_identidad_unica/;

/**
 * ¿El alta falló porque ese WhatsApp YA identifica a otra cuenta, chofer o contacto de Likida? El índice único de 0059
 * (`app_user_telefono_uniq`) o el guardián de 0951 (`telefono_identidad_unica`, que mira `operador`, `app_user` y `vigia_contacto`
 * de TODAS las flotas): el teléfono es la llave de enrutamiento del bot y no puede señalar a dos personas.
 */
export function esTelefonoYaIdentificado(e: unknown): boolean {
  return TELEFONO_YA_IDENTIFICADO_RE.test(e instanceof Error ? e.message : '');
}

/**
 * ¿El alta falló porque la identidad que se quería dar de alta YA existe en Likida: ese correo ya tiene cuenta, o (F24, escaneo del
 * 2-dic) ese WhatsApp ya identifica a otra cuenta, chofer o contacto?
 *
 * Correo: Supabase Auth "A user with this email address has already been registered" (y variantes), o el índice único de
 * app_user.email si el duplicado se colara hasta el insert. Exportado aparte de `descifrarErrorProvision` por SEG-7 (auditoría
 * 24): la puerta del DUEÑO no puede enseñar este caso con un mensaje distinto —sería un oráculo de qué correos son clientes de
 * Likida (de OTRA flota, quizá la competencia)—, así que la página lo detecta con esto y contesta lo mismo que en el alta buena. La
 * puerta de /admin (superadmin) sí lo dice con todas sus letras: ahí no hay tercero a quien ocultárselo.
 *
 * WhatsApp: lo MISMO, y por la misma razón. La base rechaza un número que ya es de un chofer, una cuenta de oficina o un contacto
 * del Vigía de OTRA flota con un 23505 que a propósito no dice de quién es (0951); si el panel del dueño lo traducía a un mensaje
 * aparte, el formulario devolvía el oráculo que la base evitó: «error» = ese número es de alguien en alguna flota, «Listo» = libre.
 *
 * OJO con el nombre: es histórico y la página del dueño lo importa tal cual. Quien necesite SOLO el correo (`provisionar.ts` lo usa
 * sobre el error de Auth) no se ve afectado: el WhatsApp nunca viaja en un error de `createUser`.
 */
export function esCorreoYaRegistrado(e: unknown): boolean {
  return CORREO_YA_REGISTRADO_RE.test(e instanceof Error ? e.message : '') || esTelefonoYaIdentificado(e);
}

/**
 * El mensaje NEUTRO del alta desde el panel del dueño: el mismo texto salga bien o choque con una identidad existente (el
 * correo ya tenía cuenta, o el WhatsApp ya era de otra cuenta, chofer o contacto). No afirma que se creó nada ni que no — dice lo
 * que es verdad en todos los casos. Aquí y no inline en la página para que la prueba lo fije junto con `esCorreoYaRegistrado`.
 */
// A39-S21-01: el texto no manda a mirar la lista «Tu equipo» ni a avisar a Likida si falta: esa pista
// enseñaba a usar la lista como oráculo (aparece = cuenta nueva; no aparece = ya era cliente de otra flota).
// F24: el WhatsApp entra en las dos mitades por la misma razón; sin eso, el texto de «Listo» sería falso cuando el número chocó
// (no se crea nada) y la única forma de no mentir sería decir que chocó.
export function mensajeAltaNeutro(email: string): string {
  return `Listo. Si ${email} no tenía cuenta en Likida (y el WhatsApp que capturaste, si capturaste uno, no estaba ya registrado), ` +
    'ya puede entrar con su correo (enlace mágico) y le mandamos un aviso. ' +
    'Si ya la tenía, o ese WhatsApp ya estaba registrado, no se creó nada nuevo y esa persona sigue entrando con el acceso que ya tenga.';
}

export function descifrarErrorProvision(e: unknown): DatoInvalido | null {
  const m = e instanceof Error ? e.message : '';

  // Esta función es de las puertas de /admin (superadmin) y de vendedores, que dicen las cosas con todas sus letras. La del DUEÑO
  // no pasa por aquí para estos dos casos: contesta igual haya o no choque (`esCorreoYaRegistrado`, F24).
  //
  // OJO con lo que el mensaje NO afirma: no dice "ya puede entrar" — la cuenta
  // podría existir a medias (Auth sí, app_user no) o en otra flota, y
  // afirmarlo sería inventar. Ver `esCorreoYaRegistrado`.
  if (CORREO_YA_REGISTRADO_RE.test(m)) {
    return datoInvalido('invitar.ese_correo_ya_tiene_una');
  }

  // El índice único global de 0059: un teléfono es LA llave de enrutamiento
  // del bot y no puede señalar a dos cuentas. Falla en el insert, DESPUÉS de
  // crear el usuario de Auth — por eso el mensaje pide reintentar con otro
  // correo no: con otro NÚMERO, que es lo que estorbó.
  if (esTelefonoYaIdentificado(e)) {
    return datoInvalido('invitar.ese_whatsapp_ya_identifica_a');
  }

  // El teléfono corto de `normalizarTelefonoOficina`. `validarInvitacion` lo
  // ataja antes, así que esto es cinturón y tirantes por si otro camino llama
  // a provisionar sin pasar por ella: el mensaje ya está escrito para leerse.
  if (/necesita 10 más la lada 52/.test(m)) return new DatoInvalido(m);

  return null;
}

export interface InvitacionVendedorValida {
  email: string;
  nombre?: string;
}

/**
 * La validación del alta de un VENDEDOR (0105) — la puerta de
 * /admin/vendedores, solo superadmin. El rol NO se pregunta: esta puerta
 * produce únicamente `vendedor` (rol de LIKIDA, tenant null), así que no hay
 * catálogo que ofrecer ni forma de pedir otro por POST. Correo y nombre
 * pasan por LOS MISMOS helpers que `validarInvitacion`: si la regla del
 * correo cambia, cambia para las dos puertas a la vez. Sin teléfono a
 * propósito: el vendedor no habla con el bot de WhatsApp de ninguna flota.
 */
export function validarInvitacionVendedor(c: { email: string; nombre: string }): InvitacionVendedorValida {
  return { email: correoDeInvitacion(c.email), nombre: nombreDeInvitacion(c.nombre) };
}
