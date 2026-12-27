import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { resolverTenantEfectivo, resolverTenantAtado, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-efectivo';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeVerRuta, puedeOperarAgente } from '@/lib/auth/visibilidad';
import { contarEscalados } from '@/lib/likida/analytics';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { EsqBloque } from '@/app/dashboard/agentes/piezas';
import type { TrAgentes } from '@/app/dashboard/agentes/i18n-agentes';
import { leerDatosPreflight, leerEpisodiosParaTablero } from '@/lib/likida/conductor/repo';
import { esFlotaDemo } from '@/lib/likida/agentes/encendido';
import { evaluarPreflight } from '@/lib/likida/conductor/preflight_piloto';
import { leerCatalogosFiltro, listarSitios, type FiltrosTablero } from '@/lib/likida/conductor/repo_validacion';
import { asignarSitiosDelPanel } from '@/lib/likida/conductor/acciones_sitios';
import { episodiosVista, faltantesDelTablero, filtrarPorSemaforo, type EpisodioVista, type FaltantesTablero, type Semaforo, type Tablero } from '@/lib/likida/conductor/tablero';
import { ejecutarAccionOficina, leerAccion } from '@/lib/likida/conductor/acciones_oficina';
import { emailDeUsuario } from '@/lib/likida/conductor/trabajo';
import { sufijoTenant } from '../../sufijo';
import { Bloque, vigilar } from '../../bloque';
import { BannerPreflight } from './configuracion/preflight';
import { contarAceptados, contarEsperan, contarSinAvisar, contarViajesVivos, leerTableroConductor } from './datos';
import { TableroHitos, ORDEN_SEMAFORO, type FiltrosVista } from './tablero-hitos';
import type { ResultadoOficina } from './acciones-forma';
import { VistaAgenteConductores, type ConteosConductores } from './vista';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('conductores.page.titulo') };
}

export const dynamic = 'force-dynamic';

/** La ventana de «sin señal de vida» que se enseña en Seguimiento. */
const DIAS_SENAL = 7;

