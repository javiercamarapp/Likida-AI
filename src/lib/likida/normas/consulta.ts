// ═══════════════════════════════════════════════════════════════════════════
// CONSULTA DEL CORPUS NORMATIVO — el experto fiscal del chat (Fase 9).
//
// El analista ya tiene el candado (`guardiaFundamento`: solo cita lo que una
// tool devolvió EN ESE TURNO), pero hasta hoy la única puerta era la norma de
// Carta Porte. Este módulo abre el corpus COMPLETO al chat, y lo hace por
// TEMAS CERRADOS — no por texto libre — por la misma doctrina de chat-tools:
// "ninguna tool acepta texto libre; los únicos parámetros son enums".
//
// El mapa TEMAS es un índice curado, no una segunda verdad: cada entrada
// apunta a una ficha que YA existe en `NORMAS` (indice.ts), y la prueba de
// sincronía obliga en las dos direcciones — un tema no puede citar una ficha
// inexistente, y una ficha nueva no puede quedar sin tema (si nadie puede
// preguntarle al corpus por ella, ¿para qué se verificó?).
//
// La honestidad viaja en el resultado, no en el prompt: cada norma sale con
// su `estado` de verificación y su `afirmable` (una ficha `sin_verificar` se
// ENSEÑA — existe y está declarada — pero el producto no la afirma: eso dice
// normas/README.md y aquí es un booleano, no una esperanza).
// ═══════════════════════════════════════════════════════════════════════════

import { NORMAS, esVinculante, type Norma } from './indice';
import { hoyMx } from '@/lib/formato';

/** Los temas por los que el chat puede preguntar. Cerrado a propósito. */
export const TEMAS_NORMATIVOS = [
  'diesel_y_combustible',
  'peajes_y_casetas',
  'carta_porte',
  'viaticos_y_efectivo',
  'cfdi_y_facturacion',
  'iva_acreditable',
  'nomina_imss_y_descuentos',
  'privacidad_de_datos',
  'contabilidad_y_multas',
  'regimen_de_autotransporte',
  'jornada_y_horas_de_trabajo',
] as const;

export type TemaNormativo = (typeof TEMAS_NORMATIVOS)[number];

/**
 * Qué fichas responden cada tema. Una ficha puede vivir en varios temas (la
 * LIF 20-A es diésel Y peajes Y IVA acreditable) — eso no es duplicación,
 * es que la norma toca varios dolores.
 */
export const TEMAS: Record<TemaNormativo, readonly string[]> = {
  diesel_y_combustible: [
    'lif-2026-art-20-A', 'lif-2027-art-20-A', 'criterio-1-LIF-PI', 'rfa-2026-2.9',
    'rmf-2026-2.7.1.48', 'rmf-2026-3.3.1.7', 'lisr-27-fr-III',
  ],
  peajes_y_casetas: [
    'lif-2026-art-20-A', 'lif-2027-art-20-A', 'rmf-2026-9.1.7', 'rmf-2026-9.1.8',
    'red-nacional-autopistas', 'tesis-autotransporte',
  ],
  carta_porte: ['rmf-2026-2.7.7', 'rliva-3-fr-II'],
  viaticos_y_efectivo: [
    'lisr-27-fr-III', 'lisr-28-fr-V', 'lisr-28-fr-XX', 'rlisr-57', 'rlisr-152',
    'rfa-2026-2.2', 'lft-110-111-263',
  ],
  cfdi_y_facturacion: [
    'cff-29-A', 'criterio-1-CFF-PI', 'cff-69-B', 'rmf-2026-2.7.1.21', 'rmf-2026-2.7.1.29',
    'rmf-2026-2.7.1.34-35', 'rmf-2026-2.7.1.48', 'politica-portales-plazos-facturacion',
  ],
  iva_acreditable: ['liva-art-5', 'lif-2026-art-20-A', 'lif-2027-art-20-A', 'rliva-3-fr-II'],
  nomina_imss_y_descuentos: [
    'lss-27', 'criterios-imss-sbc', 'lft-110-111-263', 'lft-257', 'rlisr-57',
    'rlisr-152', 'rfa-2026-2.1',
  ],
  privacidad_de_datos: [
    'lfpdppp-2025-art-7-9-11',
    'lfpdppp-2025-art-15-16', 'lfpdppp-2025-art-2-fr-XII-XX',
    'lfpdppp-2025-art-26-fr-II', 'lfpdppp-2025-art-59',
  ],
  contabilidad_y_multas: ['cff-30', 'cff-89-90'],
  regimen_de_autotransporte: [
    'rfa-2026-2.2', 'tesis-autotransporte', 'red-nacional-autopistas',
    'rmf-2026-9.1.7', 'nom-087-sct-2-2017', 'reglamento-transito-83',
    'lisr-72-73', 'rfa-2026-2.3', 'rfa-2026-2.5',
  ],
  // El tema del registro de jornada (mig. 0241). Las tres fichas conviven a
  // propósito y NO dicen lo mismo: la LFT manda registrar la jornada y pone los
  // topes que el motor sí puede citar; la NOM-087 mide CONDUCCIÓN, que es otra
  // magnitud y que Likida no registra —está aquí para que el chat pueda nombrar
  // lo que el producto se abstiene de evaluar—; y el art. 83 del Reglamento de
  // Tránsito es la bitácora de horas de servicio, un documento DISTINTO, con
  // otra autoridad y otro plazo de conservación. Quien pregunte por horas de un
  // operador tiene que ver las tres para no confundir una con otra.
  jornada_y_horas_de_trabajo: [
    'lft-132-XXXIV-jornada', 'reglamento-transito-83', 'nom-087-sct-2-2017',
  ],
};

