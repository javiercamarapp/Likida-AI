import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { inicioDe, puedeVerRuta } from '@/lib/auth/visibilidad';
import { sufijoTenant } from '../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/jornada';

/**
 * Jornada se RETIRÓ como pantalla: quien llega por un aviso viejo de WhatsApp o un marcador cae en Operadores. La sesión y el rol se
 * comprueban antes de mover a nadie. El registro legal (derivación, alertas de tope y sus crons) sigue vivo en `lib/likida/jornada`.
 */
export default async function PaginaJornada({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }>;
}) {
  const sp = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp);
  // Quien tampoco ve Operadores va a SU inicio: nunca dos rebotes seguidos.
  redirect(puedeVerRuta(rol, '/dashboard/operadores') ? `/dashboard/operadores${sufijoTenant(sp)}` : `${inicioDe(rol)}${sufijoTenant(sp)}`);
}
