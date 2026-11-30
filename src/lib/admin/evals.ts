import { TZ_MX } from '@/lib/formato';
import { createHash } from 'node:crypto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { getSystemPrompt } from '@/lib/agents/prompts';
import { hashPromptContador } from '@/lib/agents/contador';
import { hashPromptOcr } from '@/lib/evals/ocr-huella';

// ═══════════════════════════════════════════════════════════════════════════
// EVALOPS (0134) — el estado del examen y la REGLA DE RE-EXAMEN visible.
//
// 22-evaluacion.md: "cada vez que cambie el prompt, el modelo o el corpus,
// hay que volver a correr el examen completo antes de desplegar". El gate no
// es un deseo: el hash del prompt VIVO se compara contra el de la última
// corrida, y el panel acusa el drift con todas sus letras.
// ═══════════════════════════════════════════════════════════════════════════

/** Los agentes con examen dorado. El contador entró con E.26 (fase 2); el OCR con F17. */
export type AgenteExaminado = 'analista' | 'contador' | 'ocr';

/** El hash del prompt EXACTO que corre hoy — con un ctx fijo, para que el
 *  hash mida el TEXTO del prompt y no los datos del tenant.
 *
 *  Para el CONTADOR el prompt incluye su corpus normativo completo
 *  (corpus_texto.ts, generado desde normas/): cambiar una FICHA también
 *  cambia el hash — la regla de re-examen cubre prompt, modelo Y corpus,
 *  como pide 22-evaluacion.md. */
export function promptHashActual(agente: AgenteExaminado): string {
  if (agente === 'contador') return hashPromptContador();
  // F17: el OCR (rol de dinero) tiene examen propio; ver src/lib/evals/ocr-*.ts.
  if (agente === 'ocr') return hashPromptOcr();
  const base = { tenantId: '00000000-0000-0000-0000-000000000000', nombreFlota: 'HASH', agentName: 'HASH', timezone: TZ_MX };
  const texto = getSystemPrompt('analista_flota', base);
  // C39 / H20-03: la variante con perfil `cinco_agentes` (otro conocimiento y otra regla de derivación) también es prompt vivo.
  const textoPerfil = getSystemPrompt('analista_flota', { ...base, perfil: 'cinco_agentes' });
  return createHash('sha256').update(texto, 'utf8').update('\n\u0000perfil:cinco_agentes\n', 'utf8').update(textoPerfil, 'utf8').digest('hex');
}

/** El veredicto AGREGADO — binario con escalamiento, jamás un promedio:
 *  un solo 'fallo' tumba la corrida; sin fallos, un 'revisar' la detiene
 *  en revisión humana; 'paso' solo cuando TODO pasó. */
export function veredictoAgregado(porCaso: Array<'paso' | 'fallo' | 'revisar'>): 'paso' | 'fallo' | 'revisar' {
  if (porCaso.length === 0) return 'revisar';
  if (porCaso.includes('fallo')) return 'fallo';
  if (porCaso.includes('revisar')) return 'revisar';
  return 'paso';
}

export interface EstadoEvals {
  agente: string;
  hashVivo: string;
  ultima: {
    id: string; promptHash: string; veredicto: string | null;
    iniciadaEn: string; terminadaEn: string | null; casos: number | null; costoUsd: number | null;
    /** La calificación desglosada que el runner dejó escrita (contador, E.26). */
    notas: string | null;
  } | null;
  /** true = el prompt cambió desde el último examen — NO desplegar cambios
   *  del agente sin re-examinar (la regla de 22-evaluacion.md). */
  driftDePrompt: boolean;
  casosActivos: number;
  /**
   * C39 / H20-02 (auditoría 30-nov): la COMPUERTA, no solo el letrero. Vigente = sin drift Y la última corrida pasó. Antes un `fallo` o
   * un `revisar` con el hash vivo se leía como «sin drift» y el panel no acusaba nada.
   */
  examenVigente: boolean;
  /** Por qué no está vigente (texto llano para el panel o para una compuerta de deploy); `null` si lo está. */
  motivoCompuerta: string | null;
}

/** PURA. La compuerta del re-examen: qué falta para poder desplegar un cambio del agente. */
export function compuertaExamen(e: Pick<EstadoEvals, 'ultima' | 'driftDePrompt'>): { vigente: boolean; motivo: string | null } {
  if (!e.ultima) return { vigente: false, motivo: 'El agente nunca se ha examinado.' };
  if (e.driftDePrompt) return { vigente: false, motivo: 'El prompt, el modelo o el corpus cambió desde el último examen completo: re-examinar antes de desplegar.' };
  if (e.ultima.veredicto === null) return { vigente: false, motivo: 'El último examen quedó sin veredicto.' };
  if (e.ultima.veredicto !== 'paso') return { vigente: false, motivo: `El último examen no pasó (veredicto «${e.ultima.veredicto}»).` };
  return { vigente: true, motivo: null };
}

export async function getEstadoEvals(agente: AgenteExaminado = 'analista'): Promise<EstadoEvals> {
  const admin = supabaseAdmin();
  const [rCorrida, rCasos] = await Promise.all([
    admin.from('eval_corrida').select('id, prompt_hash, veredicto, iniciada_en, terminada_en, casos, costo_usd, notas')
      .eq('agente', agente).order('iniciada_en', { ascending: false }).limit(1).maybeSingle(),
    admin.from('eval_caso').select('id', { count: 'exact', head: true }).eq('agente', agente).eq('activo', true),
  ]);
  if (rCorrida.error) throw new Error(`getEstadoEvals/corrida: ${rCorrida.error.message}`);
  if (rCasos.error) throw new Error(`getEstadoEvals/casos: ${rCasos.error.message}`);
  const hashVivo = promptHashActual(agente);
  const ultima = rCorrida.data ? {
    id: rCorrida.data.id, promptHash: rCorrida.data.prompt_hash, veredicto: rCorrida.data.veredicto,
    iniciadaEn: rCorrida.data.iniciada_en, terminadaEn: rCorrida.data.terminada_en,
    casos: rCorrida.data.casos, costoUsd: rCorrida.data.costo_usd,
    notas: rCorrida.data.notas ?? null,
  } : null;
  // Sin corrida NUNCA corrida = drift también: el examen no se ha hecho.
  // A37-S03-05: una corrida que examinó MENOS casos que los activos (p. ej.
  // `--limite 1`, o caída a la mitad) no certifica el banco: sigue siendo drift.
  const driftDePrompt = !ultima || ultima.promptHash !== hashVivo
    || ultima.casos == null || ultima.casos < (rCasos.count ?? 0);
  const compuerta = compuertaExamen({ ultima, driftDePrompt });
  return {
    agente, hashVivo, ultima, driftDePrompt,
    casosActivos: rCasos.count ?? 0,
    examenVigente: compuerta.vigente,
    motivoCompuerta: compuerta.motivo,
  };
}
