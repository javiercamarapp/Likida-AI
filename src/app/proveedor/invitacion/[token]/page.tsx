import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { ipDeCabeceras } from '@/lib/http/ip_cliente';
import { rateLimit } from '@/lib/ratelimit';
import { logger } from '@/lib/logger';
import { getT } from '@/lib/i18n/servidor';
import { COOKIE_IDIOMA } from '@/lib/i18n/idioma';
import { trPublico } from '@/lib/i18n/publico_tr';
import { hashDeInvitacion } from '@/lib/likida/portal_proveedor/puro';
import { invitacionVigente, nombreFlota, PortalProveedorSinMigrar, type Acceso } from '@/lib/likida/portal_proveedor/repo';
import { BotonEnlace } from '../../../ui-proto/piezas';
import { FormaAceptar } from '../../formas';
import { MarcoProveedor } from '../../marco';

// La invitación del proveedor (1045). Abrir el enlace NO lo gasta: los antivirus y las vistas previas de correo lo abren antes que la
// persona. Se consume al pulsar «Aceptar». Usado, vencido, revocado, reemplazado o inventado contestan exactamente lo mismo.

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('publico')).t('prv.rotulo'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function PaginaInvitacion({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let tr = await getT('publico');
  if (!(await rateLimit(`proveedor-vista:${ipDeCabeceras(await headers())}`, 120, 10 * 60_000))) {
    return <MarcoProveedor tr={tr} titulo={tr.t('prv.falla.titulo')} apoyo={tr.t('prv.limite')} />;
  }
  let acceso: Acceso | null = null;
  const hash = hashDeInvitacion(token);
  try {
    if (hash) acceso = await invitacionVigente(hash, new Date());
  } catch (e) {
    if (!(e instanceof PortalProveedorSinMigrar)) {
      logger.error('portal_proveedor.invitacion_vista', { err: e instanceof Error ? e.message : String(e) });
      return <MarcoProveedor tr={tr} titulo={tr.t('prv.falla.titulo')} apoyo={tr.t('prv.falla.texto')} />;
    }
  }
  if (!acceso) {
    return (
      <MarcoProveedor tr={tr} titulo={tr.t('prv.inv.mala.titulo')} apoyo={tr.t('prv.inv.mala.texto')}>
        <div className="row"><BotonEnlace href="/proveedor">{tr.t('prv.inv.entrar')}</BotonEnlace></div>
      </MarcoProveedor>
    );
  }
  // Sin idioma elegido en este navegador, el de la invitación.
  if (!(await cookies()).has(COOKIE_IDIOMA)) tr = await trPublico(acceso.idioma);
  const flota = (await nombreFlota(acceso.tenantId)) ?? tr.t('prv.inv.flota');
  return (
    <MarcoProveedor tr={tr} titulo={tr.t('prv.inv.titulo', { flota })} apoyo={tr.t('prv.inv.texto', { rfc: acceso.rfc })}>
      <FormaAceptar token={token} />
    </MarcoProveedor>
  );
}
