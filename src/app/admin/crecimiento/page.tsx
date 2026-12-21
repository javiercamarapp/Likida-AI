import { getT } from '@/lib/i18n/servidor';
import type { Metadata } from 'next';
import { Suspense } from 'react';
import { requireSuperadmin } from '@/lib/auth/guard';
import { EsqTarjetaV2, EsqCifrasV2, FilaTarjetas } from '../../ui-v2/componentes';
import {
  BloqueAlertasAdquisicion, BloqueCifrasCrecimiento, BloqueEmbudoAdquisicion, BloqueCostoLead, BloqueCampanas, BloqueActivacion, fraseAdquisicion,
} from './bloques';
import { EsqueletoPanelCifras } from '../../ui-v2/esqueletos';
import '../dinero.css';

export const dynamic = 'force-dynamic';

/**
 * Reportes › Adquisición: de dónde vienen los clientes. Lo real: el embudo de prospectos, el de activación, el costo por lead donde se puede
 * medir y las campañas con su gasto medido. Fase 4f: el gasto de IA y los tokens viven en Consumo, las comisiones en Comisiones; el bloque de
 * lo que aún no se instrumenta y la retención por cohortes salen de esta pantalla.
 *
 * Cada bloque lee lo suyo (`./bloques`) dentro de su propio <Suspense> con un esqueleto compacto: un bloque lento no bloquea la página y cada
 * uno conserva su propio catch, o sea su propia leyenda honesta. La frase de arriba usa las mismas lecturas (compartidas con `cache()`).
 */
export default async function CrecimientoPage() {
  const { t: ta } = await getT('admin_dinero');
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const apoyo = await fraseAdquisicion();

  return (
    <EsqueletoPanelCifras titulo={ta('din4f.ad_titulo')} apoyo={apoyo}>
      <Suspense fallback={null}><BloqueAlertasAdquisicion /></Suspense>
      <Suspense fallback={<EsqCifrasV2 n={3} />}><BloqueCifrasCrecimiento /></Suspense>
      <FilaTarjetas variante="6-6" className="adm-fila-alto-contenido">
        <Suspense fallback={<EsqTarjetaV2 alto={240} />}><BloqueEmbudoAdquisicion /></Suspense>
        <Suspense fallback={<EsqTarjetaV2 alto={240} />}><BloqueActivacion /></Suspense>
      </FilaTarjetas>
      <FilaTarjetas variante="6-6" className="adm-fila-alto-contenido">
        <Suspense fallback={<EsqTarjetaV2 alto={160} />}><BloqueCostoLead /></Suspense>
        <Suspense fallback={<EsqTarjetaV2 alto={160} />}><BloqueCampanas /></Suspense>
      </FilaTarjetas>
    </EsqueletoPanelCifras>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t: ta } = await getT('admin_dinero');
  return { title: ta('din4f.ad_titulo') };
}
