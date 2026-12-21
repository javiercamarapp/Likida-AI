import { trEs, type Tr } from '@/lib/i18n/dinero_tr';
import { trDashboardAEs } from '@/lib/i18n/tr_dashboard_a';
import type { TrDe } from '@/lib/i18n/tr_tipos';
import type { Rentabilidad, Cobranza } from '@/lib/likida/comercial';
import { mxn, numero, porcentaje } from '@/lib/formato';
import type { PropsCifra } from '@/app/ui-v2/graficas';
import { EsqueletoPanelCifras } from '@/app/ui-v2/esqueletos';
import { BarList } from '@/app/ui-v2/graficas';
import { BotonEnlace, Tarjeta } from '@/app/ui-v2/componentes';
import { BarraPeriodo } from '@/app/ui-v2/componentes';
import { PERIODOS_RENTABILIDAD, type PeriodoRentabilidad } from './periodo';
import './rentabilidad.css';


/** El href de otra página de la cartera, conservando el sufijo de
 *  previsualización (`?tenant=`/`?vista=`/`?rol=`): si un link lo pierde, el
 *  siguiente clic devuelve al superadmin a otra flota sin avisar. */
export function hrefPagina(sufijo: string, pagina: number, periodo: PeriodoRentabilidad = 'todo'): string {
  const params = new URLSearchParams(sufijo.startsWith('?') ? sufijo.slice(1) : sufijo);
  if (periodo !== 'todo') params.set('periodo', periodo); else params.delete('periodo');
  if (pagina > 1) params.set('p', String(pagina)); else params.delete('p');
  const qs = params.toString();
  return `/dashboard/rentabilidad${qs ? `?${qs}` : ''}`;
}

/**
 * La vista de Rentabilidad (Margen y costos) — pura props para poder verificarla mirando con fixtures.
 *
 * Fase 4c (una cifra, un lugar): la cartera por cobrar y lo vencido viven en Facturación, que es donde se registran las facturas y los
 * pagos. Aquí se repetían la cifra «Por cobrar», la gráfica de cartera y la misma tabla de facturas; ahora solo se enlaza. Esta pantalla
 * mide el margen: ingreso de flete, costo comprobado y contribución de los viajes del periodo. `cobranza` se sigue recibiendo (la página
 * no cambia) pero ya no se pinta.
 */
export function VistaRentabilidad({
  rentabilidad, sufijo = '', periodo = 'todo', tr = trEs, ta = trDashboardAEs,
}: {
  rentabilidad: Rentabilidad | null;
  /** @deprecated sin efecto desde la Fase 4c: la cartera se ve en Facturación. */
  cobranza?: Cobranza | null;
  /** El `?tenant=`/`?vista=`/`?rol=` que hay que conservar en los enlaces. */
  sufijo?: string; tr?: Tr;
  /** Traductor de `dashboard_a` (la página lo arma con `getT`); sin él, español. */
  ta?: TrDe<'dashboard_a'>;
  /** La ventana de viajes que mide el margen (`?periodo=`). */
  periodo?: PeriodoRentabilidad;
}) {
  void ta;
  const sinRent = rentabilidad === null ? 'error' : rentabilidad.viajesConIngreso === 0 ? 'vacio' : 'ok';
  // Sin ingreso capturado las tres celdas serían «sin dato»: no hay tira, la frase del día lo dice.
  const cifras: PropsCifra[] | undefined = sinRent !== 'ok' ? undefined : [
    { etiqueta: tr('e27.rent_ingreso'), matiz: 1, info: 'rentabilidad.ingreso', formato: 'mxn', valor: rentabilidad!.ingreso },
    { etiqueta: tr('e27.rent_costo'), matiz: 1, info: 'rentabilidad.costo', formato: 'mxn', valor: rentabilidad!.costoComprobado },
    { etiqueta: tr('e27.rent_contrib'), matiz: 1, info: 'rentabilidad.contribucion', formato: 'mxn', valor: rentabilidad!.contribucion },
  ];

  // La línea del día: el margen medido, o por qué no hay margen (sin ingreso capturado), o que no se pudo leer. Los viajes que quedan
  // fuera de la medición se dicen aquí, no en una caja de «qué no se sabe».
  const fuera = rentabilidad === null ? 0 : rentabilidad.viajesSinIngreso;
  const base = sinRent === 'error' ? tr('rent.dia.error')
    : sinRent === 'vacio' ? tr('rent.dia.vacio')
      : rentabilidad!.margenPct !== null ? tr('e26b.rent_titular', { pct: porcentaje(rentabilidad!.margenPct), n: numero(rentabilidad!.viajesConIngreso) })
        : tr('rent.dia.sin_margen', { n: numero(rentabilidad!.viajesConIngreso) });
  const frase = fuera > 0 ? `${base} ${tr('rent.dia.fuera', { n: numero(fuera) })}` : base;

  const hrefPeriodo = (p: PeriodoRentabilidad) => hrefPagina(sufijo, 1, p);
  const filtros = (
    <BarraPeriodo etiqueta={tr('r4.rent_periodo')}
      periodo={{ etiqueta: tr('r4.rent_periodo'), valor: periodo, opciones: PERIODOS_RENTABILIDAD.map((p) => ({ valor: p, etiqueta: tr(`r4.rent_p_${p}` as 'r4.rent_p_todo'), href: hrefPeriodo(p) })) }} />
  );
  const enlaceCartera = <BotonEnlace href={`/dashboard/facturacion${sufijo}`} variante="secondary">{tr('rent.ver_cartera')}</BotonEnlace>;

  const graficaMargen = (
    <Tarjeta key="margen" titulo={tr('e26b.rent_grafica_margen')} info="rentabilidad.contribucion"
      estado={sinRent === 'ok' ? 'ok' : sinRent}
      mensaje={sinRent === 'error' ? tr('rentabilidad.vista.noPudeLeerLos') : tr('rentabilidad.vista.sinIngresoDeFlete')}
      reintentar={sinRent === 'error'} contenida className="rv-rent__graf">
      {sinRent === 'ok' ? (
        <BarList etiqueta={tr('e26b.rent_grafica_margen')} formato={mxn} matiz={1} items={[
          { clave: 'ingreso', etiqueta: tr('e26b.rent_barra_ingreso'), valor: rentabilidad!.ingreso },
          { clave: 'costo', etiqueta: tr('e26b.rent_barra_costo'), valor: rentabilidad!.costoComprobado },
          { clave: 'contribucion', etiqueta: tr('e26b.rent_barra_contribucion'), valor: Math.max(0, rentabilidad!.contribucion), texto: mxn(rentabilidad!.contribucion) },
        ]} />
      ) : null}
    </Tarjeta>
  );

  return (
    <EsqueletoPanelCifras
      titulo={tr('rentabilidad.vista.margenYCostos')} apoyo={frase} filtros={filtros} metodo={tr('rent.metodo')}
      acciones={enlaceCartera}
      cifras={cifras} etiquetaCifras={tr('rentabilidad.vista.margenYCostos')}
      graficas={[graficaMargen]}
    />
  );
}
