import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** El gasto del OCR vive en Consumo de IA (por fase y por modelo); su exactitud, en Calidad. Redirección PERMANENTE (308) con la consulta conservada; registro en `guardas/redirecciones_308.ts`. */
export default async function AgenteOcrRetirado({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/consumo', await searchParams);
}
