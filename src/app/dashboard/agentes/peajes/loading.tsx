import { CargaPagina } from '@/app/ui-proto/cargas';

/** El esqueleto de siempre, con el alto de la ventana: los avisos del marco van DESPUÉS de la pantalla y, con un esqueleto corto, se veían y
 *  saltaban hacia abajo al llegar la página completa. */
export default function Loading() {
  return <div style={{ minHeight: '100vh' }}><CargaPagina /></div>;
}
