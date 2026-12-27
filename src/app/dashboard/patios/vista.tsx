import Link from 'next/link';
import { frasePatios } from '../frases-operacion';
import { numero } from '@/lib/formato';
import {
  FormaNuevoPatio, FormaEditarPatio, FormaJefe, FormaSinPatio, type AccionForma,
} from './formas';
import { FilaKpi, Insignia, Kpi, Tarjeta, Vacio, type ItemPestana } from '@/app/ui-proto/piezas';
import { EscenaFija, Ilustracion } from '@/app/ui-proto/visual/ilustracion';
import { Cifra } from '@/app/ui-proto/cifra';
import { CajonForma } from '../viajes/capas-url';
import { MarcoViajes } from '../viajes/marco-viajes';
import './patios.css';
import { VIS_ES, type TrVis } from '../viajes/vis';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

export interface FilaPatio {
  id: string;
  nombre: string;
  ciudad: string | null;
  operadores: number;
  unidades: number;
  jefes: number;
}

/** Hasta cuántos patios lleva cada uno su maqueta. */
const MAX_ESCENAS = 9;

export interface FilaJefe { userId: string; etiqueta: string; terminalId: string }

/**
 * LOS PATIOS DE LA FLOTA (W2 «producto», 1-oct-2026).
 *
 * `terminal` existe desde la 0001 y hasta hoy nada la escribía: una flota con
 * tres patios no tenía dónde decirlo, el filtro «por terminal» de Liquidación
 * quedaba vacío y `terminalId` de la API solo servía si alguien insertaba los
 * patios por SQL. Aquí se crean, se editan y se borran; se cuelgan de ellos los
 * jefes de tráfico (que con patio solo corrigen lo de su patio) y, de una vez,
 * los operadores y las unidades que la flota cargó sin patio.
 *
 * Quién administra: el DUEÑO. El jefe de tráfico ve los patios (para saber cuál
 * es el suyo) pero no los cambia: sería ampliarse a sí mismo el alcance.
 */
