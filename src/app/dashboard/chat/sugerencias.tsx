'use client';

import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Boton } from '../../ui-v2/componentes/boton';
import type { TemaAgente } from './perfiles';

/**
 * Sugerencias de la portada AGRUPADAS POR TEMA y sin color (rediseño 21-dic: la marca no admite naranja ni morado de interfaz): una
 * fila de pestañas de texto sobre un filete — el tema elegido se distingue por PESO y por la raya de tinta, no por un punto de color —
 * y, debajo, las preguntas de ese tema como filas de una sola tarjeta con su flecha, con entrada escalonada. Los temas SON el catálogo
 * de Consulta de siempre — cada frase conserva la palabra clave que el respondedor entiende —, ya no un menú aparte.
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
            <span>{q}</span><ArrowUpRight aria-hidden="true" strokeWidth={1.75} />
          </Boton>
        ))}
      </div>
    </section>
  );
}
