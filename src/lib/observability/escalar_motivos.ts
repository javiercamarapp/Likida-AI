// Textos de operación del cron `escalar` (auditoría 30-nov, C23): el motivo que
// queda en su latido y el cuerpo de la alerta de un barrido con fallos. Viven
// fuera de `src/app` porque son prosa interna para el operador (correo y
// /admin/crons), no texto de producto que pase por el diccionario.

export interface MotorConFallo { motor: string; codigo: string; fallos?: number }

/** Motivo legible del latido en `fallo`: qué motores fallaron y con qué código. */
export function motivoDeFallo(motores: readonly MotorConFallo[]): string {
  const partes = motores.map((m) => `${m.motor} (${m.codigo}${m.fallos !== undefined ? ` ×${m.fallos}` : ''})`);
  return `Fallaron: ${partes.join(', ')}`;
}

/** Cuerpo de la alerta de un barrido que terminó con `fallos > 0`. */
export function errorDeBarrido(motor: string, fallos: number): string {
  return `El barrido "${motor}" del cron escalar terminó con ${fallos} fallo(s); el detalle por elemento está en el log.`;
}

/** Motivo del hueco de configuración: flotas con vencimientos y sin teléfono de jefe. */
export function motivoSinDestinatario(flotas: number): string {
  return `Vencimientos sin destinatario: ${flotas} flota(s) con papeles por vencer y sin teléfono de encargado o administrador`;
}
