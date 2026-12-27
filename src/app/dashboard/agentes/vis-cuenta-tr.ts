import { crearTraductor, type Traductor } from '@/lib/i18n/traducir';
import type { DiccionarioDe } from '@/lib/i18n/catalogo';
import type { Idioma } from '@/lib/i18n/idioma';
import { vis_cuenta } from '@/lib/i18n/es/vis_cuenta';
import { vis_cuenta as visCuentaEn } from '@/lib/i18n/en/vis_cuenta';

// Traductor de `vis_cuenta` para las vistas SÍNCRONAS de servidor que ya reciben el idioma en `tr` (mismo patrón que `tr_dashboard_b.ts`).
// Los componentes de cliente usan `useT('vis_cuenta', …)`: así el inglés no viaja en su paquete.
type D = DiccionarioDe<'vis_cuenta'>;
export type TrVisCuenta = Traductor<D>['t'];
const ES = crearTraductor<D>('es', vis_cuenta, vis_cuenta).t;

export function trVisCuenta(idioma: Idioma = 'es'): TrVisCuenta {
  return idioma === 'en' ? crearTraductor<D>('en', visCuentaEn, vis_cuenta).t : ES;
}
