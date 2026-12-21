import type { ReactNode } from 'react';
import { BotonEnlace, EncabezadoPagina, Pila } from '@/app/ui-proto/piezas';
import './carta-porte.css';

/** Las tres fichas de Carta Porte (documento, borrador y comprobante): encabezado con «Volver», insignias, avisos y contenido, como la página madre. */
export function FichaCartaPorte({ titulo, sub, volver, insignias, acciones, avisos, children }: {
  titulo: ReactNode; sub?: ReactNode; volver: { href: string; etiqueta: string }; insignias?: ReactNode; acciones?: ReactNode; avisos?: ReactNode; children: ReactNode;
}) {
  return (
    <div className="cpp">
      <EncabezadoPagina titulo={titulo} sub={sub} acciones={<><span className="cpp-solo-pantalla"><BotonEnlace href={volver.href}>{volver.etiqueta}</BotonEnlace></span>{acciones}</>} />
      <Pila>
        {insignias ? <div className="row cpp-insignias">{insignias}</div> : null}
        {avisos}
        {children}
      </Pila>
    </div>
  );
}
