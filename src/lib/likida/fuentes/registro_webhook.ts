import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { traerTodo } from '../pg';

// ═══════════════════════════════════════════════════════════════════════════
// EL REGISTRO DE LO QUE EMPUJA EL TMS (Conexiones, rediseño 21-dic-2026). SOLO LECTURA, siempre por `tenant_id`.
//
// No existe una tabla por petición: cada bitácora aceptada deja UN evento `recibida` en `liquidacion_externa_evento`. Los que llegan pegados
// (menos de `CORTE_MS` entre uno y otro) se cuentan como un mismo empuje. Por eso aquí no hay código HTTP ni tiempo de respuesta: no se guardan.
// Una petición rechazada completa no deja evento, y la pantalla no puede afirmar que «no hubo rechazos».
// ═══════════════════════════════════════════════════════════════════════════

/** Silencio que separa un empuje del siguiente. */
export const CORTE_MS = 10 * 60_000;
export const DIAS_REGISTRO = 30;

export interface EmpujeTms {
  /** Cuándo llegó la última bitácora del empuje (ISO). */
  en: string;
  bitacoras: number;
  /** De esas, cuántas quedaron retenidas para que las revise una persona. */
  retenidas: number;
}
export interface RegistroWebhook { empujes: EmpujeTms[]; bitacoras: number }
interface EventoRecibida { created_at: string; retenida: boolean }

/** Pura. Del más nuevo al más viejo. Un evento con fecha ilegible no inventa un empuje: se descarta. */
export function agruparEmpujes(eventos: readonly EventoRecibida[], corteMs: number = CORTE_MS): EmpujeTms[] {
  const orden = eventos.map((e) => ({ ...e, ms: Date.parse(e.created_at) })).filter((e) => Number.isFinite(e.ms)).sort((a, b) => a.ms - b.ms);
  const salida: EmpujeTms[] = [];
  let previo = -Infinity;
  for (const e of orden) {
    const ultimo = salida[salida.length - 1];
    if (ultimo && e.ms - previo <= corteMs) {
      ultimo.en = e.created_at; ultimo.bitacoras += 1; ultimo.retenidas += e.retenida ? 1 : 0;
    } else salida.push({ en: e.created_at, bitacoras: 1, retenidas: e.retenida ? 1 : 0 });
    previo = e.ms;
  }
  return salida.reverse();
}

/** Las bitácoras recibidas en los últimos `DIAS_REGISTRO` días, completas (`traerTodo`). `null` = no se pudo leer. Nunca lanza. */
export async function leerRegistroWebhook(tenantId: string, ahoraMs: number): Promise<RegistroWebhook | null> {
  try {
    const desde = new Date(ahoraMs - DIAS_REGISTRO * 86_400_000).toISOString();
    const filas = await traerTodo<{ id: number; created_at: string; detalle: Record<string, unknown> | null }>((a, b) => acotada(
      supabaseAdmin().from('liquidacion_externa_evento').select('id, created_at, detalle', a === 0 ? { count: 'exact' } : {})
        .eq('tenant_id', tenantId).eq('tipo', 'recibida').gte('created_at', desde).order('id').range(a, b), 'fuentes.registro_webhook') as never, 'fuentes.registro_webhook');
    return { empujes: agruparEmpujes(filas.map((f) => ({ created_at: f.created_at, retenida: f.detalle?.retenida === true }))), bitacoras: filas.length };
  } catch (e) {
    logger.warn('fuentes.registro_webhook', { tenantId, err: e instanceof Error ? e.message : String(e) });
    return null;
  }
}
