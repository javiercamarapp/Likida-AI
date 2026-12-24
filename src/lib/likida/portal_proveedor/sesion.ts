import { cookies } from 'next/headers';
import { logger } from '@/lib/logger';
import { accesoDeSesion, PortalProveedorSinMigrar, type Acceso } from './repo';
import {
  COOKIE_RETO_PROVEEDOR, COOKIE_SESION_PROVEEDOR, HORAS_SESION, MINUTOS_RETO, firmarCookie, leerCookie, sha256Hex,
} from './puro';

// La cookie de la sesión del proveedor: httpOnly, firmada, corta, y sin ninguna relación con la sesión de Supabase del panel. La firma
// solo ahorra consultas por valores inventados; quien decide es la fila de `proveedor_sesion`, releída en cada petición.

const opciones = (segundos: number) => ({
  httpOnly: true, sameSite: 'lax' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: segundos,
});

export async function abrirCookieSesion(token: string): Promise<boolean> {
  const vida = HORAS_SESION * 3600;
  const valor = firmarCookie('sesion', token, vida);
  if (!valor) return false;
  const c = await cookies();
  c.set(COOKIE_SESION_PROVEEDOR, valor, opciones(vida));
  c.delete(COOKIE_RETO_PROVEEDOR);
  return true;
}

export async function guardarReto(correo: string): Promise<boolean> {
  const valor = firmarCookie('reto', correo, MINUTOS_RETO * 60);
  if (!valor) return false;
  (await cookies()).set(COOKIE_RETO_PROVEEDOR, valor, opciones(MINUTOS_RETO * 60));
  return true;
}
export const correoDelReto = async (): Promise<string | null> => leerCookie('reto', (await cookies()).get(COOKIE_RETO_PROVEEDOR)?.value);

export async function borrarCookies(): Promise<void> {
  const c = await cookies();
  c.delete(COOKIE_SESION_PROVEEDOR);
  c.delete(COOKIE_RETO_PROVEEDOR);
}

/** El hash del token de la cookie, o `null` si no la emitió el servidor o venció. */
export async function hashDeSesion(): Promise<string | null> {
  const token = leerCookie('sesion', (await cookies()).get(COOKIE_SESION_PROVEEDOR)?.value);
  return token ? sha256Hex(token) : null;
}

export type SesionProveedor = { estado: 'ok'; acceso: Acceso; tokenHash: string } | { estado: 'sin_sesion' } | { estado: 'no_disponible' };

/** Quién está del otro lado, preguntado a la base AHORA. Una base caída no es «sin sesión»: se dice aparte. */
export async function sesionProveedor(ahora = new Date()): Promise<SesionProveedor> {
  const tokenHash = await hashDeSesion();
  if (!tokenHash) return { estado: 'sin_sesion' };
  try {
    const acceso = await accesoDeSesion(tokenHash, ahora);
    return acceso ? { estado: 'ok', acceso, tokenHash } : { estado: 'sin_sesion' };
  } catch (e) {
    if (e instanceof PortalProveedorSinMigrar) return { estado: 'sin_sesion' };
    logger.error('portal_proveedor.sesion', { err: e instanceof Error ? e.message : String(e) });
    return { estado: 'no_disponible' };
  }
}
