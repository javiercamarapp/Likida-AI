import { BotonEnlace, EncabezadoPagina, Insignia } from '@/app/ui-proto/piezas';
import { Ilustracion, type NombreRender } from '@/app/ui-proto/visual/ilustracion';
import { Icono } from '@/app/ui-proto/iconos';
import { trDashboardAEs } from '@/lib/i18n/tr_dashboard_a';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import { trVisCuenta, type TrVisCuenta } from '../agentes/vis-cuenta-tr';
import './proximamente.css';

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
export function Proximamente({ contenido, render, hrefResumen, listo = [], t = trDashboardAEs, tv = trVisCuenta() }: {
  contenido: ContenidoProximamente; render: NombreRender; hrefResumen: string;
  /** Qué conviene tener a la mano para cuando se encienda: texto fijo, no dice si la flota ya lo tiene. */
  listo?: readonly string[]; t?: TrDe<'dashboard_a'>; tv?: TrVisCuenta;
}) {
  return (
    <>
      <EncabezadoPagina titulo={contenido.nombre} acciones={<Insignia><Icono nombre="lock" />{t('prox.area')}</Insignia>} />
      <section className="card prox-esc">
        <div className="prox-t">
          <h2>{contenido.queHara}</h2>
          <p>{t('prox.nota')}</p>
          <div><BotonEnlace href={hrefResumen}>{t('prox.volver')}</BotonEnlace></div>
        </div>
        <Ilustracion nombre={render} lado={320} clase="prox-r" />
      </section>
      <section className="mt" aria-label={tv('prox.pasos')}>
        <h2 className="prox-h">{tv('prox.pasos')}</h2>
        <ol className="grid g3 prox-pasos">
          {contenido.puntos.map((p, i) => <li key={p} className="card"><span aria-hidden="true">{i + 1}</span><p>{p}</p></li>)}
        </ol>
      </section>
      {listo.length > 0 && (
        <section className="mt" aria-label={tv('prox.listo')}>
          <h2 className="prox-h">{tv('prox.listo')}</h2>
          <ul className="card prox-listo">{listo.map((x) => <li key={x}>{x}</li>)}</ul>
        </section>
      )}
    </>
  );
}
