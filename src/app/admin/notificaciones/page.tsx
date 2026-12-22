import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { leerAvisosAdmin } from '@/app/ui-v2/avisos/fuente-admin';
import { BotonEnlace, EncabezadoPagina, Pestanas } from '@/app/ui-proto/piezas';
import PaginaAvisos from '@/app/ui-proto/avisos/pagina-avisos';
import { pestanasPerfilAdmin } from '@/app/dashboard/mi-perfil/pestanas';
import { getT } from '@/lib/i18n/servidor';

export const dynamic = 'force-dynamic';

const RUTA = '/admin/notificaciones';

/**
 * /admin/notificaciones: los avisos de la consola. Una sola fuente de verdad: la lista sale de `leerAvisosAdmin` y el número de la campana
 * sale de la MISMA bandeja (`resolverBandeja`, ver `admin/layout.tsx`). El estado «leído» es por persona y vive en la base (mig. 1002).
 */
export default async function NotificacionesPage({ searchParams }: { searchParams?: Promise<{ seccion?: string }> }) {
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  const s = await requireSuperadmin();
  const config = (await searchParams)?.seccion === 'configuracion';
  const fuente = await leerAvisosAdmin();
  const { t } = await getT('resto');
  const { t: ta } = await getT('avisos');
  return (
    <>
      <EncabezadoPagina titulo={t('cta.pf.titulo')} sub={config ? ta('f4d.notif.config') : t('cta.pf.avisos_sub')}
        acciones={(
          <BotonEnlace href={config ? RUTA : `${RUTA}?seccion=configuracion`} icono={config ? undefined : 'settings'}>
            {config ? ta('notif.seccion.avisos') : ta('e26b.avisos_configurar')}
          </BotonEnlace>
        )} />
      <Pestanas etiqueta={t('cta.pf.secciones')} items={pestanasPerfilAdmin(t, RUTA)} />
      <PaginaAvisos destino={{ panel: 'admin' }} ambito={{ tipo: 'admin' }} userId={s.userId} fuente={fuente} sufijo=""
        seccion={config ? 'configuracion' : 'avisos'} />
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('avisos');
  return { title: t('notif.titulo') };
}
