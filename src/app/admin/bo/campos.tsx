'use client';

import { useActionState, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Boton } from '@/app/ui-proto/piezas';
import { ConfirmarBo } from './capas-bo';

// Los campos del prototipo (`.fld` + `.inp`/`.sel`/`.txt`) con su etiqueta y su ayuda enlazadas, y la forma que enseña el resultado de su acción.

interface Comun { etiqueta: string; ayuda?: string }

export function Campo({ etiqueta, ayuda, ...resto }: Comun & InputHTMLAttributes<HTMLInputElement>) {
  const id = useId();
  return (
    <div className="fld">
      <label htmlFor={id}>{etiqueta}</label>
      <input id={id} className="inp" aria-describedby={ayuda ? `${id}a` : undefined} {...resto} />
      {ayuda ? <span className="muted sm" id={`${id}a`}>{ayuda}</span> : null}
    </div>
  );
}

export function CampoArea({ etiqueta, ayuda, ...resto }: Comun & TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const id = useId();
  return (
    <div className="fld">
      <label htmlFor={id}>{etiqueta}</label>
      <textarea id={id} className="txt" aria-describedby={ayuda ? `${id}a` : undefined} {...resto} />
      {ayuda ? <span className="muted sm" id={`${id}a`}>{ayuda}</span> : null}
    </div>
  );
}

export function CampoOpciones({ etiqueta, ayuda, children, ...resto }: Comun & SelectHTMLAttributes<HTMLSelectElement>) {
  const id = useId();
  return (
    <div className="fld">
      <label htmlFor={id}>{etiqueta}</label>
      <select id={id} className="sel" aria-describedby={ayuda ? `${id}a` : undefined} {...resto}>{children}</select>
      {ayuda ? <span className="muted sm" id={`${id}a`}>{ayuda}</span> : null}
    </div>
  );
}

export function CampoMarca({ etiqueta, ayuda, ...resto }: Comun & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="row mb">
      <span className="chk"><input type="checkbox" {...resto} /></span>
      <span>{etiqueta}{ayuda ? <span className="muted sm"><br />{ayuda}</span> : null}</span>
    </label>
  );
}

export type ResultadoBo = { ok?: string; error?: string } | null;

/** Lo que contestó la acción, junto a su botón: se anuncia y no se pierde al cerrar un aviso. */
export function RespuestaBo({ estado }: { estado: ResultadoBo | undefined }) {
  if (!estado?.ok && !estado?.error) return null;
  return <p className={`badge ${estado.error ? 'b-critico' : 'b-ok'} mt-s bo-respuesta`} role={estado.error ? 'alert' : 'status'}>{estado.error ?? estado.ok}</p>;
}

/** Un formulario con su acción de servidor: el botón se apaga mientras corre y el resultado queda escrito debajo. */
export function FormaBo<R extends ResultadoBo>({ accion, boton, variante = 'p', tam = 'sm', confirmar, children }: {
  accion: (previo: R, fd: FormData) => Promise<R>; boton: string; variante?: 'p' | 's' | 'g' | 'd'; tam?: 'sm' | 'l'; children?: ReactNode;
  /** Pide confirmación antes de enviar (lo que cambia dinero o no se deshace). */
  confirmar?: { titulo: string; descripcion: ReactNode; etiquetaConfirmar: string };
}) {
  const [estado, enviar, pendiente] = useActionState<R, FormData>(accion as (previo: Awaited<R>, fd: FormData) => Promise<R>, null as Awaited<R>);
  return (
    <form action={enviar}>
      {children}
      {confirmar
        ? <ConfirmarBo etiqueta={boton} {...confirmar} variante={variante} tam={tam} deshabilitado={pendiente} />
        : <Boton type="submit" variante={variante} tam={tam} disabled={pendiente}>{boton}</Boton>}
      <RespuestaBo estado={estado} />
    </form>
  );
}
