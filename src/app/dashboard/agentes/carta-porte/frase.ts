import { numero, type IdiomaFormato } from '@/lib/formato';
import { TR_ES, type TAgentes } from '../i18n-agentes';

// ═══════════════════════════════════════════════════════════════════════════
// LA FRASE DEL DÍA DEL PANEL DE CARTA PORTE (rediseño estilo Skipper). Pura: recibe conteos ya leídos por
// `getEstadoCartaPorte` y arma la línea de apoyo del encabezado.
//
// Reglas (CLAUDE.md, «nunca inventar una cifra»):
//   · `null` = no se pudo leer. Nunca se escribe 0 en su lugar: la frase dice que no se pudo leer.
//   · Sin viajes importados del TMS no se afirma «0 viajes en curso»: se dice que no hay datos del TMS.
//   · Una cláusula en 0 se omite; si todas están en 0 se dice que ninguno espera declaración (sí se midió).
// ═══════════════════════════════════════════════════════════════════════════

export interface EntradaFrasePanel {
  /** Viajes en curso (`datos.total`). `null` = no se pudo leer. */
  enCurso: number | null;
  /** Viajes que esperan la declaración del jefe (`falta_declarar`). */
  esperan: number | null;
  /** Viajes que necesitan el complemento (`si`). */
  necesitan: number | null;
  /** Borradores armados sin fallas del validador. */
  armables: number | null;
  /** El TMS no ha mandado ningún viaje (`sinDatosTms.motivo === 'sin_viajes'`). */
  sinFuente?: boolean;
  /** Los veredictos salen de una muestra (`datos.viajes.length < datos.total`): no se afirma «ninguno» por todos. */
  parcial?: boolean;
}

/** «a», «a y b», «a, b y c» en el idioma del traductor. */
export function listaFrase(partes: readonly string[], t: TAgentes): string {
  if (partes.length === 1) return partes[0];
  if (partes.length === 2) return t('cp_frase.lista_2', { a: partes[0], b: partes[1] });
  return t('cp_frase.lista_3', { a: partes[0], b: partes[1], c: partes[2] });
}

export function frasePanelCartaPorte(
  { enCurso, esperan, necesitan, armables, sinFuente = false, parcial = false }: EntradaFrasePanel,
  idioma: IdiomaFormato = 'es',
  t: TAgentes = TR_ES.t,
): string {
  if (sinFuente) return t('cp_frase.sin_tms');
  if (enCurso === null) return t('cp_frase.sin_lectura');
  if (enCurso === 0) return t('cp_frase.sin_viajes');
  const n = (k: number) => numero(k, idioma);
  const viajes = t(enCurso === 1 ? 'cp_frase.viajes_1' : 'cp_frase.viajes_n', { n: n(enCurso) });
  const partes: string[] = [];
  if (esperan !== null && esperan > 0) partes.push(t(esperan === 1 ? 'cp_frase.esperan_1' : 'cp_frase.esperan_n', { n: n(esperan) }));
  if (necesitan !== null && necesitan > 0) partes.push(t(necesitan === 1 ? 'cp_frase.necesitan_1' : 'cp_frase.necesitan_n', { n: n(necesitan) }));
  if (armables !== null && armables > 0) partes.push(t(armables === 1 ? 'cp_frase.borradores_1' : 'cp_frase.borradores_n', { n: n(armables) }));
  if (partes.length === 0) return parcial ? t('cp_frase.solo_viajes', { v: viajes }) : t('cp_frase.hoy_en_orden', { v: viajes });
  return t('cp_frase.hoy', { v: viajes, lista: listaFrase(partes, t) });
}
