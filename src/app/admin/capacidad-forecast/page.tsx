import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** Fase 6b (21-dic-2026): fuera del menú (02-superadmin.md). La dirección vieja sigue llevando a su sucesora. */
export default async function CapacidadRetirada({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/salud-sistema', await searchParams);
}
