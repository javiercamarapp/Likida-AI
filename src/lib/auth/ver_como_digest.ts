/**
 * La marca con la que el rechazo de «ver como» solo lectura cruza de servidor a cliente (mismo mecanismo que `flota_cambio.ts`: Next borra
 * el mensaje en producción, pero respeta un `digest` ya puesto). Vive aparte de `ver_como.ts` para que lo importe el componente de cliente.
 */
export const DIGEST_VER_COMO_SOLO_LECTURA = 'LIKIDA_VER_COMO_SOLO_LECTURA';

export function esErrorVerComoSoloLectura(error: { digest?: string; name?: string } | null | undefined): boolean {
  return !!error && (error.digest === DIGEST_VER_COMO_SOLO_LECTURA || error.name === 'VerComoSoloLecturaError');
}
