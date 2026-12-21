import type { TonoEstado } from '@/app/ui-v2/componentes';
import type { EstadoCorrida } from '@/lib/admin/qa-tipos';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';

/** El rótulo y el tono de cada estado de una corrida de QA (los usa la ficha `qa/[id]`). */
export const pillCorrida = (t: TSistema = T_SISTEMA_ES): Record<EstadoCorrida, { estado: TonoEstado; etiqueta: string }> => ({
  pendiente: { estado: 'neutral', etiqueta: t('trust_safety.pendiente') },
  corriendo: { estado: 'neutral', etiqueta: t('qa_pantalla.corriendo') },
  ok: { estado: 'ok', etiqueta: 'OK' },
  parcial: { estado: 'warn', etiqueta: t('observabilidad.parcial') },
  fallo: { estado: 'bad', etiqueta: t('observabilidad.fallo') },
  abortada: { estado: 'bad', etiqueta: t('qa_pantalla.abortada') },
});
