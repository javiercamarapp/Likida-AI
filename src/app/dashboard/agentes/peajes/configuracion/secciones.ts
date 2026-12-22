/** Las secciones de la pestaña «Catálogo» de Peajes (chips): cada una agrupa los catálogos y reglas que se tocan juntos. Puro. */
export const SECCIONES_CATALOGO = ['casetas', 'tarifas', 'tags', 'reglas', 'avisos', 'conexion'] as const;
export type SeccionCatalogo = (typeof SECCIONES_CATALOGO)[number];
export const seccionCatalogo = (v: string | undefined): SeccionCatalogo => ((SECCIONES_CATALOGO as readonly string[]).includes(v ?? '') ? (v as SeccionCatalogo) : 'casetas');
