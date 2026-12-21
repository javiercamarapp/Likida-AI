/**
 * Pantallas de /dashboard RETIRADAS del menú y de ⌘K del cliente (propuesta cerrada del 21-dic-2026, §4): Conocimiento normativo, Sesiones MCP,
 * Llaves de API y los accesos sueltos de WhatsApp (la guía y los hilos del chofer viven dentro de «Apoyo a conductores»). La RUTA sigue viva por
 * URL para quien ya la usa; solo dejó de ofrecerse. Una lista cerrada: agregar una es una decisión de producto, no un accidente.
 */
export const RETIRADAS_DEL_CLIENTE: readonly string[] = [
  '/dashboard/conocimiento', '/dashboard/sesiones-mcp', '/dashboard/llaves-api', '/dashboard/whatsapp', '/dashboard/conversaciones',
];

/** El motivo con que la matriz de cobertura del recorrido declara «no aplica» para una pantalla retirada. */
export const MOTIVO_RETIRADA_CLIENTE = 'Se retiró del menú del cliente (propuesta cerrada del 21-dic-2026); la ruta sigue viva por URL.';
