'use client';

import { useId, useState } from 'react';
import MarcaLikida from './marca';
import { Icono } from '@/app/ui-proto/iconos';
import { Ilustracion, type NombreRender } from '@/app/ui-proto/visual/ilustracion';
import { rotuloTool, type PasoTraza } from './respuestas';
import { useT } from '@/lib/i18n/proveedor';
import { resto as restoEs } from '@/lib/i18n/es/resto';

/** «850 ms» / «3.2 s»: solo lo que MIDIÓ el navegador entre el inicio y el fin del paso; nunca texto del modelo. */
export function textoMs(ms?: number | null): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
}

function ListaPasos({ pasos }: { pasos: PasoTraza[] }) {
  const { t } = useT('resto', restoEs);
  return (
    <ol className="rv-traza__lista">
      {pasos.map((p, i) => (
        <li key={i} className="rv-traza__paso" data-listo={p.listo}>
          <span className="rv-traza__icono" aria-hidden="true">
            {p.listo ? <Icono nombre="check" /> : <span className="rv-traza__punto" />}
          </span>
          <span className="rv-traza__titulo">
            {rotuloTool(p.tool, t)}{p.listo ? '' : '…'}
            {p.listo && p.ms !== undefined && <span className="rv-traza__meta">{textoMs(p.ms)}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** El «pensando» en vivo: la marca que respira, la fase con tiempo y la lista colapsable de pasos REALES del agente (llegan por streaming). */
export function TrazaViva({ fase, pasos, render }: { fase: string; pasos: PasoTraza[]; /** La ilustración de lo que se preguntó. */ render?: NombreRender }) {
  const [abierta, setAbierta] = useState(true);
  const id = useId();
  // Sin role="status": vive DENTRO del role="log" aria-live del hilo, que ya lo anuncia (un status anidado anunciaba dos veces).
  return (
    <div className="rv-traza" data-testid="chat-pensando">
      <MarcaLikida pensando />
      <div className="rv-traza__cuerpo">
        {/* La fase cambia con `key`: cada texto nuevo entra con un fundido corto en vez de saltar. Los tres puntos marcan que sigue
            trabajando (respiran escalonados; con «reducir movimiento» quedan quietos), así que el «…» final del texto sobra. */}
        <p className="rv-traza__fase"><span key={fase} className="rv-traza__fase-texto">{fase.replace(/(…|\.\.\.)\s*$/, '')}</span><span className="rv-traza__puntos" aria-hidden="true"><i /><i /><i /></span></p>
        {pasos.length > 0 && (
          <>
            <button type="button" className="rv-traza__alternar" aria-expanded={abierta} aria-controls={id} onClick={() => setAbierta((v) => !v)}>
              <Icono nombre="chev" />
              {pasos.length === 1 ? '1 paso en vivo' : `${pasos.length} pasos en vivo`}
            </button>
            {abierta && <div id={id}><ListaPasos pasos={pasos} /></div>}
          </>
        )}
      </div>
      {render && <span className="rv-traza__r"><Ilustracion nombre={render} lado={84} /></span>}
    </div>
  );
}

/** El desglose guardado bajo una respuesta terminada: colapsado, con el tiempo total medido. */
export function TrazaFinal({ pasos, ms }: { pasos: PasoTraza[]; ms?: number }) {
  const { t } = useT('resto', restoEs);
  if (pasos.length === 0) return null;
  const total = ms !== undefined ? ` · ${textoMs(ms)}` : '';
  return (
    <details className="rv-traza__final">
      <summary className="btn btn-s btn-sm rv-chat__resumen">{t('ch.como_llegue_a_esto')}{pasos.length === 1 ? '1 paso' : `${pasos.length} pasos`}{total})
      </summary>
      <ListaPasos pasos={pasos} />
      <p className="rv-chat__nota">{t('ch.los_pasos_y_los_tiempos_son')}</p>
    </details>
  );
}
