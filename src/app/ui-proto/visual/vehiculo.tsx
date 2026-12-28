import type { ReactNode } from 'react';

// ═══════════════════════════════════════════════════════════════════════════
// EL VEHÍCULO PROTAGONISTA. Un camión grande de perfil que entra una vez a la pantalla, con los datos reales alrededor.
//  · La imagen orienta, no mide: el remolque abierto dice «este viaje tiene mercancía declarada», nunca cuánto va lleno.
//    Likida no conoce la capacidad del remolque, así que aquí no hay porcentaje de llenado.
//  · Uno por vista. El tipo sale de la configuración capturada; sin ella se usa el tractocamión y el texto no afirma cuál es.
// Sin 'use client'. La entrada vive en `proto.css` (`.vh`) y respeta el movimiento reducido y `VistaUnaVez`.
// ═══════════════════════════════════════════════════════════════════════════

export type TipoVehiculo = 'tractocamion' | 'rabon';

/** Los camiones unitarios del SAT (C2, C3) se dibujan como rabón; lo demás, y lo que no está capturado, como tractocamión. */
export const tipoDeVehiculo = (configVehicular: string | null | undefined): TipoVehiculo =>
  (/^C[23]$/i.test((configVehicular ?? '').trim()) ? 'rabon' : 'tractocamion');

const une = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

function Perfil({ archivo, clase, prioridad }: { archivo: string; clase?: string; prioridad?: boolean }) {
  const base = `/images/visual/${archivo}`;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- WebP ya optimizado en dos tamaños; next/image cobraría cada variante
    <img src={`${base}-800.webp`} srcSet={`${base}-800.webp 800w, ${base}-1600.webp 1600w`} sizes="(max-width: 640px) 92vw, 720px"
      width={1600} height={480} alt="" loading={prioridad ? 'eager' : 'lazy'} decoding="async" className={clase} />
  );
}

/** El camión solo. `conCarga` abre el remolque: pásalo solo si hay mercancía declarada de verdad. */
export function Vehiculo({ tipo = 'tractocamion', conCarga = false, prioridad = false, clase }: { tipo?: TipoVehiculo; conCarga?: boolean; prioridad?: boolean; clase?: string }) {
  const abre = conCarga && tipo === 'tractocamion';
  return (
    <div className={une('vh', abre && 'vh-abre', clase)} aria-hidden="true">
      <Perfil archivo={`perfil-${tipo}`} clase="vh-cerrado" prioridad={prioridad} />
      {abre ? <Perfil archivo="perfil-tractocamion-carga" clase="vh-carga" prioridad={prioridad} /> : null}
    </div>
  );
}

export interface DatoVehiculo { etiqueta: string; valor: ReactNode }

/** El escenario: título y estado arriba, el camión al centro y sus datos abajo. `lateral` va a la derecha (mapa, viaje, contacto). */
export function EscenarioVehiculo({ titulo, sub, estado, datos, acciones, lateral, tipo, conCarga, prioridad, etiqueta, nivel = 2 }: {
  titulo: ReactNode; sub?: ReactNode; estado?: ReactNode; datos?: readonly DatoVehiculo[]; acciones?: ReactNode; lateral?: ReactNode;
  tipo?: TipoVehiculo; conCarga?: boolean; prioridad?: boolean; etiqueta: string; nivel?: 2 | 3;
}) {
  const H = nivel === 2 ? 'h2' : 'h3';
  return (
    <section className={une('vh-esc', Boolean(lateral) && 'vh-esc-l')} aria-label={etiqueta}>
      <div className="vh-esc-c">
        <header className="vh-esc-h">
          <div className="vh-esc-t"><H>{titulo}</H>{sub ? <p>{sub}</p> : null}</div>
          {estado ? <div className="vh-esc-e">{estado}</div> : null}
        </header>
        <Vehiculo tipo={tipo} conCarga={conCarga} prioridad={prioridad} />
        {datos && datos.length > 0 ? (
          <dl className="vh-esc-d">{datos.map((d) => <div key={d.etiqueta}><dt>{d.etiqueta}</dt><dd>{d.valor}</dd></div>)}</dl>
        ) : null}
        {acciones ? <div className="vh-esc-a">{acciones}</div> : null}
      </div>
      {lateral ? <div className="vh-esc-r">{lateral}</div> : null}
    </section>
  );
}
