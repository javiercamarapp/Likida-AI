/**
 * C33 (auditoría 30-nov-2026, R10-05): tope GLOBAL de altas nuevas por día. El 10/min por IP no frena IPs rotativas, y cada
 * alta cae en `prospecto` y en el Cerebro de ventas. Muy por encima del volumen real de la landing; si se llega, es abuso y
 * se avisa. Solo cuenta ALTAS: un prospecto que ya existe se sigue actualizando.
 */
export const TOPE_ALTAS_LEAD_DIA = 200;
export const LLAVE_TOPE_ALTAS = 'lead:altas-global';
export const DIA_MS = 24 * 60 * 60_000;
