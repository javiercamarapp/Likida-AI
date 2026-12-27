'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * La escena animada (patio, caseta, bodega; hecha en Blender). La imagen fija siempre está; el video, mudo y de una sola pasada, solo se
 * baja en pantallas anchas, sin ahorro de datos y con movimiento permitido, y termina quieto en su último cuadro.
 */
export function EscenaRuta({ alt }: { alt: string }) {
  const caja = useRef<HTMLDivElement>(null);
  const [mover, setMover] = useState(false);
  useEffect(() => {
    const red = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!caja.current || red?.saveData || !matchMedia('(min-width: 900px) and (prefers-reduced-motion: no-preference)').matches) return;
    try { if (sessionStorage.getItem('likida:escena')) return; } catch { return; }
    const ojo = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      ojo.disconnect();
      try { sessionStorage.setItem('likida:escena', '1'); } catch { /* se verá otra vez */ }
      setMover(true);
    }, { threshold: 0.5 });
    ojo.observe(caja.current);
    return () => ojo.disconnect();
  }, []);
  return (
    <div className="vz-escena" ref={caja}>
      {/* eslint-disable-next-line @next/next/no-img-element -- WebP estático ya optimizado */}
      <img src="/images/visual/escena-ruta.webp" alt={alt} width={1440} height={860} loading="lazy" decoding="async" />
      {mover ? (
        <video autoPlay muted playsInline preload="auto" aria-hidden="true" tabIndex={-1}>
          <source src="/images/visual/escena-ruta.webm" type="video/webm" />
          <source src="/images/visual/escena-ruta.mp4" type="video/mp4" />
        </video>
      ) : null}
    </div>
  );
}
