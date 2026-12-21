import { numero, type IdiomaFormato } from '@/lib/formato';
import { trEs, type Tr } from '@/lib/i18n/dinero_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE «DOCUMENTOS» (rediseño estilo Skipper). Pura: recibe las métricas que la página ya calculó con
// `calcularMetricas` sobre la ventana de 90 días y arma la línea de apoyo del encabezado.
//
//   · `null` = no se pudo leer: se dice, nunca un 0.
//   · Sin documentos recibidos se dice que no llegó ninguno (se midió).
//   · Una cláusula en 0 se omite; con nada por revisar ni fallido, «nada por revisar».
// ═══════════════════════════════════════════════════════════════════════════

export interface EntradaFraseDocumentos {
  /** Documentos recibidos en la ventana. */
  recibidos: number;
  /** Esperan la revisión de una persona. */
  porRevisar: number;
  /** No se pudieron leer. */
  fallidos: number;
}

export function fraseDocumentos(m: EntradaFraseDocumentos | null, idioma: IdiomaFormato = 'es', t: Tr = trEs): string {
  if (m === null) return t('cpdoc_frase.sin_lectura');
  if (m.recibidos === 0) return t('cpdoc_frase.sin_docs');
  const n = (k: number) => numero(k, idioma);
  const r = t(m.recibidos === 1 ? 'cpdoc_frase.recibidos_1' : 'cpdoc_frase.recibidos_n', { n: n(m.recibidos) });
  const partes: string[] = [];
  if (m.porRevisar > 0) partes.push(t(m.porRevisar === 1 ? 'cpdoc_frase.por_revisar_1' : 'cpdoc_frase.por_revisar_n', { n: n(m.porRevisar) }));
  if (m.fallidos > 0) partes.push(t(m.fallidos === 1 ? 'cpdoc_frase.fallidos_1' : 'cpdoc_frase.fallidos_n', { n: n(m.fallidos) }));
  if (partes.length === 0) return t('cpdoc_frase.en_orden', { r });
  const lista = partes.length === 2 ? t('cpdoc_frase.y', { a: partes[0], b: partes[1] }) : partes[0];
  return t('cpdoc_frase.hay', { lista, r });
}
