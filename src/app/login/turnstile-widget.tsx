import { TurnstileCaja } from './turnstile-caja';
import { turnstileSiteKey } from '@/lib/seguridad/turnstile';

/**
 * S-03: el widget de Cloudflare Turnstile del formulario de correo. NO renderiza nada (ni carga el script de Cloudflare) si
 * TURNSTILE_ACTIVO no enciende o falta NEXT_PUBLIC_TURNSTILE_SITE_KEY: apagado por omision. El widget agrega solo el campo oculto
 * `cf-turnstile-response` DENTRO del formulario, que es lo que lee `entrarConEmail`. Aqui solo se decide; el dibujo y la renovacion
 * del token viven en `TurnstileCaja` (cliente) porque `VistaLogin` se llama como funcion en las pruebas.
 *
 * CSP: encendido, `construirCsp` agrega https://challenges.cloudflare.com a script-src, frame-src y connect-src
 * (ver `lib/seguridad/csp.ts`); apagado, la politica no cambia ni un caracter.
 */
export function TurnstileWidget() {
  const llave = turnstileSiteKey();
  return llave ? <TurnstileCaja llave={llave} /> : null;
}
