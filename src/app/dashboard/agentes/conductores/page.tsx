import { redirect } from 'next/navigation';
import { resolverTenantEfectivo, resolverTenantAtado, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta, puedeOperarAgente } from '@/lib/auth/visibilidad';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { contarEscalados, getEventosConductores, getTiempoAceptacionChofer } from '@/lib/likida/analytics';
import { viajesEsperandoAceptarPaginados } from '@/lib/likida/repo_paginado';
import { acotada } from '@/lib/likida/presupuesto';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { ahoraMs } from '@/lib/saludo';
import { sufijoTenant } from '../../sufijo';
import { VistaAgenteConductores, TarjetaInsights, type EsperaAceptar, type ConteosConductores, type ColaConductores } from './vista';
import { SeccionNotificaciones } from '../seccion-notificaciones';
import { FichaCorridas } from '../ficha-corridas';
import { ultimasCorridas } from '@/lib/likida/agentes/corridas';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { getConfig, type LikidaConfig } from '@/lib/likida/config';
import { validarHorasEscalacion, guardarEstrategiaAgente } from '@/lib/likida/agentes/estrategia';
import { mensajeParaPantalla } from '@/lib/likida/errores';
import { revalidatePath } from 'next/cache';
import { FormaEstrategiaConductores, type ResultadoEstrategia } from '../estrategia-forma';
import { Bloque, vigilar } from '../../bloque';
import { EsqTablaV2, EsqTarjetaV2 } from '@/app/ui-v2/componentes';
import { calcularInsights } from '@/lib/likida/conductor/insights';
import { mapaReubicaciones } from '@/lib/likida/conductor/reporte_llegada';
import { csvReubicaciones, reubicacionesPorCliente, reubicacionesPorViaje } from '@/lib/likida/conductor/reubicaciones';
import { leerAgenteChoferHabilitado, leerConfigConductor, leerDatosConstancia, leerEventosReporte, leerEntradaInsights, leerDatosPreflight, leerEpisodiosParaTablero, leerRutasAutorizadas, leerSalidasTms, leerTransitoViajes, leerViajesConCartaPorte } from '@/lib/likida/conductor/repo';
import { evaluarPreflight } from '@/lib/likida/conductor/preflight_piloto';
import { BannerPreflight } from './configuracion/preflight';
import { leerCatalogosFiltro, leerDatosTablero, leerIndicadores, listarSitios, type FiltrosTablero } from '@/lib/likida/conductor/repo_validacion';
import { asignarSitiosDelPanel } from '@/lib/likida/conductor/acciones_sitios';
import { armarTablero, conReporteDeLlegada, episodiosVista, filtrarPorSemaforo, indicadoresVista, type EpisodioVista, type Semaforo } from '@/lib/likida/conductor/tablero';
import { ejecutarAccionOficina, leerAccion } from '@/lib/likida/conductor/acciones_oficina';
import { emailDeUsuario } from '@/lib/likida/conductor/trabajo';
import { armarConstancia } from '@/lib/likida/conductor/constancia';
import { ConstanciaReportes } from './constancia-vista';
import { TableroHitos, ORDEN_SEMAFORO, type FiltrosVista } from './tablero-hitos';
import type { ResultadoOficina } from './acciones-forma';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('conductores.page.titulo') };
}

export const dynamic = 'force-dynamic';

/** Sección secundaria que no se pudo leer → null → su leyenda honesta. */
function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  return leerONull('dashboard.conductores.seccion_sin_leer', fn);
}

/** Los dos estatus que cuentan como "en curso" (`viaje_estatus_dominio`). */
const VIVOS = ['abierto', 'en_cuadre'];

/**
 * Los KPIs de arriba, CONTADOS EN LA BASE (FE-5, 22-ago-2026).
 *
 * "Viajes en curso", "Aceptados" y "Esperan aceptar" se calculaban filtrando
 * en memoria `getViajes(tenantId)` — las 100 filas más recientes. A 50,000
 * viajes/mes eso son ~90 minutos de operación, así que "Viajes en curso: 43"
 * era el conteo de la última hora y media, no el de la flota. El rótulo de
 * abajo lo confesaba ("sobre los 100 viajes más recientes"), pero una cifra
 * verdadera es mejor que una falsa bien rotulada: la pregunta del jefe de
 * tráfico es cuántos trae HOY, y la respuesta cabía en tres `count`.
 *
 * `count exact, head`: cero filas de vuelta. `null` en cualquiera = no se
 * pudo contar, y la tarjeta pinta "—" — nunca un 0 que se lea como medición.
 */
