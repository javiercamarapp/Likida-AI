// Puerta única de las piezas de las fichas de agente (ver `basicas.tsx`).
export * from './basicas';
export * from './cliente';
export * from './filtros';
export { hrefConParams } from '@/app/ui-proto/logica/enlace-params';
export { useAbrirPorUrl } from '@/app/ui-proto/logica/abrir-por-url';
export { useNotificar, useNotificarResultado } from '@/app/ui-proto/notificaciones';
export type { AccionDeForma, ResultadoAccion, ResultadoUI } from '@/app/ui-proto/logica/resultado';
export type { ParamsURL } from '@/app/ui-proto/logica/estado-tabla';
