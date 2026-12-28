import { ahoraMs } from '@/lib/saludo';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import {
  estadoMfa, MSG_MFA_SUPERADMIN, MSG_PRIMER_FACTOR_SUPERADMIN, type VeredictoMfaSuperadmin,
} from '@/lib/auth/mfa';
import { requireSessionTenant } from '@/lib/auth/guard';
import { CLAVE_MIN, guardarClave, validarClave } from '@/lib/auth/contrasena';
import { MSG_FACTOR_RECIENTE } from '@/lib/auth/stepup';
import { registrarFactorAprobado, altaFactorAutorizada, consumirAltaFactor } from '@/lib/auth/superadmin_factor';
import { rateLimit } from '@/lib/ratelimit';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { ROL_LABEL, type RolAppUser } from '@/lib/auth/provisionar';
import {
  listarMisClientesMcp, revocarSesionesMcp, type ClienteMcpConectado,
} from '@/lib/mcp/sesiones';
import { revocarConexionesMcp } from '@/lib/auth/revocacion';
import AvatarUploader from '../../admin/mi-perfil/avatar-uploader';
import { sufijoTenant } from '../sufijo';
import type { Metadata } from 'next';
import { Boton, BotonEnlace, EncabezadoPagina, Insignia, Pestanas, Pila, Rejilla, SinDato, Tabla, Tarjeta } from '@/app/ui-proto/piezas';
import { AvisoResultado } from '@/app/admin/ui/aviso-resultado';
import { BotonConfirmar } from '@/app/admin/ui/confirmar';
import { Casillas } from '../../login/casillas';
import { BotonModal, CampoIdioma, ModalDeRuta } from './piezas-perfil';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { pestanasPerfil } from './pestanas';
import { fechaHoraMx, fechaMx } from '@/lib/formato';
import '../cuenta.css';
import { getT } from '@/lib/i18n/servidor';
import { rico } from '@/lib/i18n/rico';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('resto');
  return { title: t('cta.pf.titulo') };
}

export const dynamic = 'force-dynamic';

/** Tipos de imagen que el bucket acepta. Un `.svg` puede traer script
 *  adentro y el bucket `avatares` es PÚBLICO — servirlo desde nuestro
 *  dominio sería XSS almacenado, así que no entra. */
const TIPOS = new Set(['image/jpeg', 'image/png', 'image/webp']);
const TOPE_BYTES = 2 * 1024 * 1024;

/** Los roles de flota que pueden tener una conexión MCP (CHECK `mcp_oauth_token_rol_dominio`, 0271). */
const ROLES_CON_MCP: ReadonlySet<string> = new Set(['flota_admin', 'contador', 'encargado']);

/**
 * MI PERFIL — el panel del cliente por fin edita su propio perfil.
 *
 * La migración 0046 dejó `app_user.avatar_url` y el bucket público
 * `avatares` desde el 12-ago, y su propio comentario decía que la columna
 * servía "el día que su propio panel tenga edición de perfil". Hasta hoy solo
 * la usaba Javier desde /admin/mi-perfil: el contralor de una flota veía su
 * inicial en un círculo y no tenía dónde cambiarla.
 *
 * Se reusa el `AvatarUploader` de /admin — mismo componente, no una copia
 * (una copia se desincroniza y termina siendo dos productos).
 *
 * SEGURIDAD: las dos server actions vuelven a exigir sesión ADENTRO y
 * escriben SIEMPRE contra el `userId` de esa sesión — nunca contra un id que
 * venga del formulario. El modo de falla #1 del código escrito por agentes es
 * IDOR, y un perfil editable es exactamente donde aparecería.
 */
/**
 * El destino de vuelta, conservando el `?tenant=` del superadmin.
 *
 * A NIVEL DE MÓDULO, no dentro del componente: las acciones inline de esta
 * página la usan, y una función capturada por closure de un `'use server'`
 * tiene que serializarse en `encryptActionBoundArgs` — que no puede con
 * funciones. Es el mismo defecto que rompió /dashboard/despacho (ver la nota
 * de `guardiaDespacho` en su page.tsx): reventaba en CADA render con un
 * rechazo no manejado, y el síntoma visible no se parecía en nada a la causa.
 * Recibiendo `sufijo` por parámetro, lo capturado es un string.
 */
function volverAMiPerfil(sufijo: string, estado: string): string {
  return `/dashboard/mi-perfil${sufijo ? `${sufijo}&` : '?'}${estado}`;
}

