import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** El techo diario de IA por flota vive dentro de Consumo de IA (sección «Techo diario»), con la misma acción de servidor. Redirección PERMANENTE (308) con la consulta conservada; registro en `guardas/redirecciones_308.ts`. */
export default async function TechoIaRetirado({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/consumo', await searchParams);
}
