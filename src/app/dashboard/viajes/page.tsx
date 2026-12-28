import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta, puedeVerArea } from '@/lib/auth/visibilidad';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { puedeAsignar } from '@/lib/auth/permisos';
import { getLiquidacionesDeViajes } from '@/lib/likida/analytics';
import { getViajesRegistro, getConteosViajes } from '@/lib/likida/viajes_registro';
import { interpretarFilasViajes, importarViajes, archivoTraeCitas } from '@/lib/likida/importar_viajes';
import { contarHuerfanosPendientes, getZonaHorariaTenant } from '@/lib/likida/repo';
import { getVehiculoDeViaje } from '@/lib/likida/viaje_vehiculo';
import { flotaConTms, getClientesDeViajes, getFichaViaje } from '@/lib/likida/viajes_ficha';
import { zonaOCdmx } from '@/lib/likida/conductor/config';
import { logger } from '@/lib/logger';
import { rateLimit } from '@/lib/ratelimit';
import { matrizDeArchivo } from '@/lib/likida/importacion/archivo';
import { mensajeDeLibro } from '@/lib/archivos/libro_seguro';
import { sufijoTenant, querystringCompleto } from '../sufijo';
import { hrefRegistro, VistaViajes, type FiltroViajes, type FilaRegistroViaje } from './vista';
import { pestanasViajes } from './marco-viajes';
import type { ResultadoImportarUI } from './importar';
import { MAX_ARCHIVO_SUBIDA_BYTES, MENSAJE_ARCHIVO_GRANDE } from '@/lib/http/subidas_formulario';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.viajes') };
}

const MAX_IMPORT_BYTES = MAX_ARCHIVO_SUBIDA_BYTES;

export const dynamic = 'force-dynamic';

const FILTROS: FiltroViajes[] = ['todos', 'abiertos', 'en_cuadre', 'liquidados', 'escalados'];

/** Filas por página del registro (la RPC admite hasta 100; 0154). */
const POR_PAGINA = 25;

/**
 * Registro de Viajes (F2 del plan) — la fuente de verdad NAVEGABLE, no una
 * página de acción: crear/asignar/avisar viven en Despacho. Área
 * `operacion`, así que los pesos (anticipo, comprobado, diferencia) SOLO
 * salen del servidor cuando el rol ve dinero — `puedeVerArea(rol, 'dinero')`
 * abajo; para el jefe de tráfico las tres columnas ni existen (el 4-ago una
 * página de viajes ya filtró anticipos al encargado; `dinero_por_area.test.ts`
 * vigila).
 */
