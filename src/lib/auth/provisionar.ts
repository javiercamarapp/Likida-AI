// ═══════════════════════════════════════════════════════════════════════════
// ALTA DE UN USUARIO DEL PANEL. `app_user.id` tiene que ser el mismo `id` de
// `auth.users`, así que la fila de `app_user` no se puede insertar antes de
// que exista el usuario de Auth. Se crea aquí con la Admin API (service-role,
// vía supabaseAdmin()) y `email_confirm: true` para que no haga falta un paso
// de confirmación aparte — el primer login real (magic link o Google) ya es
// la confirmación.
//
// `tenantId` acepta `null` porque `app_user.tenant_id` nulo es una fila
// válida: significa superadmin, no "sin asignar" (0001_init.sql:17). El
// default de `rol` es `flota_admin` porque es el caso común — dar de alta al
// contralor de una flota — y `superadmin` se pide explícito.
// ═══════════════════════════════════════════════════════════════════════════
import { supabaseAdmin } from '@/lib/supabase/admin';
import { destinatarioWhatsApp } from '@/lib/meta/client';
import { logger } from '@/lib/logger';
import { digitosTelefono, variantesTelefono } from '@/lib/likida/telefono_variantes';
import { columnasPendiente } from '@/lib/likida/telefono_pendiente';
import { esCorreoYaRegistrado, esTelefonoYaIdentificado } from './invitar';
import { ROTULOS_ROL } from './roles';

/** El dominio de `app_user_rol_dominio` menos `operador` (sin login desde el
 *  7-ago-2026). `vendedor` (0105) es rol de LIKIDA: siempre con tenantId
 *  null, como superadmin — su panel es /vendedor, no /dashboard. */
/**
 * CT-SEG-04: ¿este correo tiene una cuenta de acceso (fila en `app_user`)? Lo usa el hook de correo de Auth para NO mandar
 * correo de marca —remitente y logo de Likida, con un enlace de un solo uso— a direcciones que nadie dio de alta. La
 * comparacion es en minusculas (Auth y `app_user.email` guardan minusculas, A37-S24-06). LANZA si la base no responde: quien
 * llama decide (el hook falla cerrado y ruidoso, nunca lo confunde con "no existe").
 */
export async function existeCuentaDeAcceso(correo: string): Promise<boolean> {
  const email = correo.trim().toLowerCase();
  if (!email) return false;
  return await existeFilaAppUser(supabaseAdmin(), email);
}

/** UNA sola consulta a `app_user` por correo, compartida con el alta (`provisionarUsuario`) para no sumar acceso directo a datos. */
async function existeFilaAppUser(admin: ReturnType<typeof supabaseAdmin>, email: string): Promise<boolean> {
  const { data, error } = await admin.from('app_user').select('id').eq('email', email).maybeSingle();
  if (error) throw new Error(error.message);
  return data != null;
}

export type RolAppUser = 'superadmin' | 'flota_admin' | 'contador' | 'encargado' | 'vendedor' | 'nomina'
  | 'finanzas' | 'captura_cp' | 'servicio_cliente' | 'monitoreo' | 'comprobantes';

/**
 * LA ÚNICA traducción de `RolAppUser` a texto de pantalla.
 *
 * ARQUITECTURA 25 (BAJO, REINCIDENTE). Había cuatro copias de este mapa
 * (`admin/equipo`, `admin/mi-perfil`, `dashboard/mi-perfil`,
 * `dashboard/sesiones-mcp`) y ya habían divergido: dos seguían nombrando
 * `operador` (retirado del dominio en la 0086, sin login desde el
 * 7-ago-2026) y ninguna de las tres copias sin tipar traía `vendedor`
 * (0105) — ese superadmin salía con su rol crudo, "vendedor", en vez de un
 * rótulo. `Record<RolAppUser, string>` (exhaustivo, TypeScript avisa si
 * falta un rol) es la forma correcta; las otras tres eran
 * `Record<string, string>` y caían a `?? s.rol` en silencio.
 */
// Identidad Rovaq (10-nov-2026): los rótulos en frase salen de la tabla ÚNICA `ROTULOS_ROL` (`roles.ts`); antes el mismo rol se llamaba
// distinto en el pie, en Mi perfil y en Equipo.
export const ROL_LABEL: Record<RolAppUser, string> = {
  superadmin: ROTULOS_ROL.superadmin.nombre,
  flota_admin: ROTULOS_ROL.flota_admin.nombre,
  encargado: ROTULOS_ROL.encargado.nombre,
  contador: ROTULOS_ROL.contador.nombre,
  vendedor: ROTULOS_ROL.vendedor.nombre,
  nomina: ROTULOS_ROL.nomina.nombre,
  finanzas: ROTULOS_ROL.finanzas.nombre,
  captura_cp: ROTULOS_ROL.captura_cp.nombre,
  servicio_cliente: ROTULOS_ROL.servicio_cliente.nombre,
  monitoreo: ROTULOS_ROL.monitoreo.nombre,
  comprobantes: ROTULOS_ROL.comprobantes.nombre,
};

