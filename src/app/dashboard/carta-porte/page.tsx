import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { querystringCompleto } from '../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/carta-porte';

/**
 * Los viajes de Carta Porte ya son parte de la pantalla de Carta Porte: esta URL sigue viva y lleva ahí (`?ver=<viaje>` abre el mismo viaje).
 * Primero pasa su propia puerta: quien no podía abrirla no llega.
 */
export default async function PaginaViajesCartaPorte({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { ver, ...sp } = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  redirect(`/dashboard/agentes/carta-porte${querystringCompleto({ ...sp, tab: 'por-revisar', viaje: ver })}`);
}
