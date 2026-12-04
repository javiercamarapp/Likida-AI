// ═══════════════════════════════════════════════════════════════════════════
// F21 (escaneo Claude Security, 2-dic-2026) — el nombre de evento de /api/client-error
// es un CONJUNTO CERRADO, no una forma.
//
// POR QUÉ. /api/client-error no tiene sesión a propósito (un error boundary corre antes
// o después de poder leerla) y `logger[nivel](evento, …)` replica a Sentry con
// fingerprint `[msg, nivel, …]`: cada nombre de evento DISTINTO abre un issue distinto
// y una notificación. La guarda anterior (A37-S08-05, `eventoValido`) aceptaba cualquier
// identificador con punto de hasta 4 segmentos de 40 caracteres: un atacante anónimo
// (con el tope por IP rotando direcciones) fabricaba issues nuevos a voluntad con solo
// cambiar el nombre. Una FORMA no acota la cardinalidad; una LISTA sí.
//
// QUÉ SALE DE AQUÍ. Los únicos nombres que el producto envía son los de los error
// boundaries de cliente —`global-error.tsx` y los `evento="…"` que pasan los `error.tsx`
// a `ErrorPanel`—. Todo lo demás cae a UN nombre fijo (`evento_no_reconocido`), de modo
// que Sentry ve, como máximo, estos nombres × 2 niveles, hagan lo que hagan los clientes.
// `eventos_cliente.test.ts` recorre el código fuente y falla si un boundary nuevo manda
// un nombre que no está aquí: un nombre legítimo no se pierde en silencio.
// ═══════════════════════════════════════════════════════════════════════════

/** Los nombres de evento que el navegador del producto manda de verdad. Agregar uno aquí al crear un boundary nuevo. */
export const EVENTOS_CLIENTE = [
  'app.global_error', // src/app/global-error.tsx
  'admin.boundary', // src/app/admin/error.tsx (y los error.tsx de /admin que lo reexportan)
  'panel.boundary', // src/app/dashboard/error.tsx
  'panel.agentes.boundary', // src/app/dashboard/agentes/error.tsx
] as const;

/** Nombre fijo para un cuerpo sin `msg`. */
export const EVENTO_CLIENTE_SIN_NOMBRE = 'sin_evento';
/** Nombre fijo para todo `msg` que no está en la lista: la cardinalidad en Sentry no la decide quien llama. */
export const EVENTO_CLIENTE_NO_RECONOCIDO = 'evento_no_reconocido';

const CONOCIDOS: ReadonlySet<string> = new Set(EVENTOS_CLIENTE);

/**
 * El nombre (sin el prefijo `client.`) con el que se registra un `msg` ya saneado del cliente:
 * el propio nombre si está en la lista, o uno de los dos nombres fijos. Nunca devuelve texto del cliente fuera de la lista.
 */
export function nombreDeEventoCliente(msgSaneado: string): string {
  if (!msgSaneado) return EVENTO_CLIENTE_SIN_NOMBRE;
  return CONOCIDOS.has(msgSaneado) ? msgSaneado : EVENTO_CLIENTE_NO_RECONOCIDO;
}
