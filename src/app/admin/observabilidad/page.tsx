import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** Interruptores en Agentes, latencias en Salud › Estado y corridas en Corridas. Redirección PERMANENTE (308) con la consulta conservada; registro en `guardas/redirecciones_308.ts`. */
export default async function ObservabilidadRetirada({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/agentes', await searchParams);
}
