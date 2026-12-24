// Generación de avisos desde el programa de despacho (T-A4-17).
//
// c90787e0 21:33: «si quedamos que un embarque sale hoy a las 10:00, mándame a las 7:00 la información del tractor
// asignado». Esta pasada recorre las filas visibles de hoy y de las próximas 48 h, decide cuáles están LISTAS
// (T-A4-13), las resuelve a cliente/unidad/caja/operador (T-A4-11), compone el texto (T-A4-14, con la política de
// privacidad de T-A4-12) y deja un `vigia_aviso` en la bandeja (0797).
//
// QUÉ NO HACE: no envía nada a nadie. Solo crea avisos. Sin fila de configuración o con `habilitado=false` la pasada
// no hace nada (falla cerrado). Sin destinatario resuelto el aviso queda `sin_destinatario`, visible, no se pierde.
//
// Reglas de tiempo (con `horas_antes_cita` = N y cita C):
//  - ahora < C − N h  → todavía no se genera (`muyTemprano`).
//  - ahora > C        → ya no se genera (`citaPasada`): avisar el equipo de un viaje que ya salió no sirve.
//  - cita sin hora («DIRECTO», o ausente) o N = null → se genera en cuanto la fila está lista.
//
// Idempotencia: una fila que ya tiene CUALQUIER aviso (incluido uno descartado o sin destinatario) no vuelve a generar
// aquí; el cambio de contenido es reenvío (T-A4-18). Si dos pasadas compiten, el único (flota, fila, huella) de la 0797
// hace ganar a la primera y la otra cuenta un `duplicado`, no un error.
//
// Acotada: a lo sumo `TOPE_FILAS_POR_PASADA` filas se procesan (resolver + componer + insertar) por pasada; las listas
// de más se cuentan en `omitidas` y `acotada=true` (la siguiente pasada las toma). El recorrido de lectura también
// tiene tope (`TOPE_FILAS_LEIDAS`) y se declara si lo alcanza.
// Logs: solo un resumen de contadores `vigia.aviso.generado` (T-A4-42). Nada del programa ni de los avisos (texto, cliente,
// operador, teléfono, placas) sale a ningún registro.

import { TZ_MX, diaEnZona } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { componerAviso, type ConfigCompositor } from './compositor';
import {
  evaluarListo, type ConfigListo, type FilaParaListo, type TipoSeccionAviso,
} from './listo';
import {
  CAMPOS_SENSIBLES, camposVisibles, filtrarOperador, type CampoAviso, type PoliticaPrivacidad,
} from './privacidad';
import {
  AvisoSinMigrar, PAGINA_FILAS, type ConfigAviso, type FilaDelPrograma, type NuevoAviso, type RepoAviso,
} from './repo';
import { resolverDestinatario, resolverFila, type DepsResolver, type FilaResuelta, type OperadorResuelto } from './resolver';
import type { ContextoAutonomia } from './politica';
import type { Ccp, Transito } from '../programa/normalizar';

export const TOPE_FILAS_POR_PASADA = 200;
export const TOPE_FILAS_LEIDAS = 5_000;
export const VENTANA_HORAS = 48;

const CCP_VALIDOS: readonly Ccp[] = ['listo', 'despachado', 'pend_reque', 'pend_ccp', 'falta_complemento', 'vacio', 'desconocido'];
const TIPOS_VALIDOS: readonly TipoSeccionAviso[] = ['IMPORTACION', 'EXPORTACION', 'CANCELACIONES', 'DOMESTICO', 'MOV_VACIO'];

export interface DepsGenerar {
  repo: RepoAviso;
  /** Accesos de la flota a resolver; su `tenantId` debe ser el de la pasada. */
  resolver: DepsResolver;
  politica?: PoliticaPrivacidad | null;
  /** Lee la política al empezar la pasada (gana a `politica`). Si lanza, la flota no arma nada: sin saber qué se puede decir, no se dice. */
  cargarPolitica?: () => Promise<PoliticaPrivacidad | null>;
  /** `true` = ya no hay tiempo en esta corrida: se deja de trabajar entre fila y fila y la siguiente pasada sigue. */
  sinTiempo?: () => boolean;
  compositor?: ConfigCompositor;
  /**
   * ¿Puede ESTE aviso salir solo? Lo decide la política de T-A4-20 (`crearAutonomoPermitido` en `politica.ts`):
   * confirmaciones sin editar por cliente, aviso completo, kill switches. Sin esta función el valor es «no»: aun con
   * `modo='autonomo'` el aviso queda pendiente de confirmación.
   */
  autonomoPermitido?: (tenantId: string, ctx?: ContextoAutonomia) => Promise<boolean>;
}

