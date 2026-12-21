import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/**
 * Equipo › Nuevo acceso ya no tiene vista propia: el alta vive en la tarjeta «Invitar integrante» de Equipo (un solo formulario, la misma
 * acción de servidor `accionNuevoAcceso`). La dirección se conserva para correos ya enviados: 308 a Equipo con la consulta (`?flota=`).
 */
export default async function NuevoUsuario({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/equipo', await searchParams);
}
