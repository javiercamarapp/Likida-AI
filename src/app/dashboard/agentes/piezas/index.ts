// Puerta única de las piezas de las fichas de agente (ver `basicas.tsx`).
export * from './basicas';
export * from './cliente';
export * from './filtros';
export { hrefConParams } from '@/app/ui-v2/componentes/barra-periodo-url';
export { useAbrirPorUrl } from '@/app/ui-v2/componentes/drawer-abrir';
export { useNotificar, useNotificarResultado } from '@/app/ui-v2/componentes/notificaciones';
export type { AccionDeForma, ResultadoAccion } from '@/app/ui-v2/componentes/forma';
export type { ResultadoUI } from '@/app/ui-v2/componentes/aviso-resultado';
export type { ParamsURL } from '@/app/ui-v2/datos/estado-tabla';
