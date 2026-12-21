import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta, puedeVerArea, puedeOperarAgente } from '@/lib/auth/visibilidad';
import {
  getConciliacionConsolidado, getLineasPorConciliar, getDesglosesRecibidos, getAcreditables,
} from '@/lib/likida/analytics';
import { parseCfdiXml, esConsolidado } from '@/lib/likida/intake/cfdi_xml';
import { guardarYConciliarConsolidado, barrerPorConciliar, type ResumenBarrido } from '@/lib/likida/intake/consolidado';
import {
  conciliarDesglose, listarDesgloses, detalleDesglose,
} from '@/lib/likida/intake/desglose_peaje';
import { evidenciaGpsDeDesglose } from '@/lib/likida/peajes/evidencia_gps';
import { anularDesgloseDb, vinculosDeDesglose, listarTarifas, declararPeriodoDesglose } from '@/lib/likida/peajes/datos';
import { subirDesglosePorCola } from '@/lib/likida/peajes/ingesta';
import { revisionDeDesglose, listarReclamos, listarDecisionesCandidatos } from '@/lib/likida/peajes/revision_cobros';
import { validarPeriodoDeclarado } from '@/lib/likida/peajes/periodo';
import { bitacoraConciliada } from '@/lib/likida/peajes/bitacora_conciliada';
import { leerONull } from '@/lib/observability/leer_o_null';
import { logger } from '@/lib/logger';
import { sufijoTenant, querystringCompleto } from '../../sufijo';
import { avisoAgentePeajesApagado } from './apagado';
import { actorDePanel } from '@/lib/likida/peajes/actor_panel';
import { superficiePeajesDeTenant, MOTIVO_STAND_BY_PERFIL } from '@/lib/likida/peajes/superficie_perfil';
import { VistaAgentePeajes } from './vista';
import { SeccionNotificaciones } from '../seccion-notificaciones';
import { FichaCorridas } from '../ficha-corridas';
import { registrarCorrida, ultimasCorridas } from '@/lib/likida/agentes/corridas';
import { ahoraMs } from '@/lib/saludo';
import { hoyMx } from '@/lib/formato';
import { estadoRevisionCobros } from './revision-cobros';
import { reclamosAbiertos } from './frase-dia';
import { leerDatosFaltantes } from '@/lib/likida/peajes/datos_faltantes';
import { listarTags, listarCasetas, lineasDeDesglose } from '@/lib/likida/peajes/datos';
import type { EstadoImportar } from './subir-desglose';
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

function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  return leerONull('dashboard.peajes.seccion_sin_leer', fn);
}

/**
 * Agente de Peajes (F5 del plan) — el conciliador del "martirio": el estado
 * de cuenta del TAG/monedero (CFDI consolidado) contra los gastos reales de
 * los viajes. El JOIN automático ya corre cuando el XML llega por WhatsApp
 * de la oficina; esta página agrega la ingesta por pantalla, la ventana del
 * agente y el estado honesto del estímulo de peaje (RMF 9.1.8).
 *
 * La MESA para resolver líneas a mano vive en Combustible y casetas — esta
 * ventana la enseña y enlaza, no la duplica.
 */
