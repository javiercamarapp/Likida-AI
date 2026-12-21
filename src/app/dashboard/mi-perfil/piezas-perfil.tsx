'use client';

import { resto as restoEs } from '@/lib/i18n/es/resto';
import { useT } from '@/lib/i18n/proveedor';
import { useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { Modal } from '@/app/ui-proto/capas';
import { Boton } from '@/app/ui-proto/piezas';
import { solicitarCambioIdioma } from '@/lib/i18n/cambiar';
import { idiomaElegible, type Idioma } from '@/lib/i18n/idioma';

/** Un botón que abre un modal con contenido armado en el servidor (el formulario conserva su server action). */
export function BotonModal({ etiqueta, titulo, variante = 'g', children }: { etiqueta: string; titulo: string; variante?: 's' | 'g'; children: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Boton variante={variante} aria-haspopup="dialog" onClick={() => setAbierto(true)}>{etiqueta}</Boton>
      <Modal abierto={abierto} titulo={titulo} alCerrar={() => setAbierto(false)}>{children}</Modal>
    </>
  );
}

/** El modal que nace abierto porque la URL lo pide (`?mfa=inscribir`): cerrarlo quita el parámetro. */
export function ModalDeRuta({ titulo, volver, children }: { titulo: string; volver: string; children: ReactNode }) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(true);
  return <Modal abierto={abierto} titulo={titulo} alCerrar={() => { setAbierto(false); router.replace(volver); }}>{children}</Modal>;
}

/** Idioma de la pantalla: pide la cookie al servidor y solo cuando confirma recarga; si falla, lo dice y deja el vigente. */
export function CampoIdioma({ actual, etiqueta, fallo }: { actual: Idioma; etiqueta: string; fallo: string }) {
  const { t } = useT('resto', restoEs);
  const [mal, setMal] = useState(false);
  const [pendiente, setPendiente] = useState(false);
  async function cambiar(nuevo: Idioma) {
    if (nuevo === actual || pendiente) return;
    setPendiente(true); setMal(false);
    if (await solicitarCambioIdioma(nuevo)) { window.location.reload(); return; }
    setPendiente(false); setMal(true);
  }
  return (
    <div className="fld">
      <label htmlFor="pf-idioma">{etiqueta}</label>
      <select className="sel" id="pf-idioma" value={actual} disabled={pendiente} onChange={(e) => { void cambiar(e.target.value as Idioma); }}>
        <option value="es">{t('cta.pf.idioma_es')}</option>
        {idiomaElegible('en') ? <option value="en">English</option> : null}
      </select>
      <span className="muted sm" role="status">{mal ? fallo : ''}</span>
    </div>
  );
}
