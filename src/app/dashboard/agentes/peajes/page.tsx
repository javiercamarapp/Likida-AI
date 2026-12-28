import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta, puedeVerArea, puedeOperarAgente } from '@/lib/auth/visibilidad';
import { getLineasPorConciliar } from '@/lib/likida/analytics';
import { parseCfdiXml, esConsolidado } from '@/lib/likida/intake/cfdi_xml';
import { guardarYConciliarConsolidado, mensajeConsolidadoRecibido, barrerPorConciliar, type ResumenBarrido } from '@/lib/likida/intake/consolidado';
import { listarConsolidadosEnEspera, aplicarConsolidadoDeChofer, descartarConsolidadoDeChofer } from '@/lib/likida/intake/consolidados_en_espera';
import { listarArchivosDesglose, resumenConciliacion } from '@/lib/likida/intake/desglose_peaje';
import {
  anularDesgloseDb, contarArchivosPorRevisar, listarTarifas, declararPeriodoDesglose, listarTags, listarCasetas, lineasDeDesglose, listarReglasCasetas,
  cobrosDeArchivo, montosPorDia, contrasteConBitacoras, limpiarBusquedaCobros, FILTROS_COBROS, type FiltroCobros,
} from '@/lib/likida/peajes/datos';
import { evaluarContraTarifa } from '@/lib/likida/peajes/reglas_tarifa';
import { filasDeCandidatos } from '@/lib/likida/peajes/candidatos_tabla';
import { conciliarCompleto } from '@/lib/likida/peajes/conciliar_completo';
import { subirDesglosePorCola } from '@/lib/likida/peajes/ingesta';
import { revisionDeDesglose, listarReclamos, listarDecisionesCandidatos } from '@/lib/likida/peajes/revision_cobros';
import { validarPeriodoDeclarado } from '@/lib/likida/peajes/periodo';
import { leerONull } from '@/lib/observability/leer_o_null';
import { logger } from '@/lib/logger';
import { sufijoTenant, querystringCompleto } from '../../sufijo';
import { avisoAgentePeajesApagado } from './apagado';
import { actorDePanel } from '@/lib/likida/peajes/actor_panel';
import { superficiePeajesDeTenant, MOTIVO_STAND_BY_PERFIL } from '@/lib/likida/peajes/superficie_perfil';
import { VistaAgentePeajes, PESTANAS_PEAJES, type PestanaPeajes } from './vista';
import { PestanaConciliacion, opcionesDeArchivo } from './conciliacion';
import { casetasConMasDiferencias, filasDeCobros, tiposDeDiferencia } from './cobros-modelo';
import { DatosFaltantes } from './datos-faltantes';
import { PestanaReclamos } from './reclamacion/pestana';
import { accionesDeReclamos } from './reclamacion/acciones';
import { PestanaCatalogo } from './configuracion/pestana';
import { seccionCatalogo } from './configuracion/secciones';
import { EstadoError } from '../piezas';
import { vigilar } from '../../bloque';
import { Tarjeta as TarjetaProto, Vacio } from '@/app/ui-proto/piezas';
import { SeccionNotificaciones } from '../seccion-notificaciones';
import { FichaCorridas } from '../ficha-corridas';
import { registrarCorrida, ultimasCorridas } from '@/lib/likida/agentes/corridas';
import { ahoraMs } from '@/lib/saludo';
import { fechaCorta, hoyMx } from '@/lib/formato';
import { reclamosAbiertos } from './frase-dia';
import { leerDatosFaltantes } from '@/lib/likida/peajes/datos_faltantes';
import type { EstadoImportar } from './subir-desglose';
import type { EstadoConsolidadoChofer } from './consolidados-chofer';
import type { EstadoConciliar } from './conciliar-desglose';
import type { EstadoAnular } from './anular-desglose';
import type { EstadoPeriodo } from './declarar-periodo';
import { MAX_ARCHIVO_SUBIDA_BYTES, MENSAJE_ARCHIVO_GRANDE } from '@/lib/http/subidas_formulario';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('peajes.page.titulo') };
}

export const dynamic = 'force-dynamic';
// A37-O7-06: las Server Actions de esta página corren bajo el límite de la página. La subida manual de desgloses y la importación
// de liquidaciones usan presupuestos de 45 s (el aviso controlado «faltan N» depende de que la plataforma NO corte antes): se
// declara el literal (Next lo lee en build) con margen sobre ese presupuesto. Ver scripts/ci/max_duration_acciones_o7_06.test.ts.
export const maxDuration = 60;

