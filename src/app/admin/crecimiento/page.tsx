import type { Metadata } from 'next';
import { Suspense } from 'react';
import { requireSuperadmin } from '@/lib/auth/guard';
import { hoyMx } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { EncabezadoPagina, FilaKpi, Rejilla } from '@/app/ui-proto/piezas';
import { csvBo, Descarga, PestanasBo } from '../bo/piezas-bo';
import {
  BloqueActivacion, BloqueAlertasAdquisicion, BloqueCampanas, BloqueCifrasCrecimiento, BloqueCostoLead, BloqueEmbudoAdquisicion, filasEmbudo, fraseAdquisicion, iniciarLecturas,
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
  iniciarLecturas(); // las de los bloques salen ya, a la vez que la frase: antes esperaban a que ella terminara
  const { t: tb } = await getT('admin_bo');
  const [apoyo, embudo, alertas] = await Promise.all([fraseAdquisicion(), filasEmbudo(), BloqueAlertasAdquisicion()]);

  return (
    <>
      <EncabezadoPagina
        titulo={tb('rep.titulo')} sub={apoyo}
        acciones={embudo ? <Descarga archivo={`adquisicion-${hoyMx()}.csv`} contenido={csvBo([tb('rep.csv_etapa'), tb('rep.csv_prospectos')], embudo)}>{tb('comun.exportar_csv')}</Descarga> : null}
      />
      <PestanasBo grupo="reportes" activa="/admin/crecimiento" t={tb} />
      {/* Sin espera propia: su lectura sale con las demás, y si entrara después empujaría toda la página hacia abajo. */}
      {alertas}
      <Suspense fallback={<EsperaCifras />}><BloqueCifrasCrecimiento /></Suspense>
      <Rejilla cols="g2" clase="mt">
        <Suspense fallback={<EsperaTarjeta />}><BloqueEmbudoAdquisicion /></Suspense>
        <Suspense fallback={<EsperaTarjeta />}><BloqueActivacion /></Suspense>
      </Rejilla>
      <Rejilla cols="g2" clase="mt">
        <Suspense fallback={<EsperaTarjeta />}><BloqueCostoLead /></Suspense>
        <Suspense fallback={<EsperaTarjeta />}><BloqueCampanas /></Suspense>
      </Rejilla>
    </>
  );
}

/** Mientras llega cada bloque se guarda su lugar, para que la página no brinque. Mismas piezas grises de las pantallas de carga. */
function EsperaCifras() {
  return (
    <div aria-hidden="true">
      <FilaKpi columnas={3}>
        {[0, 1, 2].map((n) => <div key={n} className="kpi"><span className="kpi-l"><i className="sk-esq" data-a="m" /></span><b className="kpi-v"><i className="sk-esq" data-a="s" /></b><span className="kpi-s"><i className="sk-esq" data-a="l" /></span></div>)}
      </FilaKpi>
    </div>
  );
}
function EsperaTarjeta() {
  return <div className="card" aria-hidden="true"><div className="card-h"><h3><i className="sk-esq" data-a="m" /></h3></div><div className="card-b"><i className="sk-esq-bloque" data-alto="l" /></div></div>;
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.adquisicion') };
}
