import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { resolverTenantEfectivo, resolverTenantAtado, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta, puedeOperarAgente } from '@/lib/auth/visibilidad';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { logger } from '@/lib/logger';
import { valoresDeForma } from '@/lib/likida/conductor/config_forma';
import { requisitosFase2 } from '@/lib/likida/conductor/fase2_requisitos';
import { guardarConfigDelPanel } from '@/lib/likida/conductor/acciones_config';
import { altaVoluntarioDelPanel, bajaVoluntarioDelPanel, telefonoDePilotoValido } from '@/lib/likida/conductor/acciones_voluntarios';
import { buscarCandidatosVoluntarios, cargarContactosTrafico, leerAgenteChoferHabilitado, leerConfigConductor, leerDatosConstancia, leerDocumentosCliente, leerDatosPreflight, leerEntradaInsights, leerRutasAutorizadas, leerTopeVoluntarios, listarVoluntarios } from '@/lib/likida/conductor/repo';
import { importarRutasDelPanel, marcarRutaRevisadaDelPanel } from '@/lib/likida/conductor/acciones_rutas';
import { altaDocumentoDelPanel, bajaDocumentoDelPanel } from '@/lib/likida/conductor/acciones_documentos_cliente';
import { DIAS_REVISION_RUTAS_DEFAULT, hoyDeLaFlota, MAX_BYTES_CSV_RUTAS, rutasPendientesDeRevision } from '@/lib/likida/conductor/rutas';
import { evaluarPreflight } from '@/lib/likida/conductor/preflight_piloto';
import { emailDeUsuario } from '@/lib/likida/conductor/trabajo';
import { leerCatalogosFiltro, leerIndicadores, listarSitios } from '@/lib/likida/conductor/repo_validacion';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { sufijoTenant } from '../../../sufijo';
import { ahoraMs } from '@/lib/saludo';
import { getConfig, type LikidaConfig } from '@/lib/likida/config';
import { getEventosConductores, getTiempoAceptacionChofer } from '@/lib/likida/analytics';
import { viajesEsperandoAceptarPaginados } from '@/lib/likida/repo_paginado';
import { ultimasCorridas } from '@/lib/likida/agentes/corridas';
import { validarHorasEscalacion, guardarEstrategiaAgente } from '@/lib/likida/agentes/estrategia';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { calcularInsights } from '@/lib/likida/conductor/insights';
import { armarConstancia } from '@/lib/likida/conductor/constancia';
import { indicadoresVista } from '@/lib/likida/conductor/tablero';
import { BarraFiltros, Disclosure, EsqBloque, FiltroOpciones } from '@/app/dashboard/agentes/piezas';
import type { TrAgentes } from '@/app/dashboard/agentes/i18n-agentes';
import { Bloque, vigilar } from '../../../bloque';
import { SeccionNotificaciones } from '../../seccion-notificaciones';
import { FichaCorridas } from '../../ficha-corridas';
import { FormaEstrategiaConductores, type ResultadoEstrategia } from '../../estrategia-forma';
import { ConstanciaReportes } from '../constancia-vista';
import { contarImportados, contarSinAvisar, leerTableroConductor } from '../datos';
import { IndicadoresHitos, ReubicacionesPorCliente } from '../tablero-hitos';
import { BloqueBitacora, BloqueCola, LineaAceptacion, TarjetaInsights, type ColaConductores, type EsperaAceptar } from '../vista';
import { VistaConfigConductor } from './vista';
import { esTelefonoDemo } from '@/lib/meta/telefono_demo';
import type { DatosVoluntarios, ResultadoConfig } from './forma';
import type { ResultadoSitio } from '../sitios/formas';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('conductores.forma.configuracion_del_agente_conductor') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/conductores/configuracion';

type ParametrosPagina = { vista?: string; tenant?: string; rol?: string; q?: string; dias?: string };