export interface ResultadoGeneracion {
  /** `apagado` = sin fila de config o `habilitado=false`; `sin_migrar` = la 0797 no está en la base. */
  estado: 'ok' | 'apagado' | 'sin_migrar';
  /** Filas leídas de la ventana. */
  leidas: number;
  /** Filas que ya tenían algún aviso. */
  yaTenian: number;
  noListas: number;
  muyTemprano: number;
  citaPasada: number;
  creados: number;
  pendientesConfirmacion: number;
  aprobados: number;
  sinDestinatario: number;
  /** Otra pasada ganó el mismo aviso (huella o versión repetida). */
  duplicados: number;
  /** Listas que no se procesaron por el tope de la pasada. */
  omitidas: number;
  /** A37-A4-02: copias del MISMO servicio (otra terminal por un typo) que no generaron un segundo aviso. */
  repetidasPorClave: number;
  /** Servicios de antes de encender el armado: no se avisan hacia atrás. */
  anteriores?: number;
  /** Avisos `sin_destinatario` que ya tienen a quién ir (se ligó el cliente o se dio de alta el contacto). */
  recuperados?: number;
  /** true si se alcanzó algún tope (de proceso, de lectura o de tiempo). */
  acotada: boolean;
}

function vacio(estado: ResultadoGeneracion['estado']): ResultadoGeneracion {
  return {
    estado, leidas: 0, yaTenian: 0, noListas: 0, muyTemprano: 0, citaPasada: 0, creados: 0,
    pendientesConfirmacion: 0, aprobados: 0, sinDestinatario: 0, duplicados: 0, omitidas: 0, repetidasPorClave: 0, anteriores: 0, recuperados: 0, acotada: false,
  };
}

/** AAAA-MM-DD de un instante en una zona IANA. */
export function fechaLocal(instante: Date, zona: string): string {
  return diaEnZona(instante, zona);
}

export function zonaValida(zona: string): boolean {
  try { diaEnZona(new Date(0), zona); return true; } catch { return false; }
}

/** Traduce la configuración guardada a la de `evaluarListo`. Lo vacío o desconocido cae al valor por defecto. */
export function configListoDe(c: ConfigAviso): Partial<ConfigListo> {
  const ccp = c.ccpListos.map((x) => x.trim().toLowerCase()).filter((x): x is Ccp => (CCP_VALIDOS as readonly string[]).includes(x));
  const secciones = c.secciones.map((x) => x.trim().toUpperCase()).filter((x): x is TipoSeccionAviso => (TIPOS_VALIDOS as readonly string[]).includes(x));
  const out: Partial<ConfigListo> = { exigirTransito: c.exigirTransito };
  if (ccp.length > 0) out.ccpListos = ccp;
  if (secciones.length > 0) out.secciones = secciones;
  return out;
}

type Tiempo = 'ahora' | 'muy_temprano' | 'cita_pasada';

/** Dónde está `ahora` respecto de la ventana de aviso de la cita. */
export function evaluarTiempo(citaEn: string | null, horasAntes: number | null, ahora: Date): Tiempo {
  if (!citaEn) return 'ahora';
  const cita = Date.parse(citaEn);
  if (Number.isNaN(cita)) return 'ahora';
  const t = ahora.getTime();
  if (t > cita) return 'cita_pasada';
  if (horasAntes != null && t < cita - horasAntes * 3_600_000) return 'muy_temprano';
  return 'ahora';
}

/**
 * ¿El servicio es de antes de encender el armado? Con cita legible decide la cita (`evaluarTiempo` descarta la que ya pasó). Sin cita
 * no se sabe si ya salió: si la fila ya estaba en el programa y su día no es posterior al de encender, no se avisa hacia atrás.
 */