/** El estado de cuenta más grande que se acepta por pantalla. Un CFDI
 *  consolidado de un mes pesa decenas de KB; 4 MB es ya un archivo
 *  equivocado, no un desglose grande. */
const MAX_XML_BYTES = 4 * 1024 * 1024;

const MAX_DESGLOSE_BYTES = MAX_ARCHIVO_SUBIDA_BYTES;

/** «Datos que faltan» lee las líneas de cada archivo: se mide sobre los más recientes (la pantalla dice cuántos). */
const ARCHIVOS_DATOS_FALTANTES = 8;

function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  return leerONull('dashboard.peajes.seccion_sin_leer', fn);
}

/** Los renglones ya reclamados del archivo; `null` = no se pudo leer. */
const indicesReclamados = (decisiones: Awaited<ReturnType<typeof listarDecisionesCandidatos>> | null): number[] | null =>
  (decisiones ? [...new Set(decisiones.filter((d) => d.accion === 'reclamado').map((d) => d.indice))] : null);

/** Los parámetros de las cuatro pestañas: los de Excepciones y Reclamaciones conservan sus nombres (hay enlaces ya enviados). */
interface ParamsPeajes {
  vista?: string; tenant?: string; rol?: string; tab?: string; desglose?: string; aviso?: string; error?: string;
  f?: string; q?: string; p?: string; sec?: string; qc?: string;
  cat?: string; estado?: string; unidad?: string; caseta?: string; desde?: string; hasta?: string; orden?: string; pag?: string; mes?: string; meses?: string; nota?: string;
}

/**
 * Agente de Peajes (F5 del plan) — el conciliador del "martirio": el estado
 * de cuenta del TAG/monedero (CFDI consolidado) contra los gastos reales de
 * los viajes. El JOIN automático ya corre cuando el XML llega por WhatsApp
 * de la oficina; esta página agrega la ingesta por pantalla, la ventana del
 * agente y el estado honesto del estímulo de peaje (RMF 9.1.8).
 *
 * La MESA para resolver líneas a mano vive en Combustible y casetas: aquí
 * solo se enlaza. Conciliación, Excepciones, Reclamaciones y Catálogo son
 * pestañas de esta página; antes eran tres pantallas.
 */
