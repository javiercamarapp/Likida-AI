import { EsqPagina } from '../../ui-v2/componentes';
import { Legado } from './piezas-bo';

/** La pantalla de carga de las rutas ya rehechas: el esqueleto de siempre, con sus tokens propios (fuera de la envoltura heredada no los tiene). */
export default function CargandoBo() {
  return <Legado><EsqPagina /></Legado>;
}