export function esAnteriorAlArmado(f: Pick<FilaDelPrograma, 'fecha' | 'citaEn' | 'primeraVez'>, armarDesde: string | null | undefined, zona: string): boolean {
  if (!armarDesde || (f.citaEn && !Number.isNaN(Date.parse(f.citaEn)))) return false;
  const corte = new Date(armarDesde);
  if (f.fecha > fechaLocal(corte, zona)) return false;
  return !f.primeraVez || !(Date.parse(f.primeraVez) > corte.getTime());
}

/**
 * Los `sin_destinatario` de la ventana que YA tienen a quién ir vuelven a esperar confirmación (nunca se aprueban solos). El texto se
 * compuso sin saber el cliente: si la política de ese cliente oculta algo de lo que lleva, el aviso se queda donde está.
 */
async function recuperarSinDestinatario(
  tenantId: string, filas: readonly FilaDelPrograma[], horasAntes: number | null, ahora: Date, deps: DepsGenerar,
): Promise<number> {
  const { repo } = deps;
  if (!repo.sinDestinatario || !repo.asignarDestinatario || filas.length === 0) return 0;
  const porId = new Map(filas.map((f) => [f.id, f]));
  let n = 0;
  for (const a of await repo.sinDestinatario(tenantId, [...porId.keys()])) {
    if (deps.sinTiempo?.()) break;
    const fila = porId.get(a.filaId);
    if (!fila || evaluarTiempo(fila.citaEn, horasAntes, ahora) === 'cita_pasada') continue;
    const d = await resolverDestinatario(fila, deps.resolver);
    if (!d.clienteId || !d.contacto) continue;
    const visibles: ReadonlySet<string> = camposVisibles(deps.politica, d.clienteId);
    const lleva = Array.isArray(a.datos.campos) ? a.datos.campos.map(String) : null;
    if (!lleva || lleva.some((c) => !visibles.has(c))) continue;
    const faltantes = (Array.isArray(a.datos.faltantes) ? a.datos.faltantes.map(String) : [])
      .filter((x) => x !== 'sin_cliente' && x !== 'cliente_ambiguo' && x !== 'sin_contacto');
    if (await repo.asignarDestinatario(tenantId, a.id, d.clienteId, { ...a.datos, faltantes })) n++;
  }
  return n;
}

function paraListo(f: FilaDelPrograma): FilaParaListo {
  return { tipo: f.tipo as TipoSeccionAviso, caja: f.caja, unidad: f.unidad, ccp: f.ccp as Ccp, transito: f.transito as Transito };
}

function fuentes(r: FilaResuelta): Record<string, string> {
  const o: Record<string, string> = {};
  if (r.unidad?.fuentePlacas) o.placas_unidad = r.unidad.fuentePlacas;
  if (r.caja?.fuentePlacas) o.placas_caja = r.caja.fuentePlacas;
  if (r.caja?.fuenteEstado) o.estado_caja = r.caja.fuenteEstado;
  if (r.operador) o.operador = r.operador.fuente;
  return o;
}

/** Valor de una sola línea; `null` si queda vacío. */
function limpio(v: string | null | undefined): string | null {
  if (v == null) return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t === '' ? null : t;
}

/**
 * Lo que el cliente VE en el aviso, campo por campo (T-A4-18): es la base contra la que se detecta que algo cambió y el
 * «antes» de un reenvío. Solo campos visibles y nunca los sensibles (licencia, vigencia, teléfono): esos no se guardan
 * en `datos` aunque una política los habilite. `operador` ya viene filtrado por privacidad.
 */
export function valoresDeAviso(
  fila: { caja?: string | null; unidad?: string | null },
  resuelto: Pick<FilaResuelta, 'unidad' | 'caja'>,
  operador: OperadorResuelto | null,
  visibles: ReadonlySet<CampoAviso>,
): Partial<Record<CampoAviso, string | null>> {
  const todos: Partial<Record<CampoAviso, string | null>> = {
    caja: limpio(resuelto.caja?.numero) ?? limpio(fila.caja),
    placas_caja: limpio(resuelto.caja?.placas),
    estado_caja: limpio(resuelto.caja?.estado),
    unidad: limpio(resuelto.unidad?.numero) ?? limpio(fila.unidad),
    placas_unidad: limpio(resuelto.unidad?.placas),
    operador_nombre: limpio(operador?.nombre),
  };
  const out: Partial<Record<CampoAviso, string | null>> = {};
  for (const [campo, v] of Object.entries(todos) as Array<[CampoAviso, string | null]>) {
    if (visibles.has(campo) && !CAMPOS_SENSIBLES.includes(campo)) out[campo] = v;
  }
  return out;
}