export function VistaPatios({ tr = TR_OPERACION_ES, vis = VIS_ES,
  patios, jefes, sinPatio, puedeAdministrar, ilegible, hrefOperadores, hrefUnidades,
  crear, editar, eliminar, asignarJefe, asignarSinPatio, patioDelJefe, pestanas,
}: { tr?: TrOperacion; vis?: TrVis;
  /** `null` = no se pudieron leer (se dice; no se enseña «sin patios»). */
  patios: FilaPatio[] | null;
  /** `null` = no se pudieron leer o el rol no los administra. */
  jefes: FilaJefe[] | null;
  /** Cuántos operadores y unidades activos no tienen patio, o null si no se pudo contar. */
  sinPatio: { operadores: number; unidades: number } | null;
  puedeAdministrar: boolean;
  ilegible: boolean;
  hrefOperadores: string;
  hrefUnidades: string;
  crear: AccionForma;
  editar: AccionForma;
  eliminar: AccionForma;
  asignarJefe: AccionForma;
  asignarSinPatio: AccionForma;
  /** El nombre del patio del jefe que mira esta pantalla (null = toda la flota). */
  patioDelJefe: string | null;
  pestanas?: ItemPestana[];
}) {
  const { t } = tr;
  const lista = patios ?? [];
  const opciones = lista.map((p) => ({ id: p.id, nombre: p.nombre }));
  const suma = (k: 'operadores' | 'unidades' | 'jefes') => (ilegible ? null : lista.reduce((n, p) => n + p[k], 0));
  const sinPatios = !ilegible && lista.length === 0;
  const noLeyo = ilegible ? t('vj.noleyo') : null;
  return (
    <MarcoViajes titulo={t('patios.titulo')} pestanas={pestanas} tr={tr}
      sub={frasePatios(ilegible ? null : { patios: lista.length, operadores: suma('operadores') ?? 0, unidades: suma('unidades') ?? 0 }, tr)}
      acciones={puedeAdministrar ? (
        <CajonForma id="crear" titulo={t('patios.crear.titulo')} disparador={t('patios.crear.titulo')} variante="p" icono="plus" ancho={480}>
          <FormaNuevoPatio accion={crear} />
        </CajonForma>
      ) : undefined}>
      {/* Cifras sobre los patios que SÍ se leyeron; si la lista no se pudo leer dicen «sin dato», nunca ceros de relleno. */}
      <FilaKpi>
        <Kpi tono="dark" etiqueta={t('patios.kpi')} icono="map" valor={<Cifra valor={ilegible ? null : lista.length} info="patios.lista" />} sub={noLeyo ?? t('patios.p.kpi.sub')} />
        <Kpi etiqueta={t('patios.col.operadores')} icono="user" valor={<Cifra valor={suma('operadores')} info="patios.lista" />} sub={noLeyo ?? t('patios.p.con')} />
        <Kpi etiqueta={t('patios.col.unidades')} icono="truck" valor={<Cifra valor={suma('unidades')} info="patios.lista" />} sub={noLeyo ?? t('patios.p.con')} />
        <Kpi etiqueta={t('patios.cifra.jefes')} icono="shield" valor={<Cifra valor={suma('jefes')} info="patios.jefes" />} sub={noLeyo ?? t('patios.p.con')} />
      </FilaKpi>

      <p className="vj-nota mb">{t('patios.aviso')}
        {patioDelJefe ? <> {t('patios.aviso.jefe.pre')} <strong>{patioDelJefe}</strong>{t('patios.aviso.jefe.post')}</> : null}
        {' '}{t('patios.p.aviso.mas')}</p>

      {lista.length === 0 ? (
        <div className={sinPatios ? 'grid g2 rv-pt__vacio' : undefined}>
          <Tarjeta etiqueta={t('patios.tabla.etiqueta')}>
            {ilegible ? <Vacio titulo={t('vj.noleyo')} sub={t('patios.error.lista')} icono="alert" />
              : <Vacio titulo={t('patios.vacio.titulo')} sub={puedeAdministrar ? t('patios.vacio.admin') : t('patios.vacio.otro')} icono="live" render={null} />}
          </Tarjeta>
          {sinPatios ? <EscenaFija escena="patio" alt={vis.t('pat.escena')} /> : null}
        </div>
      ) : (
        <ul className="rv-pt__patios" aria-label={t('patios.tabla.etiqueta')}>
          {lista.map((p) => (
            <li key={p.id} className="rv-pt__patio">
              <div className="rv-pt__cab">
                <h2>{p.nombre}</h2>
                {p.ciudad ? <p>{p.ciudad}</p> : null}
                {patioDelJefe !== null && p.nombre === patioDelJefe ? <Insignia tono="dark">{vis.t('pt.tuyo')}</Insignia> : null}
              </div>
              {/* La misma maqueta para todos: ubica, no mide. Con muchos patios estorba y no se pinta. */}
              {lista.length <= MAX_ESCENAS ? <Ilustracion nombre="patio" lado={176} clase="rv-pt__escena" /> : null}
              <dl className="rv-pt__datos">
                {([['patios.col.operadores', p.operadores], ['patios.col.unidades', p.unidades], ['patios.col.jefes', p.jefes]] as const).map(([clave, n]) => (
                  <div key={clave}><dt>{t(clave)}</dt><dd>{numero(n, tr.idioma)}</dd></div>
                ))}
              </dl>
              {/* La edición de cada patio vive en su cajón. Solo quien administra. */}
              {puedeAdministrar ? (
                <div className="rv-pt__acc">
                  <CajonForma id={`editar-${p.id}`} titulo={t('patios.editar.titulo', { nombre: p.nombre })} disparador={t('op.editar')} tam="sm" ancho={480}>
                    <FormaEditarPatio accionEditar={editar} accionEliminar={eliminar} patio={p} />
                  </CajonForma>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      <p className="vj-nota">
        {t('patios.nota.pre')} <Link href={hrefOperadores} className="vj-lnk">{t('patios.nota.operadores')}</Link> {t('comun.y')} <Link href={hrefUnidades} className="vj-lnk">{t('patios.nota.unidades')}</Link>{t('patios.nota.post')}
      </p>

      {puedeAdministrar && lista.length > 0 ? (
        <Tarjeta clase="mt" titulo={t('patios.jefes.titulo')}>
          <p className="muted sm mb">{t('patios.jefes.nota')}</p>
          {jefes === null ? <Vacio titulo={t('vj.noleyo')} sub={t('patios.jefes.error')} icono="alert" />
            : jefes.length === 0 ? <p className="muted sm">{t('patios.jefes.vacio')}</p> : (
              <ul className="rv-pt__lista">
                {jefes.map((j) => (
                  <li key={j.userId}><FormaJefe accion={asignarJefe} jefe={j} patios={opciones} /></li>
                ))}
              </ul>
            )}
        </Tarjeta>
      ) : null}

      {puedeAdministrar && lista.length > 0 && sinPatio && (sinPatio.operadores > 0 || sinPatio.unidades > 0) ? (
        <Tarjeta clase="mt" titulo={t('patios.sin.titulo')}>
          <p className="muted sm mb">{t('patios.sin.nota')}</p>
          <FormaSinPatio accion={asignarSinPatio} tabla="operador" cuantos={sinPatio.operadores} patios={opciones} />
          <FormaSinPatio accion={asignarSinPatio} tabla="unidad" cuantos={sinPatio.unidades} patios={opciones} />
        </Tarjeta>
      ) : null}
    </MarcoViajes>
  );
}