/** A nivel de módulo (no dentro del componente): una acción `'use server'` no puede cerrar sobre funciones locales. */
async function ejecutarVoluntario(cual: 'alta' | 'baja', sp: ParametrosPagina, tenantRenderizado: string, fd: FormData): Promise<ResultadoConfig> {
  const { t: tx } = await getT('agentes');
  const s = await resolverTenantAtado(RUTA, sp, tenantRenderizado);
  if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
  if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.no_tienes_acceso_a_esta_configuracion') };
  const email = await emailDeUsuario(s.userId).catch(() => null);
  const ctx = { tenantId: s.tenantId, rol: s.rol, usuarioId: s.userId, email };
  const r = cual === 'alta' ? await altaVoluntarioDelPanel(ctx, fd) : await bajaVoluntarioDelPanel(ctx, fd);
  if (r.ok) revalidatePath(RUTA);
  return r;
}

/** T-A5-48: importar rutas autorizadas (CSV). A nivel de módulo por la misma razón. El permiso y el tenant salen de la SESIÓN. */
async function ejecutarImportarRutas(sp: ParametrosPagina, tenantRenderizado: string, fd: FormData): Promise<ResultadoSitio> {
  const { t: tx } = await getT('agentes');
  const s = await resolverTenantAtado(RUTA, sp, tenantRenderizado);
  if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
  if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.no_tienes_acceso_a_esta_configuracion') };
  const archivo = fd.get('archivo');
  let texto = '';
  if (archivo instanceof File && archivo.size > 0) {
    if (archivo.size > MAX_BYTES_CSV_RUTAS) return { ok: false, error: tx('rest.el_archivo_pesa_mas_de_1') };
    texto = await archivo.text();
  } else if (typeof fd.get('csv') === 'string') texto = fd.get('csv') as string;
  const r = await importarRutasDelPanel({ tenantId: s.tenantId, rol: s.rol }, { texto });
  if (r.ok) revalidatePath(RUTA);
  return r;
}

/** T-A5-50: «Revisada». A nivel de módulo por la misma razón; el permiso y el tenant salen de la SESIÓN. */
async function ejecutarRutaRevisada(sp: ParametrosPagina, tenantRenderizado: string, fd: FormData): Promise<ResultadoSitio> {
  const { t: tx } = await getT('agentes');
  const s = await resolverTenantAtado(RUTA, sp, tenantRenderizado);
  if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
  if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.no_tienes_acceso_a_esta_configuracion') };
  const id = fd.get('id');
  const r = await marcarRutaRevisadaDelPanel({ tenantId: s.tenantId, rol: s.rol }, { id: typeof id === 'string' ? id : '' });
  if (r.ok) revalidatePath(RUTA);
  return r;
}

/** T-A5-52: alta de un documento del catálogo de un cliente. A nivel de módulo por la misma razón; el permiso y el tenant salen de la SESIÓN. */
async function ejecutarAltaDocumento(sp: ParametrosPagina, tenantRenderizado: string, fd: FormData): Promise<ResultadoSitio> {
  const { t: tx } = await getT('agentes');
  const s = await resolverTenantAtado(RUTA, sp, tenantRenderizado);
  if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
  if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.no_tienes_acceso_a_esta_configuracion') };
  const r = await altaDocumentoDelPanel({ tenantId: s.tenantId, rol: s.rol }, {
    clienteId: fd.get('clienteId'), nombre: fd.get('nombre'), tipo: fd.get('tipo'), requiereFirma: fd.get('requiereFirma'), requiereSello: fd.get('requiereSello'),
  });
  if (r.ok) revalidatePath(RUTA);
  return r;
}

/** T-A5-52: baja de un documento del catálogo. A nivel de módulo por la misma razón; el permiso y el tenant salen de la SESIÓN. */
async function ejecutarBajaDocumento(sp: ParametrosPagina, tenantRenderizado: string, fd: FormData): Promise<ResultadoSitio> {
  const { t: tx } = await getT('agentes');
  const s = await resolverTenantAtado(RUTA, sp, tenantRenderizado);
  if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
  if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.no_tienes_acceso_a_esta_configuracion') };
  const id = fd.get('id');
  const r = await bajaDocumentoDelPanel({ tenantId: s.tenantId, rol: s.rol }, { id: typeof id === 'string' ? id : '' });
  if (r.ok) revalidatePath(RUTA);
  return r;
}

