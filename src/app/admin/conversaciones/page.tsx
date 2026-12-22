import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** El listado se retiró (21-dic-2026): las conversaciones se abren desde Bandeja › Tickets y la ficha de la flota. Conserva la ficha de cada una. */
export default async function ConversacionesRetirada({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/soporte?conversaciones=1', await searchParams);
}
