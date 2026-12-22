import { Chips } from '@/app/ui-proto/piezas';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { getT } from '@/lib/i18n/servidor';
import { sufijoTenant } from '../sufijo';

/** Las pestañas de Comprobantes con «SAT» activa y, dentro, sus dos vistas: descargar del SAT y conciliar lo descargado. */
export async function PestanasSat({ activa, sp, rol, tenantId }: { activa: 'descarga' | 'bandeja'; sp: { tenant?: string; vista?: string; rol?: string }; rol: string; tenantId: string }) {
  const { t } = await getT('dinero');
  const q = sufijoTenant(sp);
  return (
    <>
      <PestanasAgente ficha="comprobantes" activa="sat" sp={sp} rol={rol} tenantId={tenantId} />
      <div className="toolbar ag-barra-sat">
        <Chips etiqueta="SAT" items={[
          { href: `/dashboard/descarga-sat${q}`, nombre: t('sat.tab.descarga'), activo: activa === 'descarga' },
          { href: `/dashboard/descarga-sat/bandeja${q}`, nombre: t('sat.tab.bandeja'), activo: activa === 'bandeja' },
        ]} />
      </div>
    </>
  );
}
