import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../sufijo';
import { MarcoLiquidaciones } from '../agentes/liquidacion/marco-liquidaciones';
import { SeccionPolitica } from './seccion';

export async function generateMetadata(): Promise<Metadata> {
  const { t: tr } = await getT('dinero');
  return { title: tr('meta.politicas') };
}

export const dynamic = 'force-dynamic';

/** La política de gasto con su dirección de siempre: la misma sección que vive en Liquidaciones → Configuración. */
export default async function PoliticasPage({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const { t: tr } = await getT('dinero');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/politicas', sp);
  return (
    <MarcoLiquidaciones activa="configuracion" rol={rol} tenantId={tenantId} sufijo={sufijoTenant(sp)} sub={tr('politicas.page.losTopesContraLos')}>
      <SeccionPolitica sp={sp} tenantId={tenantId} rol={rol} />
    </MarcoLiquidaciones>
  );
}
