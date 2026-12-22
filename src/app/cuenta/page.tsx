import { redirect } from 'next/navigation';
import { requireSessionTenant } from '@/lib/auth/guard';
import { getSessionTenant } from '@/lib/auth/session';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { sufijoTenant } from '@/app/dashboard/sufijo';
import { MarcoAcceso } from '../marco-acceso';
import { Boton, BotonEnlace } from '../ui-proto/piezas';
import { inicialesDe } from '../ui-proto/marco/tipos';
import { PreferenciasCuenta } from './preferencias';
import { getT } from '@/lib/i18n/servidor';
import { nombreDeRol } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';

export async function generateMetadata() {
  return { title: `${(await getT('publico')).t('cta.titulo')} — Likida` };
}

export default async function Cuenta({
  searchParams,
}: {
  searchParams?: Promise<{ tenant?: string; vista?: string; rol?: string }>;
}) {
  const sp = await searchParams;
  // El vendedor no tiene flota ni pantalla en /dashboard (su casa es /vendedor): el tarjeta de usuario de su sidebar apunta aquí, así que /cuenta
  // lo recibe en vez de rebotarlo a /vendedor (ese salto de ida y vuelta era también el recorrido donde la consola daba el error de hidratación #418).
  const previa = await getSessionTenant();
  const esVendedor = previa?.rol === 'vendedor';
  const s = esVendedor && previa ? previa : await requireSessionTenant('/cuenta', sp);
  const sufijo = sufijoTenant(sp);
  const { data: tenant } = s.tenantId
    ? await supabaseAdmin().from('tenant').select('nombre').eq('id', s.tenantId).maybeSingle()
    : { data: null };

  async function cerrarSesion() {
    'use server';
    const sb = await supabaseServer();
    await sb.auth.signOut();
    redirect('/');
  }

  const { t, idioma } = await getT('publico');
  const nombre = s.nombre ?? (tenant?.nombre as string) ?? 'Likida';
  return (
    <MarcoAcceso
      rotulo={t('cta.rotulo')}
      titulo={t('cta.titulo')}
      acciones={(
        <>
          <BotonEnlace href={esVendedor ? '/vendedor' : `/dashboard${sufijo}`}>{t('cta.volver')}</BotonEnlace>
          <form action={cerrarSesion}>
            <Boton type="submit" icono="logout">{t('cta.cerrar')}</Boton>
          </form>
        </>
      )}
    >
      <div className="row">
        <span className="av" aria-hidden="true">{inicialesDe(nombre)}</span>
        <div className="sp">
          <b>{s.nombre ?? s.userId}</b>
          <p className="muted sm">{esVendedor ? nombreDeRol(s.rol) : `${nombreDeRol(s.rol)} · ${(tenant?.nombre as string) ?? '—'}`}</p>
        </div>
      </div>
      <PreferenciasCuenta idiomaActivo={idioma} textos={{ idioma: t('cta.idioma'), es: 'Español', en: 'English', fallo: t('cta.idioma.fallo') }} />
    </MarcoAcceso>
  );
}
