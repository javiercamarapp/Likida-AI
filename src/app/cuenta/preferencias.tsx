'use client';

import { useState } from 'react';
import { ChipBoton } from '../ui-proto/piezas';
import { solicitarCambioIdioma } from '@/lib/i18n/cambiar';
import { idiomaElegible, type Idioma } from '@/lib/i18n/idioma';

interface Textos { idioma: string; es: string; en: string; fallo: string }

/** El idioma de la cuenta: pide la cookie al servidor y solo cuando confirma recarga (si no confirma lo dice y deja el vigente). Se ofrece
 *  cuando AMBOS idiomas operan (`IDIOMA_EN_DISPONIBLE`, lib/i18n/idioma.ts): nunca una opción deshabilitada. */
export function PreferenciasCuenta({ idiomaActivo, textos }: { idiomaActivo: Idioma; textos: Textos }) {
  const [fallo, setFallo] = useState(false);
  const [pendiente, setPendiente] = useState(false);
  if (!idiomaElegible('en')) return null;
  async function cambiarIdioma(nuevo: Idioma) {
    if (nuevo === idiomaActivo || pendiente || !idiomaElegible(nuevo)) return;
    setPendiente(true);
    setFallo(false);
    if (await solicitarCambioIdioma(nuevo)) { window.location.reload(); return; }
    setPendiente(false);
    setFallo(true);
  }
  return (
    <section>
      <div className="row" role="group" aria-label={textos.idioma}>
        <b className="sp">{textos.idioma}</b>
        {(['es', 'en'] as const).map((i) => (
          <ChipBoton key={i} className={i === idiomaActivo ? 'on' : undefined} aria-pressed={i === idiomaActivo} disabled={pendiente} onClick={() => { void cambiarIdioma(i); }}>{textos[i]}</ChipBoton>
        ))}
      </div>
      <p className="sm" role="status">{fallo ? textos.fallo : ''}</p>
    </section>
  );
}
