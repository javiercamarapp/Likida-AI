import Link from 'next/link';
import type { ReactNode } from 'react';
import { EnlacesLegales } from './enlaces-legales';
import './ui-proto/proto.css';
import './marco-acceso.css';

/**
 * El marco de las páginas sueltas de acceso (`/cuenta`, `/sin-acceso`, `/pago/<token>`, `/mcp/autorizar` y el 404) con las piezas del
 * prototipo: logo, UNA tarjeta con rótulo, título, apoyo y salida, y el pie legal. Siempre claro, como `/login`. Síncrono a propósito.
 */
export function MarcoAcceso({ rotulo, titulo, apoyo, acciones, children, ancho = 'angosto', pie }: {
  rotulo?: string; titulo: string; apoyo?: ReactNode; acciones?: ReactNode; children?: ReactNode; ancho?: 'angosto' | 'medio'; pie?: ReactNode;
}) {
  return (
    <div className="sk-app acceso">
      <header className="acceso-cab">
        <Link href="/">
          {/* eslint-disable-next-line @next/next/no-img-element -- SVG local de la marca, sin optimización que hacer */}
          <img src="/brand/likida-logo-horizontal-positivo.svg" alt="Likida" width={127} height={26} />
        </Link>
      </header>
      <main className="card acceso-tarjeta" data-ancho={ancho} aria-labelledby="titulo-pagina">
        <div className="acceso-tit">
          {rotulo ? <span className="etq">{rotulo}</span> : null}
          <h1 id="titulo-pagina">{titulo}</h1>
          {apoyo ? <p className="muted">{apoyo}</p> : null}
        </div>
        {children}
        {acciones ? <div className="row">{acciones}</div> : null}
      </main>
      <footer className="acceso-pie muted sm">
        {pie}
        <EnlacesLegales />
      </footer>
    </div>
  );
}
