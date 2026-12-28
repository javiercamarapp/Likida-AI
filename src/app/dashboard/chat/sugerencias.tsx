'use client';

import { useState } from 'react';
import { Ilustracion } from '@/app/ui-proto/visual/ilustracion';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';
import type { TemaAgente } from './perfiles';
import Trazo from './trazo';
import { vistaDe } from './vistas';

/**
 * Sugerencias de la portada, por tema (como en Atiende, 28-dic-2026): los temas en pastillas y, debajo, tres tarjetas con la ilustración de
 * lo que se pregunta y un trazo con la forma que tendrá la respuesta. Los temas SON el catálogo de Consulta de siempre (cada frase conserva la
 * palabra clave que el respondedor entiende) y ninguna tarjeta lleva cifras.
 */
export default function TemasRapidos({ temas, onPreguntar, deshabilitado }: { temas: TemaAgente[]; onPreguntar: (q: string) => void; deshabilitado: boolean }) {
  const { t: tx } = useT('resto', restoEs);
  const [i, setI] = useState(0);
  const tema = temas[Math.min(i, temas.length - 1)];
  return (
    <section className="rv-chat__sug" aria-label={tx('cta.pr.temas')}>
      <div className="rv-chat__temas" role="group" aria-label={tx('cta.pr.temas')}>
        {temas.map((t, k) => (
          <button key={t.categoria} type="button" className="rv-chat__tema" aria-pressed={k === i} onClick={() => setI(k)}>{t.categoria}</button>
        ))}
      </div>
      <div className="rv-chat__preguntas" role="group" aria-label={tema.categoria} key={tema.categoria}>
        {tema.preguntas.slice(0, 3).map((q) => {
          const v = vistaDe(q);
          return (
            <button key={q} type="button" className="rv-chat__q" disabled={deshabilitado} onClick={() => onPreguntar(q)}>
              <span className="rv-chat__q-v" aria-hidden="true"><Ilustracion nombre={v.render} lado={72} clase="rv-chat__q-r" /><Trazo forma={v.forma} /></span>
              <span className="rv-chat__q-t">{q}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
