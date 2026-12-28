import { leerONull } from '@/lib/observability/leer_o_null';
import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoAccion, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-atado';
import { puedeVerRuta, puedeVerArea, puedeOperarAgente } from '@/lib/auth/visibilidad';
import { esRolNomina } from '@/lib/auth/roles';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { dejarFlash, leerFlash } from '@/lib/likida/mensaje_flash';
import {
  getKpis, getLiquidaciones, contarViajes, getLiquidacionesPorDia,
  getHechosSolos, getDineroObservadoPorTipo, getStatsPorOperador, getValorAhorro,
} from '@/lib/likida/analytics';
import { getConfig, type LikidaConfig } from '@/lib/likida/config';
import { traerResumenCostoIaTenant } from '@/lib/likida/costos';
import { VistaAgenteLiquidacion, type ExtraAgenteLiquidacion } from './vista';
import { puedeAdministrar, puedeExportar } from '@/lib/auth/permisos';
import { validarUmbralConfianza, guardarEstrategiaAgente } from '@/lib/likida/agentes/estrategia';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { revalidatePath } from 'next/cache';
import { FormaEstrategiaLiquidacion, type ResultadoEstrategia } from '../estrategia-forma';
import { Bloque, EsqTabla, vigilar } from '../../bloque';
import { colaRevision, leerFiltrosCola, decodificarCursorCola, listarTerminales } from '@/lib/likida/revision';
import { buscarCatalogo, type OpcionCatalogo, type TipoCatalogo } from '@/lib/likida/repo';
import {
  contarPorEstado, contarNoCoincide, listarLiquidacionesExternas, avisosDiscrepanciaDe, type FiltroListado,
} from '@/lib/likida/liquidacion_externa/repo';
import { reintentarLiquidacionExterna, reenviarCopiaAJefe, reavisarDiscrepancia, canalDeEntregaPorOmision } from '@/lib/likida/liquidacion_externa/servicio';
import { reenviarDesglose, type DestinoReenvio, type MotivoReenvio } from '@/lib/likida/liquidacion_externa/reenvio_correo';
import { liberarEnvio } from '@/lib/likida/liquidacion_externa/liberar_envio';
import { aplicarCorreccion, cancelarLiquidacion, prepararCorreccion } from '@/lib/likida/liquidacion_externa/corregir_cancelar';
import { puedeMandarCorreccion } from '@/lib/likida/liquidacion_externa/correccion_permiso';
import { bitacoraVisible } from '@/lib/likida/liquidacion_externa/desglose_contrato';
import { leerFormatoFlota, leerTelefonosFlota } from '@/lib/likida/liquidacion_externa/repo';
import { importarLiquidacionesDeArchivo } from '@/lib/likida/liquidacion_externa/importar_archivo';
import { leerArchivoCarga, cargarDesglosesDePanel, cargarContactosDePanel } from '@/lib/likida/liquidacion_externa/cargas_panel';
import { SeccionCargas } from './cargas';
import { decodificarCursor, codificarCursor } from '@/app/api/v1/_comun';
import { SeccionExternas, leerFiltroExterno, leerMensajeExterno } from './externas';
import {
  SeccionDesgloses, PanelDetalleDesglose, CifrasDesgloses, TarjetaCuadre, TarjetaNetoPorDia, TOPE_SIN_POLIZA, leerMensajeDesglose,
  leerFiltroDesglose, leerDia, destinosDe, cumpleFiltro,
  type FiltroDesglose, type FilaDesglose, type FilaSinPoliza, type FichasDesgloses, type LecturaDesgloses,
} from './desgloses';
import {
  listarDesgloses, entregasDeVarias, contarParaInsights, listarExcepciones, leerConfigCorreo, leerResumenLiquidaciones, type CursorLista,
  contarDesglosesEnviadosRhDesde, contarOperadoresSinCorreo, leerLlegadasDesde, leerEnviosDesde,
} from '@/lib/likida/liquidacion_externa/repo_correo';
import { resumirAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { resumirCorrida, type ResumenCorrida } from '@/lib/likida/liquidacion_externa/resumen_corrida';
import { agruparNetoPorDia, diasDeVentana, type NetoPorDia } from '@/lib/likida/liquidacion_externa/neto_por_dia';
import { Icono as IconoProto } from '@/app/ui-proto/iconos';
import type { PanelPeriodo } from '@/app/ui-proto/graficas-cliente';
import { panelesLiquidado } from '../../periodos-liquidado';
import { leerSerieLiquidada } from '@/lib/likida/inicio_lecturas';
import { Tarjeta } from '@/app/ui-proto/piezas';
import { MarcoLiquidaciones, RUTA_LIQ } from './marco-liquidaciones';
import { CuadreLiquidaciones } from './cuadre';
import { EsqCifrasLiq, EsqCuadreDia, EsqMaestro, EsqNeto, EsqRecibo, EsqReparto } from './esqueletos';
import { leerCuadre } from './analisis/lectura';
import { FraseDiaCorreo, FraseDiaWhatsapp } from './frase-dia';
import type { TrAgentes } from '@/app/dashboard/agentes/i18n-agentes';
import { hoyMx, inicioDiaMx, finDiaMx } from '@/lib/formato';
import { cargarDetalle, leerIdDetalle } from './detalle_desglose';
import { TotalNetoDelMes, leerTotalNetoDelMes } from './total-neto';
import type { Metadata } from 'next';
import { getT, idiomaActual } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('liquidacion.page.titulo') };
}

/** El `Error` de una puerta de acción en el idioma activo: se arma DENTRO de la acción (una acción no captura un traductor). */
async function falla(clave: 'lq.rol_no_ve' | 'lq.solo_duenio_desgloses' | 'lq.solo_duenio_correos' | 'lq.solo_duenio_liquidaciones' | 'lq.catalogo' | 'lq.solo_admin'): Promise<Error> {
  const { t } = await getT('dashboard_b');
  return new Error(t(clave));
}

export const dynamic = 'force-dynamic';
// A37-O7-06: las Server Actions de esta página corren bajo el límite de la página. La subida manual de desgloses y la importación
// de liquidaciones usan presupuestos de 45 s (el aviso controlado «faltan N» depende de que la plataforma NO corte antes): se
// declara el literal (Next lo lee en build) con margen sobre ese presupuesto. Ver scripts/ci/max_duration_acciones_o7_06.test.ts.
export const maxDuration = 60;

/**
 * Las acciones de servidor de esta pantalla son alcanzables por POST directo. Fase 3 (roles por agente): las opera quien opera el
 * agente (`puedeOperarAgente`): Nómina y RH reenvía, libera y corrige correos de SU agente; lo que además exige administrar (subir
 * desgloses o correos, formato, estrategia) lo sigue cortando `puedeVerArea(…, 'administracion')`/`puedeAdministrar` en cada acción.
 */
function puedeOperarLiquidacion(rol: string): boolean {
  return puedeOperarAgente(rol, 'liquidacion') && puedeVerRuta(rol, '/dashboard/agentes/liquidacion');
}

