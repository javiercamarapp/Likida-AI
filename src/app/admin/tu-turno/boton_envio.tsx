'use client';

import { useFormStatus } from 'react-dom';
import { Boton } from '@/app/ui-proto/piezas';

/** A37-S08-03: botón de formulario que se deshabilita mientras el server action corre — un doble toque en el teléfono ya no encola dos órdenes. */
export function BotonEnvio({ children, variante = 's' }: { children: React.ReactNode; variante?: 'p' | 's' }) {
  const { pending } = useFormStatus();
  return <Boton type="submit" variante={variante} tam="sm" disabled={pending} aria-busy={pending}>{children}</Boton>;
}