/**
 * El rótulo del badge del sidebar y del menú de la cuenta. Desde la identidad Rovaq (10-nov-2026) es EL MISMO rótulo en frase que
 * `ROL_LABEL` («Dueño de la flota», «Jefe de tráfico»…), no una segunda tabla en mayúsculas: antes el mismo rol salía en mayúsculas
 * en el pie, «Dueño / Admin de flota» en Mi perfil y «Encargado» en Equipo. Se conserva el nombre `ROL_BADGE` para quien ya lo importa.
 * (Texto histórico de la auditoría 28 a continuación.) Antes vivía como `ROL_BADGE` en `dashboard/chrome.tsx`.
 *
 * AUDITORÍA 28, ARQ-B5 (BAJO, reincidente 26/27). Era la QUINTA copia del
 * dominio de roles (después de las cuatro de `ROL_LABEL` arriba), y el
 * barrido que debía verla —`rol_label_unico.test.ts`— casa por NOMBRE
 * (`grep … '(const|let) ROL_LABEL'`), así que `ROL_BADGE` le era invisible.
 * Estaba sin tipar (`Record<string, string>`): un sexto rol pone `tsc` en
 * rojo aquí (falta la clave en `Record<RolAppUser, string>`, exhaustivo) y
 * NUNCA en `chrome.tsx` — el sidebar habría impreso la clave cruda, lo que
 * ya le pasó a `vendedor` antes de la 0105.
 *
 * Las cinco claves son el dominio REAL de `app_user.rol` (constraint
 * `app_user_rol_dominio`: 0044_rol_encargado.sql lo abrió,
 * 0086_retirar_rol_operador.sql retiró `operador` —el chofer ya no tiene
 * login, solo WhatsApp— y 0105_zona_vendedores.sql agregó `vendedor`) — no
 * una etiqueta de adorno: decía "FLOTA" fijo para todos, y quien entra es
 * un `flota_admin`, un contador o un encargado, que no ven lo mismo. Un rol
 * nuevo cae al `??` de `chrome.tsx` y sale con su clave cruda, nunca vacío.
 */
export const ROL_BADGE: Record<RolAppUser, string> = ROL_LABEL;


/**
 * Normaliza el teléfono de oficina EXACTAMENTE como el del operador
 * (`administracion.ts:registrarOperador`): solo dígitos, lada 52 si vienen 10,
 * y la forma canónica de `destinatarioWhatsApp` — que es la que
 * `resolverCuentaOficina` (contactos.ts) sabe volver a encontrar. Guardarlo
 * con otro formato es guardarlo donde el matcher no lo ve, que era
 * exactamente el hallazgo D5: la columna existía (0059), el lector existía, y
 * ningún escritor la llenaba — el dueño de una flota nueva no podía escribirle
 * al bot sin un UPDATE a mano.
 */
function normalizarTelefonoOficina(crudo: string): string {
  const soloDigitos = digitosTelefono(crudo);
  if (soloDigitos.length < 10) {
    throw new Error(`El teléfono "${crudo}" tiene ${soloDigitos.length} dígitos; un número mexicano necesita 10 más la lada 52.`);
  }
  return destinatarioWhatsApp(soloDigitos.length === 10 ? `52${soloDigitos}` : soloDigitos);
}

/** Un usuario de Auth más nuevo que esto puede ser de otra invitación que está a medias (Auth creado, fila todavía no): no se toca. */
const MARGEN_ALTA_SIMULTANEA_MS = 10 * 60_000;

