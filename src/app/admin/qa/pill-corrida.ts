import type { TonoInsignia } from '@/app/ui-proto/piezas';
import type { EstadoCorrida } from '@/lib/admin/qa-tipos';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';

/** El rótulo y el tono de cada estado de una corrida de QA (los usa la ficha `qa/[id]`). */
export const pillCorrida = (t: TSistema = T_SISTEMA_ES): Record<EstadoCorrida, { estado: TonoInsignia; etiqueta: string }> => ({
  pendiente: { estado: 'gris', etiqueta: t('trust_safety.pendiente') },
  corriendo: { estado: 'gris', etiqueta: t('qa_pantalla.corriendo') },
  ok: { estado: 'ok', etiqueta: 'OK' },
  parcial: { estado: 'alerta', etiqueta: t('observabilidad.parcial') },
  fallo: { estado: 'critico', etiqueta: t('observabilidad.fallo') },
  abortada: { estado: 'critico', etiqueta: t('qa_pantalla.abortada') },
});
