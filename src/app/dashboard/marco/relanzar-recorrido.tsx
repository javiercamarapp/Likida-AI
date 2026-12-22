'use client';

import { proto as protoEs } from '@/lib/i18n/es/proto';
import { useT } from '@/lib/i18n/proveedor';
import { Icono } from '@/app/ui-proto/iconos';
import { useProgresoTour, useTourOpcional } from '@/app/ui-v2/movimiento/tour';

/**
 * «Ver recorrido guiado» en el menú de la cuenta (y en el cajón del móvil): abre desde el principio el recorrido completo de la persona, o
 * lo retoma donde lo dejó. Sin recorrido para su rol no se pinta nada.
 */
export function RelanzarRecorrido({ enCajon = false }: { enCajon?: boolean }) {
  const tour = useTourOpcional();
  if (!tour?.principal) return null;
  const id = [`${tour.principal}.completo`, `${tour.principal}.corto`].find((x) => tour.existe(x));
  return id ? <Fila id={id} enCajon={enCajon} /> : null;
}

function Fila({ id, enCajon }: { id: string; enCajon: boolean }) {
  const { t } = useT('proto', protoEs);
  const tour = useTourOpcional();
  const p = useProgresoTour(id);
  const seguir = p?.estado === 'en_curso' || p?.estado === 'omitido';
  return (
    <button type="button" className={enCajon ? 'sk-link' : undefined} role={enCajon ? undefined : 'menuitem'}
      onClick={() => (seguir ? tour?.reanudar(id) : tour?.reiniciar(id))}>
      <Icono nombre="route" /><span>{seguir && p ? t('m.recorrido_seguir', { n: p.indice + 1, total: p.total }) : t('m.recorrido')}</span>
    </button>
  );
}
