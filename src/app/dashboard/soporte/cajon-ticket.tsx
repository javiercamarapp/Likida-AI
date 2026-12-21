'use client';

import { useRouter } from 'next/navigation';
import type { ReactNode } from 'react';
import { Cajon } from '@/app/ui-proto/capas';

/** La conversación de un ticket en el cajón lateral. Nace abierto porque la URL manda (`?ticket=<id>`); al cerrar vuelve a Soporte sin mover el
 *  scroll. */
export function CajonTicket({ titulo, hrefCerrar, children }: { titulo: string; hrefCerrar: string; children: ReactNode }) {
  const router = useRouter();
  return <Cajon abierto titulo={titulo} alCerrar={() => router.replace(hrefCerrar, { scroll: false })}>{children}</Cajon>;
}
