import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { leerFlash } from '@/lib/likida/mensaje_flash';
import { getT } from '@/lib/i18n/servidor';
import { AvisoCompacto } from '../../piezas/basicas';
import { sufijoTenant } from '../../../sufijo';
import { MarcoLiquidaciones } from '../marco-liquidaciones';
import { SeccionFormato } from './seccion';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('rest.formato_de_las_liquidaciones') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/liquidacion/formato';

/** El formato con su dirección de siempre: la misma sección que vive en la pestaña Configuración. */
export default async function PaginaFormatoLiquidacion({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const flash = await leerFlash(RUTA);
  return (
    <MarcoLiquidaciones activa="configuracion" rol={rol} tenantId={tenantId} sufijo={sufijoTenant(sp)}>
      {flash.aviso ? <div className="liqp-avisos"><AvisoCompacto tono="ok" resumen={flash.aviso} /></div> : null}
      {flash.error ? <div className="liqp-avisos"><AvisoCompacto tono="error" resumen={flash.error} /></div> : null}
      <SeccionFormato sp={sp} tenantId={tenantId} rol={rol} ruta={RUTA} />
    </MarcoLiquidaciones>
  );
}
