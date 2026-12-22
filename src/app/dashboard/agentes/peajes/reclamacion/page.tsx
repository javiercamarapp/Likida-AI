import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { querystringCompleto } from '../../../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/peajes/reclamacion';

/**
 * La reclamación ya es parte de Peajes: esta URL sigue viva (hay avisos enviados que la enlazan) y lleva a su pestaña con los mismos
 * filtros. Primero pasa su propia puerta: quien no podía abrirla no llega a la pestaña.
 */
export default async function PaginaReclamacionPeajes({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp, querystringCompleto(sp));
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const deReclamos = Boolean(sp.mes || sp.meses || sp.nota) || !sp.desglose;
  redirect(`/dashboard/agentes/peajes${querystringCompleto({ ...sp, tab: deReclamos ? 'reclamaciones' : 'excepciones', ...(sp.nota ? { abrir: 'casar-nota' } : sp.mes || sp.meses ? { abrir: 'cierre-mensual' } : {}) })}`);
}
