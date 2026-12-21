'use client';

import { useFormStatus } from 'react-dom';
import type { ReactNode } from 'react';

/** Botón de envío a todo el ancho (`.btn-l`) con estado en vuelo: `aria-busy`, deshabilitado y texto «Enviando…». Solo lee
 *  `useFormStatus`: la server action, los límites y las respuestas sin oráculo no se tocan. */
export function BotonEnvio({ variante, reposo, enVuelo, icono }: { variante: 'p' | 's'; reposo: string; enVuelo: string; icono?: ReactNode }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`btn btn-${variante} btn-l login-btn`} disabled={pending} aria-busy={pending || undefined}>
      {icono}
      <span>{pending ? enVuelo : reposo}</span>
    </button>
  );
}