/** Sección secundaria que no se pudo leer → null → su leyenda honesta.
 *  Mismo patrón `safe` que inicio-contenido: una gráfica caída no tumba la
 *  página, pero TAMPOCO pinta un cero sin medir. */
function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  return leerONull('dashboard.liquidacion.seccion_sin_leer', fn);
}


const PAGINA_DESGLOSES = 20;
const LOTE_FILTRADO = 40;
const MAX_LOTES = 5;
const DIA_MS = 24 * 3600 * 1000;

/** El canal del desglose de la flota: LA MISMA función que usa la entrega (A37-S14-02), con el fail-safe `cinco_agentes` (siempre
 *  correo). Sin fila de configuración, o si no se puede leer, es el de siempre (`whatsapp`): jamás se cambia la pantalla de una flota
 *  por una lectura que falló. */
async function canalDeLaFlota(tenantId: string): Promise<'whatsapp' | 'correo' | 'ambos'> {
  try {
    return await canalDeEntregaPorOmision(tenantId);
  } catch {
    return 'whatsapp';
  }
}

/** Un conteo medido o `null`: la tabla ausente o una lectura caída no son un cero. */
async function medir(fn: () => Promise<number | null>): Promise<number | null> {
  try { return await fn(); } catch { return null; }
}

async function fichasDesgloses(tenantId: string): Promise<FichasDesgloses> {
  const hoy = hoyMx();
  const manana = new Date(Date.parse(inicioDiaMx(hoy)) + DIA_MS);
  const hace30 = new Date(Date.parse(inicioDiaMx(hoy)) - 29 * DIA_MS);
  const [deHoy, de30, listaRetenidos, sinPoliza] = await Promise.all([
    leerONull('dashboard.liquidacion.sin_conteo_hoy', () => contarParaInsights(tenantId, new Date(inicioDiaMx(hoy)), manana)),
    leerONull('dashboard.liquidacion.sin_conteo_30d', () => contarParaInsights(tenantId, hace30, manana)),
    // Los retenidos se leen completos (hasta 200, sin «siguiente»): de ahí salen el conteo y cuántos son «póliza provisional». `null` = no se pudo leer.
    (async () => {
      try {
        const r = await listarDesgloses(tenantId, { soloRetenidos: true, limite: 200 });
        return r.ok && !r.valor.siguiente ? r.valor.items : null;
      } catch { return null; }
    })(),
    medir(async () => {
      const r = await listarExcepciones(tenantId, { tipo: 'sin_poliza', limite: 500 });
      return r.ok && r.valor.length < 500 ? r.valor.length : null;
    }),
  ]);
  const retenidos = listaRetenidos ? listaRetenidos.length : null;
  const polizaProvisional = listaRetenidos ? listaRetenidos.filter((d) => /^póliza provisional/i.test(d.retenidaMotivo ?? '')).length : null;
  const e = de30 && de30.ok ? de30.valor.entregasPorEstado : null;
  return {
    recibidosHoy: deHoy && deHoy.ok ? deHoy.valor.desgloses : null,
    enviados: e ? (e.enviada ?? 0) : null,
    entregados: e ? (e.entregada ?? 0) : null,
    rebotados: e ? (e.rebotada ?? 0) + (e.queja ?? 0) + (e.fallida ?? 0) : null,
    retenidos,
    sinPoliza,
    polizaProvisional,
  };
}

/** El neto enviado por día, de los últimos 14. `null` = no se pudo leer completo: la tarjeta lo dice, nunca barras a medias. */
async function netoPorDia(tenantId: string): Promise<NetoPorDia | null> {
  const dias = diasDeVentana(hoyMx());
  return leerONull('dashboard.liquidacion.neto_por_dia', async () => agruparNetoPorDia(await leerEnviosDesde(tenantId, inicioDiaMx(dias[0]!)), dias));
}

/** Los filtros de tiempo de esa gráfica. Sin historia, o si no se pudo leer, no hay filtros y queda la de 14 días. */
async function panelesNeto(tenantId: string): Promise<PanelPeriodo[]> {
  const hoy = hoyMx();
  const [serie, { t, idioma }] = await Promise.all([leerSerieLiquidada(tenantId, hoy), getT('proto')]);
  return serie ? panelesLiquidado({ serie, hoy, veDinero: true, idioma, t, ancho: 820, alto: 140, conCifra: false }) : [];
}

/** Vuelve al detalle con el código del resultado en la URL (el texto lo pone la pantalla). Módulo, no cierre: una acción de servidor no puede capturar funciones. */
function volverAlDetalle(contexto: Array<[string, string]>, id: string | null, codigo: string): never {
  revalidatePath('/dashboard/agentes/liquidacion');
  const params: Array<[string, string]> = [...contexto, ...(id ? [['des_det', id] as [string, string]] : []), ['des_msg', codigo]];
  redirect(`/dashboard/agentes/liquidacion?${new URLSearchParams(params).toString()}#detalle-desglose`);
}

/**
 * La lista de desgloses con el estado de cada destinatario. Con un filtro por estado o por fecha, el estado de entrega vive en otra
 * tabla: se leen lotes acotados (máximo `MAX_LOTES`) hasta juntar una página, y el cursor continúa donde se dejó de mirar. Si algo de
 * la lectura falla, devuelve `ok: false` — nunca una lista parcial presentada como completa.
 */
