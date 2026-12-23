import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { leerAvisosFlota } from '@/app/ui-v2/avisos/fuente-flota';
import { BotonEnlace, EncabezadoPagina, Pestanas } from '@/app/ui-proto/piezas';
import PaginaAvisos from '@/app/ui-proto/avisos/pagina-avisos';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { pestanasPerfil } from '../mi-perfil/pestanas';
import { sufijoTenant } from '../sufijo';
import { getT } from '@/lib/i18n/servidor';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.notificaciones') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/notificaciones';

/**
 * AVISOS DE LA FLOTA: «lo que requiere a un humano HOY», como sección de «Mi perfil y seguridad» y con la misma pantalla que
 * /admin/notificaciones. Las señales se leen en `ui-v2/avisos/fuente-flota.ts` (cada una falla por su lado: `catch → null`, jamás 0), la
 * MISMA función que usa la campana para su número, así que no pueden discrepar.
 */
export default async function PaginaNotificaciones({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; seccion?: string }>;
}) {
  const sp = await searchParams;
  const s = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(s.rol, RUTA)) redirect('/dashboard');

  const fuente = await leerAvisosFlota(s.tenantId, s.rol);
  const { t } = await getT('resto');
  const { t: ta } = await getT('avisos');
  const sufijo = sufijoTenant(sp);
  const config = sp.seccion === 'configuracion';
  return (
    <>
      <EncabezadoPagina titulo={t('cta.pf.titulo')} sub={config ? ta('f4d.notif.config') : t('cta.pf.avisos_sub')}
        acciones={(
          <BotonEnlace href={config ? `${RUTA}${sufijo}` : `${RUTA}${sufijo ? `${sufijo}&` : '?'}seccion=configuracion`} icono={config ? undefined : 'settings'}>
            {config ? ta('notif.seccion.avisos') : ta('e26b.avisos_configurar')}
          </BotonEnlace>
        )} />
      <Pestanas etiqueta={t('cta.pf.secciones')} items={pestanasPerfil(t, s.rol, sufijo, RUTA, await perfilDeTenant(s.tenantId))} />
      <PaginaAvisos destino={{ panel: 'flota', tenant: sp.tenant ?? null }} ambito={{ tipo: 'flota', tenantId: s.tenantId }} userId={s.userId}
        fuente={fuente} sufijo={sufijo} seccion={config ? 'configuracion' : 'avisos'} />
    </>
  );
}