/**
 * HALLAZGO ALTO #1 (auditoría adversarial, 21-oct-2026): `verificarMfa` y
 * `quitarMfa` llamaban a `sb2.auth.mfa.verify` con el código de 6 dígitos y
 * CERO límite de tasa — rompía el patrón que YA sigue /login
 * (`dentroDelLimite`/`dentroDelLimitePorCuenta`, `login/page.tsx:78-112`).
 * La cuenta de superadmin cruza TODOS los tenants: una sesión AAL1 robada
 * (cookie robada, XSS, lo que sea) podía quedarse martillando el TOTP sin
 * que nada la frenara — a 10/5min el techo de abajo ni se acerca a los
 * 10^6 códigos posibles, pero vuelve el ataque impráctico sin estorbar un
 * dedazo real.
 *
 * POR QUÉ POR USUARIO Y NO POR IP (a diferencia de /login): aquí el
 * atacante YA TIENE la sesión — la cookie viaja con cualquier IP que use.
 * Limitar por IP no frena a ESE actor; lo que hay que acotar es cuántos
 * códigos puede probar ESTA CUENTA en la ventana, sin importar desde dónde
 * los manda.
 *
 * UN SOLO CONTADOR para las dos acciones (mismo prefijo `mfa:codigo:`): la
 * una y la otra gastan el mismo cupo porque las dos son LO MISMO —adivinar
 * el código de esta cuenta—, así que repartir los intentos entre
 * «Verificar sesión» y «Quitar el factor» no debe duplicar el presupuesto.
 *
 * SIN `fallaCerrado` explícito: el default de `rateLimit` (CERRADO ante un
 * blip de Redis, SEG-4 auditoría 24) es el correcto aquí. A diferencia de
 * /login, esto NO es la única vía de entrada al panel — negar de más un
 * intento de MFA en un blip transitorio de Redis es mucho más barato que
 * dejar sin frenos la única defensa contra fuerza bruta del superadmin.
 */
async function dentroDelLimiteMfa(userId: string): Promise<boolean> {
  return await rateLimit(`mfa:codigo:${userId}`, 10, 5 * 60_000);
}

