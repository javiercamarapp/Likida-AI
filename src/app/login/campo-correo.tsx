'use client';

import { useEffect, useRef } from 'react';

const LLAVE = 'likida.login.correo';

/** El correo del acceso. Recuerda lo escrito solo en esta pestaña (sessionStorage) para no volver a teclearlo al reenviar el enlace o
 *  escribir el código; el servidor nunca lo devuelve en la página. */
export function CampoCorreo({ id, placeholder }: { id: string; placeholder: string }) {
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => {
    try {
      const previo = window.sessionStorage.getItem(LLAVE);
      if (previo && campo.current && !campo.current.value) campo.current.value = previo;
    } catch { /* almacenamiento bloqueado: el campo se queda vacío */ }
  }, []);
  return (
    <input
      ref={campo} className="inp" id={id} name="email" type="email" required maxLength={254} placeholder={placeholder} autoComplete="email"
      onChange={(e) => { try { window.sessionStorage.setItem(LLAVE, e.target.value); } catch { /* sin almacenamiento */ } }}
    />
  );
}
