import { numero, type IdiomaFormato } from '@/lib/formato';
import { TR_ES, type TAgentes } from '../i18n-agentes';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE PEAJES (rediseño estilo Skipper). Puras: reciben conteos que la página YA leyó y arman la línea bajo el título.
//
// Reglas (CLAUDE.md, «nunca inventar una cifra»):
//   · `null` = no se pudo leer. Nunca se escribe 0 en su lugar: la frase dice qué no se pudo leer.
//   · Con 0 medido se dice que nada espera, porque sí se midió.
//   · Sin archivos todavía no hay «en orden» que afirmar: se dice que falta el primero.
// ═══════════════════════════════════════════════════════════════════════════

/** La forma mínima de un reclamo para contarlo (sale de `listarReclamos`). */
export interface ReclamoContable {
  desgloseAnulado?: boolean;
  evaluacion: { alerta?: 'ok' | 'por_vencer' | 'vencido' | 'cerrado' };
}

/** Reclamos que siguen abiertos: ni acreditados ni rechazados, y sin el desglose anulado (esos no cuentan en el seguimiento). */
export function reclamosAbiertos(reclamos: readonly ReclamoContable[] | null | undefined): number | null {
  if (!reclamos) return null;
  return reclamos.filter((r) => !r.desgloseAnulado && r.evaluacion?.alerta !== 'cerrado').length;
}

export interface EntradaFrasePeajes {
  /** Líneas de peaje que esperan a una persona (estado de cuenta por conciliar, o cruces del proveedor que no cuadran o no tienen contraparte). */
  porRevisar: number | null;
  /** Archivos de peaje importados (desgloses del proveedor). `null` = no se pudo leer. */
  archivos: number | null;
  /** Cobros que no concilian con los gastos de viaje. Con alguno, la frase dice las dos cuentas para que no parezcan la misma. */
  sinConciliar?: number | null;
  /** Reclamos abiertos. `null` o 0: la segunda oración se omite. */
  reclamos?: number | null;
}

/** La frase de Conciliación de peajes. */
export function fraseDelDiaPeajes({ porRevisar, archivos, sinConciliar = null, reclamos = null }: EntradaFrasePeajes, idioma: IdiomaFormato = 'es', t: TAgentes = TR_ES.t): string {
  const n = (x: number) => numero(x, idioma);
  let base: string;
  if (porRevisar === null) base = t('peajes.dia.sin_lectura');
  else if ((sinConciliar ?? 0) > 0) base = t('peajes.dia.revisar_y_conciliar', { n: n(porRevisar), m: n(sinConciliar ?? 0) });
  else if (porRevisar > 0) base = porRevisar === 1 ? t('peajes.dia.revisar_1') : t('peajes.dia.revisar_n', { n: n(porRevisar) });
  else if (archivos === 0) base = t('peajes.dia.sin_archivos');
  else base = t('peajes.dia.en_orden');
  if (reclamos === null || reclamos <= 0) return base;
  return `${base} ${reclamos === 1 ? t('peajes.dia.reclamos_1') : t('peajes.dia.reclamos_n', { n: n(reclamos) })}`;
}
