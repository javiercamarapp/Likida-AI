import { numero, type IdiomaFormato } from '@/lib/formato';
import { trEs, type Tr } from '@/lib/i18n/dinero_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE «VIAJES» DE CARTA PORTE (rediseño estilo Skipper). Pura: recibe los conteos que la vista ya sacó de
// `getEstadoCartaPorte` (total en curso y veredictos de los evaluados) y arma la línea de apoyo del encabezado.
//
//   · `null` = no se pudo leer: se dice, nunca un 0.
//   · Si se evaluó solo una parte de los viajes en curso, la frase lo acota («de los N evaluados»): no afirma por todos.
//   · Una cláusula en 0 se omite; si las dos están en 0 se dice «ninguno…», porque sí se midió.
// ═══════════════════════════════════════════════════════════════════════════

export interface EntradaFraseViajes {
  /** Viajes en curso (`datos.total`). `null` = no se pudo leer. */
  total: number | null;
  /** Viajes evaluados (`datos.viajes.length`); puede ser menor que el total. */
  evaluados: number;
  /** Evaluados que necesitan el complemento (`si`). */
  necesitan: number;
  /** Evaluados que esperan la declaración del jefe (`falta_declarar`). */
  faltan: number;
}

export function fraseViajesCartaPorte({ total, evaluados, necesitan, faltan }: EntradaFraseViajes, idioma: IdiomaFormato = 'es', t: Tr = trEs): string {
  if (total === null) return t('cp_frase.sin_lectura');
  if (total === 0) return t('cp_frase.sin_viajes');
  const n = (k: number) => numero(k, idioma);
  const v = t(total === 1 ? 'cp_frase.viajes_1' : 'cp_frase.viajes_n', { n: n(total) });
  const partes: string[] = [];
  if (faltan > 0) partes.push(t(faltan === 1 ? 'cp_frase.esperan_1' : 'cp_frase.esperan_n', { n: n(faltan) }));
  if (necesitan > 0) partes.push(t(necesitan === 1 ? 'cp_frase.necesitan_1' : 'cp_frase.necesitan_n', { n: n(necesitan) }));
  const lista = partes.length === 2 ? t('cp_frase.lista_2', { a: partes[0], b: partes[1] }) : partes[0];
  const parcial = evaluados < total;
  if (!lista) return parcial ? t('cp_frase.hoy_parcial_en_orden', { v, e: n(evaluados) }) : t('cp_frase.hoy_en_orden', { v });
  return parcial ? t('cp_frase.hoy_parcial', { v, e: n(evaluados), lista }) : t('cp_frase.hoy', { v, lista });
}
