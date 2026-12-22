'use client';

import { useEffect, useRef, type ReactNode } from 'react';

// La tira de pestañas (`.tabs`). En pantallas angostas no cabe completa: al abrir se desplaza hasta la pestaña activa (solo en
// horizontal, sin mover la página) y `data-mas` desvanece el borde donde quedan más pestañas. Sin JavaScript sigue siendo una
// tira desplazable con sus enlaces.
export function PestanasNav({ etiqueta, activa, children }: { etiqueta: string; activa: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const nav = ref.current;
    if (!nav) return;
    const marcar = () => {
      const resto = nav.scrollWidth - nav.clientWidth;
      const izq = nav.scrollLeft > 2;
      const der = nav.scrollLeft < resto - 2;
      nav.dataset.mas = izq && der ? 'ambos' : izq ? 'izq' : der ? 'der' : 'no';
    };
    const on = nav.querySelector<HTMLElement>('[aria-current="page"]');
    if (on && nav.scrollWidth > nav.clientWidth) {
      const caja = nav.getBoundingClientRect();
      const p = on.getBoundingClientRect();
      nav.scrollLeft += p.left - caja.left - (caja.width - p.width) / 2;
    }
    marcar();
    nav.addEventListener('scroll', marcar, { passive: true });
    const ro = new ResizeObserver(marcar);
    ro.observe(nav);
    return () => { nav.removeEventListener('scroll', marcar); ro.disconnect(); };
  }, [activa]);

  return <nav ref={ref} className="tabs" aria-label={etiqueta}>{children}</nav>;
}
