import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { agentesProximamenteDeTenant, perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { inicioDe, puedeVerRuta } from '@/lib/auth/visibilidad';
import { getT } from '@/lib/i18n/servidor';
import { HREF_AGENTES } from '../marco/menu-dashboard';
import { sufijoTenant } from '../sufijo';
import { VistaAgentes } from './vista';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('proto');
  return { title: t('ag.titulo') };
}

/**
 * AGENTES: los agentes que esta flota ya opera, con sus cifras reales, y los que tiene en «Próximamente» (sin ninguna cifra). Es una portada:
 * no actúa sobre nada. Cada tarjeta sale solo si el rol abre ese agente; los roles de UN agente no abren esta pantalla (su casa es la suya).
 */
export default async function PaginaAgentes({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/agentes', sp);
  const sufijo = sufijoTenant(sp);
  const [perfil, proximos] = await Promise.all([perfilDeTenant(tenantId), agentesProximamenteDeTenant(tenantId)]);
  if (!puedeVerRuta(rol, HREF_AGENTES, perfil)) redirect(`${inicioDe(rol, perfil)}${sufijo}`);
  return <VistaAgentes tenantId={tenantId} rol={rol} perfil={perfil} proximos={proximos} sufijo={sufijo} />;
}
