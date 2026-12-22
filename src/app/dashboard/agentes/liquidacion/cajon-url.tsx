'use client';

import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Cajon } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
import type { NombreIcono } from '@/app/ui-proto/iconos';

/** El cajón de un detalle que vive en la URL (`?des_det=`, `?det=`): se puede compartir y el botón de atrás lo cierra. Cerrar navega a la misma lista. */
export function CajonUrl({ titulo, hrefCerrar, pie, children }: { titulo: string; hrefCerrar: string; pie?: ReactNode; children: ReactNode }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(true);
  return (
    <Cajon abierto={abierto} titulo={titulo} pie={pie} alCerrar={() => { setAbierto(false); router.push(hrefCerrar, { scroll: false }); }}>
      {children}
    </Cajon>
  );
}

/** Un botón que abre un cajón con formularios armados en el servidor. `abiertoInicial`: la página vuelve de una carga y su resultado se lee ahí. */
export function CajonBoton({ titulo, disparador, icono, variante = 's', tam, abiertoInicial = false, ancho, children }: {
  titulo: string; disparador: string; icono?: NombreIcono; variante?: 'p' | 's' | 'g'; tam?: 'sm'; abiertoInicial?: boolean; ancho?: number; children: ReactNode;
}) {
  const [abierto, setAbierto] = useState(abiertoInicial);
  return (
    <>
      <Boton variante={variante} tam={tam} icono={icono} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{disparador}</Boton>
      <Cajon abierto={abierto} titulo={titulo} ancho={ancho} alCerrar={() => setAbierto(false)}>{children}</Cajon>
    </>
  );
}
