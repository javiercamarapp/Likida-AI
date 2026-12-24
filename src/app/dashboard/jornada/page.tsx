import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { inicioDe, puedeVerRuta } from '@/lib/auth/visibilidad';
import { operadorDeJornada } from '@/lib/likida/jornada/repo';
import { sufijoTenant } from '../sufijo';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/jornada';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Jornada se RETIRÓ como pantalla: vive en la ficha de cada operador (`operadores/[id]`, sección `#jornada`). Quien llega por un aviso
 * viejo de WhatsApp o un marcador cae en la jornada o en el operador que el enlace nombre y, si no nombra ninguno que exista en su
 * flota, en Operadores. La sesión y el rol se comprueban antes de mover a nadie.
 */
export default async function PaginaJornada({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; operador?: string; abrir?: string }>;
}) {
  const sp = await searchParams;
  const { rol, tenantId } = await resolverTenantEfectivo(RUTA, sp);
  const sufijo = sufijoTenant(sp);
  // Quien tampoco ve Operadores va a SU inicio: nunca dos rebotes seguidos.
  if (!puedeVerRuta(rol, '/dashboard/operadores')) redirect(`${inicioDe(rol)}${sufijo}`);

  const union = sufijo ? '&' : '?';
  if (sp.abrir && UUID.test(sp.abrir)) {
    // De quién es la jornada lo dice la base, por id y flota; `null` (ajena, inexistente o ilegible) sigue de largo.
    const j = await operadorDeJornada(tenantId, sp.abrir);
    if (j) redirect(`/dashboard/operadores/${j.operadorId}${sufijo}${union}jh=${j.dia}&abrir=${sp.abrir.toLowerCase()}#jornada`);
  }
  if (sp.operador && UUID.test(sp.operador)) redirect(`/dashboard/operadores/${sp.operador}${sufijo}#jornada`);
  redirect(`/dashboard/operadores${sufijo}`);
}
