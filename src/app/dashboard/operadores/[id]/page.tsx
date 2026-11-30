import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerArea, puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeEditarCatalogoOperativo } from '@/lib/auth/permisos';
import { getT } from '@/lib/i18n/servidor';
import { cargarFichaOperador } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { FichaOperador } from './ficha';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('operacion')).t('opf.meta') };
}

export const dynamic = 'force-dynamic';

/**
 * La FICHA de un operador (30-nov-2026): sus datos, el historial de TODAS sus bitácoras (paginado) y su perfil calculado.
 *
 * Puerta: la de su padre (`/dashboard/operadores`, área `operacion`). El encargado entra, pero el DINERO (neto por bitácora, neto
 * promedio/mínimo/máximo y la descarga del Excel) se queda en el servidor si el rol no ve el área `dinero` (la fuga del 4-ago-2026:
 * nada de pesos por chofer a la vista del jefe de tráfico). Nómina y RH no abre operadores (su lista cerrada no los incluye).
 */
const RUTA_PADRE = '/dashboard/operadores';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function PaginaFichaOperador({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tenant?: string; vista?: string; rol?: string; p?: string }>;
}) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA_PADRE, sp);
  if (!puedeVerRuta(rol, RUTA_PADRE)) redirect('/dashboard');
  const contexto: Array<[string, string]> = [
    ...(sp.tenant ? [['tenant', sp.tenant] as [string, string]] : []),
    ...(sp.vista ? [['vista', sp.vista] as [string, string]] : []),
    ...(sp.rol ? [['rol', sp.rol] as [string, string]] : []),
  ];
  const pCruda = Number(sp.p);
  const pagina = Number.isInteger(pCruda) && pCruda >= 1 ? pCruda : 1;
  const conDinero = puedeVerArea(rol, 'dinero');
  const lectura = UUID.test(id) ? await cargarFichaOperador(tenantId, id.toLowerCase(), pagina, conDinero) : { estado: 'no_encontrado' as const };
  return (
    <FichaOperador
      tr={await getT('operacion')} lectura={lectura} contexto={contexto} conDinero={conDinero}
      puedeEditar={puedeEditarCatalogoOperativo(rol)}
      verLiquidaciones={puedeVerRuta(rol, '/dashboard/agentes/liquidacion')}
    />
  );
}
