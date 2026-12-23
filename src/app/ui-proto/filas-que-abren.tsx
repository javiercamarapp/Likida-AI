'use client';

import type { MouseEvent, ReactNode } from 'react';

/** Lo que ya hace algo por su cuenta dentro de un renglón: ahí el clic es suyo. */
const PROPIO = 'a,button,input,select,textarea,label,summary,[role="button"]';

/**
 * El cuerpo de una tabla cuyos renglones abren algo (`tr[data-href]`): pulsar en cualquier parte equivale a pulsar el enlace de la
 * primera celda, con las mismas teclas. El teclado y los lectores de pantalla siguen usando ese enlace. Seleccionar texto no abre nada.
 */
export function FilasQueAbren({ children }: { children: ReactNode }) {
  const abrir = (e: MouseEvent<HTMLTableSectionElement>) => {
    const donde = e.target as Element;
    const enlace = donde.closest('tr[data-href]')?.querySelector<HTMLAnchorElement>('td:first-child a');
    if (!enlace || donde.closest(PROPIO) || window.getSelection()?.toString()) return;
    enlace.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey }));
  };
  return <tbody onClick={abrir}>{children}</tbody>;
}
