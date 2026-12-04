// ═══════════════════════════════════════════════════════════════════════════
// AVISOS ACOTADOS DE LOS ENDPOINTS PÚBLICOS (F41, F9 y F18 del escaneo de seguridad, 2-dic-2026): los webhooks de Stripe y de correo
// entrante y el registro dinámico de clientes OAuth del MCP.
//
// `logger.warn` y `logger.error` se replican a Sentry en producción (con flush: una llamada de red por
// evento). Un endpoint público que avisa en CADA petición que no firma ni encaja le regala a cualquiera
// la cuota de Sentry y el historial donde se esconderían los errores de verdad: es el mismo razonamiento
// por el que `puertaCron` (`lib/admin/salud.ts`, A37-L-11) bajó su 401 a `info`.
//
// Aquí no se calla el aviso, se le pone piso: la PRIMERA ocurrencia de cada clave en cada ventana (por
// instancia) sale al nivel visible (`warn`/`error`); el resto baja a `info`, que NO se replica. Así un
// fallo continuo y legítimo —p. ej. Stripe entregando con un secreto mal rotado— sigue dando señal cada
// minuto, y un lazo anónimo gasta a lo más un evento de Sentry por instancia y minuto.
//
// Las claves son literales del llamador (no entra nada del cliente), así que el mapa no crece sin techo.
// ═══════════════════════════════════════════════════════════════════════════

const VENTANA_POR_OMISION_MS = 60_000;
const MAX_CLAVES = 64;
const ultimoVisible = new Map<string, number>();

/** `true` la primera vez que se pregunta por `clave` en cada ventana; las demás, `false` (el llamador baja a `info`). */
export function tocaAvisoVisible(clave: string, ventanaMs: number = VENTANA_POR_OMISION_MS, ahora: number = Date.now()): boolean {
  const previo = ultimoVisible.get(clave);
  if (previo !== undefined && ahora - previo < ventanaMs) return false;
  if (ultimoVisible.size >= MAX_CLAVES) ultimoVisible.clear();
  ultimoVisible.set(clave, ahora);
  return true;
}

/** Solo para pruebas: el mapa es de módulo y se comparte entre casos. */
export function reiniciarAvisosAcotados(): void {
  ultimoVisible.clear();
}