/** La forma con la que una norma sale hacia el chat: lo citable y su verdad. */
export interface NormaConsultada {
  norma_id: string;
  /** Cómo se cita ("LISR 27-III") — la forma que `guardiaFundamento` protege. */
  cita: string;
  titulo: string | null;
  /** 1=ley … 6=política de un tercero. La escala de normas/README.md. */
  jerarquia: Norma['jerarquia'];
  /** false de 5 para abajo: orienta o informa, NO obliga. */
  vinculante: boolean;
  estado: Norma['estado'];
  /** true solo si la ficha está verificada: lo `sin_verificar` se enseña
   *  como pendiente pero el producto NO lo afirma. */
  afirmable: boolean;
  /** Desde cuándo es exigible, si alguna fuente lo respalda. null = nadie lo
   *  confirmó: se puede avisar, nunca declarar con fecha. */
  exigible_desde: string | null;
  /** Hasta cuándo rige (p. ej. la RFA 2026: 2026-12-31). null = sin tope conocido. */
  exigible_hasta: string | null;
  /** true si hoy (hora de México) ya pasó `exigible_hasta`: la ficha NO se afirma como vigente. */
  vencida: boolean;
}

/**
 * La cita que se le enseña al chat. `n.citas` viene de `citas_en_codigo` de la
 * ficha YAML, y ahí conviven citas de verdad ("LIVA art. 5") con
 * IDENTIFICADORES DE CÓDIGO que marcan dónde vive la norma en el repo
 * ("plazoVerificado"). AUDITORÍA FABLE CICLO 3 (c3-6): la ficha de portales
 * solo trae el identificador, y salía al chat como cita textual — el contralor
 * podía leer "plazoVerificado — pendiente de verificación" como si fuera una
 * norma. Un token camelCase de una sola palabra no es una cita: se cae al
 * instrumento, que sí es legible.
 */
function citaLegible(n: Norma): string {
  const legible = n.citas.find((c) => !/^[a-z][a-zA-Z0-9]*$/.test(c));
  return legible ?? n.instrumento ?? n.id;
}

/**
 * ¿La ficha ya dejó de regir? `dia` es el día de México (AAAA-MM-DD). A39-S50-01: lo leía solo `aConsultada`; la guardia
 * de fundamento, el corpus del contador y el contador de fichas afirmables seguían dando por vigente la RFA 2026 en 2027.
 */
export function exigibleVencida(exigibleHasta: string | null | undefined, dia: string): boolean {
  return !!exigibleHasta && dia > exigibleHasta;
}

/**
 * Hasta cuándo rige una ficha. `exigibleVencida` lee la fecha AUSENTE como «sigue vigente», que es cierto para una ley y
 * falso para un instrumento ANUAL (RMF, RFA, LIF: el año va en el id). A esos, sin fecha declarada, se les pone el fin de su
 * ejercicio: una ficha anual capturada sin caducidad deja de regir sola en vez de afirmarse para siempre.
 */
export function finDeVigencia(id: string): string | null {
  const declarada = NORMAS[id]?.exigibleHasta;
  if (declarada) return declarada;
  const anual = /^(?:rmf|rfa|lif)-(\d{4})-/.exec(id);
  return anual ? `${anual[1]}-12-31` : null;
}

/**
 * La cita de la RFA 2.9 **con la verdad de su vigencia**.
 *
 * A71-FIS-01: el motor imprimía «RFA 2026 regla 2.9» con el año CABLEADO en las
 * notas que lee el contralor y no consultaba nunca `exigibleVencida`, que existe
 * desde A39-S50-01 y que hasta ahora solo usaban el contador y el agente de
 * crecimiento. La ficha ya trae su fecha de muerte escrita
 * (`normas/rfa-2026-2.9.yaml` → `exigibleHasta: 2026-12-31`), así que el dato
 * para decir la verdad estaba en el índice, sin salir a buscarlo.
 *
 * La vigencia se mide contra el **EJERCICIO**, no contra el día del proceso:
 * liquidar en enero de 2027 un gasto del ejercicio 2026 cita la RFA 2026 con
 * razón, y marcarla de vencida ahí sería un falso aviso. Lo que no puede es
 * respaldar un ejercicio que arranca después de que la resolución dejó de regir.
 *
 * Esto es solo la CITA. Si la facilidad se puede aplicar o no lo decide `rfa29Rige` (A85-FIS-08).
 */
