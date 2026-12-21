import { numero, type IdiomaFormato } from '@/lib/formato';
import { trEs, type Tr } from '@/lib/i18n/dinero_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE «TIMBRADO» (rediseño estilo Skipper). Pura: recibe los conteos de la cola que la página ya leyó con
// `listarTimbrado` y arma la línea de apoyo del encabezado.
//
//   · `null` = la cola no se pudo leer: se dice, nunca «no hay nada».
//   · Una cláusula en 0 se omite; si nada falta ni está bloqueado, «todos están timbrados» (se midió).
// ═══════════════════════════════════════════════════════════════════════════

export interface EntradaFraseTimbrado {
  /** Viajes en la cola. */
  total: number;
  /** Sin timbre todavía. */
  sinTimbre: number;
  /** Con un intento de timbrado a medias (bloqueados a propósito). */
  bloqueados: number;
}

export function fraseTimbrado(c: EntradaFraseTimbrado | null, idioma: IdiomaFormato = 'es', t: Tr = trEs): string {
  if (c === null) return t('timb_frase.sin_lectura');
  if (c.total === 0) return t('timb_frase.vacia');
  const n = (k: number) => numero(k, idioma);
  const v = t(c.total === 1 ? 'timb_frase.viajes_1' : 'timb_frase.viajes_n', { n: n(c.total) });
  const partes: string[] = [];
  if (c.sinTimbre > 0) partes.push(t(c.sinTimbre === 1 ? 'timb_frase.sin_timbre_1' : 'timb_frase.sin_timbre_n', { n: n(c.sinTimbre) }));
  if (c.bloqueados > 0) partes.push(t(c.bloqueados === 1 ? 'timb_frase.bloqueados_1' : 'timb_frase.bloqueados_n', { n: n(c.bloqueados) }));
  if (partes.length === 0) return t('timb_frase.hoy_al_dia', { v });
  const lista = partes.length === 2 ? t('timb_frase.y', { a: partes[0], b: partes[1] }) : partes[0];
  return t('timb_frase.hoy', { v, lista });
}
