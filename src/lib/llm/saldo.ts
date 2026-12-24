import { logger } from '@/lib/logger';
import { alertarOperador } from '@/lib/observability/alerta';
import { sondearLlave, type ResultadoSonda } from './credencial';

// ═══════════════════════════════════════════════════════════════════════════
// EL SALDO DE LA IA, ANTES DE QUE SE ACABE. Lo corre el cron horario `escalar`: `sondearLlave` ya avisa cuando la llave está muerta o
// sin saldo, pero para entonces toda la IA está caída. Aquí se avisa cuando QUEDA POCO.
//
// Dos lecturas, sin costo y sin generar tokens: el tope de la propia llave (GET /key) y, si la llave no tiene tope, los créditos de la
// cuenta (GET /credits). OpenRouter puede exigir una llave de administración para la segunda: se pone en OPENROUTER_LLAVE_SALDO.
// Si ninguna da el dato se dice `sin_dato`, nunca «hay saldo». NUNCA lanza ni escribe la llave en un log.
// ═══════════════════════════════════════════════════════════════════════════

export const SALDO_MINIMO_USD = 10;

export interface RevisionSaldo {
  estado: ResultadoSonda['estado'] | 'saldo_bajo' | 'sin_dato';
  restanteUsd: number | null;
}

/** PURA. El umbral en dólares: `IA_SALDO_MINIMO_USD` si es un número positivo, o el de omisión. */
export function umbralSaldoUsd(valor: string | undefined = process.env.IA_SALDO_MINIMO_USD): number {
  const n = Number(valor);
  return Number.isFinite(n) && n > 0 ? n : SALDO_MINIMO_USD;
}

async function creditosDeLaCuenta(fetchFn: typeof fetch, llave: string): Promise<number | null> {
  try {
    const r = await fetchFn('https://openrouter.ai/api/v1/credits', {
      method: 'GET', headers: { Authorization: `Bearer ${llave}` }, signal: AbortSignal.timeout(8_000),
    });
    if (!r.ok) {
      logger.warn('llm.saldo.creditos_ilegibles', { status: r.status });
      return null;
    }
    const d = ((await r.json()) as { data?: { total_credits?: unknown; total_usage?: unknown } }).data;
    return typeof d?.total_credits === 'number' && typeof d.total_usage === 'number' ? d.total_credits - d.total_usage : null;
  } catch {
    logger.warn('llm.saldo.creditos_ilegibles', { status: 0 });
    return null;
  }
}

export async function revisarSaldoIa(fetchFn: typeof fetch = fetch): Promise<RevisionSaldo> {
  const llave = process.env.OPENROUTER_API_KEY;
  const sonda = await sondearLlave(fetchFn, llave);
  // Muerta, sin saldo o sin llave: `sondearLlave` ya avisó con su propia alerta.
  if (sonda.estado !== 'ok') return { estado: sonda.estado, restanteUsd: sonda.restanteUsd ?? null };

  // Manda lo que se acabe primero: el tope de la llave o los créditos de la cuenta.
  const cuenta = await creditosDeLaCuenta(fetchFn, process.env.OPENROUTER_LLAVE_SALDO || (llave as string));
  const conocidos = [sonda.restanteUsd ?? null, cuenta].filter((v): v is number => v !== null);
  if (conocidos.length === 0) return { estado: 'sin_dato', restanteUsd: null };
  const restanteUsd = Math.min(...conocidos);
  const minimo = umbralSaldoUsd();
  // Sin los créditos de la cuenta no hay «ok»: el tope de la llave puede ir holgado con la cuenta en cero.
  if (restanteUsd >= minimo) return { estado: cuenta === null ? 'sin_dato' : 'ok', restanteUsd };

  await alertarOperador('llm.saldo_bajo', {
    codigo: 'saldo_bajo',
    msg: `Quedan US$${restanteUsd.toFixed(2)} de saldo de IA en OpenRouter (el aviso sale por debajo de US$${minimo}). Si se agota, se detienen la lectura de comprobantes y las respuestas automáticas. Recarga el saldo o sube el tope de la llave.`,
  });
  return { estado: 'saldo_bajo', restanteUsd };
}