export default async function PaginaAgentePeajes({
  searchParams,
}: {
  searchParams: Promise<ParamsPeajes>;
}) {
  const spCompleto = await searchParams;
  // Lo que capturan las acciones: solo de quién es la flota que se pintó (nunca los filtros de la pantalla).
  const sp = { vista: spCompleto.vista, tenant: spCompleto.tenant, rol: spCompleto.rol };
  const tr = await getT('agentes');
  // Querystring REAL (`?desglose=`): si la sesión expira a media navegación,
  // el rebote a /login la conserva — ver el comentario largo en guard.ts.
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/agentes/peajes', sp, querystringCompleto({ ...spCompleto }));
  if (!puedeVerRuta(rol, '/dashboard/agentes/peajes')) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);
  // Cada pestaña conserva la puerta de la pantalla que era antes: sin ella ni se ofrece ni se pinta.
  const pestanas = PESTANAS_PEAJES.filter((p) => p === 'conciliacion' || puedeVerRuta(rol, p === 'catalogo' ? '/dashboard/agentes/peajes/configuracion' : '/dashboard/agentes/peajes/reclamacion'));
  const tab: PestanaPeajes = pestanas.find((p) => p === spCompleto.tab) ?? 'conciliacion';
  const filtro: FiltroCobros = FILTROS_COBROS.find((f) => f === spCompleto.f) ?? 'sin_conciliar';
  const busqueda = limpiarBusquedaCobros(spCompleto.q ?? '');
  const enConciliacion = tab === 'conciliacion';

  // Velocidad: cada lectura sale en cuanto tiene lo que necesita, no en fila detrás de las que no usa. Todas van con `safe()`: un fallo degrada
  // SOLO lo que depende de ella (y nunca bloquea subir, anular o conciliar), igual que cuando iban en serie.
  // T-A2-31: qué del stand-by se lee y se pinta. Con perfil `cinco_agentes` (o sin poder leerlo: falla cerrado) nada de eso.
  const pSuperficie = vigilar(superficiePeajesDeTenant(tenantId));
  // Los desgloses del proveedor (F5): null = no se pudo leer, y se dice.
  const pArchivos = safe(() => listarArchivosDesglose(tenantId));
  const pSeguimiento = safe(() => listarReclamos(tenantId, hoyMx()));
  const pPorRevisar = safe(() => contarArchivosPorRevisar(tenantId));
  const pTarifas = enConciliacion ? safe(() => listarTarifas(tenantId)) : Promise.resolve(null);
  const pCasetas = enConciliacion ? safe(() => listarReglasCasetas(tenantId)) : Promise.resolve(null);
  const pStandBy = vigilar(pSuperficie.then((superficie) => Promise.all([
    superficie.cfdiYTickets ? safe(() => getLineasPorConciliar(tenantId)) : Promise.resolve(null),
    superficie.cfdiYTickets ? safe(() => listarConsolidadosEnEspera(tenantId)) : Promise.resolve([]),
  ])));

  const archivosProveedor = await pArchivos;
  // El desglose abierto en detalle: el de `?desglose=` SOLO si aparece en la
  // lista del tenant (la lista ya viene acotada a la flota — un uuid ajeno en
  // la URL cae al más reciente, no a datos de otro), o el del periodo más reciente.
  const archivoSel = archivosProveedor?.find((d) => d.desgloseId === spCompleto.desglose)
    ?? archivosProveedor?.[0]
    ?? null;
  const idSel = archivoSel?.desgloseId ?? null;
  // A37-A2-06: qué líneas ya se reclamaron, descartaron o justificaron.
  const pDecisiones = idSel ? safe(() => listarDecisionesCandidatos(tenantId, idSel)) : Promise.resolve(null);
  // Los cobros de la pestaña: solo el filtro «En reclamación» necesita saber antes qué se reclamó; sin eso no puede decir «no hay», y es `null`.
  const pReclamados: Promise<number[] | null> = filtro === 'reclamacion' ? pDecisiones.then(indicesReclamados) : Promise.resolve([]);
  const deCobros = <T,>(leer: (id: string, reclamados: number[]) => Promise<T>): Promise<T | null> => (enConciliacion && idSel
    ? pReclamados.then((r) => (r === null ? null : safe(() => leer(idSel, r)))) : Promise.resolve(null));
  const pPagina = deCobros((id, r) => cobrosDeArchivo(tenantId, id, { filtro, busqueda, pagina: Number(spCompleto.p) || 1, reclamados: r }));
  const pPorDia = deCobros((id, r) => montosPorDia(tenantId, id, { filtro, busqueda, reclamados: r }));
  const pContraste = enConciliacion && idSel ? safe(() => contrasteConBitacoras(tenantId, idSel)) : Promise.resolve(null);

  const [superficie, [cola, consolidadosChofer], seguimiento, porRevisarCorreo, desgloseSel, revision, decisiones] = await Promise.all([
    pSuperficie, pStandBy, pSeguimiento, pPorRevisar,
    // Los conteos solo del archivo abierto. `null` con archivo elegido = no se pudo leer, y se dice (nunca «sin archivos»).
    idSel ? safe(() => resumenConciliacion(tenantId, idSel)) : Promise.resolve(null),
    idSel ? safe(() => revisionDeDesglose(tenantId, idSel)) : Promise.resolve(null),
    pDecisiones,
  ]);
  // Sin los conteos del archivo no se pinta nada suyo, aunque la revisión sí se haya leído.
  const [reporteCobros, decisionesSel] = desgloseSel ? [revision, decisiones] : [null, null];
  const candidatos = reporteCobros && decisionesSel
    ? filasDeCandidatos(reporteCobros.revision.candidatos, reporteCobros.atipicos.atipicos, decisionesSel) : null;
  const pendientes = candidatos ? new Set(candidatos.filter((c) => c.estado === 'pendiente').map((c) => c.indice)).size : null;
  const reclamados = indicesReclamados(decisionesSel);
  const abiertos = reclamosAbiertos(seguimiento?.reclamos);

  async function subirDesglose(
    _prev: { error?: string; resumen?: { totalLineas: number; conciliadas: number; porConciliar: number } } | null,
    fd: FormData,
  ): Promise<{ error?: string; resumen?: { totalLineas: number; conciliadas: number; porConciliar: number } } | null> {
    'use server';
    const { t: tx } = await getT('agentes');
    // EL CHEQUEO SE REPITE ADENTRO (patrón del repo): POST directo posible.
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeOperarAgente(sesion.rol, 'peajes')) return { error: tx('rest.tu_rol_no_puede_subir_estados') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    // El kill switch (0110), después de la puerta y antes de trabajar — el
    // punto único vive en ./apagado.ts, las cuatro actions lo consultan.
    // Stand-by (CFDI consolidado): una flota con perfil no lo ejecuta ni por POST directo.
    if (!(await superficiePeajesDeTenant(tenantId)).cfdiYTickets) return { error: MOTIVO_STAND_BY_PERFIL };
    const apagado = await avisoAgentePeajesApagado();
    if (apagado) return { error: apagado };

    const archivo = fd.get('archivo');
    if (!(archivo instanceof File) || archivo.size === 0) return { error: tx('rest.elige_el_archivo_xml_del_estado') };
    if (archivo.size > MAX_XML_BYTES) return { error: tx('rest.ese_archivo_pesa_demasiado_para_ser_3') };

    const texto = await archivo.text();
    const xml = parseCfdiXml(texto);
    if (!xml?.uuid) return { error: tx('rest.no_pude_leerlo_como_cfdi_xml_2') };
    if (!esConsolidado(xml)) {
      return { error: tx('rest.ese_cfdi_trae_un_solo_concepto') };
    }

    try {
      const r = await guardarYConciliarConsolidado(tenantId, xml, texto, 'oficina');
      logger.info('peajes.desglose_subido', { tenantId, uuid: xml.uuid, lineas: r.totalLineas, conciliadas: r.conciliadas, aviso: r.aviso });
      // Cancelado, de otro RFC, sin respuesta del SAT…: se dice tal cual, nunca con la cara de «listo».
      if (r.aviso) return { error: mensajeConsolidadoRecibido(r).replaceAll('*', '') };
      return { resumen: { totalLineas: r.totalLineas, conciliadas: r.conciliadas, porConciliar: r.porConciliar } };
    } catch (e) {
      logger.error('peajes.desglose_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('rest.no_se_pudo_procesar_el_estado') };
    }
  }

  /** El consolidado que mandó un chofer: la oficina lo aplica desde el XML ya guardado, o lo descarta. Misma guarda que subirlo. */
  async function resolverConsolidadoDeChofer(_prev: EstadoConsolidadoChofer, fd: FormData): Promise<EstadoConsolidadoChofer> {
    'use server';
    const { t: tx } = await getT('agentes');
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeOperarAgente(sesion.rol, 'peajes')) return { error: tx('rest.tu_rol_no_puede_subir_estados') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    if (!(await superficiePeajesDeTenant(tenantId)).cfdiYTickets) return { error: MOTIVO_STAND_BY_PERFIL };
    const apagado = await avisoAgentePeajesApagado();
    if (apagado) return { error: apagado };
    const id = String(fd.get('id') ?? '');
    try {
      if (fd.get('que') === 'descartar') {
        return (await descartarConsolidadoDeChofer(tenantId, id, { id: sesion.userId })) ? { ok: tx('pjc.descartado') } : { error: tx('pjc.ya_no') };
      }
      const r = await aplicarConsolidadoDeChofer(tenantId, id, { id: sesion.userId });
      if (!r) return { error: tx('pjc.ya_no') };
      if (r.aviso) return { error: mensajeConsolidadoRecibido(r).replaceAll('*', '') };
      return { ok: tx('pjc.aplicado', { c: r.conciliadas, t: r.totalLineas }) };
    } catch (e) {
      logger.error('peajes.consolidado_chofer_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('pjc.fallo') };
    }
  }

  /**
   * El desglose del PROVEEDOR (F5, el PoC del Plaud #2): Excel/CSV/PDF con
   * los cruces del TAG. Se importa Y se cruza en el mismo paso contra los
   * gastos de caseta de los viajes — el resultado son las tres cubetas
   * honestas del cruce (`intake/desglose_peaje.ts`). El parseo dice QUÉ
   * columna faltó cuando no entiende el archivo; jamás adivina.
   */
  async function importarYCruzarDesglose(_prev: EstadoImportar, fd: FormData): Promise<EstadoImportar> {
    'use server';
    const { t: tx } = await getT('agentes');
    // EL CHEQUEO SE REPITE ADENTRO (patrón del repo): POST directo posible.
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeOperarAgente(sesion.rol, 'peajes')) return { error: tx('rest.tu_rol_no_puede_subir_desgloses') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    const apagado = await avisoAgentePeajesApagado();
    if (apagado) return { error: apagado };

    const archivo = fd.get('archivo');
    if (!(archivo instanceof File) || archivo.size === 0) return { error: tx('rest.elige_el_archivo_del_desglose_excel') };
    if (archivo.size > MAX_DESGLOSE_BYTES) return { error: MENSAJE_ARCHIVO_GRANDE };
    const proveedor = String(fd.get('proveedor') ?? '').trim();
    // El periodo del archivo (opcional): decide qué cobro es extemporáneo. Las dos fechas o ninguna.
    const desde = String(fd.get('periodo_desde') ?? '').trim();
    const hasta = String(fd.get('periodo_hasta') ?? '').trim();
    let periodo: { desde: string; hasta: string } | null = null;
    if (desde || hasta) {
      const v = validarPeriodoDeclarado(desde, hasta);
      if (!v.ok) return { error: v.motivo };
      periodo = { desde: v.periodo.desde, hasta: v.periodo.hasta };
    }

    try {
      const buffer = Buffer.from(await archivo.arrayBuffer());
      // A37-A2-09: por la MISMA cola que el correo/SFTP/API (huella, tope, procesador del cron y sus avisos). El motivo del
      // parseo viaja al usuario tal cual: nombra la columna que faltó o por qué el PDF no alcanza.
      const r = await subirDesglosePorCola(tenantId, { nombre: archivo.name, buffer, proveedor: proveedor || undefined, periodo });
      if (!r.ok) return { error: r.motivo };
      if (r.estado === 'en_cola') return { aviso: r.mensaje };
      logger.info('peajes.desglose_proveedor', { tenantId, desglose: r.desgloseId, lineas: r.totalLineas, cuadra: r.cuadra });
      return {
        resumen: { totalLineas: r.totalLineas, cuadra: r.cuadra, noCuadra: r.noCuadra, sinContraparte: r.sinContraparte, avisos: r.avisos },
      };
    } catch (e) {
      logger.error('peajes.desglose_proveedor_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('rest.no_se_pudo_procesar_el_desglose') };
    }
  }

  /**
   * Declara (o corrige) el periodo de un desglose ya importado (A37-A2-12): el que entró por correo/SFTP/API con un nombre
   * como `corte.xlsx` no trae periodo y, sin él, extemporáneos, doble entre archivos y cierre mensual no se aplican.
   */
  async function declararPeriodoAhora(_prev: EstadoPeriodo, fd: FormData): Promise<EstadoPeriodo> {
    'use server';
    const { t: tx } = await getT('agentes');
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeOperarAgente(sesion.rol, 'peajes')) return { error: tx('rest.tu_rol_no_puede_declarar_el') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    const apagado = await avisoAgentePeajesApagado();
    if (apagado) return { error: apagado };
    const desgloseId = String(fd.get('desglose') ?? '').trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(desgloseId)) return { error: tx('rest.falta_el_desglose') };
    try {
      const r = await declararPeriodoDesglose(tenantId, desgloseId, String(fd.get('periodo_desde') ?? '').trim(), String(fd.get('periodo_hasta') ?? '').trim());
      return r.ok ? { ok: tx('rest.periodo_guardado_la_revision_de_extemporaneos') } : { error: r.motivo };
    } catch (e) {
      logger.error('peajes.declarar_periodo_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('rest.no_se_pudo_guardar_el_periodo') };
    }
  }

  /**
   * «Conciliar» a demanda: re-corre el cruce COMPLETO de un desglose contra
   * los gastos de caseta que hay HOY (los tickets rezagados llegan durante la
   * semana) y, si la flota los tiene encendidos, busca los cruces inusuales y
   * recalcula el vínculo con viajes de ESE archivo. No manda avisos.
   * Idempotente: es anotación recalculable, no sello fiscal. La
   * corrida queda en la bitácora del agente (la registra `conciliarDesglose`).
   */
  async function conciliarDesgloseAhora(_prev: EstadoConciliar, fd: FormData): Promise<EstadoConciliar> {
    'use server';
    const { t: tx } = await getT('agentes');
    // EL CHEQUEO SE REPITE ADENTRO (patrón del repo): POST directo posible.
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeOperarAgente(sesion.rol, 'peajes')) return { error: tx('rest.tu_rol_no_puede_operar_este') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    const apagado = await avisoAgentePeajesApagado();
    if (apagado) return { error: apagado };

    const desgloseId = String(fd.get('desglose') ?? '').trim();
    if (!desgloseId) return { error: tx('rest.falta_el_desglose_a_conciliar') };

    try {
      // `conciliarDesglose` acota al tenant de la SESIÓN: un id ajeno en el
      // form no alcanza datos de otra flota — truena como "no existe".
      const { cruce: r, atipicos, vinculos } = await conciliarCompleto(tenantId, desgloseId);
      return { resumen: { atipicos, vinculos, total: r.total, cuadra: r.cuadra, noCuadra: r.noCuadra, sinContraparte: r.sinContraparte, noEscritas: r.noEscritas, gpsConfirma: r.gpsConfirma, gpsNoCoincide: r.gpsNoCoincide, gpsSinDatos: r.gpsSinDatos } };
    } catch (e) {
      logger.error('peajes.conciliar_desglose_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('rest.no_se_pudo_correr_el_cruce') };
    }
  }

  /**
   * Anular un desglose subido por error (0563). Área `administracion`: quita un dato de la
   * contabilidad de la flota. No borra: deja quién y por qué, y libera la huella del archivo.
   * Se repite la puerta ADENTRO (patrón del repo): una action es un endpoint por POST directo.
   */
  async function anularDesgloseAhora(_prev: EstadoAnular, fd: FormData): Promise<EstadoAnular> {
    'use server';
    const { t: tx } = await getT('agentes');
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeVerArea(sesion.rol, 'administracion')) return { error: tx('rest.solo_quien_administra_la_flota_puede_3') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    const desgloseId = String(fd.get('desglose') ?? '').trim();
    const motivo = String(fd.get('motivo') ?? '').trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(desgloseId)) return { error: tx('rest.falta_el_desglose_a_anular') };
    if (!motivo) return { error: tx('rest.escribe_el_motivo_una_anulacion_sin') };
    if (motivo.length > 500) return { error: tx('rest.el_motivo_pasa_de_500_caracteres') };
    try {
      const r = await anularDesgloseDb(tenantId, desgloseId.toLowerCase(), motivo, actorDePanel(sesion));
      if (r === 'no_encontrado') return { error: tx('rest.no_encontre_ese_desglose_en_tu') };
      logger.info('peajes.desglose_anulado', { tenantId, desglose: desgloseId, resultado: r });
      return { ok: r === 'ya_anulado' ? 'Ese desglose ya estaba anulado.' : tx('rest.desglose_anulado_ya_no_cuenta_el') };
    } catch (e) {
      logger.error('peajes.anular_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('rest.no_se_pudo_anular_el_desglose') };
    }
  }

  /**
   * El barrido a demanda (auditoría 4, B1): re-corre el cruce de las líneas
   * `por_conciliar` contra los gastos que llegaron DESPUÉS del estado de
   * cuenta. Es el mismo patrón que el «Ejecutar ahora» de Cobranza
   * (`cobranza/page.tsx`): el humano que confirma es quien dispara, y el
   * acuse dice lo que de verdad pasó.
   */
  async function ejecutarAhora(
    _prev: { error?: string; resumen?: ResumenBarrido } | null,
    _fd: FormData,
  ): Promise<{ error?: string; resumen?: ResumenBarrido } | null> {
    'use server';
    const { t: tx } = await getT('agentes');
    // EL CHEQUEO SE REPITE ADENTRO (patrón del repo): POST directo posible.
    const sesion = await resolverTenantAtadoOLanza('/dashboard/agentes/peajes', sp, tenantId);
    if (!puedeOperarAgente(sesion.rol, 'peajes')) return { error: tx('rest.tu_rol_no_puede_operar_este') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: tx('rest.este_agente_no_es_de_tu') };
    // Stand-by (barrido de la cola de tickets de caseta): igual, cortado en servidor.
    if (!(await superficiePeajesDeTenant(tenantId)).cfdiYTickets) return { error: MOTIVO_STAND_BY_PERFIL };
    const apagado = await avisoAgentePeajesApagado();
    if (apagado) return { error: apagado };

    const inicio = new Date();
    try {
      // REN-30-C1: el mismo reloj que Cobranza le presta a su motor
      // (`cobranza/page.tsx:117`). Ninguna Server Action de `src/app/dashboard`
      // declara `maxDuration`, y este bucle recorre hasta 1,000 líneas con 3
      // consultas cada una: sin corte, la plataforma mata la acción a media
      // cola y el contador ve un error genérico sobre un barrido que SÍ amarró
      // líneas. El barrido es re-entrante y el acuse dice cuántas quedaron
      // fuera, así que cortar no pierde trabajo — solo lo pospone y lo declara.
      const resumen = await barrerPorConciliar(tenantId, { venceEn: ahoraMs() + 25_000 });
      // La bitácora de corridas (B3). `registrarCorrida` nunca lanza.
      await registrarCorrida(tenantId, 'peajes', {
        inicio,
        fin: new Date(),
        // REN-31C-C1: una corrida que dejó líneas fuera por reloj no es una
        // corrida sana. Con `estado: 'ok'` fijo, la que no tocó ninguna de
        // 1,000 quedaba archivada igual que la que barrió la cola entera —
        // el mismo criterio que el latido `parcial` de los crons.
        estado: resumen.cortadosPorReloj > 0 ? 'parcial' : 'ok',
        disparo: 'manual',
        tareasHechas: resumen.conciliadas,
        // El total de la corrida es lo que había, no lo que alcanzó: con el
        // corte, `revisadas` sola reporta «0 de 0» sobre una cola llena.
        tareasTotal: resumen.revisadas + resumen.cortadosPorReloj,
        resumen: { ...resumen },
      });
      return { resumen };
    } catch (e) {
      logger.error('peajes.barrido_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      await registrarCorrida(tenantId, 'peajes', {
        inicio,
        fin: new Date(),
        estado: 'fallo',
        disparo: 'manual',
        error: tx('rest.el_barrido_no_se_pudo_completar'),
      });
      return { error: tx('rest.no_se_pudo_correr_el_barrido') };
    }
  }

  let cuerpo: React.ReactNode;
  if (tab === 'catalogo') {
    const seccion = seccionCatalogo(spCompleto.sec);
    cuerpo = (
      <PestanaCatalogo sp={spCompleto} extras={seccion === 'avisos' ? (
        <>
          <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="peajes" />
          <FichaCorridas corridas={await safe(() => ultimasCorridas(tenantId, 'peajes'))} />
        </>
      ) : seccion === 'casetas' ? (
        // «Datos que faltan»: un fallo se pinta como «no se pudo calcular» (null), nunca como «nada falta».
        <DatosFaltantes tr={tr} datos={await safe(() => leerDatosFaltantes(
          tenantId, archivosProveedor?.slice(0, ARCHIVOS_DATOS_FALTANTES).map((d) => d.desgloseId) ?? null,
          { listarTags, listarCasetas: (t) => listarCasetas(t, false), listarTarifas, lineasDeDesglose },
        ))} />
      ) : undefined} />
    );
  } else if (tab === 'reclamaciones') {
    cuerpo = <PestanaReclamos cual="reclamaciones" sp={{ ...spCompleto, desglose: desgloseSel?.desgloseId }} previo={{ revision: reporteCobros, decisiones: decisionesSel, seguimiento }} />;
  } else if (archivosProveedor === null || (archivoSel && !desgloseSel)) {
    cuerpo = <EstadoError reintentar>{tr.t('peajes.vista.no_se_pudo_leer_la_3')}</EstadoError>;
  } else if (desgloseSel === null) {
    cuerpo = <TarjetaProto><Vacio titulo={tr.t('pjp.sin_archivos')} sub={tr.t('pjp.sin_archivos_sub')} icono="toll" /></TarjetaProto>;
  } else if (tab === 'excepciones') {
    cuerpo = (
      <PestanaReclamos cual="excepciones" sp={{ ...spCompleto, desglose: desgloseSel.desgloseId }} previo={{ revision: reporteCobros, decisiones: decisionesSel, seguimiento }}
        archivos={opcionesDeArchivo(archivosProveedor, tr)} />
    );
  } else {
    const [pagina, porDia, tarifas, casetas, contraste] = await Promise.all([pPagina, pPorDia, pTarifas, pCasetas, pContraste]);
    // Lo esperado sale del tarifario de la flota (con la misma regla de clase de la reclamación). Sin tarifa vigente: «sin dato».
    const evaluadas = pagina && tarifas ? evaluarContraTarifa(
      pagina.filas.map((c) => ({ indice: c.indice, caseta: c.caseta, clase: c.clase, monto: c.monto, unidad: c.unidadArchivo, fecha: c.fecha })), tarifas,
      { excepcionesClase: new Map((casetas ?? []).filter((c) => c.clasesPermitidas.length > 0).map((c) => [c.nombreNorm, c.clasesPermitidas])) },
    ) : [];
    const porIndice = new Map(evaluadas.flatMap((e) => (e.importeEsperado === null ? [] : [[e.indice, { importe: e.importeEsperado, confirmada: e.tarifaOrigen === 'confirmada', clase: e.claseEsperada }] as const])));
    const puedeDecidir = puedeOperarAgente(rol, 'peajes') && puedeVerRuta(rol, '/dashboard/agentes/peajes/reclamacion');
    cuerpo = (
      <PestanaConciliacion tr={tr} sufijo={sufijo} archivos={archivosProveedor} sel={desgloseSel} filtro={filtro} busqueda={busqueda}
        pagina={pagina && { ...pagina, filas: filasDeCobros(pagina.filas, { tarifas: porIndice, candidatos: candidatos ?? [], reclamados: new Set(reclamados ?? []), idioma: tr.idioma, t: tr.t, bitacora: contraste?.estado === 'ok' ? contraste.clasificar : undefined }) }}
        reclamados={reclamados ? reclamados.length : null} porDia={porDia} porTipo={candidatos && tiposDeDiferencia(candidatos, desgloseSel, tr.t)}
        topCasetas={candidatos && casetasConMasDiferencias(candidatos)}
        contraste={contraste === null ? null : contraste.estado === 'ok' ? contraste.resumen : undefined}
        periodoOficial={reporteCobros ? { desde: reporteCobros.periodoOficialDesde, hasta: reporteCobros.periodoOficialHasta } : null}
        superficie={superficie} puedeAnular={puedeVerArea(rol, 'administracion')}
        conciliar={conciliarDesgloseAhora} anular={anularDesgloseAhora} declararPeriodo={declararPeriodoAhora}
        decidir={puedeDecidir ? accionesDeReclamos(sp, tenantId, sufijo, 'conciliacion').accionDecidirCandidato : undefined} />
    );
  }

  const oficial = reporteCobros?.periodoOficialDesde && reporteCobros.periodoOficialHasta ? [reporteCobros.periodoOficialDesde, reporteCobros.periodoOficialHasta] : null;
  const medido = desgloseSel?.periodoDesde && desgloseSel.periodoHasta ? [desgloseSel.periodoDesde, desgloseSel.periodoHasta] : null;
  const periodo = oficial ?? medido;
  return (
    <VistaAgentePeajes
      tr={tr} tab={tab} pestanas={pestanas} sufijo={sufijo} desgloseId={archivoSel?.desgloseId ?? null}
      archivos={archivosProveedor === null ? null : archivosProveedor.length}
      cifras={{
        importe: reporteCobros?.revision.montoRevisado ?? null, periodo: periodo ? `${fechaCorta(periodo[0], tr.idioma)} – ${fechaCorta(periodo[1], tr.idioma)}` : null,
        conciliadoPct: desgloseSel?.pctCuadra ?? null, cobros: desgloseSel?.total ?? null, porRevisar: pendientes,
        sinConciliar: desgloseSel ? desgloseSel.noCuadra + desgloseSel.sinContraparte : null,
        reclamosAbiertos: abiertos, reclamosPorVencer: seguimiento?.resumen.porVencer ?? null,
      }}
      conteos={{ conciliacion: desgloseSel?.total, excepciones: pendientes, reclamaciones: abiertos }}
      avisos={{ aviso: spCompleto.aviso?.slice(0, 300), error: spCompleto.error?.slice(0, 300) }}
      superficie={superficie} colaTickets={cola === null ? null : cola.total}
      porRevisarCorreo={porRevisarCorreo}
      deChofer={{ archivos: consolidadosChofer, resolver: resolverConsolidadoDeChofer }}
      subirDesglose={subirDesglose} ejecutarAhora={ejecutarAhora} importarDesglose={importarYCruzarDesglose}
    >
      {cuerpo}
    </VistaAgentePeajes>
  );
}