/** ¿El número ya es el WhatsApp vigente de un operador activo de ESTA flota (el dueño que maneja)? Entonces ya está probado. */
async function esNumeroDeLaFlota(admin: ReturnType<typeof supabaseAdmin>, tenantId: string, telefono: string): Promise<boolean> {
  const { data, error } = await admin.from('operador').select('id').eq('tenant_id', tenantId).eq('activo', true)
    .in('telefono', variantesTelefono(telefono)).order('id').limit(1);
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/**
 * Resuelve, por correo, un `auth.users` que YA EXISTE pero que `createUser`
 * no puede devolver (solo regresa el usuario que ÉL crea). Hace falta porque
 * `login/page.tsx:141-149` (Google OAuth) no tiene equivalente de
 * `shouldCreateUser:false` — Supabase no lo ofrece para OAuth —, así que
 * CUALQUIER correo real de Google se auto-registra en `auth.users` solo con
 * tocar "Entrar con Google", sin pasar por `provisionarUsuario`. Cuando
 * después un `flota_admin` invita a esa MISMA persona, `createUser` rebota
 * con "already registered" y, hasta este cambio, el alta se abandonaba ahí:
 * la cuenta existe en Auth pero no tiene fila `app_user` en ningún tenant y
 * queda huérfana en `/sin-acceso` para siempre (ver `SIN_ROL` en session.ts).
 *
 * supabase-js NO expone un `getUserByEmail`/`listUsers({ email })` — paginar
 * TODOS los usuarios del proyecto para encontrar uno sería tan lento como
 * inválido como lectura de un dato que debería ser puntual. `generateLink`
 * es el único método admin que acepta un correo y regresa el `User` completo
 * sin paginar. Se usa `type: 'recovery'` y no `signup`/`invite`/`magiclink` a
 * propósito: esos tres SÍ pueden CREAR al usuario si no existe todavía (ver
 * el comentario de `generateLink` en `@supabase/auth-js`), y esta función
 * solo se llama DESPUÉS de que `createUser` ya confirmó que el correo existe
 * — `recovery` es el único tipo que falla en vez de crear si una carrera lo
 * dejara de ser verdad entre una llamada y la otra. Genera un token de
 * recuperación sin usar en `auth.users` (efecto secundario inevitable del
 * único método disponible para esto), pero el link nunca se manda a nadie ni
 * se guarda — se descarta todo excepto `data.user.id`.
 */
async function resolverAuthExistentePorCorreo(
  admin: ReturnType<typeof supabaseAdmin>,
  email: string,
): Promise<{ id: string } | { reemplazable: string } | null> {
  const { data, error } = await admin.auth.admin.generateLink({ type: 'recovery', email });
  if (error || !data.user) return null;

  // A37-L-seguridad-tenant-01 (PRE-SECUESTRO DE CUENTA). Que el usuario de Auth
  // exista NO prueba que su dueño sea quien va a recibir la invitación: con
  // `enable_signup` abierto, un atacante que conoce el correo se registra antes
  // con SU contraseña (POST /auth/v1/signup) y, si se enlazara aquí, entraría
  // con el rol invitado. Solo se adopta lo que prueba el control del correo: el
  // correo confirmado y todas sus identidades de Google (un OAuth de Google
  // devuelve el correo ya verificado). Cualquier otro origen —identidad `email`
  // (contraseña), sin confirmar, sin identidades o ilegible— se rechaza
  // (fail-closed): el llamador conserva el error neutro de «ya registrado».
  const { data: leido, error: errLeer } = await admin.auth.admin.getUserById(data.user.id);
  const u = leido?.user;
  if (errLeer || !u) return null;
  const identidades = u.identities ?? [];
  const soloGoogle = identidades.length > 0 && identidades.every((i) => i.provider === 'google');
  if (!u.email_confirmed_at || !soloGoogle) {
    // F141: a nivel de alerta. Alguien registró este correo sin estar invitado y la invitación no podía surtir efecto.
    logger.error('provisionar.huerfano_no_adoptado', { userId: u.id, confirmado: Boolean(u.email_confirmed_at), soloGoogle });
    const creado = Date.parse(u.created_at ?? '');
    return Number.isFinite(creado) && Date.now() - creado > MARGEN_ALTA_SIMULTANEA_MS ? { reemplazable: u.id } : null;
  }
  return { id: u.id };
}

export async function provisionarUsuario(
  tenantId: string | null,
  emailCrudo: string,
  nombre?: string,
  rol: RolAppUser = 'flota_admin',
  /** Opcional: el WhatsApp de esta persona de oficina, para que el bot la
   *  reconozca cuando escriba (D5, auditoría 4). Vacío = no se captura. */
  telefono?: string,
): Promise<{ userId: string }> {
  // Se normaliza ANTES de crear el usuario de Auth: un teléfono inválido no
  // debe dejar a medias un alta (usuario de Auth creado, fila sin teléfono).
  const telefonoCanonico = telefono?.trim() ? normalizarTelefonoOficina(telefono) : null;
  // A37-S24-06: Auth guarda el correo en minúsculas; si `app_user.email` queda
  // con las mayúsculas de la captura, la búsqueda del huérfano (sensible a
  // mayúsculas) y el UNIQUE dejan de coincidir con Auth.
  const email = emailCrudo.trim().toLowerCase();

  const admin = supabaseAdmin();
  // F37 (1049): el WhatsApp que escribió quien invita no prueba de quién es. Queda por confirmar y no identifica, no recibe avisos ni le
  // quita el número a nadie hasta que su titular lo acepte desde ese chat. El personal de Likida (sin flota) no pasa por el bot de flotas.
  const directo = telefonoCanonico !== null && (tenantId === null || await esNumeroDeLaFlota(admin, tenantId, telefonoCanonico));
  const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });

  let userId: string;
  // Si el usuario de Auth lo creó ESTA llamada, el rollback de abajo puede
  // borrarlo sin reparos. Si en vez lo ENLAZAMOS porque ya existía (rama de
  // "already registered"), NO es nuestro para borrar — borrarlo sería tirar
  // la cuenta real de otra persona (o la de este mismo usuario en otro flujo)
  // por un choque de ESTE insert.
  let authEsNuestro: boolean;

  if (error || !data.user) {
    // Cualquier otro fallo de `createUser` (SMTP, cuota, etc.) sigue su
    // camino de siempre: no es el caso que esta rama resuelve.
    if (!error || !esCorreoYaRegistrado(error)) {
      throw new Error(error?.message ?? 'no se pudo crear el usuario de Auth');
    }

    // `app_user.email` es NOT NULL UNIQUE desde la 0001 — a lo más una fila
    // en TODO el proyecto, de cualquier tenant. Si YA hay una, este correo de
    // verdad es cliente de Likida (aquí o en otra flota, quizá la
    // competencia) y SEG-7 (invitar.ts) exige seguir tratándolo como "ya
    // registrado" sin tocar nada — el llamador ya sabe traducir este mismo
    // error con `esCorreoYaRegistrado`/`mensajeAltaNeutro`. Solo cuando NO
    // hay ninguna fila `app_user` es el caso huérfano de Google: se completa
    // el alta de verdad enlazando la fila nueva al `id` de Auth que YA
    // EXISTE, en vez de dejarla abandonada.
    if (await existeFilaAppUser(admin, email)) throw new Error(error.message);

    const resuelto = await resolverAuthExistentePorCorreo(admin, email);
    if (!resuelto) throw new Error(error.message);

    if ('reemplazable' in resuelto) {
      // F141: esa cuenta no tiene acceso a nada (sin fila en `app_user`) y no prueba ser del dueño del correo. Se retira y se crea la de la
      // invitación, que solo se abre con el enlace que llega a ese buzón: ninguna contraseña ni sesión anterior sobrevive.
      const { error: errRetiro } = await admin.auth.admin.deleteUser(resuelto.reemplazable);
      if (errRetiro) {
        logger.error('provisionar.huerfano_sin_retirar', { userId: resuelto.reemplazable, err: errRetiro.message });
        throw new Error(error.message);
      }
      const nuevo = await admin.auth.admin.createUser({ email, email_confirm: true });
      if (nuevo.error || !nuevo.data.user) throw new Error(nuevo.error?.message ?? 'no se pudo crear el usuario de Auth');
      userId = nuevo.data.user.id;
      authEsNuestro = true;
    } else {
      userId = resuelto.id;
      authEsNuestro = false;
    }
  } else {
    userId = data.user.id;
    authEsNuestro = true;
  }

  const fila = { id: userId, email, nombre: nombre ?? null, rol };
  const porConfirmar = telefonoCanonico === null ? {} : columnasPendiente(telefonoCanonico);
  let { error: errInsert } = await admin.from('app_user').insert({ ...fila, tenant_id: tenantId, telefono: directo ? telefonoCanonico : null, ...(directo ? {} : porConfirmar) });
  // El número propio choca con otro registro: no se dice cuál, queda por confirmar como cualquiera.
  if (errInsert && directo && tenantId !== null && esTelefonoYaIdentificado(new Error(errInsert.message))) {
    ({ error: errInsert } = await admin.from('app_user').insert({ ...fila, tenant_id: tenantId, telefono: null, ...porConfirmar }));
  }
  if (errInsert) {
    if (authEsNuestro) {
      // ── ROLLBACK (auditoría 24, H6). Sin esto, un insert que rebota (el
      // teléfono ya identifica a otra cuenta — índice 0059—, un bache) dejaba
      // un usuario de Auth SIN fila en app_user: una cuenta que puede iniciar
      // sesión (magic link) y aterriza en /sin-acceso, y que además bloquea
      // para siempre un segundo alta con el mismo correo («already
      // registered»). Se borra el usuario de Auth que ESTA llamada creó; si el
      // borrado también falla, se dice en el log y el error original sigue su
      // camino — el llamador ya sabe que el alta no se completó.
      const { error: errBorrar } = await admin.auth.admin.deleteUser(userId);
      if (errBorrar) {
        logger.error('provisionar.rollback_fallo', { userId, err: errBorrar.message, causa: errInsert.message });
      }
    }
    throw new Error(errInsert.message);
  }

  return { userId };
}
