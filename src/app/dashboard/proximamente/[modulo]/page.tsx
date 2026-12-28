import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { perfilDeTenant, agentesProximamenteDeTenant } from '@/lib/auth/perfil_tenant';
import { inicioDe, puedeVerRuta } from '@/lib/auth/visibilidad';
import type { AgenteCliente } from '@/lib/auth/roles';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../../sufijo';
import { Proximamente } from '../proximamente';
import { trVisCuenta } from '../../agentes/vis-cuenta-tr';
import { CONTENIDO_PROXIMAMENTE, listoProximamente, textoProximamente } from '../contenido';

export const dynamic = 'force-dynamic';

/**
 * «PRÓXIMAMENTE» POR FLOTA (1038): la página que se sirve en lugar de la pantalla real de un agente que la flota todavía no enciende.
 * SIN DATOS: lo único que lee es la sesión, el perfil y la lista de agentes en «Próximamente» de la flota; el contenido es texto fijo
 * (`contenido.ts`).
 *
 *  · Con el agente ya encendido → manda a la pantalla real.
 *  · Un rol que no podría ver la pantalla real tampoco ve este anuncio (va a su casa).
 *  · Se gatea con `/dashboard` (T-PER-11, `scripts/perfil/matriz-superficies.mjs`). Los roles de agente no la abren: si la flota tiene
 *    su agente en «Próximamente», `exigirRutaDePerfil` los manda a sus notificaciones y su menú enseña la etiqueta sin enlace.
 */
export default async function PaginaProximamente({
  params, searchParams,
}: {
  params: Promise<{ modulo: string }>;
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }>;
}) {
  const [{ modulo }, sp] = await Promise.all([params, searchParams]);
  const contenido = Object.hasOwn(CONTENIDO_PROXIMAMENTE, modulo) ? CONTENIDO_PROXIMAMENTE[modulo as AgenteCliente] : undefined;
  // Un módulo sin anuncio es una ruta que no existe: 404 de verdad (igual que cualquier otra URL desconocida del panel), no un 200 con un vacío.
  if (!contenido) notFound();

  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard', sp);
  const sufijo = sufijoTenant(sp);
  const [perfil, proximos] = await Promise.all([perfilDeTenant(tenantId), agentesProximamenteDeTenant(tenantId)]);
  if (!puedeVerRuta(rol, contenido.rutaReal, perfil)) redirect(`${inicioDe(rol, perfil)}${sufijo}`);
  if (!proximos.includes(modulo as AgenteCliente)) redirect(`${contenido.rutaReal}${sufijo}`);

  const { t, idioma } = await getT('dashboard_a');
  const tv = trVisCuenta(idioma);
  return <Proximamente listo={listoProximamente(modulo as AgenteCliente, tv)} tv={tv} contenido={textoProximamente(modulo as AgenteCliente, t)} render={contenido.render} hrefResumen={`/dashboard${sufijo}`} t={t} />;
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('dashboard_a');
  return { title: t('prox.area') };
}
