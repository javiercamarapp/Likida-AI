import type { ReactNode } from 'react';
import type { InfoClave } from '@/app/ui-v2/info-catalogo';
import { Disclosure, Tarjeta } from '@/app/ui-v2/componentes';
import { type TrAgentes, TR_ES } from '@/app/dashboard/agentes/i18n-agentes';

/** El recuadro ÚNICO de la configuración del conciliador: la `Tarjeta` del sistema (título 14/600 + ⓘ) con su ancla `#id`. Sustituye a los
 *  `<section>` con encabezado a mano que cada sección repetía. Rediseño (dic-2026): la explicación larga (`nota`) ya no ocupa la tarjeta;
 *  va plegada bajo «Cómo funciona» (sigue en la página, a un clic, sin perder lo que dice). */
export function SeccionConfig({ id, titulo, info, nota, children, tr = TR_ES }: {
  id: string;
  titulo: string;
  info?: InfoClave;
  nota?: ReactNode;
  children: ReactNode;
  tr?: TrAgentes;
}) {
  return (
    <div id={id}>
      <Tarjeta titulo={titulo} info={info}>
        {nota ? (
          <Disclosure variante="linea" titulo={tr.t('peajes.v2.como_funciona')} className="mb-3">
            <p className="rv-pj-nota">{nota}</p>
          </Disclosure>
        ) : null}
        {children}
      </Tarjeta>
    </div>
  );
}
