// ═══════════════════════════════════════════════════════════════════════════
// Cómo se le cuenta al contralor dónde va el ejercicio.
//
// El motor no puede hacerlo: es puro y evalúa un viaje. Esto traduce el estado
// del contador a una frase que se pueda leer sin ser fiscalista, y sobre todo
// ACCIONABLE — el contralor no necesita saber que va al 12.4%, necesita saber
// que le quedan $3,000 de margen y qué hacer con ellos.
// ═══════════════════════════════════════════════════════════════════════════

import type { ResultadoTope15 } from './combustible';
import { TOPE_EFECTIVO } from './combustible';
import { mxn } from '@/lib/formato';
import { citaRfa29, rfa29Rige } from '../normas/consulta';

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/**
 * Frase para el contralor, o `null` si no hay nada que decir.
 *
 * En `holgado` devuelve null a propósito: un aviso que sale siempre deja de
 * leerse, y con él dejan de leerse los que importan.
 *
 * AUDITORÍA 14, ALTO: la elegibilidad de la RFA 2.9 (declarada por la flota al
 * registrarse) tiene que llegar AQUÍ. Una flota que no califica o que no
 * declaró NO puede recibir "te quedan $X antes de perder la deducción": esa
 * facilidad no existe para ella. `elegible`: true/false/undefined — undefined
 * = sin declarar, y el aviso dice que falta la declaración.
 */
export function avisoTope15(r: ResultadoTope15, ejercicio: number, elegible?: boolean): string | null {
  // En un ejercicio que la RFA 2026 ya no rige, el aviso lo dice en vez de afirmarla vigente.
  const cita = citaRfa29(String(ejercicio));
  if (elegible === false) {
    return `Diésel en efectivo ${ejercicio}: la flota declaró que NO califica, por dedicación exclusiva o régimen, a la facilidad del 15% (${cita}), así que el efectivo en combustible no es deducible — el motor ya lo marca en cada liquidación.`;
  }
  if (elegible === undefined) {
    return `Diésel en efectivo ${ejercicio}: hay pagos de combustible en efectivo, pero la facilidad del 15% (${cita}) exige que la flota declare su dedicación y régimen al registrarla. Sin esa declaración el efectivo sale a revisión en cada liquidación.`;
  }
  // A85-FIS-08: sin regla vigente para el ejercicio no hay tope del que quede margen; el motor deja ese efectivo por confirmar.
  if (!rfa29Rige(String(ejercicio))) {
    if (r.estado === 'holgado' && r.razon === 0) return null;
    return `Diésel en efectivo ${ejercicio}: hay pagos en efectivo y no se evaluó el 15% (${cita}). Cada liquidación deja ese gasto por confirmar. Mientras tanto conviene pagar con tarjeta o transferencia.`;
  }
  switch (r.estado) {
    case 'holgado':
      return null;

    case 'cerca':
      // Lo accionable va primero. El porcentaje es contexto, no la noticia.
      return `Diésel en efectivo ${ejercicio}: te quedan ${mxn(r.margen)} antes de perder la deducción. Vas en ${pct(r.razon)} del ${pct(TOPE_EFECTIVO)} que permite la facilidad (${cita}). A partir de ahí conviene pagar con tarjeta o transferencia.`;

    case 'excedido':
      // Se dice el excedente AGREGADO, no se señala un comprobante: cuál pago
      // "es" el excedente no lo resuelve ninguna fuente, y adivinarlo sería
      // marcarle a alguien un ticket concreto como culpable sin fundamento.
      return `Diésel en efectivo ${ejercicio}: te pasaste del ${pct(TOPE_EFECTIVO)} que permite la facilidad (${cita}). ${mxn(r.excedente)} del efectivo del ejercicio ya no son deducibles. Cuál comprobante concreto queda fuera lo decide tu contador — el excedente es del ejercicio, no de un ticket.`;

    case 'sin_criterio':
      return `Diésel en efectivo ${ejercicio}: hay pagos en efectivo pero no se pudo calcular el total de combustible del ejercicio, así que no se evaluó el 15% (${cita}). Conviene revisarlo a mano.`;
  }
}
