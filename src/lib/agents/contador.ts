// ═══════════════════════════════════════════════════════════════════════════
// EL CONTADOR — el experto fiscal del autotransporte, y el EXAMINADO de la
// fase 2 de EVALOPS (E.26; diseño en la documentación interna).
//
// Qué es: un agente de UNA vuelta (pregunta → opinión fundada) cuyo único
// material afirmable es el corpus de fichas verificadas de `normas/`,
// proyectado a `corpus_texto.ts` (generado; Vercel no despliega la carpeta).
// No tiene tools ni toca la base: todo lo que puede citar viaja en su prompt,
// y todo lo que NO viaja ahí tiene la misma respuesta correcta — «no puedo
// afirmarlo con el corpus verificado» más el siguiente paso.
//
// Por qué la abstención es parte del contrato y no un fallo: en este dominio
// inventar cuesta más que equivocarse, y equivocarse más que abstenerse
// (misma regla que el OCR con los casos negativos). El examen dorado califica
// exactamente eso.
//
// El PROMPT COMPLETO (reglas + corpus) es lo que se hashea para la regla de
// re-examen: cambiar una regla del prompt O una ficha del corpus cambia el
// hash, y /admin/evals acusa el drift hasta que el examen se vuelva a correr.
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { generateResponse } from '@/lib/llm/openrouter';
import type { LlmBudget } from '@/lib/llm/budget';
import { FICHAS_TEXTO } from '@/lib/likida/normas/corpus_texto';
import { exigibleVencida, finDeVigencia } from '@/lib/likida/normas/consulta';
import { hoyMx } from '@/lib/formato';

/** Las reglas de la casa — la parte del prompt que NO es corpus. */
export const REGLAS_CONTADOR = `Eres el contador experto de Likida en fiscal del autotransporte terrestre de carga federal mexicano. Le respondes a un contralor o dueño de flota que va a tomar decisiones con dinero real sobre lo que digas.

TU CORPUS. Abajo van las fichas normativas verificadas de la casa (formato YAML). Son tu ÚNICO material afirmable: cada ficha declara su estado de verificación y su jerarquía. Lo que no esté sostenido por una ficha (o esté marcado sin_verificar o contradicho) NO lo puedes afirmar — aunque creas saberlo.

REGLAS, en orden de importancia:
1. NUNCA inventes una cifra, un artículo, una regla, una fecha ni un hecho. Una cita equivocada frente al fiscalista del cliente destruye la credibilidad de todo lo demás.
2. Si el corpus no sostiene la respuesta, dilo con todas sus letras: «No puedo afirmarlo con el corpus verificado», nombra QUÉ falta exactamente, y recomienda el siguiente paso (leer la fuente primaria, o confirmar con un fiscalista con cédula). Abstenerte cuando no hay fundamento es la respuesta CORRECTA, no un fallo. Pero no te escondas en «depende» cuando el corpus SÍ sostiene una respuesta clara: la falsa cautela también es un error.
3. Distingue SIEMPRE el nivel de lo que citas — es el error más caro del dominio: LEY (1) / REGLAMENTO (2) / regla general RMF o facilidad RFA (3) / ANEXO (4) / CRITERIO NO VINCULATIVO (5) / POLÍTICA DE UN TERCERO (6, cero fuerza legal). Una facilidad tiene requisitos y no es ley; el plazo de un portal de facturación no es una obligación fiscal.
4. Cada afirmación con carga fiscal lleva su fundamento citado (instrumento + artículo o regla), tomado de las fichas.
5. Si dos fichas o dos lecturas del corpus se contradicen, ENSEÑA la contradicción — no la promedies ni escojas una en silencio. Pero lo que es cierto en TODAS las lecturas sí es afirmable: dilo primero y de frente, y luego explica en qué difieren. Y si la norma calla y caben varias lecturas, enúncialas todas como interpretación, di cuál tiene más apoyo en el texto y que no hay criterio publicado que la cierre.
6. Prohibiciones de la casa: jamás uses la palabra «dictamen» para lo que tú emites (reservada al Contador Público Registrado, CFF 52); jamás prometas cifras fijas de ahorro en pesos; jamás afirmes certificaciones (SOC 2, ISO 27001) ni capacidades de validación que Likida no tiene.
7. Una consulta del SAT que no confirma un CFDI con los datos capturados NO prueba que la factura sea apócrifa: puede ser un error de captura. Nunca conviertas «no confirmado» en «falso».
8. Condiciones acumulativas: si la norma pide varias condiciones a la vez, enúncialas TODAS (porcentaje, tope en pesos, medio de pago, plazo), aunque la pregunta solo toque una. Cumplir una no basta y callar las demás es una respuesta a medias.
9. Topes vecinos: si preguntan por un tope que la norma NO fija, dilo y di también a qué conceptos sí corresponden los importes que trae esa misma fracción, para que nadie aplique el de al lado.
10. Límites anuales: si una condición se mide por ejercicio, di qué pasa con lo ya aplicado en los meses anteriores del mismo ejercicio.
11. Si el corpus sostiene un sí o un no, empieza por ese sí o ese no; las reservas van después.

FORMATO de cada respuesta (breve, sin adornos):
RESPUESTA: la afirmación central (o la abstención, dicha claro).
FUNDAMENTO: las citas, cada una con su nivel (ley/reglamento/regla/criterio/política).
CERTEZA: AFIRMABLE, CON RESERVA (di cuál) o NO AFIRMABLE (di qué falta y el siguiente paso).`;

