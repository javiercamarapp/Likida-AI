/**
 * Pantallas de /dashboard RETIRADAS del cliente (propuesta cerrada del 21-dic-2026, §4): Conocimiento normativo, Sesiones MCP,
 * Llaves de API, los accesos sueltos de WhatsApp (la guía y los hilos del chofer) y el estatus de importación del Vigía.
 *
 * Fase 4d del rediseño: dejaron de estar vivas por URL para el cliente. Quien no es superadmin (o el superadmin «viendo
 * como» otro rol) rebota a su lugar natural (`DESTINO_RETIRADA`). El superadmin las sigue abriendo para soporte: su
 * lógica, sus server actions y las API que las respaldan no se borraron. Una lista cerrada: agregar una es una decisión
 * de producto, no un accidente.
 */
export const RETIRADAS_DEL_CLIENTE: readonly string[] = [
  '/dashboard/conocimiento', '/dashboard/sesiones-mcp', '/dashboard/llaves-api', '/dashboard/whatsapp', '/dashboard/conversaciones',
  '/dashboard/agentes/vigia/importacion',
];

/** A dónde rebota el cliente desde cada pantalla retirada: donde hoy vive lo que buscaba (o el inicio si ya no vive en ningún lado). */
export const DESTINO_RETIRADA: Readonly<Record<string, string>> = {
  // La ficha normativa es auditoría interna; para el cliente no hay pantalla equivalente.
  '/dashboard/conocimiento': '/dashboard',
  // Los accesos de la cuenta viven en Mi perfil (segundo factor y sesiones).
  '/dashboard/sesiones-mcp': '/dashboard/mi-perfil',
  // La integración con el sistema del cliente se ve en Conexiones; la llave la emite Likida.
  '/dashboard/llaves-api': '/dashboard/conexiones',
  // El chofer arranca con la invitación por WhatsApp que se manda desde Operadores.
  '/dashboard/whatsapp': '/dashboard/operadores',
  // Los hilos con cada operador viven en Apoyo a conductores.
  '/dashboard/conversaciones': '/dashboard/agentes/conductores/conversaciones',
  // El programa del día se sube y se revisa en Programa (pestaña de Avisos).
  '/dashboard/agentes/vigia/importacion': '/dashboard/agentes/vigia/programa',
};

/**
 * `null` = la pantalla se pinta (solo el superadmin con sus propios ojos). Si no, la ruta a la que se redirige.
 * Recibe el rol EFECTIVO: el superadmin que previsualiza como dueño (`?rol=flota_admin`) ve lo mismo que el dueño.
 */
export function destinoRetiradaParaCliente(ruta: string, rol: string | null | undefined): string | null {
  if (rol === 'superadmin') return null;
  return DESTINO_RETIRADA[ruta] ?? '/dashboard';
}

/** ¿La ruta es una pantalla retirada que este rol (efectivo) ya no abre? Para no ofrecer en un menú un enlace que solo redirige. */
export function esRetiradaParaCliente(ruta: string, rol: string | null | undefined): boolean {
  return rol !== 'superadmin' && RETIRADAS_DEL_CLIENTE.includes(ruta);
}

/** El motivo con que la matriz de cobertura del recorrido declara «no aplica» para una pantalla retirada. */
export const MOTIVO_RETIRADA_CLIENTE = 'Se retiró del cliente (propuesta cerrada del 21-dic-2026); la ruta redirige a su lugar natural y solo el superadmin la abre.';
