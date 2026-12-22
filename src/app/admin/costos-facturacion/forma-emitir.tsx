'use client';

import { useActionState, useState } from 'react';
import type { AccionDeForma, ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { useT } from '@/lib/i18n/proveedor';
import { admin_dinero } from '@/lib/i18n/es/admin_dinero';
import { CampoOpciones, RespuestaBo } from '../bo/campos';
import { ConfirmarBo } from '../bo/capas-bo';

/**
 * Emitir la mensualidad del mes a UNA flota. Es un acto fiscal que no se deshace con un botón, así que siempre pide confirmación y el
 * diálogo dice qué periodo y a qué flota. El `<select>` es controlado porque el diálogo anuncia la flota elegida en ese momento; sin flota,
 * el botón está apagado. El periodo es el MISMO que calcula la acción (`periodoMesActualMx`).
 */
export function FormaEmitirMensualidad({
  accion, flotas, periodoIni, periodoFin,
}: {
  accion: AccionDeForma;
  flotas: Array<{ id: string; nombre: string }>;
  periodoIni: string;
  periodoFin: string;
}) {
  const { t } = useT('admin_dinero', admin_dinero);
  const [estado, despachar, pendiente] = useActionState<ResultadoAccion, FormData>(accion, null);
  const [tenantId, setTenantId] = useState('');
  const flota = flotas.find((f) => f.id === tenantId);

  return (
    <form action={despachar}>
      <p className="muted mb">{t('costos_facturacion.genera_el_cobro_del')}</p>
      <CampoOpciones etiqueta={t('costos_facturacion.flota')} name="tenantId" required value={tenantId} onChange={(e) => setTenantId(e.target.value)}>
        <option value="">{t('neg5.elige')}</option>
        {flotas.map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
      </CampoOpciones>
      <ConfirmarBo
        etiqueta={t('neg5.cf_emitir')} tono="peligro" variante="p" deshabilitado={!tenantId || pendiente}
        etiquetaConfirmar={t('neg5.cf_si_emitir')} titulo={t('neg5.cf_emitir_mensualidad')}
        descripcion={flota ? t('neg5.cf_desc_emitir', { ini: periodoIni, fin: periodoFin, flota: flota.nombre }) : t('neg5.cf_elige_primero')}
      />
      <RespuestaBo estado={estado} />
    </form>
  );
}
