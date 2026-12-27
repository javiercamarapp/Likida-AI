import { crearTraductor, type Traductor } from '@/lib/i18n/traducir';
import type { Idioma } from '@/lib/i18n/idioma';
import type { DiccionarioDe } from '@/lib/i18n/catalogo';
import { vis_dinero as es } from '@/lib/i18n/es/vis_dinero';
import { vis_dinero as en } from '@/lib/i18n/en/vis_dinero';

const DE: Record<Idioma, Traductor<DiccionarioDe<'vis_dinero'>>['t']> = {
  es: crearTraductor<DiccionarioDe<'vis_dinero'>>('es', es, es).t,
  en: crearTraductor<DiccionarioDe<'vis_dinero'>>('en', en, es).t,
};

/** Los textos de la capa visual para componentes de servidor SÍNCRONOS que ya reciben su idioma; una página `async` usa `getT('vis_dinero')`. */
export const trVisual = (idioma: Idioma) => DE[idioma];