export default async function PaginaAgentePeajes({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; desglose?: string }>;
}) {
  const sp = await searchParams;
  const tr = await getT('agentes');
  // Querystring REAL (`?desglose=`): si la sesión expira a media navegación,
  // el rebote a /login la conserva — ver el comentario largo en guard.ts.
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/agentes/peajes', sp, querystringCompleto(sp));
  if (!puedeVerRuta(rol, '/dashboard/agentes/peajes')) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);
  // T-A2-31: qué del stand-by se lee y se pinta. Con perfil `cinco_agentes` (o sin poder leerlo: falla cerrado) nada de eso.
  const superficie = await superficiePeajesDeTenant(tenantId);

  const [conciliacion, lineas, desgloses, acreditables, corridas, desglosesProveedor] = await Promise.all([
    superficie.cfdiYTickets ? getConciliacionConsolidado(tenantId) : Promise.resolve(null),
    superficie.cfdiYTickets ? safe(() => getLineasPorConciliar(tenantId)) : Promise.resolve(null),
    superficie.cfdiYTickets ? safe(() => getDesglosesRecibidos(tenantId)) : Promise.resolve(null),
    superficie.estimulo ? safe(() => getAcreditables(tenantId)) : Promise.resolve(null),
    // La ficha de corridas (B3): null = no se pudo leer, y la ficha lo dice.
    safe(() => ultimasCorridas(tenantId, 'peajes')),
    // Los desgloses del proveedor (F5): null = no se pudo leer, y se dice.
    safe(() => listarDesgloses(tenantId)),
  ]);

  // El desglose abierto en detalle: el de `?desglose=` SOLO si aparece en la
  // lista del tenant (la lista ya viene acotada a la flota — un uuid ajeno en
  // la URL cae al más reciente, no a datos de otro), o el más reciente.
  const desgloseSel = desglosesProveedor?.find((d) => d.desgloseId === sp.desglose)
    ?? desglosesProveedor?.[0]
    ?? null;
  // «Datos que faltan»: compone los lectores del catálogo y de los renglones de los archivos que la pantalla ya lista. Un fallo
  // se pinta como «no se pudo calcular» (null), nunca como «nada falta».
  const datosFaltantesPendiente = safe(() => leerDatosFaltantes(
    tenantId, desglosesProveedor?.map((d) => d.desgloseId) ?? null,
    { listarTags, listarCasetas: (t) => listarCasetas(t, false), listarTarifas, lineasDeDesglose },
  ));
  // FE-33: las dos lecturas de abajo solo dependen de `desgloseSel` — nada
  // de la segunda depende del resultado de la primera —, así que van en
  // paralelo en vez de en serie.
  const [detalleSel, evidenciaSel, verificacionSel, reporteCobros, reclamosFlota, tarifasFlota, vinculosSel, decisionesSel] = desgloseSel
    ? await Promise.all([
        safe(() => detalleDesglose(tenantId, desgloseSel.desgloseId)),
        // La evidencia GPS del desglose seleccionado (post-plan-maestro #1).
        // Se computa al leer — no escribe nada — y `safe()` la degrada a "no
        // se pudo leer" igual que el detalle: un resumen a medias diría "sin
        // evidencia" de cruces que sí la tienen.
        superficie.gps ? safe(async () => {
          const e = await evidenciaGpsDeDesglose(tenantId, desgloseSel.desgloseId);
          // El Map → objeto plano: la vista solo anota las líneas visibles.
          return { resumen: e.resumen, porLinea: Object.fromEntries(e.porLinea) };
        }) : Promise.resolve(null),
        // El estado conciliado (cuadra / sin respaldo / por verificar): solo el
        // resumen viaja a la vista; el detalle línea a línea es el CSV.
        superficie.bitacoraEstimulo ? safe(async () => {
          const b = await bitacoraConciliada(tenantId, desgloseSel.desgloseId);
          return b ? { resumen: b.resumen, sinEvaluarGps: b.sinEvaluarGps } : null;
        }) : Promise.resolve(null),
        // T-A2-27: las lecturas de la revisión de cobros. Cada una va con `safe()`: un fallo aquí
        // degrada SOLO esa franja (`estadoRevisionCobros` → error) y nunca bloquea subir/anular/conciliar.
        safe(() => revisionDeDesglose(tenantId, desgloseSel.desgloseId)),
        safe(async () => (await listarReclamos(tenantId, hoyMx())).reclamos),
        safe(async () => (await listarTarifas(tenantId)).length),
        safe(() => vinculosDeDesglose(tenantId, desgloseSel.desgloseId)),
        // A37-A2-06: qué líneas ya se reclamaron (el reclamo desde la tabla cubre solo las suyas).
        safe(() => listarDecisionesCandidatos(tenantId, desgloseSel.desgloseId)),
      ])
    : [null, null, null, null, null, null, null, null];
  const datosFaltantes = await datosFaltantesPendiente;
  const revisionCobros = estadoRevisionCobros({
    reporte: reporteCobros, hayDesglose: desgloseSel !== null,
    reclamos: reclamosFlota, tarifas: tarifasFlota, vinculos: vinculosSel, decisiones: decisionesSel, hoy: hoyMx(),
  });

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
      const r = await guardarYConciliarConsolidado(tenantId, xml, texto);
      logger.info('peajes.desglose_subido', { tenantId, uuid: xml.uuid, lineas: r.totalLineas, conciliadas: r.conciliadas });
      return { resumen: { totalLineas: r.totalLineas, conciliadas: r.conciliadas, porConciliar: r.porConciliar } };
    } catch (e) {
      logger.error('peajes.desglose_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
      return { error: tx('rest.no_se_pudo_procesar_el_estado') };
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
   * semana). Idempotente: es anotación recalculable, no sello fiscal. La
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
      const r = await conciliarDesglose(tenantId, desgloseId, 'manual');
      return { resumen: { total: r.total, cuadra: r.cuadra, noCuadra: r.noCuadra, sinContraparte: r.sinContraparte, noEscritas: r.noEscritas, gpsConfirma: r.gpsConfirma, gpsNoCoincide: r.gpsNoCoincide, gpsSinDatos: r.gpsSinDatos } };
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

  return (
    <VistaAgentePeajes
      tr={tr}
      conciliacion={conciliacion}
      lineas={lineas}
      desgloses={desgloses}
      peajeAcreditable={acreditables?.peaje ?? null}
      sufijo={sufijo}
      subirDesglose={subirDesglose}
      ejecutarAhora={ejecutarAhora}
      desglosesProveedor={desglosesProveedor}
      desgloseSeleccionado={desgloseSel}
      detalleSeleccionado={detalleSel}
      evidenciaGps={evidenciaSel}
      verificacion={verificacionSel}
      revisionCobros={revisionCobros}
      datosFaltantes={datosFaltantes}
      superficie={superficie}
      reclamosAbiertos={reclamosAbiertos(reclamosFlota)}
      importarDesglose={importarYCruzarDesglose}
      conciliarDesglose={conciliarDesgloseAhora}
      anularDesglose={anularDesgloseAhora}
      declararPeriodo={declararPeriodoAhora}
      periodoOficial={reporteCobros ? { desde: reporteCobros.periodoOficialDesde, hasta: reporteCobros.periodoOficialHasta } : null}
      puedeAnular={puedeVerArea(rol, 'administracion')}
      notificaciones={
        <>
          <FichaCorridas corridas={corridas} />
          <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="peajes" />
        </>
      }
    />
  );
}
