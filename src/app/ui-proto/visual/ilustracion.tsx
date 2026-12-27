import type { ReactNode } from 'react';
import { Icono, type NombreIcono } from '../iconos';

// ═══════════════════════════════════════════════════════════════════════════
// RENDERS Y PLACAS. Los renders (una sola familia: blanco y grafito, fondo transparente) son decorativos: van con `alt=""` y nunca
// dentro de una fila de tabla ni pegados a una cifra de dinero. Dos tamaños en `public/images/visual`: 288 y 640 px (WebP).
// El inicio de sesión no lleva renders. Sin 'use client'.
// ═══════════════════════════════════════════════════════════════════════════

export const RENDERS = [
  'bandeja', 'calendario', 'camion-rabon', 'carretera', 'caseta', 'comprobantes', 'conexion', 'diadema', 'diesel', 'expediente',
  'grafica', 'liquidacion', 'llave', 'patio', 'ruta', 'telefono', 'tractocamion',
] as const;
export type NombreRender = (typeof RENDERS)[number];

const une = (...c: Array<string | false | null | undefined>) => c.filter(Boolean).join(' ');

/** Un render a `lado` px. El navegador baja el de 288 o el de 640 según la pantalla; el hueco queda reservado (cero saltos). */
export function Ilustracion({ nombre, lado = 96, clase }: { nombre: NombreRender; lado?: number; clase?: string }) {
  const base = `/images/visual/${nombre}`;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- WebP ya optimizado en dos tamaños; next/image cobraría cada variante
    <img src={`${base}-288.webp`} srcSet={`${base}-288.webp 288w, ${base}-640.webp 640w`} sizes={`${lado}px`} width={lado} height={lado}
      alt="" loading="lazy" decoding="async" className={une('vz-render', clase)} />
  );
}

/** Qué render acompaña a cada ícono en un estado vacío. Los que no están aquí se quedan con su placa de ícono. */
const RENDER_DE_ICONO: Partial<Record<NombreIcono, NombreRender>> = {
  receipt: 'liquidacion', toll: 'caseta', truck: 'tractocamion', doc: 'comprobantes', map: 'ruta', live: 'ruta', plug: 'conexion', mail: 'bandeja',
  bell: 'bandeja', box: 'bandeja', wa: 'telefono', chat: 'telefono', cal: 'calendario', clock: 'calendario', chartbar: 'grafica', target: 'grafica',
  fuel: 'diesel', lock: 'llave', shield: 'expediente', users: 'expediente', user: 'expediente', book: 'expediente', help: 'diadema',
};
export const renderDeIcono = (icono: NombreIcono): NombreRender | null => RENDER_DE_ICONO[icono] ?? null;

/** La placa de un ícono: cuadro con relieve suave. `tono` solo con un estado que también va escrito. */
export function PlacaIcono({ icono, tam = 'm', tono }: { icono: NombreIcono; tam?: 's' | 'm' | 'l'; tono?: 'ok' | 'alerta' | 'critico' | 'dark' }) {
  return <span className={une('vz-placa', tam !== 'm' && `vz-placa-${tam}`, tono && `vz-placa-${tono}`)} aria-hidden="true"><Icono nombre={icono} /></span>;
}

/** El recuadro que presenta una página o un paso: texto y acción a la izquierda, render a la derecha. Uno por página, sin cifras de dinero. */
export function CuadroVisual({ render, titulo, children, acciones, oscuro = false, nivel = 2 }: {
  render: NombreRender; titulo: ReactNode; children?: ReactNode; acciones?: ReactNode; oscuro?: boolean; nivel?: 2 | 3;
}) {
  const H = nivel === 2 ? 'h2' : 'h3';
  return (
    <section className={une('vz-cuadro', oscuro && 'vz-cuadro-oscuro')}>
      <div className="vz-cuadro-t">
        <H>{titulo}</H>
        {children ? <div className="vz-cuadro-s">{children}</div> : null}
        {acciones ? <div className="vz-cuadro-a">{acciones}</div> : null}
      </div>
      <Ilustracion nombre={render} lado={168} clase="vz-cuadro-r" />
    </section>
  );
}

/** Una maqueta fija (Blender) para encabezados y vacíos grandes. `alt` dice qué se ve. */
export function EscenaFija({ escena, alt }: { escena: 'patio' | 'caseta'; alt: string }) {
  return (
    <div className="vz-escena vz-escena-fija">
      {/* eslint-disable-next-line @next/next/no-img-element -- WebP estático ya optimizado */}
      <img src={`/images/visual/escena-${escena}.webp`} alt={alt} width={1200} height={900} loading="lazy" decoding="async" />
    </div>
  );
}
