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

/** Operadores: cuántos están activos y cuántos no tienen teléfono (sin él, los agentes no pueden escribirles). */
export function fraseOperadores(c: { activos: number; sinTelefono: number } | null, tr: TrOperacion = TR_OPERACION_ES): string {
  const { t, idioma } = tr;
  if (c === null) return t('op.dia.sin_lectura');
  if (c.activos === 0) return t('op.dia.cero');
  return t('op.dia', { a: numero(c.activos, idioma), s: numero(c.sinTelefono, idioma) });
}

/** Unidades: papeles vencidos y por vencer. */
export function fraseUnidades(c: { activas: number; vencidos: number; porVencer: number } | null, dias: number, tr: TrOperacion = TR_OPERACION_ES): string {
  const { t, idioma } = tr;
  if (c === null) return t('un.dia.sin_lectura');
  if (c.activas === 0) return t('un.dia.cero');
  return t('un.dia', { n: numero(c.activas, idioma), v: numero(c.vencidos, idioma), p: numero(c.porVencer, idioma), d: numero(dias, idioma) });
}

/** Patios: cuántos hay y qué cuelga de ellos. `null` = la lista no se pudo leer. */
export function frasePatios(c: { patios: number; operadores: number; unidades: number } | null, tr: TrOperacion = TR_OPERACION_ES): string {
  const { t, idioma } = tr;
  if (c === null) return t('patios.dia.sin_lectura');
  if (c.patios === 0) return t('patios.dia.cero');
  return t('patios.dia', { n: numero(c.patios, idioma), o: numero(c.operadores, idioma), u: numero(c.unidades, idioma) });
}
