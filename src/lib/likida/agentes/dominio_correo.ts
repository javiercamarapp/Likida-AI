// El dominio de un prospecto del censo puede venir mal capturado («gmail.com.mx»): redactarle gasta modelo y termina en rebote.
import { resolve4, resolveMx } from 'node:dns/promises';

const NO_EXISTE = new Set(['ENOTFOUND', 'ENODATA']);
const PLAZO_MS = 3_000;

const conPlazo = <T>(p: Promise<T>): Promise<T> => new Promise<T>((ok, mal) => {
  const t = setTimeout(() => mal(Object.assign(new Error('plazo'), { code: 'ETIMEOUT' })), PLAZO_MS);
  p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); mal(e); });
});

/** `false` solo cuando el DNS CONFIRMA que el dominio no tiene MX ni dirección. Ante un plazo o un fallo de red, `true`. */
export async function dominioRecibeCorreo(correo: string): Promise<boolean> {
  const dominio = correo.trim().split('@')[1]?.toLowerCase();
  if (!dominio) return false;
  for (const consulta of [resolveMx, resolve4]) {
    try {
      if ((await conPlazo<unknown[]>(consulta(dominio))).length > 0) return true;
    } catch (e) {
      if (!NO_EXISTE.has((e as { code?: string }).code ?? '')) return true;
    }
  }
  return false;
}
