'use client';

import { useActionState } from 'react';
import { AvisoResultado, Boton, CampoTexto } from '../../piezas';
import { useT } from '@/lib/i18n/proveedor';
import { operacion as operacionEs } from '@/lib/i18n/es/operacion';
import type { PoliticaFlota } from '@/lib/likida/jornada/riesgo';

export type ResultadoUmbrales = { ok: true; mensaje: string } | { ok: false; error: string } | null;

export function FormaUmbralesJornada({ politica, guardar }: {
  politica: PoliticaFlota | null;
  guardar: (previo: ResultadoUmbrales, fd: FormData) => Promise<ResultadoUmbrales>;
}) {
  const { t } = useT('operacion', operacionEs);
  const [estado, accion, pendiente] = useActionState(guardar, null);
  const vacio = t('opj.cfg.sin_declarar');
  return (
    <form action={accion} className="ag-pila">
      <p className="muted sm">{t('opj.cfg.texto')}</p>
      <div className="ag-cuad">
        <CampoTexto name="horasMaxJornada" tipo="number" etiqueta={t('opj.cfg.jornada')} step="0.25" min="0.25" max="24"
          defaultValue={politica?.horasMaxJornada ?? ''} placeholder={vacio} />
        <CampoTexto name="minutosMinDescanso" tipo="number" etiqueta={t('opj.cfg.descanso')} step="1" min="0" max="1440"
          defaultValue={politica?.minutosMinDescanso ?? ''} placeholder={vacio} />
        <CampoTexto name="horasMinEntreJornadas" tipo="number" etiqueta={t('opj.cfg.entre')} step="0.25" min="0" max="24"
          defaultValue={politica?.horasMinEntreJornadas ?? ''} placeholder={vacio} />
        <CampoTexto name="fundamento" etiqueta={t('opj.cfg.fundamento')} maxLength={300}
          defaultValue={politica?.fundamento ?? ''} placeholder={t('opj.cfg.fundamento.ph')} />
      </div>
      <AvisoResultado estado={estado} />
      <div className="row"><Boton type="submit" loading={pendiente}>{t('opj.cfg.guardar')}</Boton></div>
    </form>
  );
}
