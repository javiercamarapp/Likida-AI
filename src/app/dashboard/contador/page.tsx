import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { inicioDe } from '@/lib/auth/visibilidad';
import { sufijoTenant } from '../sufijo';

export const dynamic = 'force-dynamic';

/**
 * El panel propio del contador se fusionó con el Inicio (auditoría 20 §2d, 21-dic-2026). La dirección se conserva para los enlaces guardados y
 * los correos: pasa la MISMA puerta de antes (sesión, rol y perfil) y manda al inicio de ese rol, con `?tenant/?vista/?rol`.
 */
export default async function PanelContadorPage({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/contador', sp);
  redirect(`${inicioDe(rol, await perfilDeTenant(tenantId))}${sufijoTenant(sp)}`);
}
