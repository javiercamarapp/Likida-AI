import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../sufijo';
import { MarcoLiquidaciones } from '../agentes/liquidacion/marco-liquidaciones';
import { SeccionHuerfanos } from './seccion';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.huerfanos') };
}

export const dynamic = 'force-dynamic';

/** «Comprobantes sin viaje» con su dirección de siempre (avisos y enlaces viejos): la misma sección que vive en «Necesitan atención». */
export default async function PaginaHuerfanos({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/huerfanos', sp);
  if (!puedeVerRuta(rol, '/dashboard/huerfanos')) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);
  return (
    <MarcoLiquidaciones activa="atencion" rol={rol} tenantId={tenantId} sufijo={sufijo}>
      <SeccionHuerfanos sp={sp} tenantId={tenantId} regreso={`/dashboard/huerfanos${sufijo}`} />
    </MarcoLiquidaciones>
  );
}