/**
 * La configuración de flota del Agente 5 «Conductor»: escalera de recordatorios, ventana horaria, tope diario, plazos,
 * validación de ubicación, avisos a la oficina y a quién se escala. Antes solo se editaba con `PUT /v1/conductor/config`.
 * El jefe de tráfico la ve; el dueño la guarda (misma validación que el PUT).
 */
export default async function PaginaConfigConductor({ searchParams }: { searchParams: Promise<ParametrosPagina> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  // Lo que antes llenaba Seguimiento se lanza aquí y se espera en su propio bloque plegado: no retiene los ajustes (FE-14).
  const plegados = lanzarPlegados(tenantId, sp.dias);

  const [config, contactos, catalogos] = await Promise.all([
    leerConfigConductor(tenantId).catch((e) => { logger.warn('conductor.config_no_leida', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; }),
    leerONull('dashboard.conductores_config.sin_contactos_trafico', () => cargarContactosTrafico(tenantId)),
    leerONull('dashboard.conductores_config.sin_catalogos', () => leerCatalogosFiltro(tenantId)),
  ]);
  // T-A5-25: el preflight del piloto (solo lectura). `null` = no se pudo leer.
  const preflight = await leerDatosPreflight(tenantId).then(evaluarPreflight)
    .catch((e) => { logger.warn('conductor.preflight_no_leido', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; });
  const busqueda = typeof sp.q === 'string' ? sp.q.slice(0, 40) : '';
  const voluntarios: DatosVoluntarios | null = await Promise.all([
    leerTopeVoluntarios(tenantId), listarVoluntarios(tenantId), buscarCandidatosVoluntarios(tenantId, busqueda),
  ]).then(([tope, actuales, candidatos]) => ({
    tope, busqueda,
    voluntarios: actuales.map((o) => ({ id: o.id, nombre: o.nombre, telefono: o.telefono })),
    candidatos: candidatos.filter((o) => !esTelefonoDemo(o.telefono) && telefonoDePilotoValido(o.telefono)).slice(0, 50).map((o) => ({ id: o.id, nombre: o.nombre, telefono: o.telefono })),
  })).catch((e) => { logger.warn('conductor.voluntarios_no_leidos', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; });

  async function accionGuardar(_previo: ResultadoConfig, fd: FormData): Promise<ResultadoConfig> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.no_tienes_acceso_a_esta_configuracion') };
    const email = await emailDeUsuario(s.userId).catch(() => null);
    const r = await guardarConfigDelPanel({ tenantId: s.tenantId, rol: s.rol, usuarioId: s.userId, email }, fd);
    if (r.ok) revalidatePath(RUTA);
    return r;
  }

  async function accionAlta(_previo: ResultadoConfig, fd: FormData): Promise<ResultadoConfig> {
    'use server';
    return ejecutarVoluntario('alta', sp, tenantId, fd);
  }
  async function accionBaja(_previo: ResultadoConfig, fd: FormData): Promise<ResultadoConfig> {
    'use server';
    return ejecutarVoluntario('baja', sp, tenantId, fd);
  }

  // T-A5-50: la lista de rutas sin revisar. Solo se lee si el usuario puede importar rutas (es quien las mantiene). `null` = no se pudo leer.
  // Ruling: el plazo es la constante de 90 días (la tabla de configuración no tiene columna y no hay migración libre; cambiarlo es un parámetro).
  let totalRutas = 0;
  const rutasPendientes = puedeOperarAgente(rol, 'conductor')
    ? await leerRutasAutorizadas(tenantId).then((rutas) => { totalRutas = rutas.length; return rutasPendientesDeRevision(rutas, hoyDeLaFlota(new Date()), DIAS_REVISION_RUTAS_DEFAULT); })
      .catch((e) => { logger.warn('conductor.rutas_pendientes_no_leidas', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; })
    : null;

  async function accionRutaRevisada(_previo: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    return ejecutarRutaRevisada(sp, tenantId, fd);
  }

  // T-A5-52: los documentos que pide cada cliente. Solo se leen si el usuario puede editarlos. `null` = no se pudo leer.
  const documentosCliente = puedeOperarAgente(rol, 'conductor')
    ? await leerDocumentosCliente(tenantId).catch((e) => { logger.warn('conductor.documentos_cliente_no_leidos', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; })
    : undefined;

  async function accionAltaDocumento(_previo: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    return ejecutarAltaDocumento(sp, tenantId, fd);
  }
  async function accionBajaDocumento(_previo: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    return ejecutarBajaDocumento(sp, tenantId, fd);
  }

  async function guardarEstrategia(_previo: ResultadoEstrategia, fd: FormData): Promise<ResultadoEstrategia> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA) || !puedeAdministrar(s.rol)) {
      return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_6') };
    }
    try {
      const horas = validarHorasEscalacion(String(fd.get('horasEscalacion') ?? ''));
      await guardarEstrategiaAgente(s.tenantId, { conductores: { horasEscalacion: horas } }, { id: s.userId });
      revalidatePath(RUTA);
      return { ok: true, mensaje: tx('rest.listo_se_escala_a_las_horas', { horas }) };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar la estrategia') };
    }
  }

  async function accionImportarRutas(_previo: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    return ejecutarImportarRutas(sp, tenantId, fd);
  }

  // Funciones opcionales: qué le falta hoy a cada una. Lo que no se pudo leer es `null` y no se afirma que falte.
  const [patiosCargados, perfilFlota] = await Promise.all([
    leerONull('dashboard.conductores_config.sin_patios', async () => (await listarSitios(tenantId, { tipo: 'patio', limite: 1, soloActivas: true })).sitios.length),
    perfilDeTenant(tenantId),
  ]);
  const requisitos = config ? requisitosFase2({ config, patios: patiosCargados, documentos: documentosCliente ? documentosCliente.length : null }) : undefined;

  const tr = await getT('agentes');
  return (
    <VistaConfigConductor
      tr={tr}
      plegados={(
        <>
          <Bloque mensaje={tr.t('rest.no_se_pudieron_leer_los_insights')} esqueleto={<EsqBloque alto={60} />}>
            <BloqueResultados p={plegados} ocultos={ocultosDe(sp)} abierto={sp.dias !== undefined} tr={tr} />
          </Bloque>
          {/* La estrategia (B4): solo el dueño la edita, y solo con la config actual legible (sin ella, la forma guardaría a ciegas). */}
          {puedeAdministrar(rol) && (
            <Bloque mensaje={tr.t('rest.no_se_pudo_leer_la_estrategia')} esqueleto={<EsqBloque alto={60} />}>
              <BloqueEstrategia pConfig={plegados.pConfig} accion={guardarEstrategia} />
            </Bloque>
          )}
          <Disclosure titulo={tr.t('ag.cd.actividad')} resumen={tr.t('ag.cd.actividad_resumen')}>
            <div className="ag-pila">
              <Bloque mensaje={tr.t('conductores.vista.no_se_pudo_leer_la')} esqueleto={<EsqBloque alto={120} />}>
                <BloqueCola cola={plegados.pCola} sufijo={sufijoTenant(sp)} />
              </Bloque>
              <Bloque mensaje={tr.t('conductores.vista.no_se_pudo_leer_la_2')} esqueleto={<EsqBloque alto={120} />}>
                <BloqueBitacora eventos={plegados.pEventos} />
              </Bloque>
            </div>
          </Disclosure>
          <Bloque mensaje={tr.t('rest.no_se_pudo_leer_la_bitacora')} esqueleto={<EsqBloque alto={60} />}>
            <BloqueCorridas pCorridas={plegados.pCorridas} />
          </Bloque>
          {/* Notificaciones hace SUS propias lecturas: en su propio boundary no retiene a nadie. */}
          <Bloque mensaje={tr.t('rest.no_se_pudo_leer_la_configuracion_2')} esqueleto={<EsqBloque alto={60} />}>
            <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="conductores" />
          </Bloque>
        </>
      )}
      pestanas={<PestanasAgente ficha="conductores" activa="configuracion" sp={sp} rol={rol} tenantId={tenantId} />}
      sufijo={sufijoTenant(sp)} config={config} valores={config ? valoresDeForma(config) : null} contactos={contactos}
      patios={catalogos?.terminales ?? []} puedeEditar={puedeAdministrar(rol)} accionGuardar={accionGuardar}
      voluntarios={voluntarios} accionAlta={accionAlta} accionBaja={accionBaja}
      requisitosFase2={requisitos} compuertaFija={perfilFlota === 'cinco_agentes'}
      preflight={preflight} puedeForzarPreflight={rol === 'superadmin'}
      accionImportarRutas={puedeOperarAgente(rol, 'conductor') ? accionImportarRutas : undefined}
      rutasPendientes={rutasPendientes} totalRutas={totalRutas} diasRevisionRutas={DIAS_REVISION_RUTAS_DEFAULT}
      accionRutaRevisada={puedeOperarAgente(rol, 'conductor') ? accionRutaRevisada : undefined}
      documentosCliente={documentosCliente} clientes={catalogos?.clientes ?? []}
      accionAltaDocumento={puedeOperarAgente(rol, 'conductor') ? accionAltaDocumento : undefined} accionBajaDocumento={puedeOperarAgente(rol, 'conductor') ? accionBajaDocumento : undefined}
    />
  );
}

// ── Lo que se consulta de vez en cuando: indicadores, resultados, estrategia, actividad y notificaciones ───────────────────────────

/** Una sección que no se pudo leer → `null` → su leyenda honesta. */
const seguro = <T,>(fn: () => Promise<T>): Promise<T | null> => leerONull('dashboard.conductores_config.seccion_sin_leer', fn);

function ocultosDe(sp: ParametrosPagina): Record<string, string> {
  return { ...(sp.tenant ? { tenant: sp.tenant } : sp.vista ? { vista: sp.vista } : {}), ...(sp.rol ? { rol: sp.rol } : {}) };
}

function lanzarPlegados(tenantId: string, diasPedidos: string | undefined) {
  const dias = ['1', '7', '30'].includes(diasPedidos ?? '') ? Number(diasPedidos) : 7;
  const ahora = ahoraMs();
  const desde = new Date(ahora - dias * 86_400_000);
  const pConfigConductor = vigilar(leerConfigConductor(tenantId));
  return {
    dias,
    pIndicadores: seguro(async () => indicadoresVista(await leerIndicadores(tenantId, desde, new Date(ahora + 60_000), {}))),
    // T-A5-32: «qué pasó · qué significa · qué hacer». `null` = no se pudo leer → la tarjeta lo dice.
    pInsights: seguro(async () => {
      const [entrada, config] = await Promise.all([leerEntradaInsights(tenantId, desde, {}), pConfigConductor]);
      return {
        recortada: entrada.hayMas,
        insights: calcularInsights({
          hitos: entrada.hitos, cruces: entrada.cruces, episodios: entrada.episodios, viajesSinSitio: null,
          lineaBase: { llamadasPorViaje: config.lineaBaseLlamadasPorViaje, registradaEn: config.lineaBaseRegistradaEn },
        }),
      };
    }),
    // T-A5-06: el tiempo medio en aceptar, SIN los viajes que escribió la importación, y cuántos escribió ella.
    pAceptacion: vigilar(Promise.all([contarImportados(tenantId), seguro(() => getTiempoAceptacionChofer(tenantId))])
      .then(([importados, tiempoAceptacion]) => ({ importados, tiempoAceptacion }))),
    // T-A5-67: la constancia de reportes por operador del periodo, con su CSV. Solo con la perilla encendida (apagada de origen hasta D-2);
    // `undefined` = apagada (no se pinta nada); un fallo de lectura lo dice la sección.
    pConstancia: vigilar(pConfigConductor.then(async (config) => {
      if (config.constanciaReportesActiva !== true) return undefined;
      const hasta = new Date(ahora);
      const d = await leerDatosConstancia(tenantId, desde, hasta);
      return { constancia: armarConstancia({ tenantId, periodo: { desde: desde.toISOString(), hasta: hasta.toISOString() }, viajes: d.viajes, hitos: d.hitos }), hayMas: d.hayMas };
    })),
    // T-A5-63: reubicaciones por cliente, de los viajes en curso. Con la perilla del reporte de llegada apagada no se lee ni se pinta.
    pReubicaciones: seguro(async () => ((await pConfigConductor).reporteLlegadaActivo === true ? (await leerTableroConductor(tenantId, {})).reubicaciones : undefined)),
    pConfig: seguro(() => getConfig(tenantId)),
    // FE-6: la cola pregunta directo por los avisados sin respuesta, el más antiguo primero, con `count: 'exact'`.
    pCola: vigilar(Promise.all([viajesEsperandoAceptarPaginados(tenantId, ahora, { porPagina: 20 }), contarSinAvisar(tenantId), leerAgenteChoferHabilitado(tenantId)])
      .then(([pagina, sinAvisar, compuerta]): ColaConductores => ({
        esperan: pagina.filas.map((v): EsperaAceptar => ({ id: v.id, folio: v.folio, operadorNombre: v.operadorNombre, horasDesdeAviso: v.horasDesdeAviso, avisos: v.avisosEnviados })),
        totalEsperan: pagina.total, sinAvisar, compuerta: compuerta.razon, error: pagina.error, truncada: pagina.truncada,
      }))),
    pEventos: seguro(() => getEventosConductores(tenantId)),
    // La ficha de corridas (B3): null = no se pudo leer, y la ficha lo dice.
    pCorridas: leerONull('dashboard.conductores.sin_corridas', () => ultimasCorridas(tenantId, 'conductores')),
  };
}
type Plegados = ReturnType<typeof lanzarPlegados>;

async function BloqueResultados({ p, ocultos, abierto, tr }: { p: Plegados; ocultos: Record<string, string>; abierto: boolean; tr: TrAgentes }) {
  const { t: tx } = tr;
  const [ind, r, constancia, reubicaciones] = await Promise.all([p.pIndicadores, p.pInsights, p.pConstancia, p.pReubicaciones]);
  return (
    <Disclosure titulo={tx('ag.cd.resultados')} resumen={tx('ag.cd.resultados_resumen')} abierto={abierto}>
      <div className="ag-pila">
        <BarraFiltros accion={RUTA} ocultos={ocultos} etiqueta={tx('ag.cd.periodo')}>
          <FiltroOpciones nombre="dias" etiqueta={tx('ag.cd.periodo')} valor={String(p.dias)}
            opciones={[{ valor: '1', rotulo: tx('rest.ultimo_dia') }, { valor: '7', rotulo: tx('rest.ultimos_7_dias') }, { valor: '30', rotulo: tx('rest.ultimos_30_dias') }]} />
        </BarraFiltros>
        <IndicadoresHitos i={ind} dias={p.dias} tr={tr} />
        <LineaAceptacion kpis={p.pAceptacion} />
        <TarjetaInsights insights={r?.insights ?? null} dias={p.dias} discrepancias={ind?.sinCoincidencia ?? null} recortada={r?.recortada ?? false} tr={tr} />
        {constancia && <ConstanciaReportes constancia={constancia.constancia} dias={p.dias} hayMas={constancia.hayMas} tr={tr} />}
        {reubicaciones && <ReubicacionesPorCliente filas={reubicaciones.porCliente} csv={reubicaciones.csv} tr={tr} />}
      </div>
    </Disclosure>
  );
}

async function BloqueEstrategia({ pConfig, accion }: {
  pConfig: Promise<LikidaConfig | null>;
  accion: (previo: ResultadoEstrategia, fd: FormData) => Promise<ResultadoEstrategia>;
}) {
  const config = await pConfig;
  if (config === null) return null;
  return <FormaEstrategiaConductores accion={accion} horasActuales={config.agentes.conductores.horasEscalacion} />;
}

async function BloqueCorridas({ pCorridas }: { pCorridas: Promise<Awaited<ReturnType<typeof ultimasCorridas>> | null> }) {
  return <FichaCorridas corridas={await pCorridas} />;
}
