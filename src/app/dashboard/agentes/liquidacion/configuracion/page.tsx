import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { leerFlash } from '@/lib/likida/mensaje_flash';
import { getT } from '@/lib/i18n/servidor';
import { Chips } from '@/app/ui-proto/piezas';
import { AvisoCompacto } from '../../piezas/basicas';
import { sufijoTenant } from '../../../sufijo';
import { SeccionParametros } from '../../../configuracion/seccion';
import { SeccionPolitica } from '../../../politicas/seccion';
import { SeccionFormato } from '../formato/seccion';
import { MarcoLiquidaciones } from '../marco-liquidaciones';
import { SeccionEnvio } from './seccion';
import { SeccionAlertaJornada, SeccionUmbralesJornada } from './jornada';

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('liqp.tab.configuracion') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/liquidacion/configuracion';

/**
 * Configuración de Liquidaciones, junta: envío, conceptos y retención, formato, parámetros de cuadre, política de gasto y umbrales de
 * jornada (los operadores viven en este mismo marco). Cada sección
 * conserva la puerta de SU ruta: la que el rol no abre no se pinta (Nómina y el contador no ven los parámetros de cuadre), y sus acciones
 * vuelven a comprobar la sesión.
 */
export default async function PaginaConfiguracionLiquidacion({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }>;
}) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const [{ t: tx }, flash, perfil] = await Promise.all([getT('agentes'), leerFlash(RUTA), perfilDeTenant(tenantId)]);
  const ve = (ruta: string) => puedeVerRuta(rol, ruta, perfil);
  const formato = ve('/dashboard/agentes/liquidacion/formato');
  const cuadre = ve('/dashboard/configuracion');
  const politica = ve('/dashboard/politicas');
  const jornada = puedeAdministrar(rol) && ve('/dashboard/jornada');
  const { t: to } = await getT('operacion');
  return (
    <MarcoLiquidaciones activa="configuracion" rol={rol} tenantId={tenantId} sufijo={sufijoTenant(sp)} sub={tx('liqp.cfg.sub')}>
      {flash.aviso ? <div className="liqp-avisos"><AvisoCompacto tono="ok" resumen={flash.aviso} /></div> : null}
      {flash.error ? <div className="liqp-avisos"><AvisoCompacto tono="error" resumen={flash.error} /></div> : null}
      <div className="toolbar">
        <Chips etiqueta={tx('liqp.cfg.secciones')} items={[
          { href: '#envio', nombre: tx('liqp.cfg.envio') },
          ...(formato ? [{ href: '#formato', nombre: tx('liqp.cfg.formato') }] : []),
          ...(cuadre ? [{ href: '#cuadre', nombre: tx('liqp.cfg.cuadre') }] : []),
          ...(politica ? [{ href: '#politica', nombre: tx('liqp.cfg.politica') }] : []),
          ...(jornada ? [{ href: '#jornada', nombre: to('opj.cfg.chip') }] : []),
        ]} />
      </div>
      <div className="stack">
        <SeccionEnvio sp={sp} tenantId={tenantId} rol={rol} />
        {formato ? <SeccionFormato sp={sp} tenantId={tenantId} rol={rol} ruta={RUTA} /> : null}
        {cuadre ? <SeccionParametros sp={sp} tenantId={tenantId} /> : null}
        {politica ? <SeccionPolitica sp={sp} tenantId={tenantId} rol={rol} /> : null}
        {jornada ? <SeccionUmbralesJornada sp={sp} tenantId={tenantId} /> : null}
        {jornada ? <SeccionAlertaJornada sp={sp} tenantId={tenantId} /> : null}
      </div>
    </MarcoLiquidaciones>
  );
}
