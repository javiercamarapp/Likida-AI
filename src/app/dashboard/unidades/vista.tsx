import { fraseUnidades } from '../frases-operacion';
import type { UnidadRow, UnidadCruda } from '@/lib/likida/operacion';
import { clasificarVigencia, DIAS_AVISO, type ConteoVigencias } from '@/lib/likida/vigencias';
import { fechaMx, numero } from '@/lib/formato';
import { urlRegistro, type PaginaRegistroUI } from '../paginar-registro';
import { FormaUnidad, type AccionForma, type ProveedorGps, type PatioOpcion } from './forma';
import { ImportadorMasivo, type AccionImportacion } from '../importador-masivo';
import { AccionesEstadoUnidad, ReactivarUnidad, type AccionEstado } from './estado';
import type { TonoEstado } from '../agentes/piezas';
import { BotonEnlace, FilaKpi, FilaLista, Kpi, Lista, SinDato, Tabla, Tarjeta, type ItemPestana } from '@/app/ui-proto/piezas';
import { Anillo } from '@/app/ui-proto/visual/graficas-visual';
import { Cifra } from '@/app/ui-proto/cifra';
import { CajonForma, CajonUrl, Paginas } from '../viajes/capas-url';
import { Buscador, InsigniaEstado, MarcoViajes } from '../viajes/marco-viajes';
import './unidades.css';
import { VIS_ES, type TrVis } from '../viajes/vis';
import { TR_OPERACION_ES, type TrOperacion } from '@/lib/i18n/operacion_tr';

/** El tono de cada estado de vigencia: vencido y sin dato NO se pintan igual (sin dato no es vigente, es sin verificar). */
const TONO_VIGENCIA: Record<'vencido' | 'por_vencer' | 'vigente' | 'sin_dato', TonoEstado> = {
  vencido: 'bad', por_vencer: 'warn', vigente: 'ok', sin_dato: 'muted',
};

const TONO_ESTADO: Record<string, TonoEstado> = { disponible: 'ok', en_ruta: 'neutral', taller: 'warn', baja: 'muted' };

/** Los estados que `unidad.estado` admite, en palabras de persona. La fuente
 *  es `ESTADOS_UNIDAD` de `operacion.ts` (el mismo dominio que el servidor
 *  valida); aquí solo se re-declara el tipo para no arrastrar ese módulo —con
 *  su `supabaseAdmin`— al bundle del navegador. */
const ESTADO_UNIDAD: Record<string, string> = {
  disponible: 'Disponible',
  en_ruta: 'En ruta',
  taller: 'En taller',
  baja: 'Dada de baja',
};

/**
 * EL REGISTRO DE UNIDADES — el activo que produce el dinero, con los papeles
 * que la ley le exige para poder producirlo.
 *
 * Es el patrón de "vigencias que anclan" aplicado a la unidad, y en carga
 * pesa más: una unidad con la verificación
 * vencida no tiene un pendiente administrativo, tiene un riesgo de multa, de
 * detención y de un seguro que no responde.
 *
 * El motor ya existía entero (`getUnidades`): elige el papel MÁS PRÓXIMO a
 * vencer de los tres y devuelve los días, negativos si ya pasó. Esta pantalla
 * solo lo dice, y lo dice con las mismas palabras que `/dashboard/operadores`
 * usa para las licencias, porque el clasificador es el mismo módulo.
 *
 * SIN DATO NO ES VIGENTE, y por eso tiene su propia pastilla gris y su propio
 * contador: una unidad a la que nadie le capturó la póliza no está en regla,
 * está sin verificar. Pintarla verde es la mentira que el gerente descubriría
 * cuando lo pare un inspector.
 */
/** Lo capturado de una unidad, en la forma cruda que la forma edita. */
function aInicial(u: UnidadRow): UnidadCruda {
  return {
    numeroEconomico: u.numeroEconomico,
    placas: u.placas ?? '',
    marca: u.marca ?? '',
    modelo: u.modelo ?? '',
    anio: u.anio == null ? '' : String(u.anio),
    polizaVence: u.polizaVence ?? '',
    permisoSictVence: u.permisoSictVence ?? '',
    verificacionVence: u.verificacionVence ?? '',
    gpsProveedor: u.gpsProveedor ?? '',
    gpsDeviceId: u.gpsDeviceId ?? '',
  };
}