export default async function PaginaViajes({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; f?: string; q?: string; c?: string; p?: string; ver?: string }>;
}) {
  const sp = await searchParams;
  // Querystring REAL (filtros `?f=`/`?q=`/`?c=`, también `?tenant=`/`?vista=`/
  // `?rol=`): si la sesión expira a media navegación, el rebote a /login la
  // conserva — ver el comentario largo en guard.ts y `querystringCompleto`.
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/viajes', sp, querystringCompleto(sp));
  if (!puedeVerRuta(rol, '/dashboard/viajes')) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);
  const verDinero = puedeVerArea(rol, 'dinero');

  const filtro: FiltroViajes = (FILTROS as string[]).includes(sp.f ?? '') ? (sp.f as FiltroViajes) : 'todos';
  const q = (sp.q ?? '').trim().slice(0, 80);
  // ESCALA 50k (22-ago-2026): la página se navega por CURSOR (`?c=`), no por
  // número (`?p=`). El `?p=N` viejo —links guardados, marcadores— cae a la
  // primera página: no hay OFFSET al que mapearlo, y a 600k viajes ese
  // OFFSET era justo lo que se quitó. Un cursor corrupto también cae a la
  // primera (decodificarCursor nunca lanza).
  const cursor = (sp.c ?? '').trim().slice(0, 200) || null;

  // Primarios sin catch (fail closed); los conteos degradan a null solos —
  // los cinco salen de UNA lectura (`conteos_viajes_tenant`, 0154), no de
  // cinco `count exact` sobre la tabla entera.
  const [{ filas: viajes, hayMas, siguiente }, conteos, perfil, conTms, huerfanos] = await Promise.all([
    getViajesRegistro(tenantId, { q, cursor, porPagina: POR_PAGINA, filtro }),
    getConteosViajes(tenantId),
    perfilDeTenant(tenantId),
    puedeAsignar(rol) ? flotaConTms(tenantId) : Promise.resolve(null),
    verDinero ? contarHuerfanosPendientes(tenantId) : Promise.resolve(null),
  ]);

  // `/dashboard/[id]` abre por id de LIQUIDACIÓN — se cruza por `viaje_id`
  // (antes por folio, que es texto libre del TMS), y un viaje sin cruce se
  // queda sin link (nunca un link a un 404).
  const ids = viajes.map((v) => v.id);
  // El cajón (`?ver=`) solo se arma para un viaje de ESTA página (ya leída por tenant): un id ajeno o inventado no consulta nada.
  const ver = (sp.ver ?? '').trim().slice(0, 64) || null;
  const [liquidaciones, clientes, ficha, vehiculo] = await Promise.all([
    getLiquidacionesDeViajes(tenantId, ids),
    getClientesDeViajes(tenantId, ids),
    ver && ids.includes(ver) ? getFichaViaje(tenantId, ver) : Promise.resolve(null),
    ver && ids.includes(ver) ? getVehiculoDeViaje(tenantId, ver) : Promise.resolve(null),
  ]);
  const liqPorViaje = new Map(liquidaciones.map((l) => [l.viajeId, l]));

  const filas: FilaRegistroViaje[] = viajes.map((v) => {
    const liq = liqPorViaje.get(v.id) ?? null;
    return {
      id: v.id, folio: v.folio, origen: v.origen, destino: v.destino,
      estatus: v.estatus, operadorNombre: v.operadorNombre, unidadEco: v.unidadEco, fechaInicio: v.fechaInicio,
      cliente: clientes?.get(v.id) ?? null,
      avisadoEn: v.avisadoEn, aceptadoEn: v.aceptadoEn, escaladoEn: v.escaladoEn,
      avisosEnviados: v.avisosEnviados,
      // Los pesos se quedan en el servidor si el rol no ve dinero.
      anticipo: verDinero ? v.anticipo : null,
      comprobado: verDinero && liq ? liq.comprobado : null,
      diferencia: verDinero && liq ? liq.diferencia : null,
      // FE-26: sin gatear, el encargado (área `operacion`, sin dinero) veía
      // "Ver →" en cada viaje liquidado y el link lo mandaba a `/dashboard/
      // [id]`, que lo rebota al Resumen (`puedeVerArea(rol,'dinero')`) — el
      // único "detalle de viaje" que el producto ofrece hoy es la
      // liquidación, y para él es un callejón sin salida.
      liqId: verDinero && liq ? liq.id : null,
      liqEstatus: liq?.estatus ?? null,
    };
  });

  async function importar(_prev: ResultadoImportarUI | null, fd: FormData): Promise<ResultadoImportarUI | null> {
    'use server';
    const { t } = await getT('operacion');
    // Se repite ADENTRO (patrón del repo): POST directo posible. Importar
    // CREA viajes — el gate es el de asignar, no solo el de ver.
    const sesion = await resolverTenantAtadoOLanza('/dashboard/viajes', sp, tenantId);
    if (!puedeAsignar(sesion.rol)) return { error: t('viajes.a.rol') };
    if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return { error: t('viajes.a.ajeno') };

    // A37-S21-06: importar es trabajo pesado (descomprime y recorre una hoja): tope por flota, y el doble clic no lo repite.
    if (!(await rateLimit(`viajes-importar:${sesion.tenantId}`, 6, 60_000))) return { error: t('viajes.a.demasiadas') };

    const archivo = fd.get('archivo');
    if (!(archivo instanceof File) || archivo.size === 0) return { error: t('viajes.a.elige') };
    if (archivo.size > MAX_IMPORT_BYTES) return { error: MENSAJE_ARCHIVO_GRANDE };

    let matriz: unknown[][];
    try {
      // Lectura ACOTADA (filas, columnas y descompresión del zip) — la misma de los demás importadores (A37-S21-06).
      matriz = matrizDeArchivo(await archivo.arrayBuffer());
    } catch (e) {
      return { error: mensajeDeLibro(e, t('viajes.a.ilegible')) };
    }

    // La hora de las citas del archivo viene sin zona: se lee como hora de la flota (T-A5-05).
    let zona: string | undefined;
    try { zona = archivoTraeCitas(matriz) ? zonaOCdmx(await getZonaHorariaTenant(tenantId)) : undefined; } catch { return { error: t('viajes.a.zona') }; }
    const lectura = interpretarFilasViajes(matriz, { permitirFinanzas: puedeVerArea(sesion.rol, 'dinero'), zona });
    if (lectura.error && lectura.viajes.length === 0) return { error: lectura.error };

    const r = await importarViajes(tenantId, lectura.viajes);
    logger.info('viajes.importados', { tenantId, creados: r.creados, saltados: r.saltados.length });
    if (r.error) return { error: r.error };
    return {
      resumen: {
        creados: r.creados,
        saltados: r.saltados.length,
        descartadas: lectura.descartadas,
        operadoresSinAmarrar: r.operadoresSinAmarrar,
        sinOperador: r.sinOperador,
        operadorOcupado: r.operadorOcupado,
        unidadOcupada: r.unidadOcupada ?? [],
        rechazadasPorBase: r.rechazadasPorBase ?? [],
        unidadesSinAmarrar: r.unidadesSinAmarrar,
        sinUnidad: r.sinUnidad,
        clientesSinAmarrar: r.clientesSinAmarrar,
        sinCliente: r.sinCliente,
        llegadaSinGuardar: r.llegadaSinGuardar ?? [],
        seguimientoActivado: r.seguimientoActivado,
        seguimientoOmitidoSinVoluntario: r.seguimientoOmitidoSinVoluntario,
        seguimientoNoDisponible: r.seguimientoNoDisponible,
      },
    };
  }

  const tr = await getT('operacion');
  /** El enlace a otra pantalla, solo si este rol la abre bajo el perfil de la flota. */
  const destino = (ruta: string) => (puedeVerRuta(rol, ruta, perfil) ? `${ruta}${sufijo}` : null);

  return (
    <VistaViajes
      tr={tr}
      vis={await getT('vis_operacion')}
      filas={filas}
      filtro={filtro}
      conteos={conteos ?? { total: null, abiertos: null, enCuadre: null, liquidados: null, escalados: null }}
      porRevisar={verDinero
        ? { tipo: 'huerfanos', n: huerfanos, href: huerfanos ? destino('/dashboard/huerfanos') : null }
        : { tipo: 'escalados', n: conteos?.escalados ?? null, href: conteos?.escalados ? hrefRegistro(sufijo, { f: 'escalados' }) : null }}
      sufijo={sufijo}
      importar={importar}
      puedeImportar={puedeAsignar(rol)}
      // Con TMS los viajes llegan solos: «Nuevo viaje» no se ofrece (Despacho sigue en su pestaña). Si no se pudo saber, no se esconde.
      puedeCrear={puedeAsignar(rol) && conTms !== true}
      verDinero={verDinero}
      q={q}
      cursor={cursor}
      siguiente={siguiente}
      hayMas={hayMas}
      porPagina={POR_PAGINA}
      ver={ver}
      vehiculo={vehiculo}
      ficha={ficha}
      destinos={{ cartaPorte: destino('/dashboard/agentes/carta-porte'), peajes: destino('/dashboard/agentes/peajes'), despacho: destino('/dashboard/despacho') }}
      pestanas={pestanasViajes({ activa: 'viajes', rol, perfil, sufijo, tr })}
    />
  );
}
