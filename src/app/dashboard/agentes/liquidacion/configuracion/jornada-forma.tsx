'use client';

import { useActionState } from 'react';
import { AvisoResultado, Boton, CampoSelect, CampoTexto, Casilla } from '../../piezas';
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

export interface ConfigAlertaForma {
  activa: boolean; topeHoras: number | null; umbralAvisoPct: number; umbralCriticoPct: number;
  canalEncargado: 'whatsapp' | 'correo' | 'ambos' | 'ninguno'; canalOperador: 'whatsapp' | 'ninguno'; correoEncargado: string | null;
}

export function FormaAlertaJornada({ config, guardar }: {
  config: ConfigAlertaForma | null;
  guardar: (previo: ResultadoUmbrales, fd: FormData) => Promise<ResultadoUmbrales>;
}) {
  const { t } = useT('operacion', operacionEs);
  const [estado, accion, pendiente] = useActionState(guardar, null);
  return (
    <form action={accion} className="ag-pila">
      <p className="muted sm">{t('opj.al.texto')}</p>
      <Casilla name="activa" defaultChecked={config?.activa ?? false} etiqueta={t('opj.al.activa')} ayuda={t('opj.al.activa.ayuda')} />
      <div className="ag-cuad">
        <CampoTexto name="topeHoras" tipo="number" etiqueta={t('opj.al.tope')} step="0.25" min="0.25" max="12"
          defaultValue={config?.topeHoras ?? ''} placeholder={t('opj.al.tope.ph')} />
        <CampoTexto name="umbralAvisoPct" tipo="number" etiqueta={t('opj.al.aviso')} step="1" min="1" max="98" obligatorio
          defaultValue={config?.umbralAvisoPct ?? 80} />
        <CampoTexto name="umbralCriticoPct" tipo="number" etiqueta={t('opj.al.critico')} step="1" min="2" max="99" obligatorio
          defaultValue={config?.umbralCriticoPct ?? 95} />
        <CampoSelect name="canalEncargado" etiqueta={t('opj.al.encargado')} defaultValue={config?.canalEncargado ?? 'whatsapp'}>
          <option value="whatsapp">{t('opj.al.c.whatsapp')}</option>
          <option value="correo">{t('opj.al.c.correo')}</option>
          <option value="ambos">{t('opj.al.c.ambos')}</option>
          <option value="ninguno">{t('opj.al.c.ninguno')}</option>
        </CampoSelect>
        <CampoTexto name="correoEncargado" tipo="email" etiqueta={t('opj.al.correo')} maxLength={254} defaultValue={config?.correoEncargado ?? ''} />
        <CampoSelect name="canalOperador" etiqueta={t('opj.al.operador')} defaultValue={config?.canalOperador ?? 'ninguno'}>
          <option value="ninguno">{t('opj.al.c.ninguno')}</option>
          <option value="whatsapp">{t('opj.al.c.whatsapp')}</option>
        </CampoSelect>
      </div>
      <AvisoResultado estado={estado} />
      <div className="row"><Boton type="submit" loading={pendiente}>{t('opj.al.guardar')}</Boton></div>
    </form>
  );
}
