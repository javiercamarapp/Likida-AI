'use client';

import { useId, useRef, useState, type PointerEvent, type ReactNode } from 'react';

// ═══════════════════════════════════════════════════════════════════════════
// LO QUE UNA GRÁFICA HACE CON EL CURSOR. `Globo` enseña al instante el texto de la barra, punto o parte que se señala (también con el dedo):
// lee los <title> que el SVG ya trae, así que la cifra tiene un solo formato, el del servidor. `Periodos` cambia entre paneles ya dibujados.
// ═══════════════════════════════════════════════════════════════════════════

export type FormaGrafica = 'barras' | 'linea' | 'dona' | 'filas';

export function Globo({ forma, children }: { forma: FormaGrafica; children: ReactNode }) {
  const caja = useRef<HTMLDivElement>(null);
  const [g, setG] = useState<{ x: number; y: number; ancho: number; texto: string; franja: [number, number] | null } | null>(null);

  const mover = (e: PointerEvent<HTMLElement>) => {
    const c = caja.current;
    if (!c) return;
    const m = c.getBoundingClientRect();
    const x = e.clientX - m.left;
    const base = { x, y: e.clientY - m.top, ancho: m.width };
    if (forma === 'dona' || forma === 'filas') {
      const parte = document.elementsFromPoint(e.clientX, e.clientY).find((n) => (forma === 'dona' ? n.classList.contains('arc') : n.matches('.hb, .fun-r')) && c.contains(n));
      // Una fila ya lleva su rótulo y su cifra a la vista: el globo los junta (y enteros, aunque la columna los corte).
      const texto = forma === 'dona' ? parte?.querySelector('title')?.textContent : parte && `${parte.firstElementChild?.textContent}: ${parte.lastElementChild?.textContent}`;
      setG(texto ? { ...base, texto, franja: null } : null);
      return;
    }
    const titulos = c.querySelectorAll('title');
    const n = titulos.length;
    if (n === 0 || m.width === 0) return;
    const i = Math.max(0, Math.min(n - 1, forma === 'linea' ? Math.round((x / m.width) * (n - 1)) : Math.floor((x / m.width) * n)));
    setG({ ...base, texto: titulos[i].textContent ?? '', franja: forma === 'barras' ? [(i / n) * 100, 100 / n] : null });
  };

  return (
    <div className={`globo-caja ${forma}`} ref={caja}>
      {children}
      <span className="globo-capa" aria-hidden="true" onPointerMove={mover} onPointerDown={mover} onPointerLeave={() => setG(null)} onPointerCancel={() => setG(null)}>
        {g?.franja ? <i className="globo-franja" style={{ left: `${g.franja[0]}%`, width: `${g.franja[1]}%` }} /> : null}
      </span>
      {g ? (
        <span className="globo" aria-hidden="true" style={{ top: g.y, ...(g.x > g.ancho / 2 ? { right: g.ancho - g.x + 12 } : { left: g.x + 12 }) }}>{g.texto}</span>
      ) : null}
    </div>
  );
}

export interface PanelPeriodo { clave: string; nombre: string; contenido: ReactNode }

/** Chips que cambian de panel sin volver a pedir la página. Con un solo panel no hay chips. */
export function Periodos({ paneles, inicial, etiqueta }: { paneles: PanelPeriodo[]; inicial: string; etiqueta: string }) {
  const [clave, setClave] = useState(inicial);
  const id = useId();
  const activo = paneles.find((p) => p.clave === clave) ?? paneles[0];
  if (!activo) return null;
  return (
    <>
      {paneles.length > 1 ? (
        <div className="periodos" role="group" aria-label={etiqueta}>
          {paneles.map((p) => (
            <button type="button" key={p.clave} className={p.clave === activo.clave ? 'on' : undefined} aria-pressed={p.clave === activo.clave} aria-controls={id} onClick={() => setClave(p.clave)}>{p.nombre}</button>
          ))}
        </div>
      ) : null}
      <div id={id} key={activo.clave}>{activo.contenido}</div>
    </>
  );
}
