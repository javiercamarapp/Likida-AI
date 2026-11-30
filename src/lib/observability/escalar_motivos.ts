// Textos de operación del cron `escalar` (auditoría 30-nov, C23): lo que queda
// en el `motivo` de su latido. Viven fuera de `src/app` porque son prosa
// interna para el operador (correo y /admin/crons), no texto de producto que
// pase por el diccionario.

/** Motivo del hueco de configuración: flotas con vencimientos y sin teléfono de jefe. */
export function motivoSinDestinatario(flotas: number): string {
  return `Vencimientos sin destinatario: ${flotas} flota(s) con papeles por vencer y sin teléfono de encargado o administrador`;
}
