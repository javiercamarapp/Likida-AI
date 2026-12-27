/**
 * EL CICLO DE VIDA DEL WIDGET DE TURNSTILE, sin React ni DOM global (se prueba con dobles).
 *
 * Por qué render EXPLÍCITO: el implícito de Cloudflare recorre la página UNA vez, al cargar su script. En /login las server actions
 * redirigen sin recargar el documento, así que «Revisa tu correo» o la pantalla tras un error volvían a montar el hueco y nadie lo
 * dibujaba: «Reenviar enlace» y el segundo intento salían sin token y se rechazaban hasta recargar. Además un token sirve UNA vez:
 * después de cada envío hay que pedir otro aunque el hueco siga siendo el mismo.
 */
export interface ApiTurnstile {
  render(caja: HTMLElement, opciones: Record<string, unknown>): string | undefined;
  reset(id: string): void;
  remove(id: string): void;
}

export const URL_TURNSTILE = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

/** Dibuja el widget en cuanto la API existe. Devuelve cómo renovar el token y cómo desmontarlo (también si aún no había cargado). */
export function montarTurnstile(p: {
  caja: HTMLElement;
  llave: string;
  api: () => ApiTurnstile | undefined;
  /** Llama a `listo` cuando el script de Cloudflare ya cargó. */
  alCargar: (listo: () => void) => void;
}): { renovar: () => void; desmontar: () => void } {
  let id: string | undefined;
  let vivo = true;
  const dibujar = () => {
    if (!vivo || id !== undefined) return;
    id = p.api()?.render(p.caja, { sitekey: p.llave, theme: 'light', language: 'es' });
  };
  if (p.api()) dibujar(); else p.alCargar(dibujar);
  return {
    renovar: () => { if (id !== undefined) p.api()?.reset(id); },
    desmontar: () => {
      vivo = false;
      if (id !== undefined) p.api()?.remove(id);
      id = undefined;
    },
  };
}
