import type { ReactNode } from 'react';
import { Icono, type NombreIcono } from '@/app/ui-proto/iconos';

/** Un aviso de la corrida: lo grave se anuncia (`alert`), lo demás es estado. */
export function AvisoQa({ grave = false, icono = 'alert', children }: { grave?: boolean; icono?: NombreIcono; children: ReactNode }) {
  return <div className="sk-aviso" role={grave ? 'alert' : 'status'}><Icono nombre={icono} /><span>{children}</span></div>;
}

/** Un detalle plegado en línea, dentro de una tarjeta. */
export function PlegadoQa({ titulo, resumen, children }: { titulo: ReactNode; resumen?: ReactNode; children: ReactNode }) {
  return <details className="qa-plegado"><summary><b>{titulo}</b>{resumen}<Icono nombre="down" /></summary><div className="qa-plegado__c">{children}</div></details>;
}

/** Abrir un archivo firmado (dura 60 s) en otra pestaña. */
export function AbrirFirma({ href, children }: { href: string; children: ReactNode }) {
  return <a className="btn btn-s btn-sm" href={href} target="_blank" rel="noreferrer">{children}</a>;
}
