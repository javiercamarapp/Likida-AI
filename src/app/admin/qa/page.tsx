import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** El listado se retiró (21-dic-2026, auditoría 22); la ficha `qa/[id]` se conserva y se abre desde el enlace de la corrida. */
export default async function PruebasRetirada({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/consumo', await searchParams);
}
