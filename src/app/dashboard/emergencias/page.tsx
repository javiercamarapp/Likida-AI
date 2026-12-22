import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { sufijoTenant } from '../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/emergencias';

/**
 * RETIRADA: el directorio (proveedores, póliza y contactos) vive en «Asistencia y emergencias», debajo de las incidencias abiertas. La ruta
 * sigue respondiendo porque los avisos de WhatsApp ya enviados enlazan aquí. Primero la sesión y el permiso; después, un solo salto.
 */
export default async function EmergenciasRetirada({ searchParams }: { searchParams: Promise<{ tenant?: string; rol?: string; vista?: string; abrir?: string }> }) {
  const sp = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const q = sufijoTenant(sp);
  const abrir = ['proveedor', 'poliza', 'contacto'].includes(sp.abrir ?? '') ? `${q ? '&' : '?'}abrir=${sp.abrir}` : '';
  redirect(`/dashboard/asistencia${q}${abrir}#directorio`);
}
