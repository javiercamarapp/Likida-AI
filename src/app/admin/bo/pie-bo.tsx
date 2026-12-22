import { numero } from '@/lib/formato';
import { BotonEnlace } from '@/app/ui-proto/piezas';
import { conParams, type ParamsPagina, type TBo } from './piezas-bo';

/** El pie de una lista paginada en el servidor: qué filas se ven del total REAL y Anterior/Siguiente con los filtros puestos. */
export function PieBo({ base, params, pagina, paginas, total, tamano, clave = 'p', t }: {
  base: string; params: ParamsPagina; pagina: number; paginas: number; total: number; tamano: number; clave?: string; t: TBo;
}) {
  if (total === 0) return null;
  const href = (n: number) => conParams(base, params, { [clave]: n > 1 ? String(n) : null });
  return (
    <div className="row bo-pie">
      <span className="muted sm sp">{t('comun.rango', { desde: numero((pagina - 1) * tamano + 1), hasta: numero(Math.min(total, pagina * tamano)), total: numero(total) })}</span>
      {pagina > 1 ? <BotonEnlace href={href(pagina - 1)} tam="sm">{t('comun.anterior')}</BotonEnlace> : null}
      {pagina < paginas ? <BotonEnlace href={href(pagina + 1)} tam="sm">{t('comun.siguiente')}</BotonEnlace> : null}
    </div>
  );
}
