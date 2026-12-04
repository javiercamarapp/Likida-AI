// Las cifras del tope global de altas de /api/lead viven ahora en `lib/seguridad/cupos_formularios_publicos.ts`
// (F1/F10, 2-dic-2026): la calculadora usa las mismas con su propio contador y las dos rutas aplican el mismo orden de
// cobro. Se re-exportan aquí con los nombres de siempre (C33) porque Next.js solo admite sus propios exports en un
// route handler y las pruebas de la ruta importan estos tres nombres.
export { TOPE_ALTAS_LEAD_DIA, LLAVE_TOPE_ALTAS, DIA_MS } from '@/lib/seguridad/cupos_formularios_publicos';
