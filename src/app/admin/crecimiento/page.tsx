import type { Metadata } from 'next';
import { Suspense } from 'react';
import { requireSuperadmin } from '@/lib/auth/guard';
import { hoyMx } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { EncabezadoPagina, Rejilla } from '@/app/ui-proto/piezas';
import { csvBo, Descarga, PestanasBo } from '../bo/piezas-bo';
import {
  BloqueActivacion, BloqueAlertasAdquisicion, BloqueCampanas, BloqueCifrasCrecimiento, BloqueCostoLead, BloqueEmbudoAdquisicion, filasEmbudo, fraseAdquisicion,
} from './bloques';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

/**
 * Reportes · Adquisición: de dónde vienen los clientes. El embudo de prospectos, el de activación, el costo por lead donde se puede medir y
 * las campañas con su gasto medido (leer y pausar). Cada bloque lee lo suyo en su <Suspense> y conserva su propia leyenda si la lectura cae.
 */
export default async function CrecimientoPage() {
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const { t: tb } = await getT('admin_bo');
  const [apoyo, embudo] = await Promise.all([fraseAdquisicion(), filasEmbudo()]);

  return (
    <>
      <EncabezadoPagina
        titulo={tb('rep.titulo')} sub={apoyo}
        acciones={embudo ? <Descarga archivo={`adquisicion-${hoyMx()}.csv`} contenido={csvBo([tb('rep.csv_etapa'), tb('rep.csv_prospectos')], embudo)}>{tb('comun.exportar_csv')}</Descarga> : null}
      />
      <PestanasBo grupo="reportes" activa="/admin/crecimiento" t={tb} />
      <Suspense fallback={null}><BloqueAlertasAdquisicion /></Suspense>
      <Suspense fallback={null}><BloqueCifrasCrecimiento /></Suspense>
      <Rejilla cols="g2" clase="mt">
        <Suspense fallback={null}><BloqueEmbudoAdquisicion /></Suspense>
        <Suspense fallback={null}><BloqueActivacion /></Suspense>
      </Rejilla>
      <Rejilla cols="g2" clase="mt">
        <Suspense fallback={null}><BloqueCostoLead /></Suspense>
        <Suspense fallback={null}><BloqueCampanas /></Suspense>
      </Rejilla>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.adquisicion') };
}
