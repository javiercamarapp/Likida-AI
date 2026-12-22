'use client';

import { useFormStatus } from 'react-dom';
import { useState, type MouseEvent, type ReactNode } from 'react';

/** Botón de envío a todo el ancho (`.btn-l`) con estado en vuelo: `aria-busy`, deshabilitado y texto «Enviando…». Solo lee
 *  `useFormStatus`: la server action, los límites y las respuestas sin oráculo no se tocan.
 *
 *  Con `accion` es el SEGUNDO botón de un formulario compartido («Reenviar enlace» junto a «Entrar con el código»): envía los mismos
 *  datos a otra server action sin exigir el código, pero el navegador sigue validando el campo `valida` antes de salir. */
export function BotonEnvio({ variante, reposo, enVuelo, icono, accion, valida }: {
  variante: 'p' | 's'; reposo: string; enVuelo: string; icono?: ReactNode;
  accion?: (formData: FormData) => void | Promise<void>; valida?: string;
}) {
  const { pending } = useFormStatus();
  const [pulsado, setPulsado] = useState(false);
  const alPulsar = (e: MouseEvent<HTMLButtonElement>) => {
    const campo = valida ? e.currentTarget.form?.elements.namedItem(valida) : null;
    if (campo instanceof HTMLInputElement && !campo.reportValidity()) { e.preventDefault(); return; }
    setPulsado(true);
  };
  return (
    <button type="submit" className={`btn btn-${variante} btn-l login-btn`} disabled={pending} aria-busy={(pending && pulsado) || undefined}
      onClick={alPulsar} {...(accion ? { formAction: accion, formNoValidate: true } : {})}>
      {icono}
      <span>{pending && pulsado ? enVuelo : reposo}</span>
    </button>
  );
}
