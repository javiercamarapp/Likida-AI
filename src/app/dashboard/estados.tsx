'use client';

import { isValidElement, type ReactNode } from 'react';
import { useT } from '@/lib/i18n/proveedor';
import { dashboard_a as dashboard_aEs } from '@/lib/i18n/es/dashboard_a';
import { PlacaIcono } from '@/app/ui-proto/visual/ilustracion';
import { Aviso, Boton, BotonEnlace, BotonReintentar, TextoAg } from './agentes/piezas';

// Los estados del prototipo (`.vacio-box` y el aviso de error) con la firma que ya usaban las pantallas de /dashboard. Así las ~50 pantallas dejan de pintar su propia
// caja de «vacío» y de «error» sin tocar cada llamada: una sola implementación, dos nombres de siempre.

/** Largo del texto plano de un ReactNode (cadenas, arreglos y los hijos de los elementos). */
export function largoTexto(n: ReactNode): number {
  if (typeof n === 'string') return n.length;
  if (typeof n === 'number') return String(n).length;
  if (Array.isArray(n)) return n.reduce((a: number, x) => a + largoTexto(x as ReactNode), 0);
  if (isValidElement<{ children?: ReactNode }>(n)) return largoTexto(n.props.children);
  return 0;
}

/** Más allá de esto la explicación va detrás de «Ver más»: un estado vacío es una línea, no un párrafo centrado. */
export const LARGO_MAX_VACIO = 150;

/** Vacío: icono sobrio, título corto, la línea de siempre (children) y a lo sumo UNA acción. Si la explicación es larga, queda plegada en
 *  «Ver más» en vez de un muro de texto centrado. `icono` (ReactNode heredado) se acepta y se ignora: el icono es el mismo en todo el producto. */
export function EstadoVacio({ titulo, children, accion }: { titulo?: string; icono?: ReactNode; children: ReactNode; accion?: { href: string; texto: string } }) {
  const { t } = useT('dashboard_a', dashboard_aEs);
  const largo = largoTexto(children) > LARGO_MAX_VACIO;
  return (
    <div className="vacio-box" role="status">
      <PlacaIcono icono="box" tam="l" />
      <b>{titulo ?? t('est.sinDatos')}</b>
      <div className="sm">{largo ? <details className="ag-mas"><summary>{t('est.verMas')}</summary><div>{children}</div></details> : children}</div>
      {accion ? <BotonEnlace tamano="sm" href={accion.href}>{accion.texto}</BotonEnlace> : null}
    </div>
  );
}

/** Error blando: «No disponible ahora» + la causa que da la pantalla + Reintentar (vuelve a pedir los datos de la página). */
export function EstadoError({ mensaje, onReintentar }: { mensaje: string; onReintentar?: () => void }) {
  return (
    <Aviso tono="error" acciones={onReintentar ? <Boton tamano="sm" onClick={onReintentar}><TextoAg k="reintentar" /></Boton> : <BotonReintentar />}>
      <TextoAg k="no_disponible" />. {mensaje}
    </Aviso>
  );
}