/**
 * Estado con el que nace un aviso (o un reenvío). Sin destinatario → `sin_destinatario`. Con destinatario →
 * `pendiente_confirmacion`, salvo modo autónomo Y permiso de T-A4-20: solo entonces `aprobado`. El modo `confirmar`
 * jamás aprueba.
 */
export async function estadoSegunModo(
  tenantId: string, config: ConfigAviso, hayDestinatario: boolean, deps: Pick<DepsGenerar, 'autonomoPermitido'>,
  ctx?: ContextoAutonomia,
): Promise<NuevoAviso['estado']> {
  if (!hayDestinatario) return 'sin_destinatario';
  if (config.modo === 'autonomo' && deps.autonomoPermitido && (await deps.autonomoPermitido(tenantId, ctx))) return 'aprobado';
  return 'pendiente_confirmacion';
}

async function armarAviso(
  tenantId: string, fila: FilaDelPrograma, config: ConfigAviso, motivoListo: string, deps: DepsGenerar, ahora: Date,
): Promise<NuevoAviso> {
  const resuelto = await resolverFila(
    { cliente: fila.cliente, consignatario: fila.consignatario, caja: fila.caja, unidad: fila.unidad, filaId: fila.id, fecha: fila.fecha },
    deps.resolver,
  );
  const visibles: ReadonlySet<CampoAviso> = camposVisibles(deps.politica, resuelto.clienteId);
  // Doble defensa: el operador se filtra aquí y el compositor vuelve a filtrar por `visibles`.
  const operador = filtrarOperador(resuelto.operador, visibles);
  const c = componerAviso({
    fila: { caja: fila.caja, unidad: fila.unidad },
    resuelto: { unidad: resuelto.unidad, caja: resuelto.caja, operador },
    visibles, version: 1, config: deps.compositor,
  });

  const destinatario = resuelto.estadoCliente === 'resuelto' && resuelto.clienteId !== null && resuelto.contacto !== null;
  const estado = await estadoSegunModo(tenantId, config, destinatario, deps, {
    clienteId: resuelto.clienteId, completo: c.pendientes.length === 0, esReenvio: false, cambioOperador: false,
  });

  const motivo = destinatario
    ? motivoListo
    : `sin destinatario (${resuelto.faltantes.filter((x) => x === 'sin_cliente' || x === 'cliente_ambiguo' || x === 'sin_contacto').join(', ') || 'sin contacto'}); ${motivoListo}`;

  return {
    filaId: fila.id,
    clienteId: resuelto.clienteId,
    version: 1,
    huella: c.huella,
    estado,
    canal: config.canalDefault,
    texto: c.texto,
    // Solo QUÉ campos entraron y de dónde salió cada uno; ni teléfonos ni licencias.
    datos: {
      via: 'proxy',
      tipo: 'inicial',
      valores: valoresDeAviso(fila, resuelto, operador, visibles),
      seccion: fila.tipo,
      cita: fila.citaEn,
      campos: [...visibles].sort(),
      pendientes: c.pendientes,
      fuentes: fuentes(resuelto),
      faltantes: resuelto.faltantes,
    },
    motivo: motivo.length > 200 ? `${motivo.slice(0, 199)}…` : motivo,
    aprobadoEn: estado === 'aprobado' ? ahora.toISOString() : null,
  };
}

