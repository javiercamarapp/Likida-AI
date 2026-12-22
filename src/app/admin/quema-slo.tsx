import type { Traductor } from '@/lib/i18n/traducir';
import type { DiccionarioDe } from '@/lib/i18n/catalogo';
import { porcentaje } from '@/lib/formato';
import { evaluarSlosEnQuema, type EvaluacionQuema } from '@/lib/admin/slo-quema';
import { FilaLista, Insignia, Lista, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';

const TONO: Record<EvaluacionQuema['nivel'], TonoInsignia> = { pagina: 'critico', ticket: 'alerta', ninguna: 'ok', sin_medir: 'gris' };

/** Presupuesto de error y quema por objetivo (F14-A). Sin denominador dice «sin medir» con su razón; nunca 0 ni verde de cortesía. */
export function QuemaSlo({ evaluaciones, t }: { evaluaciones: EvaluacionQuema[] | null; t: Traductor<DiccionarioDe<'monitoreo'>>['t'] }) {
  if (evaluaciones === null) return <Vacio titulo={t('quema.error')} icono="alert" />;
  return (
    <Lista etiqueta={t('quema.titulo')}>
      {evaluaciones.map((e) => (
        <FilaLista
          key={e.clave} icono="target" titulo={e.nombre}
          sub={[
            t('quema.objetivo', { pct: porcentaje(e.objetivo * 100, 0).replace(/\s?%$/, '') }),
            e.presupuesto ? t('quema.presupuesto', { pct: e.presupuesto.restantePct }) : null,
            e.razon, e.presupuesto?.agotado ? t('quema.agotado') : null,
          ].filter(Boolean).join(' · ')}
          fin={<Insignia tono={TONO[e.nivel]}>{t(`quema.estado.${e.nivel}`)}</Insignia>}
        />
      ))}
    </Lista>
  );
}

/** Lectura que nunca lanza. */
export async function leerQuema(): Promise<EvaluacionQuema[] | null> {
  try { return await evaluarSlosEnQuema(); } catch { return null; }
}
