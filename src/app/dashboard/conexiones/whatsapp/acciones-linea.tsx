'use client';

import { useActionState } from 'react';
import { Boton } from '@/app/ui-proto/piezas';
import { BotonConfirmar } from '@/app/ui-proto/capas';
import { AvisoResultado } from '@/app/ui-proto/resultado';
import type { AccionDeForma } from '@/app/ui-proto/logica/resultado';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';

/** Lo que se puede hacer con un número ya conectado. Qué botones salen lo decide el servidor según su estado medido. */
export function AccionesLinea({ lineaId, accion, preparar, usar, dejar }: {
  lineaId: string; accion: AccionDeForma; preparar: boolean; usar: boolean; dejar: boolean;
}) {
  const { t } = useT('resto', restoEs);
  const [estado, enviar, pendiente] = useActionState(accion, null);
  return (
    <form action={enviar}>
      <input type="hidden" name="linea" value={lineaId} />
      <div className="row">
        {usar ? <BotonConfirmar tono="normal" className="btn btn-p btn-sm" etiqueta={t('cxwa.usar')} titulo={t('cxwa.usar.titulo')} descripcion={t('cxwa.usar.desc')} etiquetaConfirmar={t('cxwa.usar.si')} deshabilitado={pendiente} nombreConfirmar="que" valorConfirmar="usar" /> : null}
        {preparar ? <Boton type="submit" tam="sm" name="que" value="preparar" disabled={pendiente} aria-busy={pendiente}>{t('cxwa.preparar')}</Boton> : null}
        {dejar ? <BotonConfirmar tono="normal" className="btn btn-s btn-sm" etiqueta={t('cxwa.dejar')} titulo={t('cxwa.dejar.titulo')} descripcion={t('cxwa.dejar.desc')} etiquetaConfirmar={t('cxwa.dejar.si')} deshabilitado={pendiente} nombreConfirmar="que" valorConfirmar="dejar" /> : null}
      </div>
      <AvisoResultado estado={estado} compacto />
    </form>
  );
}