async function cargarDesgloses(
  tenantId: string, filtro: FiltroDesglose | null, desde: string | null, hasta: string | null, cursor: CursorLista | null,
  pFichas: Promise<FichasDesgloses> = fichasDesgloses(tenantId),
): Promise<LecturaDesgloses> {
  try {
    if (filtro === 'sin_poliza') {
      const fichas = await pFichas;
      const ex = await listarExcepciones(tenantId, { tipo: 'sin_poliza', limite: TOPE_SIN_POLIZA + 1 });
      if (!ex.ok) return { ok: false };
      const sinPolizaTruncada = ex.valor.length > TOPE_SIN_POLIZA;
      const sinPoliza: FilaSinPoliza[] = ex.valor.slice(0, TOPE_SIN_POLIZA).map((x) => ({ bitacora: x.claveExterna, desde: x.primeraVez, ultimaVez: x.ultimaVez }));
      return { ok: true, fichas, filas: [], sinPoliza, siguiente: null, sinPolizaTruncada };
    }
    const cota = { desde: desde ? Date.parse(inicioDiaMx(desde)) : null, hasta: hasta ? Date.parse(finDiaMx(hasta)) : null };
    // C09 · modo «solo RH»: la flota no manda al operador; su falta de entrega no es «Sin correo». Si no se lee, se pinta como siempre.
    const pModo = (async () => {
      const c = await leerConfigCorreo(tenantId);
      return { soloRh: c.ok && c.valor.enviaOperador === false, siempreRh: c.ok && c.valor.activa && c.valor.enviaRh && c.valor.rhCorreos.length > 0 };
    })().catch(() => ({ soloRh: false, siempreRh: false }));
    const filtrando = !!(filtro || desde || hasta);
    const limite = filtrando ? LOTE_FILTRADO : PAGINA_DESGLOSES;
    const filas: FilaDesglose[] = [];
    let ultimaIncluida: CursorLista | null = null;
    let siguiente: CursorLista | null = null;
    let actual = cursor;
    for (let lote = 0; lote < MAX_LOTES; lote++) {
      const [l, modo] = await Promise.all([listarDesgloses(tenantId, { soloRetenidos: filtro === 'retenido', limite }, actual), pModo]);
      if (!l.ok) return { ok: false };
      const { items, siguiente: masAdelante } = l.valor;
      const dentro = items.filter((d) => {
        const t = Date.parse(d.creadoEn);
        return (cota.hasta === null || t <= cota.hasta) && (cota.desde === null || t >= cota.desde);
      });
      // C22 (auditoría 30-nov-2026): los encabezados del lote en UNA consulta (antes, una por fila). Si esa lectura falla, las celdas
      // quedan en «—» como antes con `leerPorId`. Las entregas van a la vez y también en una consulta por lote; su fallo sí tumba la lista
      // (no se inventa un estado).
      const ids = dentro.map((d) => d.liquidacionExternaId);
      const [resumenes, entregas] = await Promise.all([leerResumenLiquidaciones(tenantId, ids).catch(() => []), entregasDeVarias(tenantId, ids)]);
      const encabezados = new Map(resumenes.map((r) => [r.id, r] as const));
      const enriquecidos = dentro.map((d) => {
        const liq = encabezados.get(d.liquidacionExternaId) ?? null;
        const fila: FilaDesglose = {
          liquidacionId: d.liquidacionExternaId, bitacora: bitacoraVisible(d), operador: liq?.operadorNombre ?? null,
          periodoDesde: liq?.periodoDesde ?? null, periodoHasta: liq?.periodoHasta ?? null, neto: liq?.neto ?? null,
          moneda: liq?.moneda ?? 'MXN', creadoEn: d.creadoEn, terminal: d.terminal || null, rabon: d.tipoOperador === 'rabon', fuera: liq?.fueraDeTotales ?? null, destinos: destinosDe(entregas.get(d.liquidacionExternaId) ?? [], d.retenidaMotivo, modo),
        };
        return { d, fila };
      });
      let hayMas = false;
      for (const { d, fila } of enriquecidos) {
        if (!cumpleFiltro(fila.destinos, filtro)) continue;
        if (filas.length === PAGINA_DESGLOSES) { hayMas = true; break; }
        filas.push(fila);
        ultimaIncluida = { creadoEn: d.creadoEn, id: d.liquidacionExternaId };
      }
      if (hayMas) { siguiente = ultimaIncluida; break; }
      const ultimaVista = items[items.length - 1];
      const pasoLaCota = cota.desde !== null && !!ultimaVista && Date.parse(ultimaVista.creadoEn) < cota.desde;
      if (!masAdelante || pasoLaCota) break;
      actual = masAdelante;
      // Se agotó el presupuesto de lotes: se ofrece continuar desde donde se dejó de mirar.
      if (lote === MAX_LOTES - 1) siguiente = masAdelante;
    }
    return { ok: true, fichas: await pFichas, filas, sinPoliza: [], siguiente: siguiente ? codificarCursor(siguiente) : null };
  } catch {
    return { ok: false };
  }
}

/**
 * Agente de Liquidación de Ruta — v2 (13-ago-2026: "gráficas, algo visual").
 * Esta puerta trae sesión y TODOS los datos; el dibujo vive en `vista.tsx`
 * (patrón page/vista).
 *
 * ── FE-14 (22-ago-2026): TRECE CONSULTAS QUE YA NO SE ESPERAN ENTRE SÍ ────
 *
 * Aquí había un `Promise.all` de trece lecturas y la página no devolvía nada
 * hasta la última: la tabla "Esperan tu revisión" —la única razón por la que
 * un humano abre esta pantalla— aterrizaba al mismo tiempo que la serie de 84
 * días del calendario de cierres. Ahora las trece se lanzan igual de juntas y
 * se esperan DENTRO de la tarjeta que las usa (ver `bloque.tsx`).
 *
 * Los primarios (KPIs, cola) siguen sin `safe`: no se pinta "0 por revisar"
 * ciego. Lo que cambia es DÓNDE se nota la caída — antes reventaba la ruta
 * entera vía `error.tsx`; ahora `LimiteError` la contiene en su tarjeta, con
 * su `EstadoError` y su botón de reintento, y las hermanas que sí leyeron
 * siguen en pie. La regla que importaba —jamás un cero sin medir— queda
 * intacta; la que se cae es la de arrastrar la pantalla completa.
 */
