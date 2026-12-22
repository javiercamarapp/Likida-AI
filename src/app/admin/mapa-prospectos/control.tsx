import type { ButtonHTMLAttributes } from 'react';

/**
 * El botón de estas pantallas que no es `Boton`: ficha de filtro, renglón de la lista, enlace-botón y botón del vidrio del mapa. La altura la fija
 * su clase (`.chip`, `.item-sel` y `.mctl button` en `ui-proto/proto.css`; `.cer-enlace` en `cerebro.css`), también la de pantalla táctil.
 * `activo` pinta el estado y lo dice con `aria-pressed`; sin él, el botón no es de dos estados.
 */
export function Control({ clase, activo, ...resto }: {
  clase: 'chip' | 'item-sel' | 'cer-enlace' | 'vidrio'; activo?: boolean;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'aria-pressed' | 'type'>) {
  return <button {...resto} type="button" aria-pressed={activo} className={activo ? `${clase} on` : clase} />;
}