async function contarVivos(
  tenantId: string,
  afinar: (q: ReturnType<typeof consultaVivos>) => ReturnType<typeof consultaVivos>,
  nombre: string,
): Promise<number | null> {
  const { count, error } = await acotada(afinar(consultaVivos(tenantId)), nombre);
  if (error) {
    logger.warn('conductores.conteo', { tenantId, nombre, err: error.message });
    return null;
  }
  return count ?? null;
}

function consultaVivos(tenantId: string) {
  return supabaseAdmin()
    .from('viaje')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', tenantId)
    .in('estatus', VIVOS);
}

/**
 * Agente de Conductores (F4 del plan) — la ventana del agente que habla con
 * los choferes: avisa el viaje, persigue la aceptación (y escala a las 5 h),
 * sella los hitos "ya llegué / descargando / de regreso" (0090) y recibe al
 * jefe despachando por WhatsApp.
 *
 * Área `operacion` y no `dinero` como sus hermanos: este agente no toca un
 * peso, y su usuario diario ES el jefe de tráfico. CERO pesos en pantalla.
 */
export default async function PaginaAgenteConductores({
  searchParams,
}: {
  searchParams: Promise<{
    vista?: string; tenant?: string; rol?: string;
    terminal?: string; cliente?: string; chofer?: string; semaforo?: string; dias?: string;
  }>;
}) {
  const { t: tx } = await getT('agentes');
  const sp = await searchParams;
  const tr = await getT('agentes');
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/agentes/conductores', sp);
  if (!puedeVerRuta(rol, '/dashboard/agentes/conductores')) redirect('/dashboard');

  // ── FE-14: LANZADAS DE UNA, ESPERADAS POR TARJETA ──────────────────────
  // Nueve lecturas en un solo `Promise.all` retenían el HTML hasta la última:
  // hasta la carta "Lo que entiende por WhatsApp", que es TEXTO FIJO y no lee
  // nada, esperaba a los cuatro `count` de la flota. Ahora la cáscara sale
  // con el primer flush y cada tarjeta aterriza cuando su consulta contesta.
  const pEscalados = vigilar(contarEscalados(tenantId));
  const pEventos = safe(() => getEventosConductores(tenantId));
  // La ficha de corridas (B3): null = no se pudo leer, y la ficha lo dice.
  const pCorridas = leerONull('dashboard.conductores.sin_corridas', () => ultimasCorridas(tenantId, 'conductores'));
  // La estrategia (B4): sin config legible no se pinta la forma — editar
  // sobre un "valor actual" inventado guardaría a ciegas.
  const pConfig = safe(() => getConfig(tenantId));
  // Los cuatro conteos REALES de la flota (FE-5) — ver `contarVivos`.
  const pVivos = contarVivos(tenantId, (q) => q, 'conductores.vivos');
  // T-A5-06: dos cifras rotuladas. «Aceptados» = los que dijo el chofer
  // (`aceptado_origen` distinto de 'importacion', incluye nulo de filas viejas);
  // «en seguimiento por importación» = los que escribió una carga de archivo.
  const pAceptados = contarVivos(
    tenantId,
    (q) => q.not('aceptado_en', 'is', null).or('aceptado_origen.is.null,aceptado_origen.neq.importacion'),
    'conductores.aceptados',
  );
  const pImportados = contarVivos(
    tenantId,
    (q) => q.not('aceptado_en', 'is', null).eq('aceptado_origen', 'importacion'),
    'conductores.importados',
  );
  // T-A5-06: el tiempo medio en aceptar, SIN los viajes que escribió la importación.
  const pTiempoAceptacion = safe(() => getTiempoAceptacionChofer(tenantId));
  const pEsperan = contarVivos(
    tenantId,
    (q) => q.not('avisado_en', 'is', null).is('aceptado_en', null).is('escalado_en', null),
    'conductores.esperan',
  );
  const pSinAvisar = contarVivos(tenantId, (q) => q.is('avisado_en', null), 'conductores.sin_avisar');

  const pConteos: Promise<ConteosConductores> = vigilar(
    Promise.all([pVivos, pAceptados, pImportados, pTiempoAceptacion, pEsperan, pEscalados]).then(([vivos, aceptados, importados, tiempoAceptacion, esperan, escalados]) =>
      ({ vivos, aceptados, importados, tiempoAceptacion, esperan, escalados })));

  const ahora = ahoraMs();
  // FE-6: la cola honesta ya NO sale de `getViajes(tenantId)` (los 100 viajes
  // más recientes) filtrada en memoria — a 500 viajes/día eso son ~4.8 h, así
  // que el viaje avisado hace 6 h (el que el agente escala) ya no estaba en
  // la ventana. `viajesEsperandoAceptarPaginados` pregunta directo por
  // `avisado_en not null and aceptado_en is null and escalado_en is null`,
  // ordenado por antigüedad del aviso — el más urgente primero — con
  // `count: 'exact'`.
  const pCola: Promise<ColaConductores> = vigilar(
    Promise.all([viajesEsperandoAceptarPaginados(tenantId, ahora, { porPagina: 20 }), pSinAvisar, leerAgenteChoferHabilitado(tenantId)])
      .then(([pagina, sinAvisar, compuerta]) => {
        const esperan: EsperaAceptar[] = pagina.filas.map((v) => ({
          id: v.id, folio: v.folio, operadorNombre: v.operadorNombre,
          horasDesdeAviso: v.horasDesdeAviso, avisos: v.avisosEnviados,
        }));
        return { esperan, totalEsperan: pagina.total, sinAvisar, compuerta: compuerta.razon, error: pagina.error, truncada: pagina.truncada };
      }));

  // ── 0385: EL TABLERO DE HITOS ─────────────────────────────────────────
  // Los filtros viajan en la URL (se pueden compartir y sobreviven a la recarga) y SE VALIDAN: un id que no es
  // uuid se ignora, y un semáforo desconocido también (nunca llegan crudos a una consulta).
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const uuidONada = (v: string | undefined) => (v && UUID.test(v) ? v.toLowerCase() : '');
  const filtrosVista: FiltrosVista = {
    terminalId: uuidONada(sp.terminal), clienteId: uuidONada(sp.cliente), operadorId: uuidONada(sp.chofer),
    semaforo: (ORDEN_SEMAFORO as string[]).includes(sp.semaforo ?? '') ? (sp.semaforo as Semaforo) : '',
    dias: ['1', '7', '30'].includes(sp.dias ?? '') ? Number(sp.dias) : 7,
  };
  const filtrosRepo: FiltrosTablero = {
    terminalId: filtrosVista.terminalId || undefined, clienteId: filtrosVista.clienteId || undefined, operadorId: filtrosVista.operadorId || undefined,
  };
  const puedeActuar = puedeOperarAgente(rol, 'conductor');
  const pTablero = vigilar(Promise.all([leerDatosTablero(tenantId, filtrosRepo), leerConfigConductor(tenantId)])
    .then(async ([datos, config]) => {
      // T-A5-21: los estados de frontera solo se leen con la casilla encendida (informativos; no avisan a nadie).
      if (config.mostrarEstadosFrontera) {
        datos.transito = await leerTransitoViajes(tenantId, datos.viajes.map((v) => v.id));
        // T-A5-57: «local abierto sin Carta Porte» necesita saber qué viajes ya tienen complemento; si no se lee, no se afirma.
        datos.ccpLigado = await leerViajesConCartaPorte(tenantId, datos.viajes.map((v) => v.id));
      }
      // T-A5-22: la «Fecha Salida» del TMS se muestra como candidato aunque la casilla esté apagada; si no se puede leer, no se afirma nada.
      datos.salidasTms = await leerSalidasTms(tenantId, datos.viajes.map((v) => v.id));
      // T-A5-49: las rutas autorizadas, para mostrar el viaje que quedó sin ruta; si no se pueden leer no se afirma nada.
      datos.rutasAutorizadas = await leerRutasAutorizadas(tenantId).catch(() => undefined);
      const tablero = armarTablero(datos, config, new Date());
      // T-A5-43: «con quién te reportaste» y la rampa de cada llegada, con su lista de reubicaciones. Solo con la perilla encendida; si la
      // bitácora no se puede leer el tablero sale sin ella (no se afirma lo que no se leyó).
      if (config.reporteLlegadaActivo === true) {
        try {
          const eventosReporte = await leerEventosReporte(tenantId, datos.viajes.map((v) => v.id));
          tablero.filas = conReporteDeLlegada(tablero.filas, mapaReubicaciones(eventosReporte, datos.hitos));
          // T-A5-63: el mismo conjunto de eventos, agrupado por cliente y listo para exportar (solo cálculo; no escribe nada).
          const nombres = new Map(datos.viajes.flatMap((v) => (v.clienteId && v.clienteNombre ? [[v.clienteId, v.clienteNombre] as [string, string]] : [])));
          tablero.reubicaciones = {
            porCliente: reubicacionesPorCliente(tenantId, datos.viajes, datos.hitos, eventosReporte, nombres),
            csv: csvReubicaciones(reubicacionesPorViaje(tenantId, datos.viajes, datos.hitos, eventosReporte)),
          };
        } catch (e) {
          logger.warn('conductor.tablero_reporte_llegada_fallo', { err: e instanceof Error ? e.message : String(e) });
        }
      }
      return filtrarPorSemaforo(tablero, filtrosVista.semaforo || null);
    }));
  const pIndicadores = safe(async () => {
    const hasta = new Date();
    return indicadoresVista(await leerIndicadores(tenantId, new Date(hasta.getTime() - filtrosVista.dias * 86_400_000), new Date(hasta.getTime() + 60_000), filtrosRepo));
  });
  // T-A5-32: la tarjeta «qué pasó · qué significa · qué hacer». `null` = no se pudo leer → la tarjeta lo dice.
  const pInsights = safe(async () => {
    const [entrada, config] = await Promise.all([
      leerEntradaInsights(tenantId, new Date(ahoraMs() - filtrosVista.dias * 86_400_000), filtrosRepo),
      leerConfigConductor(tenantId),
    ]);
    return {
      recortada: entrada.hayMas,
      insights: calcularInsights({
        hitos: entrada.hitos, cruces: entrada.cruces, episodios: entrada.episodios, viajesSinSitio: null,
        lineaBase: { llamadasPorViaje: config.lineaBaseLlamadasPorViaje, registradaEn: config.lineaBaseRegistradaEn },
      }),
    };
  });
  // T-A5-67: la constancia de reportes por operador del periodo (hitos reportados frente a esperados, con su CSV). Solo con la perilla
  // encendida (apagada de origen hasta D-2); `undefined` = apagada (no se pinta nada); un fallo de lectura lo dice la sección.
  const pConstancia = vigilar(leerConfigConductor(tenantId).then(async (config) => {
    if (config.constanciaReportesActiva !== true) return undefined;
    const hasta = new Date(ahoraMs());
    const desde = new Date(hasta.getTime() - filtrosVista.dias * 86_400_000);
    const d = await leerDatosConstancia(tenantId, desde, hasta);
    return { constancia: armarConstancia({ tenantId, periodo: { desde: desde.toISOString(), hasta: hasta.toISOString() }, viajes: d.viajes, hitos: d.hitos }), hayMas: d.hayMas };
  }));
  const pCatalogos = safe(() => leerCatalogosFiltro(tenantId));
  // Los episodios de «sin señal de vida» del mismo periodo y con los mismos filtros. `null` = no se pudo leer; `{ episodios: [] }` = ninguno.
  const pEpisodios = safe(async () => {
    const hasta = new Date();
    const r = await leerEpisodiosParaTablero(tenantId, new Date(hasta.getTime() - filtrosVista.dias * 86_400_000), filtrosRepo);
    return { episodios: episodiosVista(r?.episodios ?? []), hayMas: r?.hayMas ?? false };
  });
  // Los sitios que se pueden asignar a un viaje (solo los activos; hasta 500). Sin lectura, la forma de asignar no ofrece nada.
  // A37-S13-03: `hayMas` viaja hasta la forma: con un catálogo de miles, el selector es una MUESTRA (500 por nombre) y debe decirlo.
  const pSitios = safe(async () => {
    const r = await listarSitios(tenantId, { limite: 500, soloActivas: true });
    return { opciones: r.sitios.map((x) => ({ id: x.id, nombre: x.nombre, tipo: x.tipo })), hayMas: r.hayMas };
  });
  // T-A5-25: «¿está lista la flota?». `null` = no se pudo leer → no se pinta nada (el detalle vive en la configuración).
  const pPreflight = safe(() => leerDatosPreflight(tenantId).then(evaluarPreflight));
  const ocultos: Record<string, string> = {};
  if (sp.tenant) ocultos.tenant = sp.tenant; else if (sp.vista) ocultos.vista = sp.vista;
  if (sp.rol) ocultos.rol = sp.rol;

  async function accionOficina(_previo: ResultadoOficina, fd: FormData): Promise<ResultadoOficina> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado('/dashboard/agentes/conductores', sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    // Dos candados: la ruta (¿puede ver esta pantalla?) y la acción (¿puede mover un hito?). El segundo también vive
    // dentro de `ejecutarAccionOficina`: una acción de servidor es un endpoint, no un botón.
    if (!puedeVerRuta(s.rol, '/dashboard/agentes/conductores') || !puedeOperarAgente(s.rol, 'conductor')) {
      return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_8') };
    }
    const pedida = leerAccion(fd);
    if ('error' in pedida) return { ok: false, error: pedida.error };
    const email = await emailDeUsuario(s.userId).catch(() => null);
    const r = await ejecutarAccionOficina({ tenantId: s.tenantId, rol: s.rol, usuarioId: s.userId, email }, pedida.ok);
    if (r.ok) revalidatePath('/dashboard/agentes/conductores');
    return r;
  }

  async function accionSitios(_previo: ResultadoOficina, fd: FormData): Promise<ResultadoOficina> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado('/dashboard/agentes/conductores', sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, '/dashboard/agentes/conductores')) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_8') };
    const r = await asignarSitiosDelPanel({ tenantId: s.tenantId, rol: s.rol }, fd);
    if (r.ok) revalidatePath('/dashboard/agentes/conductores');
    return r;
  }

  async function guardarEstrategia(_previo: ResultadoEstrategia, fd: FormData): Promise<ResultadoEstrategia> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado('/dashboard/agentes/conductores', sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, '/dashboard/agentes/conductores') || !puedeAdministrar(s.rol)) {
      return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_6') };
    }
    try {
      const horas = validarHorasEscalacion(String(fd.get('horasEscalacion') ?? ''));
      await guardarEstrategiaAgente(s.tenantId, { conductores: { horasEscalacion: horas } }, { id: s.userId });
      revalidatePath('/dashboard/agentes/conductores');
      return { ok: true, mensaje: tx('rest.listo_se_escala_a_las_horas', { horas }) };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'guardar la estrategia') };
    }
  }

  const perfilFlota = await perfilDeTenant(tenantId);
  // Jornada y Convenios viven en otra entrada del menú (Equipo, Clientes); aquí son tarjetas de acceso, solo si el rol y el perfil las abren.
  const accesos = [
    { href: '/dashboard/jornada', titulo: tx('f4b.cd.jornada'), nota: tx('f4b.cd.jornada_nota') },
    { href: '/dashboard/convenios', titulo: tx('f4b.cd.convenios'), nota: tx('f4b.cd.convenios_nota') },
  ].filter((a) => puedeVerRuta(rol, a.href, perfilFlota));

  return (
    <VistaAgenteConductores
      tr={tr}
      accesos={accesos}
      avisos={
        <Bloque mensaje={tx('rest.no_se_pudo_revisar_si_la_2')} esqueleto={<EsqTarjetaV2 alto={60} />}>
          <BloqueBannerPreflight pPreflight={pPreflight} sufijo={sufijoTenant(sp)} />
        </Bloque>
      }
      tablero={
        <>
          <Bloque mensaje={tx('rest.no_se_pudieron_leer_los_insights')} esqueleto={<EsqTarjetaV2 alto={160} />}>
            <BloqueInsights pInsights={pInsights} pIndicadores={pIndicadores} dias={filtrosVista.dias} />
          </Bloque>
          <Bloque mensaje={tx('rest.no_se_pudo_leer_la_constancia')} esqueleto={<EsqTarjetaV2 alto={120} />}>
            <BloqueConstancia pConstancia={pConstancia} dias={filtrosVista.dias} />
          </Bloque>
          <Bloque mensaje={tx('rest.no_se_pudo_leer_el_tablero')} esqueleto={<EsqTablaV2 />}>
            <BloqueTableroHitos
              pTablero={pTablero} pIndicadores={pIndicadores} pCatalogos={pCatalogos} pSitios={pSitios} pEpisodios={pEpisodios} filtros={filtrosVista} ocultos={ocultos}
              accionUrl="/dashboard/agentes/conductores" puedeActuar={puedeActuar} accion={accionOficina} accionSitios={accionSitios}
            />
          </Bloque>
        </>
      }
      kpis={pConteos}
      cola={pCola}
      eventos={pEventos}
      sufijo={sufijoTenant(sp)}
      notificaciones={
        <>
          {/* La estrategia (B4): solo el dueño la edita, y solo con la config
              actual legible — sin ella, la forma guardaría a ciegas. */}
          {puedeAdministrar(rol) && (
            <Bloque mensaje={tx('rest.no_se_pudo_leer_la_estrategia')} esqueleto={<EsqTarjetaV2 alto={120} />}>
              <BloqueEstrategia pConfig={pConfig} accion={guardarEstrategia} />
            </Bloque>
          )}
          <Bloque mensaje={tx('rest.no_se_pudo_leer_la_bitacora')} esqueleto={<EsqTablaV2 />}>
            <BloqueCorridas pCorridas={pCorridas} />
          </Bloque>
          {/* Notificaciones hace SUS propias lecturas: en su propio boundary
              no retiene a nadie. */}
          <Bloque mensaje={tx('rest.no_se_pudo_leer_la_configuracion_2')} esqueleto={<EsqTablaV2 />}>
            <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="conductores" />
          </Bloque>
        </>
      }
    />
  );
}

