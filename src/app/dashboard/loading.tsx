import { CargaPagina } from '../ui-proto/cargas';

/** La carga de cada navegación de /dashboard: el esqueleto con la forma de la pantalla a la que se va. El logo a pantalla completa es SOLO
 *  de la primera carga de la sesión (`shell/capa-carga.tsx`). */
export default function Loading() {
  return <CargaPagina />;
}
