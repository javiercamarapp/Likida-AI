import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { querystringCompleto } from '../../../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/peajes/configuracion';

/** La configuración ya es la pestaña «Catálogo» de Peajes. La URL sigue viva y pasa primero su propia puerta. */
export default async function PaginaConfiguracionPeajes({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp, querystringCompleto(sp));
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  redirect(`/dashboard/agentes/peajes${querystringCompleto({ ...sp, tab: 'catalogo' })}`);
}
