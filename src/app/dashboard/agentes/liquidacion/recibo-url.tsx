'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import Link from 'next/link';

/** El mismo ancho en que `proto.css` pone el recibo al lado de la lista. */
const ANGOSTO = '(max-width: 1179px)';

/**
 * El recibo del desglose elegido (`?des_det=`), al lado de la lista: se puede compartir y el botón de atrás vuelve al anterior. En una
 * pantalla angosta toma el lugar de la lista y `cerrar` regresa a ella; en una ancha no hay nada que cerrar.
 */
export function ReciboUrl({ clave, titulo, hrefCerrar, cerrar, elegido, pie, children }: {
  clave: string; titulo: string; hrefCerrar: string; cerrar: string;
  /** Lo eligió la persona (viene en la URL); si no, es el primero de la lista y solo se ve cuando cabe al lado. */
  elegido: boolean; pie?: ReactNode; children: ReactNode;
}) {
  const caja = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!elegido || !caja.current || !window.matchMedia(ANGOSTO).matches) return;
    caja.current.focus({ preventScroll: true });
    caja.current.scrollIntoView({ block: 'start' });
  }, [clave, elegido]);
  return (
    <section ref={caja} tabIndex={-1} aria-label={titulo} className="card liqp-recibo">
      {elegido ? <Link href={hrefCerrar} className="btn btn-s btn-sm liqp-recibo-x">{cerrar}</Link> : null}
      <div key={clave} className="liqp-recibo-c">{children}</div>
      {pie ? <div className="liqp-recibo-pie">{pie}</div> : null}
    </section>
  );
}