export default async function PaginaAgenteLiquidacion({
  searchParams,
}: {
  // Los siete de la cola (`rev`, `estado`, `operador`, `unidad`, `terminal`,
  // `desde`, `hasta`, `cursor`) van en la URL a propósito: un filtro se
  // comparte por chat y el botón de atrás funciona (ver `cola.tsx`).
  searchParams: Promise<{
    vista?: string; tenant?: string; rol?: string;
    rev?: string; estado?: string; operador?: string; unidad?: string;
    terminal?: string; desde?: string; hasta?: string; cursor?: string;
    // La sección «Liquidaciones externas» (0370) tiene SUS parámetros, con
    // prefijo, para que su filtro no pise a los de la cola de arriba.
    ext_estado?: string; ext_cursor?: string; ext_msg?: string; ext_imp?: string;
    // La lista de desgloses por correo (T-A1-28) tiene los suyos, con prefijo `des_`.
    des_estado?: string; des_desde?: string; des_hasta?: string; des_cursor?: string;
    // El detalle de un desglose (T-A1-29): solo su id y el código del resultado de la última acción; nunca cifras.
    des_det?: string; des_msg?: string;
  }>;
}) {
  const { t: tx } = await getT('agentes');
  const sp = await searchParams;
  const tr = await getT('agentes');
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/agentes/liquidacion', sp);
  if (!puedeVerRuta(rol, '/dashboard/agentes/liquidacion')) redirect('/dashboard');
  // `nomina` (0949): ve los desgloses con su neto y sus renglones SIEMPRE, también en una flota con el canal de WhatsApp (decisión del
  // dueño, 21-dic-2026; antes ahí veía solo conteos). La pantalla del flujo de fotos (firma, cola, estrategia) sigue sin abrírsele.
  const nomina = esRolNomina(rol);

  const base = sp.tenant ? `?tenant=${sp.tenant}` : sp.vista ? `?vista=${sp.vista}` : '';
  const flash = await leerFlash('/dashboard/agentes/liquidacion');
  const sufijo = sp.rol ? `${base}${base ? '&' : '?'}rol=${sp.rol}` : base;

  // Lo que hay que conservar en cada link y en el submit del filtro: el mismo
  // contrato de sufijo del resto del panel.
  const contexto: Array<[string, string]> = [
    ...(sp.tenant ? [['tenant', sp.tenant] as [string, string]] : []),
    ...(sp.vista ? [['vista', sp.vista] as [string, string]] : []),
    ...(sp.rol ? [['rol', sp.rol] as [string, string]] : []),
  ];

  // ── ACCIONES DEL DETALLE DEL DESGLOSE (T-A1-29) ─────────────────────────
  // Cada una re-gatea con la sesión REAL (es alcanzable por POST directo): ruta visible + tenant efectivo; `puedeAdministrar` lo exige
  // además la librería. Vuelven SIEMPRE a la pantalla con un código de resultado en la URL (el texto lo pone la pantalla, no la URL).

  /** Reenvía por correo el desglose de UNA liquidación («operador, no me da mi desglose»), con o sin correo corregido del operador. */
  async function reenviarDesgloseExterno(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol)) throw await falla('lq.rol_no_ve');
    const id = leerIdDetalle(String(fd.get('id') ?? ''));
    const a = String(fd.get('a') ?? '');
    const motivo = String(fd.get('motivo') ?? 'manual');
    if (!id || !['operador', 'coordinador', 'rh', 'todos'].includes(a) || !['reclamo', 'correccion_de_correo', 'manual'].includes(motivo)) {
      return volverAlDetalle(contexto, id, 'r_entrada');
    }
    let codigo: string;
    try {
      const r = await reenviarDesglose(s.tenantId, id, {
        a: a as DestinoReenvio, motivo: motivo as MotivoReenvio, actor: { userId: s.userId, rol: s.rol },
        correoNuevo: String(fd.get('correo_nuevo') ?? ''),
      });
      codigo = r.estado === 'reenviado' ? 'reenvio_ok' : `r_${r.motivo}`;
    } catch {
      codigo = 'r_error';
    }
    return volverAlDetalle(contexto, id, codigo);
  }

  /** Libera el envío de un desglose retenido (neto negativo, tipo sin regla): crea las entregas y deja al actor en la auditoría. */
  async function liberarEnvioExterno(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol)) throw await falla('lq.rol_no_ve');
    const id = leerIdDetalle(String(fd.get('id') ?? ''));
    if (!id) return volverAlDetalle(contexto, null, 'r_entrada');
    let codigo: string;
    try {
      const r = await liberarEnvio(s.tenantId, id, { userId: s.userId, rol: s.rol });
      codigo = r.estado === 'liberado' ? 'liberado_ok' : `r_${r.motivo}`;
    } catch {
      codigo = 'r_error';
    }
    return volverAlDetalle(contexto, id, codigo);
  }

  /** Manda como corrección la versión que se vio (`huella`). El permiso y la versión se vuelven a comprobar en la librería. */
  async function corregirDesgloseExterno(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol)) throw await falla('lq.rol_no_ve');
    const id = leerIdDetalle(String(fd.get('id') ?? ''));
    if (!id) return volverAlDetalle(contexto, null, 'r_entrada');
    let destino = id;
    let codigo: string;
    try {
      const r = await aplicarCorreccion(s.tenantId, id, String(fd.get('huella') ?? ''), String(fd.get('motivo') ?? ''), { userId: s.userId, rol: s.rol });
      if (r.estado === 'corregida') destino = r.liquidacionId;
      codigo = r.estado === 'corregida' ? (r.retenida ? 'corregido_retenido' : 'corregido_ok') : r.motivo === 'sin_permiso' ? 'r_solo_administra' : `r_${r.motivo}`;
    } catch {
      codigo = 'r_error';
    }
    return volverAlDetalle(contexto, destino, codigo);
  }

  /** Cancela la bitácora, también una ya enviada. No revierte pagos hechos en otro sistema. */
  async function cancelarDesgloseExterno(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol)) throw await falla('lq.rol_no_ve');
    const id = leerIdDetalle(String(fd.get('id') ?? ''));
    if (!id) return volverAlDetalle(contexto, null, 'r_entrada');
    let codigo: string;
    try {
      const r = await cancelarLiquidacion(s.tenantId, id, String(fd.get('motivo') ?? ''), { userId: s.userId, rol: s.rol });
      codigo = r.estado === 'cancelada' ? (r.salieron + r.enCurso > 0 ? 'cancelado_avisa' : 'cancelado_ok')
        : r.estado === 'ya_cancelada' ? 'ya_cancelada'
          : r.motivo === 'sin_permiso' ? 'r_solo_administra' : r.motivo === 'reemplazado' ? 'r_ya_reemplazada' : `r_${r.motivo}`;
    } catch {
      codigo = 'r_error';
    }
    return volverAlDetalle(contexto, id, codigo);
  }

  // ── CARGAS POR ARCHIVO (Ola 1 · A1) ─────────────────────────────────────
  // Mientras el sistema del cliente no manda los desgloses solo: el export de bitácoras (mismo camino que POST /v1/liquidaciones-externas/
  // desgloses) y los correos de operadores/coordinadores (mismo camino que POST /v1/liquidaciones-externas/contactos). Solo el dueño
  // (administración) las usa; cada una re-gatea con la sesión REAL (es alcanzable por POST directo) y vuelve con el resultado en una
  // cookie de servidor (el texto nunca viaja por la URL ni lleva un correo).
  /** Sube el export de bitácoras: cada bitácora entra como si la hubiera mandado el sistema del cliente. */
  async function subirDesglosesExportados(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol) || !puedeVerArea(s.rol, 'administracion')) throw await falla('lq.solo_duenio_desgloses');
    const f = await leerArchivoCarga(fd);
    // A1-01: dos pasos. «Ver vista previa» solo cuenta (N desgloses / M correos); «Subir y enviar» exige haber escrito M.
    const confirmo = String(fd.get('paso') ?? '') === 'subir';
    const escrito = String(fd.get('correos') ?? '').trim();
    const correosEscritos = /^\d{1,6}$/.test(escrito) ? Number(escrito) : null;
    await dejarFlash('/dashboard/agentes/liquidacion', f.ok
      ? await cargarDesglosesDePanel(s.tenantId, f.archivo, confirmo ? { tipo: 'confirmar', correos: correosEscritos } : { tipo: 'previa' })
      : { error: f.error });
    revalidatePath('/dashboard/agentes/liquidacion');
    redirect(`/dashboard/agentes/liquidacion${contexto.length ? `?${new URLSearchParams(contexto).toString()}` : ''}#cargas`);
  }

  /** Sube los correos de los operadores y de sus coordinadores. Nunca crea operadores. */
  async function subirContactosOperadores(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol) || !puedeVerArea(s.rol, 'administracion')) throw await falla('lq.solo_duenio_correos');
    const f = await leerArchivoCarga(fd);
    await dejarFlash('/dashboard/agentes/liquidacion', f.ok ? await cargarContactosDePanel(s.tenantId, f.archivo) : { error: f.error });
    revalidatePath('/dashboard/agentes/liquidacion');
    redirect(`/dashboard/agentes/liquidacion${contexto.length ? `?${new URLSearchParams(contexto).toString()}` : ''}#cargas`);
  }

  // ── DESGLOSE POR CORREO (T-A1-28) ───────────────────────────────────────
  // Una flota con el canal en correo ve la lista de desgloses EN LUGAR de los KPIs, la cola y la estrategia del flujo de fotos (se
  // ocultan, no se borran: otras flotas siguen igual). Sin configuración guardada el canal es `whatsapp` y todo queda como hoy.
  if (nomina || (await canalDeLaFlota(tenantId)) !== 'whatsapp') {
    const filtroDes: FiltroDesglose | null = leerFiltroDesglose(sp.des_estado);
    const desdeDes = leerDia(sp.des_desde);
    const hastaDes = leerDia(sp.des_hasta);
    const cursorDes = sp.des_cursor ? decodificarCursor(sp.des_cursor) : null;
    // Fase 4a: las fichas se leen UNA vez y las comparten la tira de cifras y la frase del día; «Atención» también se cuenta una vez.
    const pFichas = fichasDesgloses(tenantId);
    const pResumen = resumirAtencion(tenantId);
    const pAtencion = pResumen.then((r) => r?.abiertas ?? null);
    const pEnviadas = contarDesglosesEnviadosRhDesde(tenantId, inicioDiaMx(hoyMx())).catch(() => null);
    const pCuadre = leerLlegadasDesde(tenantId, inicioDiaMx(hoyMx())).then((l) => resumirCorrida(l)).catch(() => null);
    // La gráfica del neto: para quien ve la columna Neto (área de dinero, o Nómina de su agente). A nadie más se le lee siquiera.
    const veNeto = nomina || puedeVerArea(rol, 'dinero');
    const pNeto = veNeto ? netoPorDia(tenantId) : null;
    const pSinCorreo = contarOperadoresSinCorreo(tenantId).catch(() => null);
    const perfilDes = await perfilDeTenant(tenantId);
    const administra = puedeVerArea(rol, 'administracion');
    // El CSV y el PDF salen de `/api/export/liquidaciones-externas`, que vuelve a exigir área de dinero y permiso de exportar.
    const exporta = puedeVerArea(rol, 'dinero') && puedeExportar(rol);
    const deTenant = contexto.filter(([k]) => k === 'tenant');
    const lectura = cargarDesgloses(tenantId, filtroDes, desdeDes, hastaDes, cursorDes, pFichas);
    const idDetalle = leerIdDetalle(sp.des_det);
    const paramsLista: Array<[string, string]> = [
      ...(filtroDes ? [['des_estado', filtroDes] as [string, string]] : []),
      ...(desdeDes ? [['des_desde', desdeDes] as [string, string]] : []),
      ...(hastaDes ? [['des_hasta', hastaDes] as [string, string]] : []),
      ...(cursorDes && sp.des_cursor ? [['des_cursor', sp.des_cursor] as [string, string]] : []),
    ];
    // El recibo de UN desglose: el elegido en la URL se empieza a leer aquí, sin esperar la lista; sin elección, `SeccionDesgloses` pide el del primero.
    const corrige = puedeMandarCorreccion(rol);
    const reciboDe = (id: string, elegido: boolean) => (
      <Bloque key={id} mensaje={tx('rest.no_se_pudo_leer_el_detalle')} esqueleto={<EsqRecibo />}>
        <PanelDetalleDesglose
          lectura={cargarDetalle(tenantId, id)} acciones={{
            reenviar: reenviarDesgloseExterno, liberar: liberarEnvioExterno,
            ...(corrige ? { corregir: corregirDesgloseExterno, cancelar: cancelarDesgloseExterno } : {}),
          }}
          correccion={corrige ? prepararCorreccion(tenantId, id) : null} elegido={elegido}
          mensaje={elegido ? leerMensajeDesglose(sp.des_msg, tx) : null} contexto={contexto} params={paramsLista}
          hrefPdf={exporta ? (pdf) => `/api/export/liquidaciones-externas?${new URLSearchParams([...deTenant, ['pdf', pdf]]).toString()}` : null}
        />
      </Bloque>
    );
    const hoy = hoyMx();
    const csv = new URLSearchParams([...deTenant, ['desde', desdeDes ?? hoyMx(new Date(Date.parse(inicioDiaMx(hoy)) - 29 * DIA_MS))], ['hasta', hastaDes ?? hoy]]);
    return (
      <MarcoLiquidaciones
        activa="desgloses" rol={rol} tenantId={tenantId} sufijo={sufijo} atencion={pAtencion}
        sub={
          <Bloque mensaje={tx('rest.no_se_pudieron_leer_los_desgloses_2')} esqueleto={null}>
            <FraseDiaCorreo tr={tr} recibidosHoy={pFichas.then((f) => f.recibidosHoy)} esperan={pAtencion} enviadosRhHoy={pEnviadas} />
          </Bloque>
        }
        acciones={(
          <>
            {administra && (
              <SeccionCargas tr={tr}
                acciones={{ desgloses: subirDesglosesExportados, contactos: subirContactosOperadores }}
                aviso={flash.aviso ?? null} error={flash.error ?? null} detalle={flash.detalle ?? null}
              />
            )}
            {exporta && <a className="btn btn-s" href={`/api/export/liquidaciones-externas?${csv.toString()}`}><IconoProto nombre="download" />{tx('rest.exportar_csv')}</a>}
          </>
        )}
      >
        <Bloque mensaje={tx('rest.no_se_pudieron_leer_los_desgloses_2')} esqueleto={<EsqCifrasLiq />}>
          <CifrasEsperadas fichas={pFichas} resumen={pResumen} sinCorreo={pSinCorreo} contexto={contexto} tr={tr}
            hrefSinCorreo={puedeVerRuta(rol, '/dashboard/operadores', perfilDes) ? `/dashboard/operadores${sufijo}` : null} />
        </Bloque>
        <Bloque mensaje={tx('liqp.cuadre.error')} esqueleto={<EsqCuadreDia />}>
          <CuadreEsperado resumen={pCuadre} enviadas={pEnviadas} tr={tr} />
        </Bloque>
        {nomina && (
          <Bloque mensaje={(await getT('dashboard_b')).t('lq.neto_error')} esqueleto={null}>
            <TotalNetoDelMes totales={leerTotalNetoDelMes(tenantId)} />
          </Bloque>
        )}
        {/* Arriba de la lista por decisión del dueño (27-dic-2026): primero el reparto y el neto, después el detalle. */}
        <div className="grid g2 mt liqp-par">
          <Bloque mensaje={tx('ana.error')} esqueleto={<EsqReparto />}>
            <CuadreTotal tenantId={tenantId} conMonto={veNeto} sufijo={sufijo} contexto={contexto} tr={tr} />
          </Bloque>
          {pNeto && (
            <Bloque mensaje={tx('liqp.neto.error')} esqueleto={<EsqNeto />}>
              <NetoEsperado neto={pNeto} paneles={panelesNeto(tenantId)} tr={tr} />
            </Bloque>
          )}
        </div>
        <Bloque mensaje={tx('rest.no_se_pudieron_leer_los_desgloses_2')} esqueleto={<EsqMaestro elegido={!!idDetalle} />}>
          <SeccionDesgloses lectura={lectura} filtro={filtroDes} desde={desdeDes} hasta={hastaDes} contexto={contexto}
            cursor={cursorDes ? sp.des_cursor : null} elegido={idDetalle} recibo={idDetalle ? reciboDe(idDetalle, true) : undefined} reciboDe={(id) => reciboDe(id, false)} />
        </Bloque>
      </MarcoLiquidaciones>
    );
  }

  // Las trece, lanzadas de una. `vigilar` sobre las que PUEDEN rechazar: una
  // promesa sin oyente que revienta antes de que su bloque la espere se
  // cuenta como unhandledRejection (ver la nota en `bloque.tsx`).
  const pKpis = vigilar(getKpis(tenantId));
  const pLiqs = vigilar(getLiquidaciones(tenantId));
  const pCosto = vigilar(traerResumenCostoIaTenant(tenantId, 'pagina_agente_liquidacion'));
  const pAbiertos = vigilar(contarViajes(tenantId, ['abierto']));
  const pEnCuadre = vigilar(contarViajes(tenantId, ['en_cuadre']));
  const pLiquidados = vigilar(contarViajes(tenantId, ['liquidado']));
  // Secundarios: cada uno degrada solo.
  const pPorDia = safe(() => getLiquidacionesPorDia(tenantId, 84));
  const pHechos = safe(() => getHechosSolos(tenantId));
  const pPorTipo = safe(() => getDineroObservadoPorTipo(tenantId));
  const pStats = safe(() => getStatsPorOperador(tenantId));
  const pAhorro = safe(() => getValorAhorro(tenantId));
  const pConfig: Promise<LikidaConfig | null> = safe(() => getConfig(tenantId));
  // La ficha de corridas (B3): el corazón del producto era el ÚNICO de los
  // 7 agentes sin bitácora hasta la Fase 1 del blueprint (0115); su corrida
  // es el cierre por WhatsApp. null = no se pudo leer, y la ficha lo dice.

  // ── FE-5 · BLOQ-6: LA COLA ES SU PROPIA CONSULTA ────────────────────────
  // Ya no un filtro en memoria sobre `getLiquidaciones` (50 más recientes ≈
  // 2.4 h a 500 cierres/día). Va por llave, por antigüedad y con `count` real
  // de la base; primaria, o sea SIN `safe`: una cola que no se pudo leer
  // enseña su error, nunca «nada que firmar».
  const filtros = leerFiltrosCola(sp);
  const pCola = vigilar(colaRevision(tenantId, filtros, decodificarCursorCola(sp.cursor)));
  // El selector de terminales sí degrada: sin él la cola sigue sirviendo.
  const pTerminales = safe(() => listarTerminales(tenantId));

  /** Buscador de catálogo para los combos de operador/unidad de los filtros.
   *  Re-gatea con la sesión REAL: es alcanzable por POST directo y devuelve
   *  nombres de UNA flota. Lanza ante rechazo — una lista vacía afirmaría
   *  "ningún chofer se llama así". */
  async function buscarFiltro(tipo: TipoCatalogo, q: string): Promise<OpcionCatalogo[]> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) return [];
    if (!puedeOperarLiquidacion(s.rol)) throw await falla('lq.rol_no_ve');
    if (tipo !== 'operador' && tipo !== 'unidad') throw await falla('lq.catalogo');
    return buscarCatalogo(s.tenantId, tipo, typeof q === 'string' ? q : '');
  }

  // ── LIQUIDACIONES EXTERNAS (0370) ───────────────────────────────────────
  // Su propia consulta y su propio `Bloque`: primarias (sin `safe`) — una
  // sección que no se pudo leer enseña su error, jamás «ninguna liquidación».
  const filtroExterno = leerFiltroExterno(sp.ext_estado);
  const filtroListado: FiltroListado = filtroExterno === 'no_coincide'
    ? { acuseTipo: 'no_coincide' }
    : filtroExterno ? { estado: filtroExterno } : {};
  const cursorExterno = sp.ext_cursor ? decodificarCursor(sp.ext_cursor) : null;
  const pFichasExternas = vigilar(Promise.all([contarPorEstado(tenantId), contarNoCoincide(tenantId)])
    .then(([porEstado, noCoincide]) => ({ porEstado, noCoincide })));
  const pPaginaExterna = vigilar(listarLiquidacionesExternas(tenantId, filtroListado, 20, cursorExterno, true)
    .then((r) => {
      const ultima = r.filas.at(-1);
      return {
        filas: r.filas, hayMas: r.hayMas, total: r.total,
        siguiente: r.hayMas && ultima ? codificarCursor({ creadoEn: ultima.creadaEn, id: ultima.id }) : null,
      };
    }));

  // El estado del aviso a la oficina de las discrepancias de ESTA página (0643). Mejor esfuerzo: sin la tabla o con un error de lectura
  // es `null` y la pantalla no pinta rótulo (jamás inventa uno).
  const pAvisos = pPaginaExterna
    .then((pg) => avisosDiscrepanciaDe(tenantId, pg.filas.filter((l) => l.acuseTipo === 'no_coincide').map((l) => l.id)))
    .then((m) => (m ? Object.fromEntries([...m].map(([id, a]) => [id, { estado: a.estado }])) : null))
    .catch(() => null);

  // El formato de la flota (0564): solo para decidir qué enlaces se pintan; si no se pudo leer, no se pintan.
  // La copia al jefe no depende del formato (0645): se lee de los teléfonos, con o sin Excel de muestra.
  const pFormato = Promise.all([leerFormatoFlota(tenantId), leerTelefonosFlota(tenantId)])
    .then(([c, t]) => ({ excel: c !== null, copia: (t?.copia.length ?? 0) > 0 }))
    .catch(() => null);

  /** Reintenta UNA entrega fallida. Re-gatea con la sesión REAL (es alcanzable
   *  por POST directo) y siempre vuelve a la pantalla con el resultado en la
   *  URL: ni un éxito ni un fallo pasan en silencio. */
  async function reintentarExterna(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    // A37-A1-liquidaciones-20: manda por WhatsApp a teléfonos reales con cifras: lo administra el dueño, no basta VER la ruta (el contador ve dinero).
    if (!puedeOperarLiquidacion(s.rol) || !puedeAdministrar(s.rol)) throw await falla('lq.solo_admin');
    const id = String(fd.get('id') ?? '');
    let resultado: 'reintentada' | 'no_aplica' | 'no_encontrada' | 'error' = 'no_encontrada';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      try {
        resultado = await reintentarLiquidacionExterna(s.tenantId, id.toLowerCase(), s.userId);
      } catch {
        resultado = 'error';
      }
    }
    revalidatePath('/dashboard/agentes/liquidacion');
    redirect(`/dashboard/agentes/liquidacion?${new URLSearchParams([...contexto, ['ext_msg', resultado]]).toString()}#liquidaciones-externas`);
  }

  /** Sube el CSV/Excel de liquidaciones que la oficina ya tiene: entra por el mismo camino que POST /v1/liquidaciones-externas. */
  async function subirLiquidacionesExternas(fd: FormData): Promise<void> {
    'use server';
    const { t: tx } = await getT('agentes');
    const { t: tb } = await getT('dashboard_b');
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    if (!puedeOperarLiquidacion(s.rol) || !puedeVerArea(s.rol, 'administracion')) throw await falla('lq.solo_duenio_liquidaciones');
    const a = fd.get('archivo');
    const params: Array<[string, string]> = [...contexto];
    // A37-S14-07: el detalle (texto) viaja en una cookie de servidor, no en la URL; en la URL solo quedan códigos validados.
    let detalleImportacion: string | undefined;
    if (!(a instanceof File) || a.size === 0) {
      params.push(['ext_msg', 'importacion_error']); detalleImportacion = tx('rest.elige_el_archivo_de_liquidaciones_csv');
    } else if (a.size > 4_000_000) {
      params.push(['ext_msg', 'importacion_error']); detalleImportacion = tx('rest.el_archivo_pesa_demasiado_maximo_4');
    } else {
      try {
        const r = await importarLiquidacionesDeArchivo(s.tenantId, a.name, new Uint8Array(await a.arrayBuffer()));
        const detalle = (r.error ?? r.problemas.slice(0, 5).map((x) => `${x.clave ?? tb('lq.archivo')}: ${x.motivo}`).join(' · ')).slice(0, 700);
        params.push(['ext_msg', r.error ? 'importacion_error' : 'importada'], ['ext_imp', `${r.recibidas}.${r.repetidas}.${r.problemas.length}`]);
        if (detalle) detalleImportacion = detalle;
      } catch {
        params.push(['ext_msg', 'importacion_error']); detalleImportacion = tx('rest.no_se_pudo_procesar_el_archivo');
      }
    }
    await dejarFlash('/dashboard/agentes/liquidacion', { detalle: detalleImportacion });
    revalidatePath('/dashboard/agentes/liquidacion');
    redirect(`/dashboard/agentes/liquidacion?${new URLSearchParams(params).toString()}#liquidaciones-externas`);
  }

  /** Reenvía la copia al jefe de flota de UNA liquidación ya entregada (la primera pudo no llegar). */
  async function reenviarCopiaExterna(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    // A37-A1-liquidaciones-20: manda por WhatsApp a teléfonos reales con cifras: lo administra el dueño, no basta VER la ruta (el contador ve dinero).
    if (!puedeOperarLiquidacion(s.rol) || !puedeAdministrar(s.rol)) throw await falla('lq.solo_admin');
    const id = String(fd.get('id') ?? '');
    let resultado: 'copia_enviada' | 'copia_ya' | 'copia_fallo' | 'copia_sin_jefe' | 'canal_correo' | 'no_encontrada' | 'error' = 'no_encontrada';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      try {
        const r = await reenviarCopiaAJefe(s.tenantId, id.toLowerCase());
        resultado = r.estado === 'enviada' ? 'copia_enviada' : r.estado === 'ya_enviada' ? 'copia_ya'
          : r.estado === 'sin_destinatarios' ? 'copia_sin_jefe' : r.estado === 'canal_correo' ? 'canal_correo' : r.estado === 'no_enviada' ? 'copia_fallo' : 'no_encontrada';
      } catch {
        resultado = 'error';
      }
    }
    revalidatePath('/dashboard/agentes/liquidacion');
    redirect(`/dashboard/agentes/liquidacion?${new URLSearchParams([...contexto, ['ext_msg', resultado]]).toString()}#liquidaciones-externas`);
  }

  /** «Reavisar» una discrepancia: rearma el aviso fallido o pendiente y lo manda ya. Re-gatea con la sesión REAL (es alcanzable por
   *  POST directo) y vuelve a la pantalla con el resultado en la URL. */
  async function reavisarExterna(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    // A37-A1-liquidaciones-20: manda por WhatsApp a teléfonos reales con cifras: lo administra el dueño, no basta VER la ruta (el contador ve dinero).
    if (!puedeOperarLiquidacion(s.rol) || !puedeAdministrar(s.rol)) throw await falla('lq.solo_admin');
    const id = String(fd.get('id') ?? '');
    let resultado: 'reaviso_ok' | 'reaviso_parcial' | 'reaviso_pendiente' | 'reaviso_ya' | 'reaviso_en_curso' | 'canal_correo' | 'no_aplica' | 'no_encontrada' | 'error' = 'no_encontrada';
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      try {
        const r = await reavisarDiscrepancia(s.tenantId, id.toLowerCase(), s.userId);
        resultado = r === 'reavisada' ? 'reaviso_ok' : r === 'parcial' ? 'reaviso_parcial' : r === 'pendiente' ? 'reaviso_pendiente'
          : r === 'ya_enviado' ? 'reaviso_ya' : r === 'en_curso' ? 'reaviso_en_curso' : r;
      } catch {
        resultado = 'error';
      }
    }
    revalidatePath('/dashboard/agentes/liquidacion');
    redirect(`/dashboard/agentes/liquidacion?${new URLSearchParams([...contexto, ['ext_msg', resultado]]).toString()}#liquidaciones-externas`);
  }

  // Derivadas: `.then` sobre promesas YA lanzadas — no añaden espera, solo
  // dicen qué hacer cuando lleguen, y agrupan lo que una MISMA tarjeta pinta.
  // El enlace «Ver» de «Sus reglas» solo se pinta si la ruta destino es visible CON el perfil de la flota: sin él, una flota
  // `cinco_agentes` veía el enlace y /dashboard/configuracion la rebotaba. `perfilDeTenant` va en la misma caché de 30 s.
  const perfilFlota = await perfilDeTenant(tenantId);
  const extra: ExtraAgenteLiquidacion = {
    puedeVerReglas: puedeVerRuta(rol, '/dashboard/configuracion', perfilFlota),
    ciclo: vigilar(Promise.all([pAbiertos, pEnCuadre, pKpis, pLiquidados]).then(
      ([abiertos, enCuadre, kpis, liquidados]) => ({ abiertos, enCuadre, porRevisar: kpis.porRevisar, liquidados }))),
    cierresPorDia: pPorDia.then((porDia) => porDia?.map((d) => ({ fecha: d.dia, valor: d.valor })) ?? null),
    // "Lo que hizo solo" es UNA tarjeta con cuatro fuentes: van juntas para
    // que aterrice completa y no a pedazos.
    hizoSolo: vigilar(Promise.all([pHechos, pAhorro, pCosto]).then(([hechos, ahorro, costo]) => ({
      hechos,
      huerfanos: ahorro ? { resueltos: ahorro.huerfanosResueltos, totales: ahorro.huerfanosTotales } : null,
      docsProcesados: ahorro?.documentosProcesados ?? null,
      actividadIa: 'ok' in costo
        ? costo.ok.porFase.filter((f) => f.fase !== 'chat').reduce((s, f) => s + f.n, 0)
        : null,
    }))),
    porTipo: pPorTipo,
    operadores: pStats.then((stats) => stats
      ?.filter((o) => o.diferencias > 0)
      .sort((a, b) => b.diferencias - a.diferencias)
      .slice(0, 6)
      .map((o) => ({ etiqueta: o.nombre, valor: o.diferencias })) ?? null),
    politica: pConfig.then((config) => config?.politica ?? null),
  };

  async function guardarEstrategia(_previo: ResultadoEstrategia, fd: FormData): Promise<ResultadoEstrategia> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtadoAccion('/dashboard/agentes/liquidacion', sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeOperarLiquidacion(s.rol) || !puedeAdministrar(s.rol)) {
      return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_6') };
    }
    try {
      const umbral = validarUmbralConfianza(String(fd.get('umbralConfianza') ?? ''));
      await guardarEstrategiaAgente(s.tenantId, { liquidacion: { umbralConfianza: umbral } }, { id: s.userId });
      revalidatePath('/dashboard/agentes/liquidacion');
      return { ok: true, mensaje: tx('rest.listo_las_lecturas_por_debajo_de', { umbral }) };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar la estrategia', await idiomaActual()) };
    }
  }

  // El flujo de fotos por WhatsApp no está en el prototipo: se pinta con sus mismas piezas (`../piezas`), con las acciones de siempre.
  return (
    <MarcoLiquidaciones activa="desgloses" rol={rol} tenantId={tenantId} sufijo={sufijo}
      sub={<Bloque mensaje={tx('rest.no_se_pudieron_leer_las_liquidaciones')} esqueleto={null}><FraseDiaWhatsapp kpis={pKpis} tr={tr} /></Bloque>}>
    <VistaAgenteLiquidacion
      tr={tr}
      kpis={pKpis}
      liquidaciones={pLiqs}
      cola={{ cola: pCola, filtros, terminales: pTerminales, buscar: buscarFiltro, contexto, sufijo }}
      externas={
        <Bloque mensaje={tx('rest.no_se_pudieron_leer_las_liquidaciones')} esqueleto={<EsqTabla filas={4} />}>
          <SeccionExternas
            fichas={pFichasExternas} pagina={pPaginaExterna} filtroEstado={filtroExterno}
            contexto={contexto} mensaje={leerMensajeExterno(sp.ext_msg)}
            puedeReintentar reintentar={reintentarExterna}
            formato={pFormato} reenviarCopia={reenviarCopiaExterna} avisos={pAvisos} reavisar={reavisarExterna}
            subirArchivo={puedeVerArea(rol, 'administracion') ? subirLiquidacionesExternas : undefined}
            importacion={{ conteo: sp.ext_imp, detalle: flash.detalle }}
          />
        </Bloque>
      }
      extra={extra}
      sufijo={sufijo}
      notificaciones={
        <>
          {/* La estrategia (B4): solo el dueño, y solo con la config actual
              legible — sin ella, la forma guardaría a ciegas. */}
          {puedeAdministrar(rol) && (
            <Bloque mensaje={tx('rest.no_se_pudo_leer_la_estrategia')} esqueleto={null}>
              <BloqueEstrategia pConfig={pConfig} accion={guardarEstrategia} />
            </Bloque>
          )}
          {/* Fase 4a: sin la bitácora de corridas ni «Notificaciones» (vive en /dashboard/notificaciones): la guía las retira del agente. */}
        </>
      }
    />
    </MarcoLiquidaciones>
  );
}

