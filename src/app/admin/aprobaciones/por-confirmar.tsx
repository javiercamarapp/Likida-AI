'use client';

import { useActionState } from 'react';
import { fechaHoraMx } from '@/lib/formato';
import type { RespuestaPendiente } from '@/lib/correo/respuesta_pendiente';
import { Boton, FilaLista, Insignia } from '@/app/ui-proto/piezas';
import { RespuestaBo } from '../bo/campos';
import { ConfirmarBo } from '../bo/capas-bo';
import type { AccionPieza, ResultadoPieza } from './forma-pieza';
import { useT } from '@/lib/i18n/proveedor';
import { admin_inicio as admin_inicioEs } from '@/lib/i18n/es/admin_inicio';

/** UNA respuesta de campaña cuyo remitente no se pudo comprobar (1060). Dar de baja borra datos y no tiene vuelta: pide confirmación. */
export function FormaRespuesta({ respuesta, accion }: { respuesta: RespuestaPendiente; accion?: AccionPieza }) {
  const { t } = useT('admin_inicio', admin_inicioEs);
  const [estado, decidir, pendiente] = useActionState<ResultadoPieza, FormData>(accion ?? (async (previo) => previo), null);
  if (estado?.ok) return <RespuestaBo estado={estado} />;
  const baja = respuesta.tipo === 'baja';
  const ilegible = respuesta.tipo === 'ilegible';
  return (
    <form action={decidir}>
      <input type="hidden" name="respuesta" value={respuesta.id} />
      <FilaLista
        icono="mail" titulo={respuesta.correo}
        sub={`${fechaHoraMx(respuesta.recibidaEn)} · ${t(respuesta.verificacion === 'rechazado' ? 'aprobaciones_rebotes.remitente_rechazado' : 'aprobaciones_rebotes.remitente_sin_dato')}`}
        fin={<Insignia tono={baja || ilegible ? 'alerta' : 'gris'}>{t(baja ? 'aprobaciones_rebotes.pide_baja' : ilegible ? 'aprobaciones_rebotes.sin_leer' : 'aprobaciones_rebotes.contesto')}</Insignia>}
      />
      <div className="row mb">
        <ConfirmarBo
          etiqueta={t('aprobaciones_rebotes.dar_de_baja')} etiquetaConfirmar={t('aprobaciones_rebotes.dar_de_baja')} nombre="decision" valor="dar_de_baja"
          titulo={t('aprobaciones_rebotes.dar_de_baja')} descripcion={t('aprobaciones_rebotes.dar_de_baja_detalle', { correo: respuesta.correo })}
          variante={baja ? 'p' : 's'} deshabilitado={pendiente}
        />
        {baja ? null : <Boton type="submit" name="decision" value="es_real" tam="sm" disabled={pendiente}>{t('aprobaciones_rebotes.es_real')}</Boton>}
        <Boton type="submit" name="decision" value="descartar" tam="sm" disabled={pendiente}>{t('aprobaciones_rebotes.descartar')}</Boton>
      </div>
      <RespuestaBo estado={estado} />
    </form>
  );
}
