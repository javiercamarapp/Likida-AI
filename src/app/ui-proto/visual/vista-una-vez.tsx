'use client';

import { useLayoutEffect } from 'react';
import { usePathname } from 'next/navigation';

const CLAVE = 'likida:vistas';

/** Cada pantalla se anima una vez por sesión: al volver a ella, `data-vista` en el contenido deja todo quieto (`proto.css`). */
export function VistaUnaVez() {
  const ruta = usePathname();
  useLayoutEffect(() => {
    const main = document.getElementById('contenido-principal');
    if (!main) return;
    let vistas: string[] = [];
    try { vistas = JSON.parse(sessionStorage.getItem(CLAVE) ?? '[]') as string[]; } catch { /* sin almacenamiento, se anima */ }
    if (vistas.includes(ruta)) { main.dataset.vista = ''; return; }
    delete main.dataset.vista;
    try { sessionStorage.setItem(CLAVE, JSON.stringify([...vistas, ruta].slice(-200))); } catch { /* igual */ }
  }, [ruta]);
  return null;
}