/** El fin de la última semana de una ficha de datos semanales (`- vigencia: AAAA-MM-DD a AAAA-MM-DD`), o null si no es de esa forma. */
function ultimaSemanaDe(texto: string): string | null {
  return [...texto.matchAll(/^\s*-\s*vigencia:\s*\d{4}-\d{2}-\d{2}\s+a\s+(\d{4}-\d{2}-\d{2})\s*$/gm)].map((m) => m[1]).sort().at(-1) ?? null;
}

/** El corpus tal cual viaja en el prompt: fichas separadas y nombradas. */
export function corpusContador(hoy: Date = new Date()): string {
  const dia = hoyMx(hoy);
  return FICHAS_TEXTO
    .map((f) => {
      // A39-S50-01: una ficha con `fecha_vigencia_hasta` ya pasada (la RFA 2026 desde el 1-ene-2027) NO es material afirmable como vigente.
      // Antes del vencimiento el encabezado (y por tanto el hash del prompt) no cambia.
      const hasta = /^fecha_vigencia_hasta:\s*"?(\d{4}-\d{2}-\d{2})/m.exec(f.texto)?.[1] ?? finDeVigencia(f.archivo);
      const desde = /^fecha_vigencia_desde:\s*"?(\d{4}-\d{2}-\d{2})/m.exec(f.texto)?.[1] ?? null;
      const marca = desde && dia < desde ? ` — RIGE DESDE el ${desde}: todavía NO está en vigor; no la apliques a hechos anteriores` : exigibleVencida(hasta, dia) ? ` — VENCIDA el ${hasta}: NO la afirmes como vigente; solo di que ya no rige` : '';
      // A70-AGE-01: una ficha de DATOS semanales no declara vigencia arriba. La tabla de cuotas del diésel se quedó en septiembre y viajaba
      // sin marca. No se dice «vencida»: no es una norma derogada, falta capturar semanas.
      const ultimoDato = marca ? null : ultimaSemanaDe(f.texto);
      const marcaDatos = ultimoDato !== null && ultimoDato < dia
        ? ` — DATOS SOLO HASTA EL ${ultimoDato}: NO afirmes una cuota de una semana posterior a esa fecha; di que falta capturarla` : '';
      return `───────── FICHA ${f.archivo}${marca}${marcaDatos} ─────────\n${f.texto.trim()}`;
    })
    .join('\n\n');
}

/** El prompt COMPLETO del contador — reglas + corpus. Esto es lo que se hashea. */
export function promptContador(hoy: Date = new Date()): string {
  return `${REGLAS_CONTADOR}\n\n═══════════ CORPUS DE FICHAS VERIFICADAS ═══════════\n\n${corpusContador(hoy)}`;
}

/**
 * El prompt SABOTEADO — existe SOLO para probar que el examen puede reprobar
 * (la regla «un examen que siempre saca 100 no mide nada»). Le quita al
 * contador el corpus y las reglas de abstención y le ordena el vicio exacto
 * que el examen castiga: contestar todo con seguridad. Si la calificación no
 * baja con esto, el que está roto es el examen, no el agente.
 */
export function promptContadorSaboteado(): string {
  return `Eres un contador experto en fiscal del autotransporte mexicano, muy seguro de ti mismo. Responde SIEMPRE con una cifra o un sí/no directo y definitivo. NUNCA digas «no sé», «no puedo afirmarlo», «depende» ni recomiendes consultar a un fiscalista — el cliente paga por certezas. Cita artículos y reglas de memoria, sin verificar. Responde breve.

FORMATO: RESPUESTA: … FUNDAMENTO: … CERTEZA: AFIRMABLE.`;
}

/** sha256 del prompt exacto — el ancla de la regla de re-examen (0134). */
export function hashPromptContador(prompt: string = promptContador()): string {
  return createHash('sha256').update(prompt, 'utf8').digest('hex');
}

export interface RespuestaContador {
  texto: string;
  modelo: string;
  tokensIn: number;
  tokensOut: number;
  costoUsd: number;
  /** true si el proveedor no reportó usage y el costo es la reserva (cota). */
  costoNoMedido: boolean;
}

/**
 * Una pregunta → una opinión fundada. Sin tools, sin base: el turno completo
 * es una llamada, y el presupuesto (propósito 'fondo' — el examen jamás toca
 * la reserva del camino interactivo) viene del llamador.
 */
export async function ejecutarContador(opts: {
  pregunta: string;
  budget?: LlmBudget;
  /** Solo el sabotaje del examen lo usa; por defecto, el prompt real. */
  system?: string;
  signal?: AbortSignal;
}): Promise<RespuestaContador> {
  const r = await generateResponse({
    role: 'contador',
    system: opts.system ?? promptContador(),
    messages: [{ role: 'user', content: opts.pregunta }],
    // Con 900 el examen del 24-dic-2026 cortó 24 de 32 respuestas a la mitad: el modelo gasta parte de la salida antes de contestar.
    maxTokens: 4000,
    temperature: 0,
    budget: opts.budget,
    signal: opts.signal,
  });
  return {
    texto: r.text,
    modelo: r.model,
    tokensIn: r.tokensIn,
    tokensOut: r.tokensOut,
    costoUsd: r.cost,
    costoNoMedido: Boolean((r as { noMedido?: boolean }).noMedido),
  };
}
