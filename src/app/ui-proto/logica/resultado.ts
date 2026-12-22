import type { Idioma } from '@/lib/i18n/idioma';
import { textoUi } from './texto-ui';

// Lo que devuelve un server action y cómo se lee. Sin React: lo usan los avisos de formulario y los toasts.

/** Las formas de resultado que devuelven los server actions del panel. */
export type ResultadoUI =
  | null
  | undefined
  | { ok: true; mensaje?: string; error?: undefined }
  | { ok: false; error: string; mensaje?: undefined }
  | { ok: boolean; mensaje?: string; error?: string }
  | { ok: string; error?: undefined }
  | { error: string; ok?: undefined };

export interface ResultadoLeido { tono: 'ok' | 'error'; texto: string }

/** Normaliza cualquiera de las formas. `null` = nada que enseñar (sin enviar
 *  todavía, o un éxito sin mensaje: callar es mejor que inventar un «listo»). */
export function leerResultado(estado: ResultadoUI, idioma?: Idioma): ResultadoLeido | null {
  if (!estado) return null;
  if (typeof estado.error === 'string' && estado.error !== '') return { tono: 'error', texto: estado.error };
  if (typeof estado.ok === 'string') return estado.ok === '' ? null : { tono: 'ok', texto: estado.ok };
  if (estado.ok === false) return { tono: 'error', texto: textoUi(idioma)('comun.accion_fallida') };
  const mensaje = (estado as { mensaje?: string }).mensaje;
  return mensaje ? { tono: 'ok', texto: mensaje } : null;
}

/** `null` = todavía no se ha enviado nada. Nunca las dos llaves a la vez. */
export type ResultadoAccion =
  | { ok: string; error?: undefined }
  | { error: string; ok?: undefined }
  | null;

/** La firma que tienen que tener los server actions de estas pantallas. */
export type AccionDeForma = (
  previo: ResultadoAccion,
  datos: FormData,
) => Promise<ResultadoAccion>;
