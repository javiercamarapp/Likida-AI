import { vis_operacion } from '@/lib/i18n/es/vis_operacion';
import { crearTraductor, type Traductor } from '@/lib/i18n/traducir';
import type { DiccionarioDe } from '@/lib/i18n/catalogo';

/** El traductor de los textos de la capa visual de Operación para vistas síncronas: la página pasa `await getT('vis_operacion')`; sin él, español. */
export type TrVis = Traductor<DiccionarioDe<'vis_operacion'>>;
export const VIS_ES: TrVis = crearTraductor<DiccionarioDe<'vis_operacion'>>('es', vis_operacion, vis_operacion);