export function citaRfa29(anioEjercicio: string | null | undefined): string {
  const CITA = 'RFA 2026 regla 2.9';
  const hasta = finDeVigencia('rfa-2026-2.9');
  if (!anioEjercicio || rfa29Rige(anioEjercicio)) return CITA;
  return `${CITA} — VENCIDA el ${hasta}, ya no rige el ejercicio ${anioEjercicio}; confírmalo con tu contador contra la RFA vigente`;
}

/**
 * ¿La facilidad del 15% (RFA 2026 regla 2.9) respalda este EJERCICIO? A85-FIS-08: la nota ya decía «VENCIDA» y el dinero
 * seguía saliendo deducible. La RFA es anual y suele publicarse en febrero «para todo el ejercicio»: mientras no haya ficha
 * de la nueva, un gasto de ese año no se afirma deducible NI no deducible. Sin año no hay de dónde declararla vencida.
 */
export function rfa29Rige(anioEjercicio: string | null | undefined): boolean {
  return !anioEjercicio || !exigibleVencida(finDeVigencia('rfa-2026-2.9'), `${anioEjercicio}-01-01`);
}

/**
 * El aviso de que la **RMF 2026 regla 9.1.8** ya no rige un ejercicio, o `''`
 * si todavía lo rige.
 *
 * A83-FIS-01: `b5e0c9680` («cada papel cita la ley de su ejercicio») hizo
 * año-consciente la LIF y el tope de ingresos del estímulo de peaje, y dejó
 * intactos los DOS literales de «RMF 2026 regla 9.1.8» de los pies de ese
 * mismo renglón — uno de ellos dos líneas más abajo del tope que sí arregló.
 * La RMF es ANUAL: la de 2026 murió el 2026-12-31. El papel de un viaje de
 * enero de 2027 citaba la ley correcta y, al lado, en PRESENTE, la regla que
 * fija su base y sus requisitos y que ya no existe.
 *
 * Devuelve un SUFIJO y no la cita entera a propósito: la cita va incrustada a
 * media frase («Así lo fija la RMF 2026 regla 9.1.8 fr. IV…») y meter ahí una
 * oración de vigencia parte la lectura. El aviso cierra la frase.
 *
 * Igual que `citaRfa29`, se mide contra el **EJERCICIO** y no contra el día
 * del proceso: liquidar en enero de 2027 un gasto del ejercicio 2026 cita la
 * RMF 2026 con razón, y marcarla ahí sería un falso aviso.
 */
export function avisoRmf918(anioEjercicio: number | string | null | undefined): string {
  return avisoRmf('9.1.8', anioEjercicio);
}

/** El mismo aviso para cualquier regla de la RMF 2026 con ficha (la decisión de Carta Porte cita la 2.7.7). */
export function avisoRmf(regla: '9.1.8' | '2.7.7', anioEjercicio: number | string | null | undefined): string {
  const hasta = finDeVigencia(`rmf-2026-${regla}`);
  if (anioEjercicio === null || anioEjercicio === undefined) return '';
  if (!exigibleVencida(hasta, `${anioEjercicio}-01-01`)) return '';
  return ` ATENCIÓN: la RMF 2026 regla ${regla} está VENCIDA el ${hasta} y ya no rige el ejercicio ${anioEjercicio}; confírmalo con tu contador contra la RMF vigente.`;
}

function aConsultada(n: Norma, hoy: Date): NormaConsultada {
  // A37-S50-04: `exigibleHasta` no lo leía nadie; desde 2027 el chat seguiría
  // afirmando facilidades de la RFA 2026 como vigentes. Vencida => no afirmable.
  const hasta = finDeVigencia(n.id);
  const vencida = exigibleVencida(hasta, hoyMx(hoy));
  return {
    norma_id: n.id,
    cita: citaLegible(n),
    titulo: n.titulo ?? null,
    jerarquia: n.jerarquia,
    vinculante: esVinculante(n.jerarquia),
    estado: n.estado,
    // Publicada pero sin entrar en vigor (LIF 2027 antes del 1-ene) tampoco se afirma como vigente.
    afirmable: n.estado !== 'sin_verificar' && !vencida && !(n.exigibleDesde && hoyMx(hoy) < n.exigibleDesde),
    exigible_desde: n.exigibleDesde ?? null,
    exigible_hasta: hasta,
    vencida,
  };
}

/**
 * Las normas de un tema, la de más peso primero (ley antes que criterio) —
 * el orden en el que un fiscalista las leería. Lanza ante un tema desconocido
 * en vez de devolver vacío: un tema que no existe contestado con `[]` se
 * leería como "no hay norma", que es una afirmación.
 */
export function normasPorTema(tema: string, hoy: Date = new Date()): NormaConsultada[] {
  const ids = (TEMAS as Record<string, readonly string[]>)[tema];
  if (!ids) throw new Error(`consultar_normas: tema desconocido "${tema}"`);
  return ids
    .map((id) => {
      const n = NORMAS[id];
      if (!n) throw new Error(`consultar_normas: la ficha "${id}" del tema "${tema}" no existe en el índice`);
      return aConsultada(n, hoy);
    })
    .sort((a, b) => a.jerarquia - b.jerarquia);
}
