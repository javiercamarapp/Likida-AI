import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { resolverTenantEfectivo, resolverTenantAtado, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta, puedeOperarAgente } from '@/lib/auth/visibilidad';

import { logger } from '@/lib/logger';
import { csvTextosSinSitio, MAX_BYTES_CSV_SITIOS } from '@/lib/likida/conductor/sitios';
import { archivarSitioDelPanel, asignarEquivalenciaDelPanel, guardarSitioDelPanel, importarCatalogoDelPanel, importarCsvDelPanel, importarEquivalenciasDelPanel } from '@/lib/likida/conductor/acciones_sitios';
import { listarSitios, leerCatalogosFiltro, leerTextosSinSitio } from '@/lib/likida/conductor/repo_validacion';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { sufijoTenant } from '../../../sufijo';
import { VistaSitios } from './vista';
import type { ResultadoSitio } from './formas';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('rest.catalogo_de_sitios') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/conductores/sitios';
/** 13 440 filas con encabezado caben holgadas en 8 MB; el CSV del panel normal sigue en 1 MB. */
const MAX_BYTES_CATALOGO = 8_000_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * El catálogo de sitios del Agente 5 (0385): clientes, plantas y andenes con su centro y su radio — contra
 * ellos se valida cada «ya llegué». Editor mínimo + importador CSV todo-o-nada. Cero pesos en pantalla.
 */
