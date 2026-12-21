'use client';

import { proto as protoEs } from '@/lib/i18n/es/proto';
import { useT } from '@/lib/i18n/proveedor';
import { Icono } from '../iconos';

/**
 * «Cerrar sesión» del menú de cuenta: un formulario con la server action que arma cada layout (servidor). Vive aquí, junto al marco,
 * porque su aspecto es el de una fila del popover (`.pop button`), no un botón del kit ui-v2.
 */
export function SalirMarco({ accion }: { accion: () => Promise<void> }) {
  const { t } = useT('proto', protoEs);
  return (
    <form action={accion}>
      <button type="submit" role="menuitem"><Icono nombre="logout" />{t('m.salir')}</button>
    </form>
  );
}
