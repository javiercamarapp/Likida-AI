'use client';

import { useEffect, useRef, type ReactNode } from 'react';

/** Al elegir otra unidad desde la lista en una pantalla angosta, el escenario queda fuera de la vista: se trae solo si no se ve. */
export function EscenaElegida({ id, children }: { id: string; children: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  const previa = useRef(id);
  useEffect(() => {
    if (previa.current === id) return;
    previa.current = id;
    const r = caja.current?.getBoundingClientRect();
    if (r && (r.top < 0 || r.top > window.innerHeight * 0.6)) caja.current?.scrollIntoView({ block: 'start' });
  }, [id]);
  return <div ref={caja} className="rv-un__escena">{children}</div>;
}
