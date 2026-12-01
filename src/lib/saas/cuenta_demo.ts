// ═══════════════════════════════════════════════════════════════════════════
// QUÉ FLOTA ES UNA CUENTA DE DEMOSTRACIÓN (re-auditoría 1-dic-2026, N2).
//
// `tenant.plan = 'demo'` NO distingue una demo: también lo tiene una flota REAL en prueba (la piloto), y excluirla por ese valor la
// sacaba del MRR, de los conteos de dirección y la dejaba en el piso de IA. La marca de una cuenta de demostración es su NOMBRE: empieza
// con «DEMO » (misma convención que ya usa `conexiones.ts` para simular conectores). `DEMO_TENANT_ID` sigue excluyéndose aparte.
// ═══════════════════════════════════════════════════════════════════════════

export const PREFIJO_CUENTA_DEMO = 'DEMO ';

/** Patrón LIKE para PostgREST (`.not(col, 'like', PATRON_LIKE_CUENTA_DEMO)`). Sin `_` ni `%` en el prefijo: el literal es exacto. */
export const PATRON_LIKE_CUENTA_DEMO = `${PREFIJO_CUENTA_DEMO}%`;

export function esCuentaDemo(nombre: unknown): boolean {
  return typeof nombre === 'string' && nombre.startsWith(PREFIJO_CUENTA_DEMO);
}
