'use client';

import { useActionState, type ReactNode } from 'react';
import { Boton } from '@/app/ui-proto/piezas';
import type { NombreIcono } from '@/app/ui-proto/iconos';
import { AvisoResultado, type ResultadoUI } from '@/app/admin/ui/aviso-resultado';
import { BotonConfirmar } from '@/app/admin/ui/confirmar';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';

/** Un formulario de las pantallas de Cuenta: sus campos, el botón y el resultado de la server action. `confirmar` = lo irreversible, que
 *  dice su alcance en un diálogo antes de enviarse. */
export function FormaCuenta<R extends ResultadoUI>({ accion, boton, variante = 's', icono, confirmar, children }: {
  accion: (previo: R, fd: FormData) => Promise<R>;
  boton: string;
  variante?: 'p' | 's';
  icono?: NombreIcono;
  confirmar?: { titulo: string; descripcion: ReactNode; etiquetaConfirmar: string };
  children: ReactNode;
}) {
  const { t } = useT('resto', restoEs);
  const [estado, enviar, pendiente] = useActionState<ResultadoUI, FormData>(accion as unknown as (previo: ResultadoUI, fd: FormData) => Promise<ResultadoUI>, null);
  const rotulo = pendiente ? t('cta.enviando') : boton;
  return (
    <form action={enviar} className="cta-forma">
      {children}
      <div className="row">
        {confirmar
          ? <BotonConfirmar etiqueta={rotulo} deshabilitado={pendiente} className={`btn btn-${variante}`} {...confirmar} />
          : <Boton type="submit" variante={variante} icono={icono} disabled={pendiente} aria-busy={pendiente || undefined}>{rotulo}</Boton>}
      </div>
      {estado ? <div className="cta-arriba"><AvisoResultado estado={estado} compacto /></div> : null}
    </form>
  );
}
