import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** Retirada (21-dic-2026, auditoría 22): los proveedores y sus contratos se consultan desde Gastos. */
export default async function ContratosRetirada({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/back-office/gastos', await searchParams);
}