async function BloqueBannerPreflight({ pPreflight, sufijo }: { pPreflight: Promise<ReturnType<typeof evaluarPreflight> | null>; sufijo: string }) {
  return <BannerPreflight preflight={await pPreflight} sufijo={sufijo} />;
}

async function BloqueInsights({ pInsights, pIndicadores, dias }: {
  pInsights: Promise<{ insights: ReturnType<typeof calcularInsights>; recortada: boolean } | null>;
  pIndicadores: Promise<ReturnType<typeof indicadoresVista> | null>;
  dias: number;
}) {
  const [r, ind] = await Promise.all([pInsights, pIndicadores]);
  return <TarjetaInsights insights={r?.insights ?? null} dias={dias} discrepancias={ind?.sinCoincidencia ?? null} recortada={r?.recortada ?? false} />;
}

async function BloqueConstancia({ pConstancia, dias }: {
  pConstancia: Promise<{ constancia: ReturnType<typeof armarConstancia>; hayMas: boolean } | undefined>;
  dias: number;
}) {
  const r = await pConstancia;
  if (r === undefined) return null;
  return <ConstanciaReportes constancia={r.constancia} dias={dias} hayMas={r.hayMas} />;
}

async function BloqueTableroHitos({ pTablero, pIndicadores, pCatalogos, pSitios, pEpisodios, filtros, ocultos, accionUrl, puedeActuar, accion, accionSitios }: {
  pTablero: Promise<ReturnType<typeof armarTablero>>;
  pIndicadores: Promise<ReturnType<typeof indicadoresVista> | null>;
  pCatalogos: Promise<Awaited<ReturnType<typeof leerCatalogosFiltro>> | null>;
  pSitios: Promise<{ opciones: Array<{ id: string; nombre: string; tipo: string }>; hayMas: boolean } | null>;
  pEpisodios: Promise<{ episodios: EpisodioVista[]; hayMas: boolean } | null>;
  filtros: FiltrosVista; ocultos: Record<string, string>; accionUrl: string; puedeActuar: boolean;
  accion: (previo: ResultadoOficina, fd: FormData) => Promise<ResultadoOficina>;
  accionSitios: (previo: ResultadoOficina, fd: FormData) => Promise<ResultadoOficina>;
}) {
  const [tablero, indicadores, catalogos, sitios, episodios] = await Promise.all([pTablero, pIndicadores, pCatalogos, pSitios, pEpisodios]);
  return (
    <TableroHitos tablero={tablero} indicadores={indicadores} dias={filtros.dias} filtros={filtros} catalogos={catalogos}
      ocultos={ocultos} accionUrl={accionUrl} puedeActuar={puedeActuar} accion={accion} accionSitios={accionSitios} sitios={sitios?.opciones ?? []} sitiosHayMas={sitios?.hayMas ?? false}
      episodios={episodios === null ? null : episodios.episodios} hayMasEpisodios={episodios?.hayMas ?? false} />
  );
}

async function BloqueEstrategia({ pConfig, accion }: {
  pConfig: Promise<LikidaConfig | null>;
  accion: (previo: ResultadoEstrategia, fd: FormData) => Promise<ResultadoEstrategia>;
}) {
  const config = await pConfig;
  if (config === null) return null;
  return <FormaEstrategiaConductores accion={accion}
    horasActuales={config.agentes.conductores.horasEscalacion} />;
}

async function BloqueCorridas({ pCorridas }: {
  pCorridas: Promise<Awaited<ReturnType<typeof ultimasCorridas>> | null>;
}) {
  return <FichaCorridas corridas={await pCorridas} />;
}