async function BloqueEstrategia({ pConfig, accion }: {
  pConfig: Promise<LikidaConfig | null>;
  accion: (previo: ResultadoEstrategia, fd: FormData) => Promise<ResultadoEstrategia>;
}) {
  const config = await pConfig;
  if (config === null) return null;
  return <FormaEstrategiaLiquidacion accion={accion} umbralActual={config.agentes.liquidacion.umbralConfianza} />;
}

async function CifrasEsperadas({ fichas, resumen, sinCorreo, contexto, hrefSinCorreo, tr }: {
  fichas: Promise<FichasDesgloses>; resumen: ReturnType<typeof resumirAtencion>; sinCorreo: Promise<number | null>;
  contexto: Array<[string, string]>; hrefSinCorreo: string | null; tr: TrAgentes;
}) {
  const [f, r, s] = await Promise.all([fichas, resumen, sinCorreo]);
  return <CifrasDesgloses tr={tr} contexto={contexto} hrefSinCorreo={hrefSinCorreo}
    cifras={{ fichas: f, retenidas: r && { esperan: r.retenidasEsperan, historicas: r.retenidasHistoricas }, sinCorreo: s }} />;
}

async function CuadreEsperado({ resumen, enviadas, tr }: { resumen: Promise<ResumenCorrida | null>; enviadas: Promise<number | null>; tr: TrAgentes }) {
  const [r, e] = await Promise.all([resumen, enviadas]);
  return <TarjetaCuadre resumen={r} enviadas={e} tr={tr} />;
}