const INICIAL_VACIO: UnidadCruda = {
  numeroEconomico: '', placas: '', marca: '', modelo: '', anio: '',
  polizaVence: '', permisoSictVence: '', verificacionVence: '',
  gpsProveedor: '', gpsDeviceId: '',
};

/**
 * FE-12 (22-ago-2026): esta vista pintaba TODAS las unidades activas y, por
 * cada una, un `<FormaUnidad>` completo dentro de un `<details>`. Con 5,000
 * unidades eso son 5,000 formularios —ocho `<input>` cada uno— en el HTML de
 * una pantalla donde se edita UNA: megabytes servidos para nada, sin búsqueda
 * ni páginas por las que navegar.
 *
 * Ahora: `?q=` y `?p=` acotan lo que se pinta (`paginarRegistro`), y la forma
 * de edición existe SOLO para la fila que `?editar=<id>` nombra. Las demás
 * llevan un link — que es lo que un `<details>` cerrado siempre debió ser.
 */
export function VistaUnidades({ tr = TR_OPERACION_ES, vis = VIS_ES,
  pag, bajas, totalBajas, conteos, totalActivasConocido, puedeEditar, guardar, cambiarEstado, sufijo, camposOcultos, proveedoresGps,
  patios, patioDelJefe, terminalPorUnidad, editablePorUnidad, cargarUnidades, plantillaCsv, hrefPatios, taller, pestanas,
}: { tr?: TrOperacion; vis?: TrVis;
  /** El bloque del taller (órdenes y rutinas), armado en el servidor; entra como hijo del esqueleto para no quedar fuera del marco. */
  taller?: import('react').ReactNode;
  /** La página del parque ACTIVO, ya cortada y ordenada por la base
   *  (auditoría 24). El `total` y el `filtrados` los CONTÓ la base; el largo
   *  de esta página no es ninguno de los dos. */
  pag: PaginaRegistroUI<UnidadRow>;
  /** Una página de las dadas de baja. NO son todas: ver `totalBajas`. */
  bajas: readonly UnidadRow[];
  /** Cuántas hay dadas de baja EN TOTAL, para no llamar «5» a una lista
   *  topada en 25. */
  totalBajas: number;
  /** El semáforo de papeles sobre la FLOTA ENTERA. `null` = no se pudo
   *  contar, y entonces se pinta «—»: un 0 se leería como una medición. */
  conteos: ConteoVigencias & { activas: number } | null;
  /** ¿Se sabe cuántas unidades activas hay? Cuando no, el pie del filtro no
   *  puede afirmar el «de N» del parque. */
  totalActivasConocido: boolean;
  /** Si se PINTA la captura. La puerta real vive dentro del server action. */
  puedeEditar: boolean;
  guardar: AccionForma;
  /** Mover el estado operativo: taller, baja, o de vuelta a disponible
   *  (auditoría 20, H4). Misma puerta que `guardar`. */
  cambiarEstado: AccionEstado;
  /** El catálogo de rastreo, ya recortado a `{id, nombre}` en el servidor. */
  proveedoresGps: ProveedorGps[];
  /** `?tenant=`/`?vista=`/`?rol=` del superadmin. */
  sufijo: string;
  camposOcultos: Array<[string, string]>;
  /** Los patios de la flota (W2). */
  patios: PatioOpcion[];
  /** El nombre del patio de un jefe CON patio (altas y cargas caen ahí); null = toda la flota. */
  patioDelJefe: string | null;
  /** uuid de unidad → uuid de su patio (null = sin patio). */
  terminalPorUnidad: Record<string, string | null>;
  /** uuid de unidad → ¿cae dentro del alcance del usuario? (un jefe con patio
   *  solo edita las de su patio). Lo decide el servidor con el patio leído de la base. */
  editablePorUnidad: Record<string, boolean>;
  cargarUnidades: AccionImportacion;
  /** El CSV de la plantilla (con BOM), armado en el servidor. */
  plantillaCsv: string;
  hrefPatios: string;
  pestanas?: ItemPestana[];
}) {
  const { t, tp, idioma } = tr;
  const nombrePatio = new Map(patios.map((p) => [p.id, p.nombre] as const));
  // AUDITORÍA 20 (H4): las bajas ya no se pierden. Esta vista SIEMPRE filtró
  // `activo`, así que hasta hoy una unidad inactiva desaparecía de la pantalla
  // sin dejar rastro. Ahora que la baja existe, existe también el camino de
  // vuelta: un camión que se vendió y no se vendió, o una baja tecleada por
  // error, no pueden requerir SQL para deshacerse.
  //
  // AUDITORÍA 24: ni el orden ni el conteo se hacen ya aquí. El orden es el
  // del trabajo —lo vencido primero, sin papeles al final— y lo aplica la
  // base sobre el parque ENTERO; ordenar una página ya cortada solo reordena
  // 25 filas y escondería lo vencido en la página 3. El semáforo cuenta la
  // flota entera por el mismo motivo.
  const hayFiltro = pag.q !== '';
  const vacio = !hayFiltro && pag.filtrados === 0 && totalBajas === 0;

  const hrefUnidad = (id: string | null) => urlRegistro('/dashboard/unidades', sufijo, { q: pag.q || null, p: pag.pagina, editar: id });
  const editada = pag.editando ? pag.filas.find((u) => u.id === pag.editando) : undefined;

  const sd = <SinDato texto={t('vj.sindato')} />;
  // Altas (formulario y carga masiva): cada una en su cajón. Solo se pintan a quien puede; la puerta real está en cada server action.
  const acciones = puedeEditar ? (
    <>
      <CajonForma id="importar" titulo={t('un.carga.titulo')} disparador={t('un.carga.titulo')}>
        <ImportadorMasivo
          entidad="unidades" accion={cargarUnidades} plantillaCsv={plantillaCsv}
          archivoPlantilla="plantilla-unidades.csv"
          columnas={t('un.carga.cols')}
          hrefPatios={hrefPatios} patioDelJefe={patioDelJefe} tope={2_000}
        />
      </CajonForma>
      <CajonForma id="alta" titulo={t('un.alta.titulo')} descripcion={t('un.alta.resumen')} disparador={t('un.alta.titulo')} variante="p" icono="plus">
        <FormaUnidad accion={guardar} inicial={INICIAL_VACIO} idPrefijo="alta" proveedoresGps={proveedoresGps}
          patios={patios} terminalId="" patioFijo={patioDelJefe !== null} />
      </CajonForma>
    </>
  ) : undefined;

  const papeles = (u: UnidadRow) => {
    const v = clasificarVigencia(u.diasAlVencimiento, u.queVence);
    return <InsigniaEstado tono={TONO_VIGENCIA[v.estado]}>{v.rotulo}</InsigniaEstado>;
  };
  const estado = (u: UnidadRow) => <InsigniaEstado tono={TONO_ESTADO[u.estado] ?? 'neutral'}>{ESTADO_UNIDAD[u.estado] ?? u.estado}</InsigniaEstado>;
  const taller_ = (u: UnidadRow) => (u.ordenesAbiertas > 0
    ? <InsigniaEstado tono="warn">{tp('un.orden', u.ordenesAbiertas)}</InsigniaEstado> : <span className="muted">{t('un.sinordenes')}</span>);
  // La FECHA y no «al día»: `gps_visto_en` puede ser de hace tres semanas, y «conectado» a secas taparía justo a la unidad que dejó de reportar.
  const rastreo = (u: UnidadRow) => (u.gpsDeviceId
    ? `${u.gpsProveedor}${u.gpsVistoEn ? t('un.gps.ultima', { fecha: u.gpsVistoEn.slice(0, 10) }) : t('un.gps.ligada')}` : <span className="muted">{t('un.sinrastreo')}</span>);
  // Sin lectura de odómetro NO es 0 km.
  const km = (u: UnidadRow) => (u.kmActual !== null ? `${numero(u.kmActual, idioma)} km` : sd);
  const patio = (u: UnidadRow) => nombrePatio.get(terminalPorUnidad[u.id] ?? '') ?? <span className="muted">{t('un.sinpatio')}</span>;
  const ficha = (u: UnidadRow) => [u.marca, u.modelo, u.anio].filter(Boolean).join(' · ');
  const conPatios = patios.length > 0;
  const noLeyo = t('vj.noleyo');
  const anillo = conteos !== null && conteos.activas > 0 && conteos.vigentes <= conteos.activas ? conteos : null;
  const enlacePagina = (p: number) => urlRegistro('/dashboard/unidades', sufijo, { q: pag.q || null, p, editar: null });
  const puedeCorregir = puedeEditar && editada !== undefined && editablePorUnidad[editada.id];

  return (
    <MarcoViajes titulo={t('un.titulo')} sub={fraseUnidades(conteos, DIAS_AVISO, tr)} acciones={acciones} pestanas={pestanas} tr={tr}>
      {/* «sin dato» y no 0 cuando no se pudo contar: un 0 aquí diría «no hay ninguna vencida». */}
      <FilaKpi>
        <Kpi tono="dark" etiqueta={t('un.cifra.vencidos')} icono="alert" valor={<Cifra valor={conteos?.vencidos} info="unidades.vencidas" />} sub={conteos ? t('un.p.vencidos.sub') : noLeyo} />
        <Kpi etiqueta={t('un.cifra.vencen', { n: DIAS_AVISO })} icono="clock" valor={<Cifra valor={conteos?.porVencer} info="unidades.por_vencer" />} sub={conteos ? t('un.p.vencen.sub') : noLeyo} />
        <Kpi etiqueta={t('un.cifra.enregla')} icono="checkc" valor={<Cifra valor={conteos?.vigentes} info="unidades.en_regla" />} sub={conteos ? t('un.p.enregla.sub', { n: numero(conteos.activas, idioma) }) : noLeyo} />
        <Kpi etiqueta={t('un.cifra.sinpapeles')} icono="doc" valor={<Cifra valor={conteos?.sinDato} info="unidades.sin_papeles" />} sub={conteos ? t('un.p.sinpapeles.sub') : noLeyo} />
      </FilaKpi>

      {anillo ? (
        <Tarjeta clase="mt" titulo={vis.t('un.anillo')}>
          <Anillo hecho={anillo.vigentes} total={anillo.activas} lado={112} aria={vis.t('un.anillo')}
            sub={<><p>{vis.t('un.anillo.sub', { n: numero(anillo.vigentes, idioma), total: numero(anillo.activas, idioma) })}</p><p className="muted sm">{t('un.nota.papel')}</p></>} />
        </Tarjeta>
      ) : null}

      <div className="toolbar mt">
        {anillo ? null : <span className="muted sm">{t('un.nota.papel')}</span>}
        <span className="sp" />
        <Buscador accion="/dashboard/unidades" valor={pag.q} etiqueta={t('un.p.buscar')} placeholder={t('un.p.buscar.ph')} ocultos={camposOcultos} />
      </div>
      <Tarjeta variante="flush" etiqueta={t('un.tabla.etiqueta')}>
        <Tabla etiqueta={t('un.tabla.etiqueta')}
          columnas={[
            { titulo: t('un.col.unidad') }, ...(conPatios ? [{ titulo: t('un.col.patio') }] : []), { titulo: t('un.col.estado') }, { titulo: t('un.col.papeles') },
            { titulo: t('un.col.taller') }, { titulo: 'Km', num: true }, { titulo: t('un.p.ultima') },
          ]}
          vacio={vacio ? { titulo: t('un.vacio.titulo'), sub: `${t('un.vacio.nota')}${puedeEditar ? t('un.vacio.manual') : ''}`, icono: 'truck' }
            : { titulo: t('un.vacio.sincoincidencias'), sub: hayFiltro ? t('un.vacio.busqueda', { q: pag.q }) : undefined, icono: 'truck' }}
          filas={pag.filas.map((u) => ({
            clave: u.id, href: hrefUnidad(u.id),
            celdas: [
              <span key="u" className="rv-un__ficha"><b>{u.numeroEconomico}</b>{u.placas ? <span className="vj-op"> · {u.placas}</span> : null}{ficha(u) ? <span className="vj-sub">{ficha(u)}</span> : null}</span>,
              ...(conPatios ? [patio(u)] : []),
              estado(u), papeles(u), taller_(u), km(u), u.gpsDeviceId && u.gpsVistoEn ? fechaMx(u.gpsVistoEn, idioma) : rastreo(u),
            ],
          }))} />
      </Tarjeta>
      {pag.filas.length > 0 ? (
        <div className="vj-pie">
          <span className="muted sm">
            {hayFiltro
              // Si no se pudo contar el parque entero, el «de N» sería un número inventado: se dice.
              ? (totalActivasConocido ? t('un.p.coinciden', { n: numero(pag.filtrados, idioma), total: numero(pag.total, idioma) }) : t('un.aviso.parque'))
              : t('viajes.pie.de', { n: numero(pag.filas.length, idioma), total: numero(pag.total, idioma) })}
          </span>
          <span className="sp" />
          <Paginas anterior={pag.pagina > 1 ? enlacePagina(pag.pagina - 1) : null} siguiente={pag.pagina < pag.paginas ? enlacePagina(pag.pagina + 1) : null} />
        </div>
      ) : null}

      {editada ? (
        <CajonUrl key={editada.id} titulo={t('un.p.ficha', { eco: editada.numeroEconomico })} ancho={puedeCorregir ? 640 : 480} hrefCerrar={hrefUnidad(null)}>
          <dl className="kv">
            <dt>{t('un.p.placas')}</dt><dd>{editada.placas || sd}</dd>
            <dt>{t('un.p.vehiculo')}</dt><dd>{ficha(editada) || sd}</dd>
            {conPatios ? <><dt>{t('un.col.patio')}</dt><dd>{patio(editada)}</dd></> : null}
            <dt>{t('un.col.estado')}</dt><dd>{estado(editada)}</dd>
            <dt>{t('un.col.papeles')}</dt><dd>{papeles(editada)}</dd>
            <dt>{t('un.col.taller')}</dt><dd>{taller_(editada)}</dd>
            <dt>Km</dt><dd>{km(editada)}</dd>
            <dt>{t('un.col.rastreo')}</dt><dd>{rastreo(editada)}</dd>
          </dl>
          {puedeCorregir ? (
            <>
              {/* El estado operativo es una acción de un clic sobre un hecho del mundo («se fue al taller»), no un campo del formulario. */}
              <AccionesEstadoUnidad accion={cambiarEstado} unidadId={editada.id} estado={editada.estado} numeroEconomico={editada.numeroEconomico} />
              <h3 className="vj-h">{t('un.corregir', { eco: editada.numeroEconomico })}</h3>
              <FormaUnidad accion={guardar} id={editada.id} inicial={aInicial(editada)} idPrefijo={`u-${editada.id}`}
                proveedoresGps={proveedoresGps} gpsVistoEn={editada.gpsVistoEn}
                patios={patios} terminalId={terminalPorUnidad[editada.id] ?? ''} patioFijo={patioDelJefe !== null} />
            </>
          ) : null}
        </CajonUrl>
      ) : null}

      {vacio && puedeEditar ? (
        <div className="row mt"><BotonEnlace href={urlRegistro('/dashboard/unidades', sufijo, { abrir: 'alta' })}>{t('un.alta.titulo')}</BotonEnlace></div>
      ) : null}

      {/* LAS QUE YA NO ESTÁN EN EL PARQUE: aparte y al final. No cuentan arriba ni se ofrecen en Despacho, pero SE VEN: su historial sigue completo. */}
      {totalBajas > 0 ? (
        <Tarjeta clase="mt" titulo={t('un.bajas', { n: numero(totalBajas, idioma) })}>
          <p className="vj-nota mb">{t('un.bajas.nota')}</p>
          <Lista etiqueta={t('un.bajas', { n: numero(totalBajas, idioma) })}>
            {bajas.map((u) => (
              <FilaLista key={u.id} icono="truck" titulo={<>{u.numeroEconomico}{u.placas ? <span className="vj-op"> · {u.placas}</span> : null}</>} sub={ficha(u) || undefined}
                fin={puedeEditar && editablePorUnidad[u.id] ? <ReactivarUnidad accion={cambiarEstado} unidadId={u.id} /> : null} />
            ))}
          </Lista>
        </Tarjeta>
      ) : null}

      {taller}
    </MarcoViajes>
  );
}
