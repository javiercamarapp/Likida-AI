import Link from 'next/link';
import { X } from 'lucide-react';
import { cx } from '../componentes/clases';
import { chipsActivos, type ChipActivo, type DefinicionFiltro } from '@/app/ui-proto/logica/chips-filtro';

export { chipsActivos, type ChipActivo, type DefinicionFiltro };

/** «Filtros activos»: cada filtro vigente es un chip con su ✕ (enlace; el estado vive en la URL, sin JavaScript). Dos o más suman
 *  «Quitar todos». Sin filtros no pinta nada. El ✕ mide 44 px de toque y su nombre accesible dice qué quita. */
export function ChipsFiltro({ chips, quitarTodosHref, className }: { chips: readonly ChipActivo[]; quitarTodosHref?: string; className?: string }) {
  if (chips.length === 0) return null;
  return (
    <div className={cx('rv-chipsfiltro', className)} role="group" aria-label="Filtros activos">
      <ul className="rv-chipsfiltro__lista">
        {chips.map((c) => (
          <li key={c.id} className="rv-chipsfiltro__chip">
            <span className="rv-chipsfiltro__texto"><span className="rv-chipsfiltro__etq">{c.etiqueta}:</span> {c.valor}</span>
            <Link href={c.quitarHref} className="rv-chipsfiltro__quitar" aria-label={`Quitar el filtro ${c.etiqueta}: ${c.valor}`} prefetch={false} scroll={false}>
              <X width={12} height={12} strokeWidth={2.25} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
      {chips.length > 1 && quitarTodosHref ? <Link href={quitarTodosHref} className="rv-chipsfiltro__todos" prefetch={false} scroll={false}>Quitar todos</Link> : null}
    </div>
  );
}
