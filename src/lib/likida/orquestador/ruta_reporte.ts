const RUTA_REPORTE = /^\/api\/export\/(liquidaciones-externas\?desde=\d{4}-\d{2}-\d{2}&hasta=\d{4}-\d{2}-\d{2}|peajes-revision\?desglose=[0-9a-f-]{36})$/;
/** ¿Es una descarga del panel que esta función arma? Cualquier otra cosa no se pinta como enlace. */
export const esRutaDeReporte = (ruta: unknown): ruta is string => typeof ruta === 'string' && RUTA_REPORTE.test(ruta);
