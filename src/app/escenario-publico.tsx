import type { ReactNode } from 'react';
import { Vehiculo } from './ui-proto/visual/vehiculo';
import './escenario-publico.css';

/** El camión protagonista de las públicas con marco `ui-v2` (demo y calculadora), que no cargan `proto.css`: la misma imagen del panel con su
 *  propio CSS. Siempre cerrado: aquí no hay mercancía declarada que enseñar. */
export function EscenarioPublico({ titulo, estado, children }: { titulo?: string; estado?: ReactNode; children?: ReactNode }) {
  return (
    <section className="esc-pub" aria-label={titulo}>
      {titulo ? <header className="esc-pub__cab"><h2>{titulo}</h2>{estado}</header> : null}
      <Vehiculo prioridad />
      {children}
    </section>
  );
}
