// F105: «este navegador ya entró antes con este correo».
//
// Es una cookie httpOnly firmada por el servidor que solo se emite DESPUÉS de un acceso real (enlace, Google o código). No abre sesión ni
// salta ningún control: solo da derecho a un cupo propio al pedir el enlace, para que quien llene el cupo común de una cuenta no deje fuera a
// su dueño. Lleva su propio propósito en la firma: la cookie del reenvío, que recibe cualquiera al teclear un correo, no sirve aquí.
//
// Es una comodidad: si algo falla (sin secreto, sin cookies) se comporta como un navegador nuevo y nunca estorba un acceso.
import { cookies } from 'next/headers';
import { firmarCorreoCookie, leerCorreoCookie } from './cookie_correo_firmada';
import { logger } from '@/lib/logger';

const COOKIE = 'likida_navegador';
const PROPOSITO = 'likida/navegador-conocido/v1';
const VIDA_SEGUNDOS = 180 * 24 * 60 * 60;

const normal = (email: string) => email.trim().toLowerCase();

/** Se llama solo con la sesión ya abierta, y con el correo que Auth confirmó. */
export async function recordarNavegador(email: string | null | undefined): Promise<void> {
  if (!email) return;
  try {
    const valor = firmarCorreoCookie(normal(email), VIDA_SEGUNDOS, Date.now(), PROPOSITO);
    if (!valor) return;
    (await cookies()).set(COOKIE, valor, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: VIDA_SEGUNDOS,
    });
  } catch (e) {
    logger.warn('login.navegador_no_recordado', { err: e instanceof Error ? e.message : String(e) });
  }
}

export async function esNavegadorConocido(email: string): Promise<boolean> {
  try {
    const visto = leerCorreoCookie((await cookies()).get(COOKIE)?.value, Date.now(), PROPOSITO);
    return visto !== '' && visto === normal(email);
  } catch {
    return false;
  }
}
