// Lo que comparten el servidor y las pantallas sobre «falta tu segundo factor». Sin dependencias: lo importan componentes de cliente.

/** Código estable del 403 de las rutas de API. */
export const CODIGO_SEGUNDO_FACTOR = 'segundo_factor_requerido';

export interface AvisoSegundoFactor {
  mensaje: string;
  /** Pantalla donde se inscribe o se teclea el código. */
  verificar: string;
}

/**
 * ¿Este cuerpo de respuesta es el 403 del segundo factor? Devuelve lo que la pantalla pinta, o `null` si es otra cosa. La liga solo se
 * acepta si apunta a Mi perfil: el cuerpo decide el texto, no a dónde navega la persona.
 */
export function avisoSegundoFactor(cuerpo: unknown): AvisoSegundoFactor | null {
  const c = cuerpo as { codigo?: unknown; error?: unknown; verificar?: unknown } | null;
  if (!c || typeof c !== 'object' || c.codigo !== CODIGO_SEGUNDO_FACTOR) return null;
  const verificar = typeof c.verificar === 'string' && /^\/dashboard\/mi-perfil\?exige=[a-z_]+$/.test(c.verificar)
    ? c.verificar : '/dashboard/mi-perfil?exige=retar';
  return { mensaje: typeof c.error === 'string' ? c.error : '', verificar };
}
