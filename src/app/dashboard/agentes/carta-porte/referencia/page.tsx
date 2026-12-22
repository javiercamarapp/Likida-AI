import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { querystringCompleto } from '../../../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/carta-porte/referencia';

/** La referencia comercial del cliente se retiró como pantalla: la URL sigue viva y lleva al catálogo del cliente, tras su propia puerta. */
export default async function PaginaReferencia({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  redirect(`/dashboard/agentes/carta-porte/catalogo${querystringCompleto(sp)}`);
}
