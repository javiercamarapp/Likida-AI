import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** Los eventos de seguridad viven en Salud › Cumplimiento. Redirección PERMANENTE (308) con la consulta conservada; registro en `guardas/redirecciones_308.ts`. */
export default async function EventosDeSeguridadFusionados({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/compliance?vista=seguridad', await searchParams);
}
