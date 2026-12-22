import { numero } from '@/lib/formato';
import { estadoCatalogosSat, type ConteoCatalogosSat } from '@/lib/likida/carta_porte_docs/catalogos_sat';
import { TR_ES, type TrAgentes } from '../i18n-agentes';
import './carta-porte.css';

/**
 * CT-A345-04: avisa cuando los catálogos del SAT no están cargados. Con un catálogo vacío la validación NO puede decir que
 * una clave existe ni que no: degrada a «no se pudo verificar». Sin este aviso,
 * un documento «sin fallas» se leería como «clave verificada».
 */
export const TEXTO_CATALOGOS_SAT_VACIOS = TR_ES.t('cartaporte.vista.los_catalogos_del_sat_todavia');
/** Lo que se lee al abrir «Ver cuáles son»: qué significa que falten. */
export const DETALLE_CATALOGOS_SAT = TR_ES.t('cpp.catalogos_detalle');
export const TEXTO_CATALOGOS_SAT_NO_LEIDOS = TR_ES.t('cartaporte.vista.no_pudimos_comprobar_si_los');

export function AvisoCatalogosSat({ catalogosSat, tr = TR_ES }: { catalogosSat: ConteoCatalogosSat | 'no_leido'; tr?: TrAgentes; }) {
  const { t: tx } = tr;
  // Rediseño: UNA línea sobria (punto de señal + texto en gris), no un banner ámbar. La lista por catálogo va detrás de «Ver cuáles».
  if (catalogosSat === 'no_leido') {
    return (
      <p className="rv-cp__linea" data-catalogos-sat="no_leido">
        <span className="rv-cp__punto" data-tono="warn" aria-hidden="true" />
        {tx('cartaporte.vista.no_pudimos_comprobar_si_los')}
      </p>
    );
  }
  const { filas, vacios } = estadoCatalogosSat(catalogosSat);
  if (vacios.length === 0) return null;
  return (
    <details className="rv-cp__linea" data-catalogos-sat={vacios.length === filas.length ? 'vacios' : 'parcial'}>
      <summary className="rv-cp__linea-cab">
        <span className="rv-cp__punto" data-tono="warn" aria-hidden="true" />
        <span>{vacios.length === filas.length ? tx('cartaporte.vista.los_catalogos_del_sat_todavia') : tx('cartaporte.vista.faltan_por_cargar_algunos_catalogos')}</span>
        {' '}<span className="rv-cp__enlace">{tx('f26d2.cp.ver_cuales')}</span>
      </summary>
      <p>{tx('cpp.catalogos_detalle')}</p>
      <ul className="rv-cp__lista">
        {filas.map((f) => <li key={f.catalogo}>{f.nombre}: {f.n === 0 ? tx('cartaporte.vista.sin_cargar') : tx('cartaporte.vista.n_claves', { n: numero(f.n) })}</li>)}
      </ul>
    </details>
  );
}
