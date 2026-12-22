import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { destinoDeRetirada, type ParametrosRetirada } from '../retirada';
import { querystringCompleto } from '../sufijo';

export const dynamic = 'force-dynamic';

/** Pantalla retirada (rediseño, 21-dic-2026): manda a /dashboard/viajes. Su lógica en `src/lib` y sus API se conservan. */
export default async function PaginaRentabilidad({ searchParams }: { searchParams: Promise<ParametrosRetirada> }) {
  const sp = await searchParams;
  const sesion = await resolverTenantEfectivo('/dashboard/rentabilidad', sp, querystringCompleto(sp));
  redirect(await destinoDeRetirada(sesion, '/dashboard/rentabilidad', '/dashboard/viajes', sp));
}
