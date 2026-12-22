import { redirect } from 'next/navigation';
import { requireSuperadmin } from '@/lib/auth/guard';
import { destinoSeguro } from '@/lib/auth/admin-context';

export const dynamic = 'force-dynamic';

/**
 * El selector de flota vive en Flotas («Entrar»), con la misma acción firmada y su bitácora (`flotas/acciones.ts`). Esta dirección se conserva: a
 * ella mandan la puerta de /dashboard (`lib/auth/guard.ts`) cuando un superadmin llega sin flota elegida y el menú de la cuenta. La redirección
 * es temporal a propósito: lleva el destino de ESTA visita (`next`), que un 308 dejaría guardado en el navegador.
 */
export default async function ElegirFlotaPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  await requireSuperadmin();
  const sp = await searchParams;
  const q = new URLSearchParams({ next: destinoSeguro(sp.next) });
  if (sp.error === 'firma' || sp.error === 'flota') q.set('error', sp.error);
  redirect(`/admin/flotas?${q}`);
}