export async function generarAvisos(tenantId: string, ahora: Date, entrada: DepsGenerar): Promise<ResultadoGeneracion> {
  let deps = entrada;
  if (deps.resolver.tenantId !== tenantId) {
    throw new Error('generarAvisos: el resolver pertenece a otra flota');
  }

  let config: ConfigAviso | null;
  try {
    config = await deps.repo.leerConfig(tenantId);
  } catch (e) {
    if (e instanceof AvisoSinMigrar) return vacio('sin_migrar');
    throw e;
  }
  if (!config || !config.habilitado) return vacio('apagado');
  if (deps.cargarPolitica) deps = { ...deps, politica: await deps.cargarPolitica() };

  const zona = zonaValida(config.zona) ? config.zona : TZ_MX;
  const desde = fechaLocal(ahora, zona);
  const hasta = fechaLocal(new Date(ahora.getTime() + VENTANA_HORAS * 3_600_000), zona);
  const cfgListo = configListoDe(config);
  const r = vacio('ok');

  // Se lee toda la ventana (acotada) ANTES de decidir: las copias de un mismo servicio pueden caer en páginas distintas.
  const todas: FilaDelPrograma[] = [];
  for (let desp = 0; ; desp += PAGINA_FILAS) {
    if (desp >= TOPE_FILAS_LEIDAS) { r.acotada = true; break; }
    const pagina = await deps.repo.filasVisibles(tenantId, desde, hasta, desp, PAGINA_FILAS);
    r.leidas += pagina.length;
    if (pagina.length === 0) break;
    todas.push(...pagina);
    if (pagina.length < PAGINA_FILAS) break;
  }

  const existentes = new Set<string>();
  for (let i = 0; i < todas.length; i += PAGINA_FILAS) {
    for (const a of await deps.repo.avisosDeFilas(tenantId, todas.slice(i, i + PAGINA_FILAS).map((f) => f.id))) existentes.add(a.filaId);
  }
  // A37-A4-02: la terminal es texto libre; subir GDL y luego GLD deja DOS juegos de filas del mismo servicio. Un servicio es
  // (fecha, sección, caja, unidad, cliente, consignatario, cita); si alguna copia ya tiene aviso, las demás se tienen por cubiertas.
  const claveServicio = (f: FilaDelPrograma): string | null =>
    f.caja === null && f.unidad === null ? null : [f.fecha, f.tipo, f.caja, f.unidad, f.cliente, f.consignatario, f.citaEn].map((x) => x ?? '').join('|');
  const cubiertas = new Set<string>();
  for (const f of todas) { const k = claveServicio(f); if (k !== null && existentes.has(f.id)) cubiertas.add(k); }

  for (const fila of todas) {
    if (existentes.has(fila.id)) { r.yaTenian++; continue; }
    const k = claveServicio(fila);
    if (k !== null && cubiertas.has(k)) { r.repetidasPorClave++; continue; }
    const ev = evaluarListo(paraListo(fila), cfgListo);
    if (!ev.listo) { r.noListas++; continue; }
    const t = evaluarTiempo(fila.citaEn, config.horasAntesCita, ahora);
    if (t === 'muy_temprano') { r.muyTemprano++; continue; }
    if (t === 'cita_pasada') { r.citaPasada++; continue; }
    if (esAnteriorAlArmado(fila, config.armarDesde, zona)) { r.anteriores = (r.anteriores ?? 0) + 1; continue; }
    if (r.creados + r.duplicados >= TOPE_FILAS_POR_PASADA || deps.sinTiempo?.()) { r.omitidas++; r.acotada = true; continue; }

    const aviso = await armarAviso(tenantId, fila, config, ev.motivo, deps, ahora);
    const res = await deps.repo.insertarAviso(tenantId, aviso);
    if (res === 'duplicado') { r.duplicados++; continue; }
    r.creados++;
    if (k !== null) cubiertas.add(k);
    if (aviso.estado === 'aprobado') r.aprobados++;
    else if (aviso.estado === 'sin_destinatario') r.sinDestinatario++;
    else r.pendientesConfirmacion++;
  }
  r.recuperados = await recuperarSinDestinatario(tenantId, todas.filter((f) => existentes.has(f.id)), config.horasAntesCita, ahora, deps);
  // Una pasada sin novedad (lo normal, cada 5 min) no escribe nada; con novedad, solo números.
  if (r.creados > 0 || r.recuperados > 0 || r.duplicados > 0 || r.omitidas > 0 || r.acotada) {
    logger.info('vigia.aviso.generado', {
      tenant: tenantId, creados: r.creados, pendientesConfirmacion: r.pendientesConfirmacion, aprobados: r.aprobados,
      sinDestinatario: r.sinDestinatario, recuperados: r.recuperados, duplicados: r.duplicados, omitidas: r.omitidas, acotada: r.acotada,
    });
  }
  return r;
}
