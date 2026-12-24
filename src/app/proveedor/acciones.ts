'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { after } from 'next/server';
import { ipDeCabeceras } from '@/lib/http/ip_cliente';
import { rateLimit } from '@/lib/ratelimit';
import { logger } from '@/lib/logger';
import { getT } from '@/lib/i18n/servidor';
import { COOKIE_IDIOMA, VIGENCIA_COOKIE_IDIOMA_S, type Idioma } from '@/lib/i18n/idioma';
import { normalizarCorreo, sha256Hex } from '@/lib/likida/portal_proveedor/puro';
import { cerrarSesion, moverSesion, type Acceso } from '@/lib/likida/portal_proveedor/repo';
import { aceptarInvitacion, entrarConCodigo, mandarCodigo, pedirCodigo } from '@/lib/likida/portal_proveedor/servicio';
import { abrirCookieSesion, borrarCookies, correoDelReto, guardarReto, hashDeSesion, sesionProveedor } from '@/lib/likida/portal_proveedor/sesion';

// Las acciones del portal del proveedor (1045). Son públicas: cualquiera puede llamarlas por POST, así que cada una trae su límite de
// intentos y ninguna acepta una flota, un RFC ni un acceso «porque venía en el formulario».

export type EstadoAcceso = { error: string } | null;

const VENTANA = 10 * 60_000;
const ip = async () => ipDeCabeceras(await headers());
const falla = (donde: string, e: unknown) => logger.error(`portal_proveedor.${donde}`, { err: e instanceof Error ? e.message : String(e) });

async function fijarIdioma(idioma: Idioma): Promise<void> {
  (await cookies()).set(COOKIE_IDIOMA, idioma, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', maxAge: VIGENCIA_COOKIE_IDIOMA_S,
  });
}

/** Pide el código. La respuesta es la misma exista o no el correo, y la búsqueda y el envío corren DESPUÉS de contestar. */
export async function pedirCodigoAccion(_prev: EstadoAcceso, fd: FormData): Promise<EstadoAcceso> {
  const { t } = await getT('publico');
  if (!(await rateLimit(`proveedor-codigo:${await ip()}`, 10, VENTANA))) return { error: t('prv.limite') };
  const correo = normalizarCorreo(fd.get('correo'));
  if (!correo) return { error: t('prv.entrar.correo_mal') };
  if (!(await rateLimit(`proveedor-codigo-correo:${sha256Hex(correo)}`, 5, VENTANA))) return { error: t('prv.limite') };
  if (!(await guardarReto(correo))) return { error: t('prv.falla.texto') };
  after(() => pedirCodigo(correo));
  redirect('/proveedor');
}

export async function verificarCodigoAccion(_prev: EstadoAcceso, fd: FormData): Promise<EstadoAcceso> {
  const { t } = await getT('publico');
  if (!(await rateLimit(`proveedor-verificar:${await ip()}`, 20, VENTANA))) return { error: t('prv.limite') };
  const correo = await correoDelReto();
  if (!correo) return { error: t('prv.codigo.mal') };
  if (!(await rateLimit(`proveedor-verificar-correo:${sha256Hex(correo)}`, 15, VENTANA))) return { error: t('prv.limite') };
  try {
    const token = await entrarConCodigo(correo, fd.get('codigo'));
    if (!token) return { error: t('prv.codigo.mal') };
    if (!(await abrirCookieSesion(token))) return { error: t('prv.falla.texto') };
  } catch (e) {
    falla('verificar', e);
    return { error: t('prv.falla.texto') };
  }
  redirect('/proveedor');
}

/** Acepta la invitación (aquí se consume, nunca al abrir el enlace) y manda el primer código a SU correo. */
export async function aceptarInvitacionAccion(_prev: EstadoAcceso, fd: FormData): Promise<EstadoAcceso> {
  const { t } = await getT('publico');
  if (!(await rateLimit(`proveedor-invitacion:${await ip()}`, 10, VENTANA))) return { error: t('prv.limite') };
  let acceso: Acceso | null;
  try { acceso = await aceptarInvitacion(fd.get('token')); }
  catch (e) { falla('aceptar', e); return { error: t('prv.falla.texto') }; }
  if (!acceso) return { error: t('prv.inv.mala.texto') };
  const aceptado = acceso;
  if (!(await cookies()).has(COOKIE_IDIOMA)) await fijarIdioma(aceptado.idioma);
  await guardarReto(aceptado.correo);
  after(() => mandarCodigo(aceptado));
  redirect('/proveedor');
}

/** Vuelve al primer paso: otro correo, o un código nuevo. */
export async function otroCorreoAccion(): Promise<void> {
  await borrarCookies();
  redirect('/proveedor');
}

export async function salirAccion(): Promise<void> {
  const hash = await hashDeSesion();
  if (hash) {
    try { await cerrarSesion(hash, new Date()); } catch (e) { falla('salir', e); }
  }
  await borrarCookies();
  redirect('/proveedor');
}

/** Pasa la sesión a otro acceso del MISMO correo verificado; `moverSesion` lo comprueba contra la base. */
export async function cambiarAccesoAccion(fd: FormData): Promise<void> {
  const s = await sesionProveedor();
  const id = fd.get('acceso');
  if (s.estado === 'ok' && typeof id === 'string' && (await rateLimit(`proveedor-cambiar:${s.acceso.id}`, 30, VENTANA))) {
    try { await moverSesion(s.tokenHash, s.acceso, id, new Date()); } catch (e) { falla('cambiar', e); }
  }
  redirect('/proveedor');
}

export async function cambiarIdiomaAccion(fd: FormData): Promise<void> {
  await fijarIdioma(fd.get('idioma') === 'en' ? 'en' : 'es');
}