/** Sección secundaria que no se pudo leer → null → su leyenda honesta. */
function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  return leerONull('dashboard.conductores.seccion_sin_leer', fn);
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
    terminal?: string; cliente?: string; chofer?: string; semaforo?: string; ver?: string; pag?: string;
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
  // Los conteos REALES de la flota (FE-5) — ver `datos.ts`. T-A5-06: «Aceptados» es solo lo que dijo el operador.
  const pConteos: Promise<ConteosConductores> = vigilar(
    Promise.all([contarViajesVivos(tenantId), contarAceptados(tenantId), contarEsperan(tenantId), pEscalados, contarSinAvisar(tenantId)])
      .then(([vivos, aceptados, esperan, escalados, sinAvisar]) => ({ vivos, aceptados, esperan, escalados, sinAvisar })));

  // ── 0385: EL TABLERO DE HITOS ─────────────────────────────────────────
  // Los filtros viajan en la URL (se pueden compartir y sobreviven a la recarga) y SE VALIDAN: un id que no es
  // uuid se ignora, y un semáforo desconocido también (nunca llegan crudos a una consulta).
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const uuidONada = (v: string | undefined) => (v && UUID.test(v) ? v.toLowerCase() : '');
  const filtrosVista: FiltrosVista = {
    terminalId: uuidONada(sp.terminal), clienteId: uuidONada(sp.cliente), operadorId: uuidONada(sp.chofer),
    semaforo: (ORDEN_SEMAFORO as string[]).includes(sp.semaforo ?? '') ? (sp.semaforo as Semaforo) : '',
  };
  const filtrosRepo: FiltrosTablero = {
    terminalId: filtrosVista.terminalId || undefined, clienteId: filtrosVista.clienteId || undefined, operadorId: filtrosVista.operadorId || undefined,
  };
  const puedeActuar = puedeOperarAgente(rol, 'conductor');
  // Lo que falta en la flota (teléfonos, a quién escalar) se cuenta ANTES del filtro de estado: el filtro esconde viajes, no el hueco.
  const pTablero = vigilar(leerTableroConductor(tenantId, filtrosRepo)
    .then((t) => ({ tablero: filtrarPorSemaforo(t, filtrosVista.semaforo || null), faltantes: faltantesDelTablero(t) })));
  const pCatalogos = safe(() => leerCatalogosFiltro(tenantId));
  // Los episodios de «sin señal de vida» de los últimos 7 días, con los mismos filtros. `null` = no se pudo leer; `{ episodios: [] }` = ninguno.
  const pEpisodios = safe(async () => {
    const hasta = new Date();
    const r = await leerEpisodiosParaTablero(tenantId, new Date(hasta.getTime() - DIAS_SENAL * 86_400_000), filtrosRepo);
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

  const perfil = await perfilDeTenant(tenantId);
  return (
    <VistaAgenteConductores
      pestanas={<PestanasAgente ficha="conductores" activa="seguimiento" sp={sp} rol={rol} tenantId={tenantId} />}
      tr={tr} kpis={pConteos} sufijo={sufijoTenant(sp)}
      avisos={
        <Bloque mensaje={tx('rest.no_se_pudo_revisar_si_la_2')} esqueleto={null}>
          <BloqueBannerPreflight pPreflight={pPreflight} pDemo={esFlotaDemo(tenantId)} sufijo={sufijoTenant(sp)} tr={tr} />
        </Bloque>
      }
      tablero={
        <Bloque mensaje={tx('rest.no_se_pudo_leer_el_tablero')} esqueleto={<EsqBloque alto={420} />}>
          <BloqueTableroHitos
            pTablero={pTablero} pCatalogos={pCatalogos} pSitios={pSitios} pEpisodios={pEpisodios} filtros={filtrosVista} ocultos={ocultos}
            verId={uuidONada(sp.ver)} pagina={sp.pag} hrefOperadores={puedeVerRuta(rol, '/dashboard/operadores', perfil) ? `/dashboard/operadores${sufijoTenant(sp)}` : null}
            puedeActuar={puedeActuar} accion={accionOficina} accionSitios={accionSitios} tr={tr}
          />
        </Bloque>
      }
    />
  );
}

async function BloqueBannerPreflight({ pPreflight, pDemo, sufijo, tr }: { pPreflight: Promise<ReturnType<typeof evaluarPreflight> | null>; pDemo: Promise<boolean>; sufijo: string; tr: TrAgentes }) {
  return <BannerPreflight preflight={await pPreflight} demo={await pDemo} sufijo={sufijo} tr={tr} />;
}

async function BloqueTableroHitos({ pTablero, pCatalogos, pSitios, pEpisodios, filtros, ocultos, verId, pagina, hrefOperadores, puedeActuar, accion, accionSitios, tr }: {
  pTablero: Promise<{ tablero: Tablero; faltantes: FaltantesTablero }>;
  pCatalogos: Promise<Awaited<ReturnType<typeof leerCatalogosFiltro>> | null>;
  pSitios: Promise<{ opciones: Array<{ id: string; nombre: string; tipo: string }>; hayMas: boolean } | null>;
  pEpisodios: Promise<{ episodios: EpisodioVista[]; hayMas: boolean } | null>;
  filtros: FiltrosVista; ocultos: Record<string, string>; verId: string; pagina?: string; hrefOperadores: string | null; puedeActuar: boolean;
  accion: (previo: ResultadoOficina, fd: FormData) => Promise<ResultadoOficina>;
  accionSitios: (previo: ResultadoOficina, fd: FormData) => Promise<ResultadoOficina>; tr: TrAgentes;
}) {
  const [{ tablero, faltantes }, catalogos, sitios, episodios] = await Promise.all([pTablero, pCatalogos, pSitios, pEpisodios]);
  return (
    <TableroHitos tr={tr} tablero={tablero} faltantes={faltantes} filtros={filtros} catalogos={catalogos} ocultos={ocultos} accionUrl="/dashboard/agentes/conductores"
      verId={verId} pagina={pagina} hrefOperadores={hrefOperadores} puedeActuar={puedeActuar} accion={accion} accionSitios={accionSitios}
      sitios={sitios?.opciones ?? []} sitiosHayMas={sitios?.hayMas ?? false} episodios={episodios === null ? null : episodios.episodios} hayMasEpisodios={episodios?.hayMas ?? false} />
  );
}
