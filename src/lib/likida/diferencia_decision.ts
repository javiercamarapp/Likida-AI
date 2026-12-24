// ═══════════════════════════════════════════════════════════════════════════
// DECIDIR CADA DIFERENCIA DEL CUADRE (mig. 1046): la flota la absorbe, o se PROPONE para descuento.
//
// Es un registro aparte: no recalcula ni toca la liquidación, sus totales, su firma ni el PDF, y proponer un descuento no descuenta
// nada de la nómina. La huella de cada diferencia y la regla de cuáles admiten descuento viven en la base, en un solo sitio
// (`diferencias_de_liquidacion`, `descuento_de_diferencia`); aquí solo se leen. Quién puede: `puedeFirmarLiquidacion` (revision.ts).
//
// Todo falla cerrado: sin la 1046, o si la respuesta no tiene la forma esperada, estas funciones LANZAN; el detalle sigue y lo dice.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { exigir } from '@/lib/likida/pg';
import { round2 } from '@/lib/formato';

export type AccionDiferencia = 'aprobar' | 'descuento' | 'revertir';
export const ACCIONES_DIFERENCIA: readonly AccionDiferencia[] = ['aprobar', 'descuento', 'revertir'];

/** `posible`, o por qué esta diferencia no admite proponerse para descuento. */
export const DESCUENTOS = ['posible', 'sin_monto', 'a_favor_operador', 'ya_excluido', 'solo_fiscal', 'obligacion_patron'] as const;
export type DescuentoDiferencia = (typeof DESCUENTOS)[number];

export const MOTIVO_MAXIMO = 500;

export interface DecisionDiferencia {
  id: string; huella: string; accion: AccionDiferencia; motivo: string; tipo: string; monto: number; nota: string;
  previa: string | null; quien: string; en: string;
}

export type EstadoDiferencia = 'pendiente' | 'aprobada' | 'descuento';

export interface DiferenciaDecidible {
  indice: number; huella: string; monto: number; descuento: DescuentoDiferencia;
  estado: EstadoDiferencia;
  /** La decisión que está en pie, o null si está pendiente. */
  vigente: DecisionDiferencia | null;
  /** La última fila de esta diferencia (también una reversión): lo que la pantalla vio, para detectar que otra persona decidió antes. */
  ultimaId: string | null;
  historial: DecisionDiferencia[];
}

export interface CuentaResumen { n: number; monto: number }

export interface DecisionesLiquidacion {
  /** false si la liquidación está rechazada o el viaje se reabrió: se ve, no se decide. */
  decidible: boolean;
  diferencias: DiferenciaDecidible[];
  /** Decisiones sobre diferencias que ya no existen tal como estaban. Se muestran; no se aplican. */
  anteriores: DecisionDiferencia[];
  resumen: Record<EstadoDiferencia, CuentaResumen>;
}

