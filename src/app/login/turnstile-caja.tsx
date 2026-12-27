'use client';

import { useEffect, useRef } from 'react';
import { useFormStatus } from 'react-dom';
import { montarTurnstile, URL_TURNSTILE, type ApiTurnstile } from './turnstile-ciclo';

const api = () => (window as unknown as { turnstile?: ApiTurnstile }).turnstile;

/**
 * Carga el script de Cloudflare desde el cliente, una sola vez. Se inserta con document.createElement (no con un `<script>` en el
 * marcado ni con next/script): la CSP por nonce confía en él, vía 'strict-dynamic', porque lo inserta un script propio ya autorizado.
 * Así el ÚNICO `<script>` inline del repo sigue siendo el del tema. Hosts de CSP: ver `lib/seguridad/csp.ts`.
 */
function alCargar(listo: () => void) {
  let s = document.querySelector<HTMLScriptElement>(`script[src="${URL_TURNSTILE}"]`);
  if (!s) {
    s = document.createElement('script');
    s.src = URL_TURNSTILE;
    s.async = true;
    document.head.appendChild(s);
  }
  s.addEventListener('load', listo, { once: true });
}

/** El hueco del widget: se dibuja cada vez que se monta y pide un token nuevo al terminar cada envío del formulario que lo contiene. */
export function TurnstileCaja({ llave }: { llave: string }) {
  const caja = useRef<HTMLDivElement>(null);
  const ciclo = useRef<ReturnType<typeof montarTurnstile> | null>(null);
  const { pending } = useFormStatus();
  const enviaba = useRef(false);

  useEffect(() => {
    if (!caja.current) return;
    const c = montarTurnstile({ caja: caja.current, llave, api, alCargar });
    ciclo.current = c;
    return () => { c.desmontar(); ciclo.current = null; };
  }, [llave]);

  useEffect(() => {
    if (enviaba.current && !pending) ciclo.current?.renovar();
    enviaba.current = pending;
  }, [pending]);

  return <div ref={caja} className="login-reto" />;
}