/** Todas las bitácoras repartidas en un solo grupo cada una: la suma es la de «Análisis». */
async function CuadreTotal({ tenantId, conMonto, sufijo, contexto, tr }: { tenantId: string; conMonto: boolean; sufijo: string; contexto: Array<[string, string]>; tr: TrAgentes }) {
  const datos = await leerCuadre(tenantId);
  if (datos === null) return <Tarjeta titulo={tr.t('cua.titulo')} clase="mt"><p className="muted sm" role="alert">{tr.t('ana.error')}</p></Tarjeta>;
  if (datos.n === 0 && !datos.canceladas) return null;
  const atencion = `${RUTA_LIQ}/atencion${sufijo}`;
  return (
    <Tarjeta titulo={tr.t('cua.titulo')} clase="mt">
      <CuadreLiquidaciones conBarra datos={datos} conMonto={conMonto} tr={tr} href={{ negativo: atencion, otro: atencion, enviada: `?${new URLSearchParams([...contexto, ['des_estado', 'enviado']]).toString()}#desgloses` }} />
    </Tarjeta>
  );
}

async function NetoEsperado({ neto, paneles, tr }: { neto: Promise<NetoPorDia | null>; paneles: Promise<PanelPeriodo[]>; tr: TrAgentes }) {
  const [n, periodos] = await Promise.all([neto, paneles]);
  return <TarjetaNetoPorDia neto={n} tr={tr} periodos={periodos} />;
}