const HUELLA = /^[0-9a-f]{64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function aDecision(x: Record<string, unknown>): DecisionDiferencia {
  const accion = x.accion as AccionDiferencia;
  if (typeof x.id !== 'string' || typeof x.huella !== 'string' || !ACCIONES_DIFERENCIA.includes(accion)) {
    throw new Error('diferencia_decision.leer: una decisión llegó con forma desconocida');
  }
  return {
    id: x.id, huella: x.huella, accion, motivo: String(x.motivo ?? ''), tipo: String(x.tipo ?? ''), monto: Number(x.monto ?? 0),
    nota: String(x.nota ?? ''), previa: typeof x.previa === 'string' ? x.previa : null, quien: String(x.quien ?? ''), en: String(x.en ?? ''),
  };
}

/** Cruza las diferencias de hoy con el historial del viaje. Pura; las decisiones llegan de la más vieja a la más nueva. */
export function cruzarDecisiones(crudo: unknown): DecisionesLiquidacion {
  const r = crudo as { decidible?: unknown; diferencias?: unknown; decisiones?: unknown } | null;
  if (!r || typeof r.decidible !== 'boolean' || !Array.isArray(r.diferencias) || !Array.isArray(r.decisiones)) {
    throw new Error('diferencia_decision.leer: la base respondió con una forma desconocida');
  }
  const porHuella = new Map<string, DecisionDiferencia[]>();
  for (const x of r.decisiones as Array<Record<string, unknown>>) {
    const d = aDecision(x);
    porHuella.set(d.huella, [...(porHuella.get(d.huella) ?? []), d]);
  }
  const resumen: DecisionesLiquidacion['resumen'] = {
    pendiente: { n: 0, monto: 0 }, aprobada: { n: 0, monto: 0 }, descuento: { n: 0, monto: 0 },
  };
  const diferencias = (r.diferencias as Array<Record<string, unknown>>).map((x, i): DiferenciaDecidible => {
    const descuento = x.descuento as DescuentoDiferencia;
    if (x.indice !== i || typeof x.huella !== 'string' || !HUELLA.test(x.huella) || !DESCUENTOS.includes(descuento)) {
      throw new Error('diferencia_decision.leer: una diferencia llegó con forma desconocida');
    }
    const historial = porHuella.get(x.huella) ?? [];
    porHuella.delete(x.huella);
    const ultima = historial.at(-1) ?? null;
    const vigente = ultima && ultima.accion !== 'revertir' ? ultima : null;
    const estado: EstadoDiferencia = !vigente ? 'pendiente' : vigente.accion === 'aprobar' ? 'aprobada' : 'descuento';
    const monto = Number(x.monto ?? 0);
    resumen[estado].n += 1;
    // Un monto negativo es a favor del operador: no se resta de lo que la flota absorbe o propone.
    if (monto > 0) resumen[estado].monto = round2(resumen[estado].monto + monto);
    return { indice: i, huella: x.huella, monto, descuento, estado, vigente, ultimaId: ultima?.id ?? null, historial };
  });
  return { decidible: r.decidible, diferencias, anteriores: [...porHuella.values()].flat().sort((a, b) => a.en.localeCompare(b.en)), resumen };
}

export async function leerDecisiones(tenantId: string, liquidacionId: string): Promise<DecisionesLiquidacion> {
  const res = await acotada(
    supabaseAdmin().rpc('leer_decisiones_diferencia', { p_tenant: tenantId, p_liquidacion: liquidacionId }),
    'diferencia_decision.leer',
  );
  return cruzarDecisiones(exigir(res, 'diferencia_decision.leer'));
}

export type ResultadoDecision =
  | { ok: true }
  | { ok: false; motivo: 'datos' | 'sin_motivo' | 'no_encontrada' | 'no_vigente' | 'cambio' | 'ya_decidida' | 'nada_que_revertir' | 'descuento_no_procede' };

const RECHAZOS = ['no_encontrada', 'no_vigente', 'cambio', 'ya_decidida', 'nada_que_revertir', 'descuento_no_procede'] as const;

/**
 * Guarda UNA decisión. `previa` es la última fila que vio la pantalla (null = ninguna): si alguien decidió antes, o el formulario se
 * mandó dos veces, la base responde `ya_decidida` y no escribe. Un fallo de sistema lanza.
 */
export async function decidirDiferencia(p: {
  tenantId: string; liquidacionId: string; huella: string; accion: string; motivo: string; previa: string | null; actorId: string;
}): Promise<ResultadoDecision> {
  const motivo = p.motivo.trim();
  if (!(ACCIONES_DIFERENCIA as readonly string[]).includes(p.accion) || !HUELLA.test(p.huella)
    || (p.previa !== null && !UUID.test(p.previa)) || motivo.length > MOTIVO_MAXIMO) return { ok: false, motivo: 'datos' };
  if (motivo === '') return { ok: false, motivo: 'sin_motivo' };
  const res = await acotada(
    supabaseAdmin().rpc('decidir_diferencia', {
      p_tenant: p.tenantId, p_liquidacion: p.liquidacionId, p_huella: p.huella, p_accion: p.accion, p_motivo: motivo,
      p_actor: p.actorId, p_previa: p.previa,
    }),
    'diferencia_decision.decidir',
  );
  const r = (exigir(res, 'diferencia_decision.decidir') as { resultado?: unknown } | null)?.resultado;
  if (r === 'guardada') return { ok: true };
  const rechazo = RECHAZOS.find((x) => x === r);
  if (!rechazo) throw new Error(`diferencia_decision.decidir: respuesta desconocida (${String(r)})`);
  return { ok: false, motivo: rechazo };
}

// ── El archivo del contador ─────────────────────────────────────────────────

export interface FilaDecisionPeriodo {
  n: number; decidida_en: string; folio: string | null; operador: string | null; accion: string; tipo: string; nota: string | null;
  monto: number; motivo: string; decidio: string; estado: string; revertida_en: string | null; revertida_por: string | null; motivo_reversion: string | null;
}

export const PAGINA_DECISIONES = 500;
const MAX_PAGINAS_DECISIONES = 40; // 20,000 decisiones por archivo

/** Todas las decisiones de la flota tomadas en `[desde, hasta)`. Completa o lanza: un archivo corto con cara de completo no sale. */
export async function decisionesDelPeriodo(tenantId: string, desde: string, hasta: string): Promise<FilaDecisionPeriodo[]> {
  const todas: FilaDecisionPeriodo[] = [];
  let despues = 0;
  for (let i = 0; i < MAX_PAGINAS_DECISIONES; i++) {
    const res = await acotada(
      supabaseAdmin().rpc('decisiones_diferencia_periodo', {
        p_tenant: tenantId, p_desde: desde, p_hasta: hasta, p_despues: despues, p_limite: PAGINA_DECISIONES,
      }),
      'diferencia_decision.periodo',
    );
    const filas = exigir(res, 'diferencia_decision.periodo') as FilaDecisionPeriodo[] | null;
    if (!Array.isArray(filas)) throw new Error('diferencia_decision.periodo: la base no devolvió filas');
    todas.push(...filas);
    if (filas.length < PAGINA_DECISIONES) return todas;
    despues = Number(filas[filas.length - 1].n);
  }
  throw new Error('diferencia_decision.periodo: el periodo tiene más decisiones de las que caben en un archivo');
}