export default async function MiPerfilFlota({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; error?: string; tenant?: string; vista?: string; rol?: string; mfa?: string; exige?: string }>;
}) {
  const [{ t, idioma }, { t: tr }] = await Promise.all([getT('resto'), getT('shell')]);
  const s = await requireSessionTenant('/dashboard/mi-perfil');
  // El gate que faltaba (16-ago-2026): era la ÚNICA página del panel sin
  // puedeVerRuta — el sidebar la escondía y la URL abría. Con RUTAS_TODO_ROL
  // todo rol conocido pasa (es TU perfil); un rol desconocido rebota, igual
  // que en el resto del panel. Esconder sin gatear es el patrón que la 0045
  // ya cerró una vez.
  if (!puedeVerRuta(s.rol, '/dashboard/mi-perfil')) redirect('/dashboard');
  const sp = await searchParams;
  const sufijo = sufijoTenant(sp);

  // H16 (auditoría 24): sin comprobar `error`, una lectura caída de
  // `app_user` se veía IGUAL que una cuenta sin correo — la fila "Correo" de
  // abajo pintaba el mismo "—" para las dos, y "—" en ESTA pantalla lee como
  // "tu cuenta no tiene correo", no como "no se pudo leer ahora mismo".
  const { data: fila, error: errFila } = await supabaseAdmin()
    .from('app_user').select('email').eq('id', s.userId).maybeSingle();
  const correoFalloLectura = Boolean(errFila);

  // ── MIS CLIENTES MCP (H3, auditoría de dashboards 29-ago-2026) ──────────
  // La 0260 dejó que cualquiera del panel autorizara Claude o ChatGPT a leer
  // los datos de su flota desde /mcp/autorizar, y la 0265 escribió la función
  // que corta esos accesos… sin un solo llamador ni una pantalla. Este es el
  // lado de "los MÍOS": todo rol conocido llega a esta página, incluidos el
  // contador y el encargado, que no ven `administracion` y por tanto no
  // podrían cortarlos desde /dashboard/sesiones-mcp (los de OTROS, del dueño).
  //
  // `null` = la consulta FALLÓ, y se dice. Pintar "no tienes nada conectado"
  // sobre una base caída es exactamente la mentira que haría que nadie
  // cortara nada.
  // Fase 4d retiró «Clientes MCP» de la vista del cliente. Pero quien puede tener una conexión (los roles que la 0271 admite) debe poder
  // verla y cortarla: si no, una abierta por otra persona desde su sesión seguía leyendo sin que nada se lo dijera (F10). Al cliente solo se le enseña si HAY
  // algo conectado o si no se pudo saber; sin conexiones la pantalla queda como estaba.
  let mcp: ClienteMcpConectado[] | null = [];
  if (s.rol === 'superadmin' || ROLES_CON_MCP.has(s.rol)) {
    try {
      mcp = await listarMisClientesMcp(s.tenantId, s.userId);
    } catch {
      mcp = null;
    }
  }
  const conMcp = s.rol === 'superadmin' || mcp === null || mcp.length > 0;

  // ── MFA (fase 7): el estado del factor y, si está inscribiendo, el QR. ──
  // El enroll corre EN EL RENDER cuando ?mfa=inscribir (no en la action: el
  // QR/SVG no cabe en un redirect). Antes se barren los factores a medias —
  // un enroll abandonado bloquea el siguiente.
  const sb = await supabaseServer();
  const mfa = await estadoMfa(sb);
  let qr: { factorId: string; svg: string; secreto: string } | null = null;
  // C16 (auditoría 30-nov): el primer factor de un superadmin exige autorización fuera de banda (ver `mfa.ts`).
  const primerFactorBloqueado = s.rol === 'superadmin' && !mfa.inscrito && !(await altaFactorAutorizada(s.userId));
  if (sp.mfa === 'inscribir' && !mfa.inscrito && !primerFactorBloqueado) {
    for (const idViejo of mfa.sinVerificar) {
      await sb.auth.mfa.unenroll({ factorId: idViejo }).catch(() => undefined);
    }
    const { data: en, error: eEn } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Likida' });
    if (!eEn && en?.type === 'totp') {
      qr = { factorId: en.id, svg: en.totp.qr_code, secreto: en.totp.secret };
    }
  }


  async function actualizarNombre(formData: FormData) {
    'use server';
    // Re-gateo adentro: el `s` de arriba es del render, no de esta llamada.
    const { userId } = await requireSessionTenant('/dashboard/mi-perfil');
    const nombre = String(formData.get('nombre') ?? '').trim();
    if (!nombre) redirect(volverAMiPerfil(sufijo, 'error=nombre'));
    // Tope de 80: la misma medida que la firma del Agente de Cobranza. Un
    // nombre de 4,000 caracteres rompe el sidebar y el PDF.
    if (nombre.length > 80) redirect(volverAMiPerfil(sufijo, 'error=largo'));
    // H36 (auditoría 24): mismo patrón que subirAvatar (H17) — sin comprobar
    // `error`, un UPDATE que falla (base caída, RLS, lo que sea) redirigía
    // igual a "ok=nombre" y "Nombre guardado.", con el nombre viejo todavía
    // en la fila. Fallar cerrado: se dice, no se finge.
    const { error: errNombre } = await supabaseAdmin().from('app_user').update({ nombre }).eq('id', userId);
    if (errNombre) redirect(volverAMiPerfil(sufijo, 'error=nombre_guardar'));
    redirect(volverAMiPerfil(sufijo, 'ok=nombre'));
  }

  async function subirAvatar(formData: FormData) {
    'use server';
    const { userId } = await requireSessionTenant('/dashboard/mi-perfil');
    const archivo = formData.get('avatar');
    if (!(archivo instanceof File) || archivo.size === 0) redirect(volverAMiPerfil(sufijo, 'error=avatar'));
    if (!TIPOS.has(archivo.type)) redirect(volverAMiPerfil(sufijo, 'error=tipo'));
    if (archivo.size > TOPE_BYTES) redirect(volverAMiPerfil(sufijo, 'error=peso'));

    const admin = supabaseAdmin();
    // La extensión sale del TIPO validado, no del nombre del archivo: un
    // `foto.svg` renombrado a `.png` no debe decidir cómo se sirve.
    const ext = archivo.type === 'image/png' ? 'png' : archivo.type === 'image/webp' ? 'webp' : 'jpg';
    // La ruta la fija el servidor con el userId de la sesión — nada del
    // formulario toca el path, o se podría escribir sobre el avatar de otro.
    const ruta = `${userId}/avatar.${ext}`;
    const { error } = await admin.storage.from('avatares')
      .upload(ruta, archivo, { upsert: true, contentType: archivo.type });
    if (error) redirect(volverAMiPerfil(sufijo, 'error=avatar'));

    const { data: pub } = admin.storage.from('avatares').getPublicUrl(ruta);
    // H17 (auditoría 24): este `.update()` no comprobaba `error` — un fallo
    // aquí (la subida a Storage YA quedó hecha) redirigía igual a
    // `ok=avatar` y "Foto de perfil actualizada", cuando en realidad
    // `app_user.avatar_url` se quedó apuntando a la foto vieja. El archivo
    // nuevo existe en el bucket, pero nadie lo ve — y el usuario cree que sí
    // se guardó.
    // `?t=` revienta el caché: la ruta pública no cambia entre subidas.
    const { error: errUpdate } = await admin.from('app_user')
      .update({ avatar_url: `${pub.publicUrl}?t=${ahoraMs()}` }).eq('id', userId);
    if (errUpdate) redirect(volverAMiPerfil(sufijo, 'error=avatar'));
    // A37-S19-06: el bucket es PÚBLICO y la ruta lleva la extensión; al cambiar de
    // formato la foto anterior (dato personal) seguía con URL estable. Se borran
    // las otras extensiones DESPUÉS de que `avatar_url` ya apunta a la nueva (si
    // esto falla, la foto vieja queda accesible pero no se pierde la nueva: se avisa al log).
    const otras = ['png', 'webp', 'jpg'].filter((e) => e !== ext).map((e) => `${userId}/avatar.${e}`);
    try {
      const { error: errBorrar } = await admin.storage.from('avatares').remove(otras);
      if (errBorrar) logger.warn('mi_perfil.avatar_anterior_no_borrado', { err: errBorrar.message });
    } catch (e) {
      logger.warn('mi_perfil.avatar_anterior_no_borrado', { err: e instanceof Error ? e.message : String(e) });
    }
    redirect(volverAMiPerfil(sufijo, 'ok=avatar'));
  }

  /**
   * Corta TODOS mis clientes MCP de un tiro (`revocar_mcp_oauth_usuario`,
   * 0265). No recibe un id: el usuario y el tenant salen de la sesión
   * RE-RESUELTA aquí adentro, así que un POST directo a esta acción con el
   * uuid de otra persona no tiene por dónde entrar — es la misma regla que
   * ya gobierna `actualizarNombre` y `subirAvatar` en esta página, y el modo
   * de falla #1 (IDOR) es justo el que aparecería en una revocación.
   *
   * `formData` no se usa, pero la firma la exige el `action` de un <form>.
   */
  async function cortarMisSesionesMcp() {
    'use server';
    const { userId, tenantId } = await requireSessionTenant('/dashboard/mi-perfil');
    try {
      await revocarSesionesMcp(tenantId, userId, userId);
    } catch {
      // El detalle no aporta nada accionable aquí: o no había nada vivo (y la
      // lista recargada ya lo dice) o la base falló. Un solo aviso honesto.
      redirect(volverAMiPerfil(sufijo, 'error=mcp'));
    }
    redirect(volverAMiPerfil(sufijo, 'ok=mcp'));
  }

  /**
   * FASE 1 · SEG-SESIONES (checklist 31 v2 #5): «cerrar todas mis sesiones»,
   * explícito — el lado de SELF-SERVICE (ver `cerrarSesionesUsuario` en
   * `usuarios_escritura.ts` para el lado admin-sobre-otro-usuario, en
   * /dashboard/usuarios).
   *
   * `sb.auth.signOut()` SIN opciones ya tiene `scope:'global'` por default en
   * el SDK (@supabase/auth-js, confirmado contra la pila de auditoría: cerrar
   * UNA sesión con el default revoca TAMBIÉN el refresh de las demás del
   * mismo usuario) — los 7 `signOut()` del repo ya hacían esto, sin saberlo.
   * Aquí se pasa EXPLÍCITO (`{ scope: 'global' }`) a propósito: que lo diga
   * el código, no un default que un cambio de librería podría mover a
   * `'local'` sin que nada lo note. Mismo criterio de "un rótulo tiene que
   * ser verdad" que el resto del repo — el botón promete cerrar TODAS, y el
   * código lo pide por su nombre.
   */
  async function cerrarTodasMisSesiones() {
    'use server';
    const { userId, tenantId } = await requireSessionTenant('/dashboard/mi-perfil');
    // F10: una conexión MCP no depende de la sesión del panel y sobrevivía a este botón, que es justo el que se usa ante un robo de cuenta.
    const mcpCortado = await revocarConexionesMcp(tenantId, userId);
    const sb2 = await supabaseServer();
    if (!mcpCortado) {
      // Se cierran las demás sesiones y se conserva ESTA, para poder decir que falta algo y volver a intentarlo.
      const { error: errOtras } = await sb2.auth.signOut({ scope: 'others' });
      redirect(volverAMiPerfil(sufijo, errOtras ? 'error=sesiones' : 'error=sesiones_mcp'));
    }
    const { error } = await sb2.auth.signOut({ scope: 'global' });
    if (error) redirect(volverAMiPerfil(sufijo, 'error=sesiones'));
    // La sesión propia también murió: no hay a dónde volver en el panel.
    redirect('/login');
  }

  async function verificarMfa(formData: FormData) {
    'use server';
    const { userId, rol } = await requireSessionTenant('/dashboard/mi-perfil');
    if (!(await dentroDelLimiteMfa(userId))) redirect(volverAMiPerfil(sufijo, 'error=mfa_limite'));
    const sb2 = await supabaseServer();
    // C16: verificar el factor de un superadmin que aún no tiene ninguno es ACTIVAR su primer factor (aunque lo haya inscrito
    // directo contra Auth). Sin autorización fuera de banda no se hace. Se relee el estado: el del render no vale para esta llamada.
    if (rol === 'superadmin' && !(await altaFactorAutorizada(userId))) {
      const actual = await estadoMfa(sb2);
      if (!actual.inscrito) redirect(volverAMiPerfil(sufijo, 'error=mfa_primer_factor'));
    }
    const factorId = String(formData.get('factorId') ?? '');
    const codigo = String(formData.get('codigo') ?? '').trim();
    if (!factorId || !/^\d{6}$/.test(codigo)) redirect(volverAMiPerfil(sufijo, 'error=mfa_codigo'));
    const reto = await sb2.auth.mfa.challenge({ factorId });
    if (reto.error || !reto.data) redirect(volverAMiPerfil(sufijo, 'error=mfa'));
    const v = await sb2.auth.mfa.verify({ factorId, challengeId: reto.data.id, code: codigo });
    if (v.error) redirect(volverAMiPerfil(sufijo, 'error=mfa_codigo'));
    // N1 (re-auditoría 1-dic): la consola solo abre con factores RECONOCIDOS. Verificar aquí mientras la cuenta está autorizada fuera de
    // banda es la vía que reconoce el factor (idempotente: si falla, volver a verificar lo reintenta). Un factor verificado directo
    // contra Auth nunca pasa por aquí y la consola lo rechaza.
    // R2 (re-auditoría 1-dic): la autorización puede ser la variable o una fila con vencimiento (mig. 1031). La fila se gasta SOLO
    // cuando el factor ya quedó reconocido: si el registro falla, reintentar sigue valiendo hasta que venza.
    if (rol === 'superadmin' && (await altaFactorAutorizada(userId))) {
      if (!(await registrarFactorAprobado(userId, factorId))) redirect(volverAMiPerfil(sufijo, 'error=mfa'));
      await consumirAltaFactor(userId);
    }
    redirect(volverAMiPerfil(sufijo, 'ok=mfa'));
  }

  async function quitarMfa(formData: FormData) {
    'use server';
    const { userId } = await requireSessionTenant('/dashboard/mi-perfil');
    if (!(await dentroDelLimiteMfa(userId))) redirect(volverAMiPerfil(sufijo, 'error=mfa_limite'));
    const sb2 = await supabaseServer();
    const factorId = String(formData.get('factorId') ?? '');
    if (!factorId) redirect(volverAMiPerfil(sufijo, 'error=mfa'));
    // Quitar el factor EXIGE el código vigente: sin esto, una sesión robada
    // en AAL1 podría bajarle la protección al dueño de la cuenta.
    const codigo = String(formData.get('codigo') ?? '').trim();
    if (!/^\d{6}$/.test(codigo)) redirect(volverAMiPerfil(sufijo, 'error=mfa_codigo'));
    const reto = await sb2.auth.mfa.challenge({ factorId });
    if (reto.error || !reto.data) redirect(volverAMiPerfil(sufijo, 'error=mfa'));
    const v = await sb2.auth.mfa.verify({ factorId, challengeId: reto.data.id, code: codigo });
    if (v.error) redirect(volverAMiPerfil(sufijo, 'error=mfa_codigo'));
    const r = await sb2.auth.mfa.unenroll({ factorId });
    if (r.error) redirect(volverAMiPerfil(sufijo, 'error=mfa'));
    redirect(volverAMiPerfil(sufijo, 'ok=mfa_fuera'));
  }

  /** La contraseña es de la persona de ESTA sesión: no recibe ningún id. Las reglas (sesión reciente, segundo factor) viven en `contrasena.ts`. */
  async function guardarContrasena(formData: FormData) {
    'use server';
    const { userId } = await requireSessionTenant('/dashboard/mi-perfil');
    const clave = String(formData.get('clave') ?? '');
    const invalida = validarClave(clave, String(formData.get('repetida') ?? ''));
    if (invalida) redirect(volverAMiPerfil(sufijo, `error=${invalida}#contrasena`));
    if (!(await rateLimit(`clave:guardar:${userId}`, 5, 5 * 60_000))) redirect(volverAMiPerfil(sufijo, 'error=clave_limite#contrasena'));
    const fallo = await guardarClave(await supabaseServer(), clave, ahoraMs());
    redirect(volverAMiPerfil(sufijo, fallo ? `error=${fallo}#contrasena` : 'ok=clave#contrasena'));
  }

  const OK: Record<string, string> = {
    clave: t('cta.pf.clave_ok'),
    avatar: 'Foto de perfil actualizada.',
    nombre: 'Nombre guardado.',
    mfa: t('cfg.segundo_factor_verificado_tu_sesion_queda'),
    mfa_fuera: 'Segundo factor eliminado.',
    mcp: t('cfg.listo_tus_clientes_mcp_dejaron_de'),
  };
  const ERROR: Record<string, string> = {
    clave: t('cta.pf.clave_e'), clave_corta: t('cta.pf.clave_e_corta', { n: CLAVE_MIN }), clave_larga: t('cta.pf.clave_e_larga'),
    clave_distinta: t('cta.pf.clave_e_distinta'), clave_debil: t('cta.pf.clave_e_debil'), clave_igual: t('cta.pf.clave_e_igual'),
    clave_sesion: t('cta.pf.clave_e_sesion'), clave_factor: t('cta.pf.clave_e_factor'), clave_limite: t('cta.pf.clave_e_limite'),
    avatar: t('cfg.no_se_pudo_subir_la_foto'),
    nombre: t('cfg.el_nombre_no_puede_quedar_vacio'),
    nombre_guardar: t('cfg.no_se_pudo_guardar_el_nombre'),
    largo: t('cfg.el_nombre_no_puede_pasar_de'),
    tipo: t('cfg.solo_se_aceptan_imagenes_jpg_png'),
    peso: t('cfg.la_imagen_pasa_de_2_mb'),
    mfa: t('cfg.no_se_pudo_completar_la_operacion'),
    mfa_codigo: t('cfg.el_codigo_no_es_valido_revisa'),
    mfa_limite: t('cfg.demasiados_intentos_con_el_codigo_espera'),
    mcp: t('cfg.no_se_pudieron_cortar_los_accesos'),
    sesiones: t('cfg.no_se_pudo_confirmar_el_cierre'),
    sesiones_mcp: t('cfg.sesiones_cerradas_mcp_no'),
    mfa_primer_factor: MSG_PRIMER_FACTOR_SUPERADMIN,
  };

  // El veredicto con el que `exigirMfaSuperadmin` rebotó hasta aquí, si es que
  // rebotó. Se valida contra el catálogo: un `?exige=` inventado a mano no
  // pinta una alarma que no corresponde a nada.
  const exigencia: Exclude<VeredictoMfaSuperadmin, 'ok'> | 'factor_reciente' | null =
    sp.exige === 'inscribir' || sp.exige === 'retar' || sp.exige === 'no_verificable' || sp.exige === 'factor_no_autorizado' || sp.exige === 'factor_reciente'
      ? sp.exige : null;

  const avisos: Array<{ ok: true; mensaje: string } | { ok: false; error: string }> = [];
  if (sp.ok && OK[sp.ok]) avisos.push({ ok: true, mensaje: OK[sp.ok] });
  // SEG-3 (auditoría 24): por qué te rebotaron aquí. Con `LIKIDA_SUPERADMIN_MFA=obligatorio`, la puerta de /admin y la de /dashboard mandan al
  // superadmin sin segundo factor a esta pantalla (guard.ts); sin este aviso el rebote sería un misterio.
  if (exigencia) avisos.push({ ok: false, error: exigencia === 'factor_reciente' ? MSG_FACTOR_RECIENTE : MSG_MFA_SUPERADMIN[exigencia] });
  if (sp.error && ERROR[sp.error]) avisos.push({ ok: false, error: ERROR[sp.error] });

  return (
    <>
      <EncabezadoPagina titulo={t('cta.pf.titulo')} sub={t('cta.pf.sub')} />
      <Pestanas etiqueta={t('cta.pf.secciones')} items={pestanasPerfil(t, s.rol, sufijo, '/dashboard/mi-perfil', await perfilDeTenant(s.tenantId))} />
      {avisos.map((a, i) => <div key={i} className="cta-aviso"><AvisoResultado estado={a} /></div>)}
      <Rejilla cols="g2">
        <Pila>
          <Tarjeta id="perfil" titulo={t('cta.pf.datos')}>
            <AvatarUploader nombre={s.nombre ?? t('cta.pf.tu')} avatarUrl={s.avatarUrl} accion={subirAvatar} />
            <form action={actualizarNombre}>
              <div className="frow">
                <div className="fld">
                  <label htmlFor="perfil-nombre">{t('llaves.nombre')}</label>
                  <input className="inp" id="perfil-nombre" name="nombre" defaultValue={s.nombre ?? ''} required maxLength={80} autoComplete="name" />
                </div>
                <CampoIdioma actual={idioma} etiqueta={t('cta.pf.idioma')} fallo={t('cta.pf.idioma_fallo')} />
              </div>
              <div className="fld">
                <label htmlFor="perfil-correo">{t('cta.pf.correo')}</label>
                <input className="inp" id="perfil-correo" value={correoFalloLectura ? t('cfg.no_se_pudo_leer') : (fila?.email as string) ?? t('cta.sin_dato')} disabled readOnly />
              </div>
              <div className="row">
                <Boton type="submit" variante="p">{t('cta.pf.guardar')}</Boton>
                <span className="muted sm">{t('cta.pf.rol', { rol: s.rol in ROL_LABEL ? tr(`rol.${s.rol as RolAppUser}`) : s.rol })}</span>
              </div>
            </form>
          </Tarjeta>
          <Tarjeta id="contrasena" titulo={t('cta.pf.clave')}>
            <p className="muted">{t('cta.pf.clave_desc')}</p>
            <form action={guardarContrasena} className="cta-arriba">
              <div className="frow">
                <div className="fld">
                  <label htmlFor="perfil-clave">{t('cta.pf.clave_nueva')}</label>
                  <input className="inp" id="perfil-clave" name="clave" type="password" required minLength={CLAVE_MIN} autoComplete="new-password" aria-describedby="perfil-clave-regla" />
                </div>
                <div className="fld">
                  <label htmlFor="perfil-clave-2">{t('cta.pf.clave_repite')}</label>
                  <input className="inp" id="perfil-clave-2" name="repetida" type="password" required minLength={CLAVE_MIN} autoComplete="new-password" />
                </div>
              </div>
              <div className="row">
                <Boton type="submit">{t('cta.pf.clave_guardar')}</Boton>
                <span className="muted sm" id="perfil-clave-regla">{t('cta.pf.clave_regla', { n: CLAVE_MIN })}</span>
              </div>
            </form>
          </Tarjeta>
        </Pila>
        <Pila>
          {/* Segundo factor TOTP. La política es incremental: activarlo es OPTAR por que las acciones sensibles exijan el código (lib/auth/mfa.ts). */}
          <Tarjeta id="mfa" titulo={t('cta.pf.dos')}>
            {/* Rótulo estable para lectores de pantalla y para las pruebas de navegador (`pruebas-navegador/apoyo/mfa.ts`). */}
            <h4 className="cta-sr">{t('cfg.seguridad_segundo_factor')}</h4>
            <div className="row cta-fijo">
              <span className="sp"><b>{t('cta.pf.app')}</b><div className="muted">{t('cta.pf.app_sub')}</div></span>
              {mfa.legible === false ? <SinDato texto={t('cta.sin_dato')} />
                : <Insignia tono={mfa.inscrito ? 'ok' : 'alerta'}>{mfa.inscrito ? t('cta.eq.dos_activa') : t('cta.eq.dos_sin')}</Insignia>}
            </div>
            {mfa.inscrito ? (
              <>
                <form action={verificarMfa} className="cta-codigo">
                  <input type="hidden" name="factorId" value={mfa.factorId ?? ''} />
                  <div className="fld"><label htmlFor="mfa-verificar">{t('cfg.codigo_de_6_digitos')}</label><Casillas id="mfa-verificar" /></div>
                  <Boton type="submit">{t('cfg.verificar_sesion')}</Boton>
                </form>
                <div className="row cta-arriba">
                  <BotonModal etiqueta={t('cta.pf.desactivar')} titulo={t('cta.pf.desactivar_titulo')}>
                    <form action={quitarMfa}>
                      <input type="hidden" name="factorId" value={mfa.factorId ?? ''} />
                      <p className="cta-ficha">{t('cta.pf.desactivar_desc')}</p>
                      <div className="fld"><label htmlFor="mfa-quitar">{t('cfg.codigo_de_6_digitos')}</label><Casillas id="mfa-quitar" /></div>
                      <div className="cta-pie"><Boton type="submit" variante="d">{t('cta.pf.desactivar_si')}</Boton></div>
                    </form>
                  </BotonModal>
                </div>
              </>
            ) : primerFactorBloqueado ? (
              <div className="cta-arriba"><AvisoResultado estado={{ ok: false, error: MSG_PRIMER_FACTOR_SUPERADMIN }} /></div>
            ) : (
              <div className="row cta-arriba">
                <BotonEnlace href={volverAMiPerfil(sufijo, 'mfa=inscribir')} variante="p">
                  {t('cta.pf.activar')}<span className="cta-sr">{` ${t('cta.pf.activar_resto')}`}</span>
                </BotonEnlace>
              </div>
            )}
            {qr ? (
              <ModalDeRuta titulo={t('cta.pf.activar_titulo')} volver={`/dashboard/mi-perfil${sufijo}`}>
                <div className="cta-qr">
                  {/* El SVG lo genera Supabase en el enroll, sin librerías. */}
                  <img src={qr.svg} alt={t('cfg.codigo_qr_del_segundo_factor')} width={150} height={150} />
                  <div>
                    <b>1.</b> {t('cta.pf.paso1')}<br /><b>2.</b> {t('cta.pf.paso2')}<br /><b>3.</b> {t('cta.pf.paso3')}
                    <form action={verificarMfa} className="cta-codigo">
                      <input type="hidden" name="factorId" value={qr.factorId} />
                      <div className="fld"><label htmlFor="mfa-alta">{t('cfg.codigo_de_6_digitos')}</label><Casillas id="mfa-alta" enfocar /></div>
                      <div className="cta-pie"><Boton type="submit" variante="p">{t('cfg.activar')}</Boton></div>
                    </form>
                  </div>
                </div>
                <p className="muted sm cta-secreto">{t('cfg.si_no_puedes_escanear')}{' '}{qr.secreto}</p>
              </ModalDeRuta>
            ) : null}
          </Tarjeta>

          {/* Cierra TODAS mis sesiones a la vez, en cualquier dispositivo, no solo esta pestaña. */}
          <Tarjeta id="sesiones" titulo={t('cta.pf.sesiones')}>
            <p className="muted">{t('cta.pf.sesiones_desc')}</p>
            <form action={cerrarTodasMisSesiones} className="row cta-arriba">
              <BotonConfirmar etiqueta={t('cta.pf.cerrar_todas')} tono="normal" className="btn btn-s" titulo={t('cta.pf.cerrar_todas')}
                descripcion={t('cta.pf.cerrar_desc')} etiquetaConfirmar={t('cta.eq.sesiones_si')} />
            </form>
          </Tarjeta>
        </Pila>
      </Rejilla>

      {conMcp ? (
        // Lo que Claude o ChatGPT pueden leer de la flota EN MI NOMBRE (H3, 29-ago-2026).
        <div className="mt">
          <Tarjeta id="mcp" titulo={t('cta.pf.mcp')}>
            {mcp === null ? <p>{t('cfg.no_pude_leer_tus_conexiones_mcp')}</p> : mcp.length === 0 ? <p className="muted">{t('cfg.no_tienes_ningun_cliente_mcp_conectado')}</p> : (
              <>
                <p className="cta-ficha">{rico(t('cfg.estos_clientes_strong_leen_strong_nunca'), { strong: (c) => <strong>{c}</strong> })}</p>
                <Tabla etiqueta={t('cfg.sesiones_mcp_conectadas')}
                  columnas={[{ titulo: t('cfg.cliente') }, { titulo: t('cfg.conectado') }, { titulo: t('llaves.ultimo_uso') }, { titulo: t('llaves.vence') }]}
                  filas={mcp.map((c) => ({ clave: c.familia, celdas: [
                    c.cliente ?? t('cta.pf.mcp_sin_nombre'), fechaMx(c.otorgadoEn, idioma),
                    c.ultimoUsoEn === null ? t('cta.pf.nunca') : fechaHoraMx(c.ultimoUsoEn, idioma), fechaHoraMx(c.expiraEn, idioma),
                  ] }))} />
                <form action={cortarMisSesionesMcp} className="row cta-arriba">
                  {/* La función de la 0265 corta TODOS, no uno: el rótulo lo dice tal cual. */}
                  <Boton type="submit" variante="d">{mcp.length === 1 ? t('cfg.cortar_este_acceso_no_hay_deshacer') : t('cfg.cortar_los_n_accesos_no_hay', { n: mcp.length })}</Boton>
                </form>
              </>
            )}
          </Tarjeta>
        </div>
      ) : null}
    </>
  );
}
