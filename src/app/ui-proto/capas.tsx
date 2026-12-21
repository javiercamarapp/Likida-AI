'use client';

import { useEffect, type ReactNode } from 'react';
import { Drawer, Modal as ModalMotor } from '@/app/ui-v2/componentes/overlay';

// ═══════════════════════════════════════════════════════════════════════════
// LAS CAPAS DEL PROTOTIPO (modal centrado y cajón lateral) SOBRE EL MOTOR ÚNICO DE OVERLAYS (`ui-v2/componentes/overlay.tsx`,
// guarda L3): foco atrapado, Esc, clic al fondo, devolución del foco y bloqueo del scroll los pone el motor; aquí solo se arma la
// API del prototipo (título + acciones en el pie). El motor pinta en línea y cuelga de `[data-ui="v2"]`: por eso va envuelto.
// ═══════════════════════════════════════════════════════════════════════════

export interface AccionCapa { texto: string; primario?: boolean; alHacer?: () => void | false }

function Pie({ acciones, pie, alCerrar }: { acciones?: AccionCapa[]; pie?: ReactNode; alCerrar: () => void }) {
  if (!pie && !acciones?.length) return null;
  return (
    <>
      {pie}
      {acciones?.map((a) => (
        <button key={a.texto} type="button" className={a.primario ? 'rv-btn rv-btn--primary' : 'rv-btn rv-btn--secondary'}
          onClick={() => { const r = a.alHacer?.(); if (r !== false) alCerrar(); }}>{a.texto}</button>
      ))}
    </>
  );
}

/** Modal centrado. `ancho` ≥ 560 usa el tamaño grande del motor. */
export function Modal({ abierto, titulo, alCerrar, acciones, pie, ancho, children }: {
  abierto: boolean; titulo: string; alCerrar: () => void; acciones?: AccionCapa[]; pie?: ReactNode; ancho?: number; children: ReactNode;
}) {
  const piePintado = Pie({ acciones, pie, alCerrar });
  return (
    <div data-ui="v2" className="tema-neutro sk-legado sk-capa-motor">
      <ModalMotor abierto={abierto} onCerrar={alCerrar} titulo={titulo} tamano={ancho && ancho >= 560 ? 'l' : 'm'} cierraConFondo
        {...(piePintado ? { pie: piePintado } : {})}>
        {children}
      </ModalMotor>
    </div>
  );
}

/** Cajón lateral derecho. */
export function Cajon({ abierto, titulo, alCerrar, acciones, pie, children }: {
  abierto: boolean; titulo: string; alCerrar: () => void; acciones?: AccionCapa[]; pie?: ReactNode; ancho?: number; children: ReactNode;
}) {
  const piePintado = Pie({ acciones, pie, alCerrar });
  return (
    <div data-ui="v2" className="tema-neutro sk-legado sk-capa-motor">
      <Drawer abierto={abierto} onCerrar={alCerrar} titulo={titulo} cierraConFondo {...(piePintado ? { pie: piePintado } : {})}>
        {children}
      </Drawer>
    </div>
  );
}

/** La respuesta de todos los `.btn`: clase `.press` 260 ms y, con movimiento permitido, 7 partículas a 18-34 px durante 650 ms. */
export function Prensa() {
  useEffect(() => {
    const quieto = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const alPresionar = (e: PointerEvent) => {
      const b = (e.target as Element | null)?.closest?.('.btn') as HTMLElement | null;
      if (!b || (b as HTMLButtonElement).disabled) return;
      b.classList.add('press');
      window.setTimeout(() => b.classList.remove('press'), 260);
      if (quieto) return;
      for (let i = 0; i < 7; i++) {
        const p = document.createElement('i');
        p.className = 'pt';
        const a = (Math.PI * 2 * i) / 7 + Math.random() * 0.5;
        const d = 18 + Math.random() * 16;
        p.style.setProperty('--dx', `${Math.cos(a) * d}px`);
        p.style.setProperty('--dy', `${Math.sin(a) * d}px`);
        b.appendChild(p);
        window.setTimeout(() => p.remove(), 650);
      }
    };
    document.addEventListener('pointerdown', alPresionar, true);
    return () => document.removeEventListener('pointerdown', alPresionar, true);
  }, []);
  return null;
}
