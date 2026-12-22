import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../sufijo';
import { MarcoLiquidaciones } from '../agentes/liquidacion/marco-liquidaciones';
import { SeccionParametros } from './seccion';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('resto');
  return { title: t('cfg.configuracion') };
}

export const dynamic = 'force-dynamic';

/** Los parámetros de cuadre con su dirección de siempre: la misma sección que vive en Liquidaciones → Configuración. */
export default async function ConfiguracionPage({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const { t } = await getT('resto');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/configuracion', sp);
  if (!puedeVerRuta(rol, '/dashboard/configuracion')) redirect('/dashboard');
  return (
    <MarcoLiquidaciones activa="configuracion" rol={rol} tenantId={tenantId} sufijo={sufijoTenant(sp)} sub={t('cfg.lo_que_el_motor_usa_para')}>
      <SeccionParametros sp={sp} tenantId={tenantId} />
    </MarcoLiquidaciones>
  );
}
