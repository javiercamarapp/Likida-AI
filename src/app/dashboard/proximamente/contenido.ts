import type { AgenteCliente } from '@/lib/auth/roles';
import { RUTAS_POR_AGENTE } from '@/lib/auth/visibilidad';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import type { NombreRender } from '@/app/ui-proto/visual/ilustracion';
import type { ContenidoProximamente } from './proximamente';
import type { TrVisCuenta } from '../agentes/vis-cuenta-tr';

/**
 * Qué enseña la pantalla «Próximamente» de cada agente y a qué pantalla real corresponde: su casa, la primera de sus rutas (la que se
 * abre cuando la flota lo enciende: se borra su fila de `tenant_agente_proximamente`, 1038). Uno por cada agente, porque cualquier
 * flota puede tener cualquiera en «Próximamente». El texto vive en el diccionario `dashboard_a` (`prox.<agente>.*`): ningún dato de la flota.
 */
export const CONTENIDO_PROXIMAMENTE: Readonly<Record<AgenteCliente, { rutaReal: string; render: NombreRender }>> = {
  liquidacion: { rutaReal: RUTAS_POR_AGENTE.liquidacion[0], render: 'liquidacion' },
  peajes: { rutaReal: RUTAS_POR_AGENTE.peajes[0], render: 'caseta' },
  carta_porte: { rutaReal: RUTAS_POR_AGENTE.carta_porte[0], render: 'expediente' },
  vigia: { rutaReal: RUTAS_POR_AGENTE.vigia[0], render: 'diadema' },
  conductor: { rutaReal: RUTAS_POR_AGENTE.conductor[0], render: 'telefono' },
  comprobantes: { rutaReal: RUTAS_POR_AGENTE.comprobantes[0], render: 'comprobantes' },
};

/** El texto del anuncio de un agente, en el idioma de la sesión. */
export function textoProximamente(agente: AgenteCliente, t: TrDe<'dashboard_a'>): ContenidoProximamente {
  return {
    nombre: t(`prox.${agente}.nombre`),
    queHara: t(`prox.${agente}.que_hara`),
    puntos: [t(`prox.${agente}.p1`), t(`prox.${agente}.p2`), t(`prox.${agente}.p3`)],
  };
}

/** Lo que conviene tener a la mano para cuando se encienda el agente. */
export const listoProximamente = (agente: AgenteCliente, tv: TrVisCuenta): string[] => [tv(`prox.${agente}.l1`), tv(`prox.${agente}.l2`)];
