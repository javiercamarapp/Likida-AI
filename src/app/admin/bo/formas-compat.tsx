'use client';

import type { ComponentProps, ReactNode } from 'react';
import { Campo, CampoArea, CampoOpciones, FormaBo, type ResultadoBo } from './campos';

// Los formularios del back-office con los nombres con los que ya estaban escritos (`obligatorio`, `etiquetaOculta`, `enLinea`), sobre los
// campos del prototipo: así ninguno cambió sus `name`, sus ocultos ni su acción al cambiar de aspecto.

type Extra = { obligatorio?: boolean; etiquetaOculta?: boolean };

export function CampoTexto({ obligatorio, etiquetaOculta, etiqueta, ayuda, ...r }: ComponentProps<typeof Campo> & Extra) {
  if (etiquetaOculta) return <input className="inp" aria-label={etiqueta} title={ayuda} required={obligatorio} {...r} />;
  return <Campo etiqueta={etiqueta} ayuda={ayuda} required={obligatorio} {...r} />;
}
export const CampoFecha = (p: ComponentProps<typeof CampoTexto>) => <CampoTexto type="date" {...p} />;

export function CampoSelect({ obligatorio, etiquetaOculta, etiqueta, ayuda, ...r }: ComponentProps<typeof CampoOpciones> & Extra) {
  if (etiquetaOculta) return <select className="sel" aria-label={etiqueta} title={ayuda} required={obligatorio} {...r} />;
  return <CampoOpciones etiqueta={etiqueta} ayuda={ayuda} required={obligatorio} {...r} />;
}
export const CampoTextarea = ({ obligatorio, ...r }: ComponentProps<typeof CampoArea> & Extra) => <CampoArea required={obligatorio} {...r} />;

export function FormaConAviso<R extends ResultadoBo>({ accion, boton, variante = 'p', dos = false, confirmar, children }: {
  accion: (previo: R, fd: FormData) => Promise<R>; boton: string; variante?: 'p' | 's' | 'g' | 'd';
  /** Los campos en dos columnas (se apilan en el teléfono). */
  dos?: boolean; confirmar?: ComponentProps<typeof FormaBo>['confirmar']; children?: ReactNode;
}) {
  return <FormaBo accion={accion} boton={boton} variante={variante} confirmar={confirmar}>{dos ? <div className="bo-campos">{children}</div> : children}</FormaBo>;
}
