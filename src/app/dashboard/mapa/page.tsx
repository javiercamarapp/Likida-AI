import { redirect } from 'next/navigation';
import { querystringCompleto } from '../sufijo';

export const dynamic = 'force-dynamic';

/**
 * El Mapa se fusionó con «En vivo» (Fase 4c del rediseño): el mapa de seguimiento (MapLibre, el mismo del inicio) vive ahora en la
 * pestaña En vivo de Viajes. Esta ruta queda como redirect permanente para los enlaces guardados, conservando `?tenant=`/`?rol=`;
 * nunca un 404. La ruta sigue en `AREA_POR_RUTA`: el inicio la usa para decidir quién ve el mapa.
 */
export default async function PaginaMapa({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  redirect(`/dashboard/viajes-en-vivo${querystringCompleto(sp)}`);
}
