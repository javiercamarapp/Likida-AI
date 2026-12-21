import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { sufijoTenant } from '../../../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/vigia/sin-atender';

/** Página retirada: «Sin atender» es una vista de la Bandeja. La URL sigue viva (el resumen por correo la enlaza) y lleva allá. */
export default async function PaginaSinAtender({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const sp = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);
  redirect(`/dashboard/agentes/vigia/bandeja${sufijo}${sufijo ? '&' : '?'}origen=exportados`);
}
