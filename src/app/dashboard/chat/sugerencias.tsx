'use client';

import { useState } from 'react';
import { Boton } from '../../ui-v2/componentes/boton';
import type { TemaAgente } from './perfiles';

/**
 * Sugerencias de la portada AGRUPADAS POR TEMA: una fila de temas (el elegido se distingue por peso y raya de tinta) y, debajo, sus
 * preguntas como las pastillas del prototipo, con entrada escalonada. Los temas SON el catálogo de Consulta de siempre — cada frase
 * conserva la palabra clave que el respondedor entiende — y ninguna lleva cifras.
 */
export default function TemasRapidos({ temas, onPreguntar, deshabilitado }: { temas: TemaAgente[]; onPreguntar: (q: string) => void; deshabilitado: boolean }) {
  const [i, setI] = useState(0);
  const tema = temas[Math.min(i, temas.length - 1)];
  return (
    <section className="rv-chat__sug" aria-label="Temas para preguntar">
      <div className="rv-chat__temas" role="group" aria-label="Temas">
        {temas.map((t, k) => (
          <Boton key={t.categoria} variante="ghost" className="rv-chat__tema" aria-pressed={k === i} onClick={() => setI(k)}>
            <span>{t.categoria}</span>
          </Boton>
        ))}
      </div>
      <div className="rv-chat__preguntas" role="group" aria-label={tema.categoria} key={tema.categoria}>
        {tema.preguntas.slice(0, 3).map((q) => (
          <Boton key={q} variante="ghost" className="rv-chat__q" disabled={deshabilitado} onClick={() => onPreguntar(q)}>
            <span>{q}</span>
          </Boton>
        ))}
      </div>
    </section>
  );
}