export default async function PaginaSitios({ searchParams }: { searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; q?: string; editar?: string }> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const puedeEditar = puedeOperarAgente(rol, 'conductor');
  const busqueda = (sp.q ?? '').slice(0, 60);

  const [lista, catalogos, sinSitio, selector] = await Promise.all([
    listarSitios(tenantId, { busqueda }).catch((e) => { logger.warn('sitios.no_leidos', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; }),
    leerONull('dashboard.sitios.sin_catalogos', () => leerCatalogosFiltro(tenantId)),
    leerTextosSinSitio(tenantId, new Date()).catch((e) => { logger.warn('equivalencias.textos_no_leidos', { tenantId, err: e instanceof Error ? e.message : String(e) }); return null; }),
    // A37-S13-03: los selectores (padre, «Textos sin sitio») NO deben heredar el tope de 200 ni el filtro ?q de la tabla.
    leerONull('dashboard.sitios.sin_selector_sitios', () => listarSitios(tenantId, { limite: 500, soloActivas: true })),
  ]);
  const descargaCsv = sinSitio && sinSitio.textos.length > 0 ? `data:text/csv;charset=utf-8,${encodeURIComponent(csvTextosSinSitio(sinSitio.textos))}` : null;
  const editarId = sp.editar && UUID.test(sp.editar) ? sp.editar.toLowerCase() : null;
  const editando = editarId ? (lista?.sitios.find((s) => s.id === editarId) ?? null) : null;

  async function accionGuardar(_p: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_9') };
    const r: ResultadoSitio = await guardarSitioDelPanel({ tenantId: s.tenantId, rol: s.rol }, fd);
    if (r?.ok) revalidatePath(RUTA);
    return r;
  }

  async function accionImportar(_p: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_10') };
    const archivo = fd.get('archivo');
    let texto = '';
    if (archivo instanceof File && archivo.size > 0) {
      if (archivo.size > MAX_BYTES_CSV_SITIOS) return { ok: false, error: tx('rest.el_archivo_pesa_mas_de_1') };
      texto = await archivo.text();
    } else if (typeof fd.get('csv') === 'string') texto = fd.get('csv') as string;
    const dTxt = typeof fd.get('radio_defecto') === 'string' ? (fd.get('radio_defecto') as string).trim() : '';
    const r: ResultadoSitio = await importarCsvDelPanel({ tenantId: s.tenantId, rol: s.rol }, { texto, radioDefecto: /^\d+$/.test(dTxt) ? Number(dTxt) : null });
    if (r?.ok) revalidatePath(RUTA);
    return r;
  }

  async function accionImportarEquivalencias(_p: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_11') };
    const archivo = fd.get('archivo');
    let texto = '';
    if (archivo instanceof File && archivo.size > 0) {
      if (archivo.size > MAX_BYTES_CSV_SITIOS) return { ok: false, error: tx('rest.el_archivo_pesa_mas_de_1') };
      texto = await archivo.text();
    } else if (typeof fd.get('csv') === 'string') texto = fd.get('csv') as string;
    const r: ResultadoSitio = await importarEquivalenciasDelPanel({ tenantId: s.tenantId, rol: s.rol }, { texto });
    if (r?.ok) revalidatePath(RUTA);
    return r;
  }

  async function accionCatalogo(_p: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_12') };
    const archivo = fd.get('archivo');
    if (!(archivo instanceof File) || archivo.size === 0) return { ok: false, error: tx('rest.elige_el_archivo_del_catalogo') };
    if (archivo.size > MAX_BYTES_CATALOGO) return { ok: false, error: tx('rest.el_archivo_pesa_mas_de_8') };
    const cupo = Number(fd.get('cupo'));
    const dTxt = typeof fd.get('radio_defecto') === 'string' ? (fd.get('radio_defecto') as string).trim() : '';
    const r: ResultadoSitio = await importarCatalogoDelPanel({ tenantId: s.tenantId, rol: s.rol }, {
      texto: await archivo.text(), modo: fd.get('modo') === 'importar' ? 'importar' : 'analizar',
      cupoDiario: Number.isFinite(cupo) ? cupo : undefined, radioDefecto: /^\d+$/.test(dTxt) ? Number(dTxt) : null,
    });
    if (r?.ok) revalidatePath(RUTA);
    return r;
  }

  async function accionAsignarEquivalencia(_p: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_13') };
    const r: ResultadoSitio = await asignarEquivalenciaDelPanel({ tenantId: s.tenantId, rol: s.rol }, fd);
    if (r?.ok) revalidatePath(RUTA);
    return r;
  }

  async function accionEstado(_p: ResultadoSitio, fd: FormData): Promise<ResultadoSitio> {
    'use server';
    const { t: tx } = await getT('agentes');
    const s = await resolverTenantAtado(RUTA, sp, tenantId);
    if (!s) return { ok: false, error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: tx('rest.solo_el_dueno_de_la_flota_9') };
    // A37-S13-06: el resultado se DEVUELVE (antes se descartaba): un fallo o «ya no existe» tiene que verse.
    const r: ResultadoSitio = await archivarSitioDelPanel({ tenantId: s.tenantId, rol: s.rol }, String(fd.get('id') ?? ''), fd.get('activa') === 'si');
    if (r?.ok) revalidatePath(RUTA);
    return r;
  }

  return (
    <VistaSitios
      pestanas={<PestanasAgente ficha="conductores" activa="sitios" sp={sp} rol={rol} tenantId={tenantId} />}
      sufijo={sufijoTenant(sp)} sitios={lista?.sitios ?? null} hayMas={lista?.hayMas ?? false} selectorSitios={selector ? selector.sitios.map((x) => ({ id: x.id, nombre: x.nombre })) : undefined} selectorHayMas={selector?.hayMas ?? false} clientes={catalogos?.clientes ?? []}
      puedeEditar={puedeEditar} editando={editando} busqueda={busqueda}
      accionGuardar={accionGuardar} accionImportar={accionImportar} accionEstado={accionEstado}
      textosSinSitio={sinSitio?.textos ?? null} textosTruncado={sinSitio?.truncado ?? false} descargaCsv={descargaCsv}
      accionImportarEquivalencias={accionImportarEquivalencias} accionAsignarEquivalencia={accionAsignarEquivalencia} accionCatalogo={accionCatalogo}
    />
  );
}
