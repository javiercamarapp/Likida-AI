'use client';

import { ErrorPanel } from '../ui-v2/componentes/error-panel';

// Error boundary de /admin (y, por re-exportación, de flotas, mapa-prospectos, observabilidad y qa): el fallo se queda en el área.
export default function AdminError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Las pantallas ya rehechas no traen la envoltura de ui-v2: el panel de error lleva la suya para conservar sus estilos.
  return <div data-ui="v2" className="tema-neutro sk-legado"><ErrorPanel error={error} reset={reset} variante="admin" evento="admin.boundary" /></div>;
}
