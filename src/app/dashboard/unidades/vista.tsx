import Link from 'next/link';
import { fraseUnidades } from '../frases-operacion';
import type { UnidadRow, UnidadCruda } from '@/lib/likida/operacion';
import { clasificarVigencia, DIAS_AVISO, type ConteoVigencias } from '@/lib/likida/vigencias';
import { fechaMx, numero } from '@/lib/formato';
import { urlRegistro, type PaginaRegistroUI } from '../paginar-registro';
import { FormaUnidad, type AccionForma, type ProveedorGps, type PatioOpcion } from './forma';
import { ImportadorMasivo, type AccionImportacion } from '../importador-masivo';
import { AccionesEstadoUnidad, ReactivarUnidad, type AccionEstado } from './estado';
import type { TonoEstado } from '../agentes/piezas';
import { BotonEnlace, FilaKpi, FilaLista, Kpi, Lista, SinDato, Tarjeta, Vacio, type ItemPestana } from '@/app/ui-proto/piezas';
import { EscenarioVehiculo } from '@/app/ui-proto/visual/vehiculo';
import { EscenaElegida } from './escena';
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

/** Días de `hoy` a una fecha capturada; `null` si no hay fecha o no se puede interpretar (nunca 0: sería «vence hoy»). */
function diasA(hoy: string, fecha: string | null): number | null {
  const ms = Date.parse(`${(fecha ?? '').slice(0, 10)}T12:00:00Z`) - Date.parse(`${hoy}T12:00:00Z`);
  return Number.isNaN(ms) ? null : Math.round(ms / 86_400_000);
}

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
  pag, elegida, hoy, bajas, totalBajas, conteos, totalActivasConocido, puedeEditar, guardar, cambiarEstado, sufijo, camposOcultos, proveedoresGps,
  patios, patioDelJefe, terminalPorUnidad, editablePorUnidad, cargarUnidades, plantillaCsv, hrefPatios, taller, pestanas,
}: { tr?: TrOperacion; vis?: TrVis;
  /** El bloque del taller (órdenes y rutinas), armado en el servidor; entra como hijo del esqueleto para no quedar fuera del marco. */
  taller?: import('react').ReactNode;
  /** La página del parque ACTIVO, ya cortada y ordenada por la base
   *  (auditoría 24). El `total` y el `filtrados` los CONTÓ la base; el largo
   *  de esta página no es ninguno de los dos. */
  pag: PaginaRegistroUI<UnidadRow>;
  /** El id de la unidad del escenario, ya saneado contra las filas de esta página. */
  elegida: string | null;
  /** El día de México (`YYYY-MM-DD`) contra el que se cuentan los vencimientos. */
  hoy: string;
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
  /** uuid de unidad → uuid de su patio (null = sin patio; ausente = no se pudo leer). */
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
  const hrefElegir = (id: string) => urlRegistro('/dashboard/unidades', sufijo, { q: pag.q || null, p: pag.pagina, unidad: id });
  const actual = pag.filas.find((u) => u.id === elegida) ?? pag.filas[0];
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

  // `clasificarVigencia` redacta en español (también para avisos y correos); en otro idioma la lista dice lo mismo con los textos de la ficha.
  const rotuloTraducido = (u: UnidadRow) => {
    const d = u.diasAlVencimiento;
    if (d === null) return t('un.cifra.sinpapeles');
    // El mismo criterio de `getUnidades`: el papel con la fecha más próxima de los tres.
    const [papel] = ([[u.polizaVence, vis.t('un.pap.poliza')], [u.permisoSictVence, vis.t('un.pap.sict')], [u.verificacionVence, vis.t('un.pap.verificacion')]] as const)
      .filter(([f]) => f).sort(([a], [b]) => (a! < b! ? -1 : 1)).map(([, nombre]) => nombre);
    const n = { n: numero(Math.abs(d), idioma) };
    return `${papel ?? ''}: ${d === 0 ? vis.t('un.pap.hoy') : d < 0 ? vis.tp('un.pap.vencido', -d, n) : vis.tp('un.pap.vence', d, n)}`;
  };
  const papeles = (u: UnidadRow) => {
    const v = clasificarVigencia(u.diasAlVencimiento, u.queVence);
    return <InsigniaEstado tono={TONO_VIGENCIA[v.estado]}>{idioma === 'es' ? v.rotulo : rotuloTraducido(u)}</InsigniaEstado>;
  };
  const estado = (u: UnidadRow) => <InsigniaEstado tono={TONO_ESTADO[u.estado] ?? 'neutral'}>{u.estado in ESTADO_UNIDAD ? vis.t(`un.estado.${u.estado as 'disponible' | 'en_ruta' | 'taller' | 'baja'}`) : u.estado}</InsigniaEstado>;
  const taller_ = (u: UnidadRow) => (u.ordenesAbiertas > 0
    ? <InsigniaEstado tono="warn">{tp('un.orden', u.ordenesAbiertas)}</InsigniaEstado> : <span className="muted">{t('un.sinordenes')}</span>);
  // La FECHA y no «al día»: `gps_visto_en` puede ser de hace tres semanas, y «conectado» a secas taparía justo a la unidad que dejó de reportar.
  const rastreo = (u: UnidadRow) => (u.gpsDeviceId
    ? `${u.gpsProveedor}${u.gpsVistoEn ? t('un.gps.ultima', { fecha: fechaMx(u.gpsVistoEn, idioma) }) : t('un.gps.ligada')}` : <span className="muted">{t('un.sinrastreo')}</span>);
  // Sin lectura de odómetro NO es 0 km.
  const km = (u: UnidadRow) => (u.kmActual !== null ? `${numero(u.kmActual, idioma)} km` : sd);
  // Ausente del mapa, o un patio que no está en la lista: no se sabe cuál es, y no es «sin patio».
  const patioIlegible = (u: UnidadRow) => { const id = terminalPorUnidad[u.id]; return id === undefined || (id !== null && !nombrePatio.has(id)); };
  const patio = (u: UnidadRow) => nombrePatio.get(terminalPorUnidad[u.id] ?? '') ?? <span className="muted">{patioIlegible(u) ? t('vj.noleyo') : t('un.sinpatio')}</span>;
  const ficha = (u: UnidadRow) => [u.marca, u.modelo, u.anio].filter(Boolean).join(' · ');
  const conPatios = patios.length > 0;
  const noLeyo = t('vj.noleyo');
  // Si nadie en la página tiene papeles se dice una vez arriba, no en cada renglón.
  const nadieConPapeles = pag.filas.every((u) => u.diasAlVencimiento === null);

  /** Un papel con su fecha: el estado se escribe con palabras y la fecha va completa. */
  const papel = (nombre: string, fecha: string | null) => {
    const dias = diasA(hoy, fecha);
    if (dias === null) return null;
    const estadoPapel = clasificarVigencia(dias, nombre).estado;
    const n = Math.abs(dias);
    const texto = dias < 0 ? vis.tp('un.pap.vencido', n, { n: numero(n, idioma) }) : dias === 0 ? vis.t('un.pap.hoy')
      : estadoPapel === 'por_vencer' ? vis.tp('un.pap.vence', n, { n: numero(n, idioma) }) : vis.t('un.pap.vigente');
    return { nombre, fecha: fechaMx((fecha ?? '').slice(0, 10), idioma), insignia: <InsigniaEstado tono={TONO_VIGENCIA[estadoPapel]}>{texto}</InsigniaEstado> };
  };

  const escenario = (u: UnidadRow) => {
    const tres = [
      { nombre: vis.t('un.pap.poliza'), fecha: u.polizaVence }, { nombre: vis.t('un.pap.sict'), fecha: u.permisoSictVence }, { nombre: vis.t('un.pap.verificacion'), fecha: u.verificacionVence },
    ].map((p) => ({ nombre: p.nombre, papel: papel(p.nombre, p.fecha) }));
    const capturados = tres.flatMap((p) => (p.papel ? [p.papel] : []));
    const falta = [
      ...(u.placas ? [] : [vis.t('un.falta.placas')]), ...(u.marca || u.modelo ? [] : [vis.t('un.falta.vehiculo')]),
      ...tres.filter((p) => !p.papel).map((p) => p.nombre), ...(u.gpsDeviceId ? [] : [vis.t('un.falta.gps')]),
    ];
    const corrige = puedeEditar && editablePorUnidad[u.id];
    const sub = [u.placas, ficha(u)].filter(Boolean).join(' · ');
    return (
      <EscenarioVehiculo key={u.id} prioridad etiqueta={vis.t('un.esc')} titulo={u.numeroEconomico} sub={sub || vis.t('un.esc.solo')}
        estado={(
          <>
            {estado(u)}
            <BotonEnlace href={hrefUnidad(u.id)} tam="sm" variante={corrige && falta.length > 0 ? 'p' : 's'}>
              {vis.t(!corrige ? 'un.verficha' : falta.length > 0 ? 'un.completar' : 'un.corregir.corto')}</BotonEnlace>
          </>
        )}
        datos={[
          ...(conPatios ? [{ etiqueta: t('un.col.patio'), valor: patio(u) }] : []),
          { etiqueta: t('un.col.taller'), valor: taller_(u) },
          { etiqueta: 'Km', valor: km(u) },
          // Sin GPS ligado no se repite aquí: sale en «Falta capturar».
          ...(u.gpsDeviceId ? [{ etiqueta: t('un.p.ultima'), valor: u.gpsVistoEn ? fechaMx(u.gpsVistoEn, idioma) : vis.t('un.gps.espera') }] : []),
        ]}
        lateral={(
          <>
            {capturados.length > 0 ? (
              <div className="rv-un__bloque">
                <h3>{t('un.col.papeles')}</h3>
                <ul className="rv-un__papeles">
                  {capturados.map((p) => <li key={p.nombre}><span><b>{p.nombre}</b><span className="muted sm">{p.fecha}</span></span>{p.insignia}</li>)}
                </ul>
              </div>
            ) : null}
            {falta.length > 0 ? (
              <div className="rv-un__bloque">
                <h3>{vis.t('un.falta')}</h3>
                <ul className="rv-un__falta">{falta.map((f) => <li key={f}>{f}</li>)}</ul>
                {capturados.length < tres.length ? <p className="muted sm">{vis.t('un.falta.nota')}</p> : null}
              </div>
            ) : null}
          </>
        )} />
    );
  };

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

      {pag.filas.length === 0 ? (
        <>
          {hayFiltro ? <div className="toolbar mt"><span className="sp" />
            <Buscador accion="/dashboard/unidades" valor={pag.q} etiqueta={t('un.p.buscar')} placeholder={t('un.p.buscar.ph')} ocultos={camposOcultos} /></div> : null}
          <Tarjeta clase="mt" etiqueta={t('un.tabla.etiqueta')}>
            {vacio ? <Vacio titulo={t('un.vacio.titulo')} sub={`${t('un.vacio.nota')}${puedeEditar ? t('un.vacio.manual') : ''}`} icono="truck">
                {puedeEditar ? <BotonEnlace href={urlRegistro('/dashboard/unidades', sufijo, { abrir: 'alta' })}>{t('un.alta.titulo')}</BotonEnlace> : null}
              </Vacio>
              : <Vacio titulo={t('un.vacio.sincoincidencias')} sub={hayFiltro ? t('un.vacio.busqueda', { q: pag.q }) : undefined} icono="truck" />}
          </Tarjeta>
        </>
      ) : (
        <div className="rv-un__par mt">
          <div className="rv-un__lado">
            <section className="rv-un__lista" aria-label={t('un.tabla.etiqueta')}>
              <div className="rv-un__lista-cab">
                <Buscador accion="/dashboard/unidades" valor={pag.q} etiqueta={t('un.p.buscar')} placeholder={t('un.p.buscar.ph')} ocultos={camposOcultos} />
                <p className="muted sm">{nadieConPapeles ? vis.t('un.lista.sinpapeles') : t('un.nota.papel')}</p>
              </div>
              <ul className="rv-un__filas">
                {pag.filas.map((u) => (
                  <li key={u.id}>
                    <Link href={hrefElegir(u.id)} scroll={false} prefetch={false} aria-current={u.id === actual?.id ? 'true' : undefined} className="rv-un__fila">
                      <span className="rv-un__linea"><span className="rv-un__eco"><b>{u.numeroEconomico}</b>{u.placas ? <span className="vj-op"> · {u.placas}</span> : null}</span>{estado(u)}</span>
                      {nadieConPapeles && u.ordenesAbiertas === 0 ? null : (
                        <span className="rv-un__linea">{nadieConPapeles ? null : papeles(u)}{u.ordenesAbiertas > 0 ? taller_(u) : null}</span>
                      )}
                    </Link>
                  </li>
                ))}
              </ul>
              <div className="rv-un__lista-pie">
                <span className="muted sm">
                  {hayFiltro
                    // Si no se pudo contar el parque entero, el «de N» sería un número inventado: se dice.
                    ? (totalActivasConocido ? t('un.p.coinciden', { n: numero(pag.filtrados, idioma), total: numero(pag.total, idioma) }) : t('un.aviso.parque'))
                    : t('viajes.pie.de', { n: numero(pag.filas.length, idioma), total: numero(pag.total, idioma) })}
                </span>
                <Paginas anterior={pag.pagina > 1 ? enlacePagina(pag.pagina - 1) : null} siguiente={pag.pagina < pag.paginas ? enlacePagina(pag.pagina + 1) : null} />
              </div>
            </section>
          </div>
          {actual ? <EscenaElegida id={actual.id}>{escenario(actual)}</EscenaElegida> : null}
        </div>
      )}

      {editada ? (
        <CajonUrl key={editada.id} titulo={t('un.p.ficha', { eco: editada.numeroEconomico })} ancho={puedeCorregir ? 640 : 480} hrefCerrar={hrefElegir(editada.id)}>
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
                patios={patioIlegible(editada) ? [] : patios} terminalId={terminalPorUnidad[editada.id] ?? ''} patioFijo={patioDelJefe !== null} />
            </>
          ) : null}
        </CajonUrl>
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
