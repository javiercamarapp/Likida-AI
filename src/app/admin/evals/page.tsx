import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** Retirada (21-dic-2026, auditoría 22): de la calidad de la IA solo queda su costo. */
export default async function ExamenesRetirada({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/consumo', await searchParams);
}
