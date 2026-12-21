import { numero } from '@/lib/formato';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DE OPERACIÓN (rediseño estilo Skipper, Fase 4c): la línea bajo el título de Viajes y Equipo. Puras: reciben conteos que
// la página YA leyó; no consultan nada.
//
// Reglas (CLAUDE.md, «nunca inventar una cifra»):
//   · `null` = no se pudo leer. Nunca se escribe 0 en su lugar: la frase dice que no se pudo leer.
//   · Con 0 medido se dice que no hay nada, porque sí se midió.
// ═══════════════════════════════════════════════════════════════════════════

/** Despacho: lo que hay que repartir hoy. */
export function fraseDespacho({ activos, porAsignar, sinUnidad }: { activos: number | null; porAsignar: number; sinUnidad: number | null }, tr: TrOperacion = TR_OPERACION_ES): string {
  const { t, idioma } = tr;
  if (activos === null || sinUnidad === null) return t('dsp.dia.sin_lectura');
  if (activos === 0 && porAsignar === 0) return t('dsp.dia.cero');
  return t('dsp.dia', { a: numero(activos, idioma), p: numero(porAsignar, idioma), s: numero(sinUnidad, idioma) });
}

/** Registro: cuántos viajes hay y cuántos siguen en curso (abiertos y en cuadre). */
export function fraseRegistro({ total, enCurso }: { total: number | null; enCurso: number | null }, tr: TrOperacion = TR_OPERACION_ES): string {
  const { t, idioma } = tr;
  if (total === null || enCurso === null) return t('viajes.dia.sin_lectura');
  if (total === 0) return t('viajes.dia.cero');
  return t(total === 1 ? 'viajes.dia.uno' : 'viajes.dia.otros', { n: numero(total, idioma), e: numero(enCurso, idioma) });
}

/** Sin viaje: los comprobantes que esperan a que alguien los acomode. */
export function fraseHuerfanos({ total, sinMonto }: { total: number | null; sinMonto: number }, tr: TrOperacion = TR_OPERACION_ES): string {
  const { t, idioma } = tr;
  if (total === null) return t('hf.dia.sin_lectura');
  if (total === 0) return t('hf.dia.cero');
  const base = t(total === 1 ? 'hf.dia.uno' : 'hf.dia.otros', { n: numero(total, idioma) });
  return sinMonto > 0 ? `${base} ${t('hf.dia.sinmonto', { n: numero(sinMonto, idioma) })}` : base;
}
