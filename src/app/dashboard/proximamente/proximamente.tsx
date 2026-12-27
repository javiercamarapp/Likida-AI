import { BotonEnlace, EncabezadoPagina, Insignia } from '@/app/ui-proto/piezas';
import { CuadroVisual, type NombreRender } from '@/app/ui-proto/visual/ilustracion';
import { Icono } from '@/app/ui-proto/iconos';
import { trDashboardAEs } from '@/lib/i18n/tr_dashboard_a';
import type { TrDe } from '@/lib/i18n/tr_tipos';

/** Lo que muestra la pantalla «Próximamente» de un módulo: texto fijo, jamás datos de la flota. */
export interface ContenidoProximamente {
  /** El nombre con el que el módulo aparece en el menú. */
  nombre: string;
  /** Una frase: qué hará el agente por la flota. */
  queHara: string;
  /** Lo concreto que va a hacer (3 a 5 renglones cortos). */
  puntos: readonly string[];
}

/**
 * LA PANTALLA ÚNICA «PRÓXIMAMENTE» (fase 1 del perfil `cinco_agentes`).
 *
 * Un módulo que ya existe en el producto pero todavía no se enciende para esta
 * cuenta enseña QUÉ HARÁ, sin datos, sin botones de acción y sin formularios: es
 * un componente de PRESENTACIÓN. No consulta nada ni recibe nada de la flota; por
 * eso no puede filtrar un dato ni disparar un envío (la prueba
 * `proximamente.test.ts` lo exige sobre el fuente).
 */
export function Proximamente({ contenido, render, hrefResumen, t = trDashboardAEs }: { contenido: ContenidoProximamente; render: NombreRender; hrefResumen: string; t?: TrDe<'dashboard_a'> }) {
  return (
    <>
      <EncabezadoPagina titulo={contenido.nombre} sub={contenido.queHara} acciones={<Insignia><Icono nombre="lock" />{t('prox.area')}</Insignia>} />
      <CuadroVisual render={render} titulo={t('prox.titulo')} acciones={<BotonEnlace href={hrefResumen}>{t('prox.volver')}</BotonEnlace>}>
        <ul className="lista-puntos">
          {contenido.puntos.map((p) => <li key={p}>{p}</li>)}
        </ul>
        <p className="muted sm">{t('prox.nota')}</p>
      </CuadroVisual>
    </>
  );
}
