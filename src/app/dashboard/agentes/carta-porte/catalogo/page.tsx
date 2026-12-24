import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { firmarFlotaPintada } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { logger } from '@/lib/logger';
import * as repo from '@/lib/likida/carta_porte_docs/repo';
import { cargarDistanciasCliente } from '@/lib/likida/carta_porte_docs/catalogo_distancias_puerto';
import { filaDeSitio, filasDeCatalogo } from '@/lib/likida/carta_porte_docs/catalogo_pantalla';
import { sufijoTenant } from '../../../sufijo';
import { guardarClienteCatalogo, guardarFilaCatalogo, guardarReglaTramoCatalogo, guardarSitioTramoCatalogo, importarCatalogoCsv } from './actions';
import { VistaCatalogo, type CatalogoVista, type ClienteVista, type DatosClienteVista, type FilaDistancia, type TramoVista } from './vista';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('rest.catalogo_del_cliente') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/carta-porte/catalogo';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * El catálogo del cliente del Agente de Carta Porte (T-A3-22). Gatea con su propia llave (`RUTA`), clasificada en el
 * perfil `cinco_agentes`: un tenant con perfil que no la tenga en la lista rebota al panel. Las filas se leen SIEMPRE
 * con el tenant de la sesión y el cliente que ese tenant tiene; un `?cliente=` ajeno o inventado no encuentra nada.
 */
export default async function PaginaCatalogoCliente({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; cliente?: string }>;
}) {
  const sp = await searchParams;
  const { tenantId, rol, userId } = await resolverTenantEfectivo(RUTA, sp);
  // MX-002: la flota que pinta esta pantalla, firmada, viaja en un campo oculto; las acciones escriben solo en ella.
  const flotaPintada = firmarFlotaPintada(tenantId, userId);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  // Sin clientes legibles no hay nada que mostrar con honestidad: lanza (error boundary), no finge «sin clientes».
  const clientes: ClienteVista[] = await repo.listarClientes(tenantId);
  const pedido = typeof sp.cliente === 'string' && UUID.test(sp.cliente) ? sp.cliente.toLowerCase() : null;
  const elegido = clientes.find((c) => c.id.toLowerCase() === pedido) ?? (clientes.length === 1 ? clientes[0] : null);

  let catalogo: CatalogoVista | null = null;
  let lecturaFallida = false;
  let datos: DatosClienteVista | null = null;
  // `null` = no se pudo leer: cada recuadro lo dice, sin esconder el resto del catálogo.
  let distancias: FilaDistancia[] | null = null;
  let tramo: TramoVista | null = null;
  if (elegido) {
    try {
      const [c, d] = await Promise.all([repo.cargarCatalogoCliente(tenantId, elegido.id), repo.datosDeCliente(tenantId, elegido.id)]);
      datos = d;
      catalogo = { ...filasDeCatalogo(c), truncado: c.truncado === true };
    } catch (e) {
      lecturaFallida = true;
      logger.error('carta_porte_docs.catalogo_pantalla', { tenantId, error: e instanceof Error ? e.message : String(e) });
    }
    const [dist, tr] = await Promise.allSettled([cargarDistanciasCliente(tenantId, elegido.id), repo.cargarTramoCliente(tenantId, elegido.id)]);
    if (dist.status === 'fulfilled') distancias = dist.value.map(({ tipo, origen, destino, km }) => ({ tipo, origen, destino, km }));
    else logger.error('carta_porte_docs.catalogo_distancias', { tenantId, error: dist.reason instanceof Error ? dist.reason.message : String(dist.reason) });
    if (tr.status === 'fulfilled') tramo = { regla: tr.value.regla ?? {}, sitios: Object.fromEntries(tr.value.sitios.map((x) => [x.tipo, filaDeSitio(x)])) };
    else logger.error('carta_porte_docs.catalogo_tramo', { tenantId, error: tr.reason instanceof Error ? tr.reason.message : String(tr.reason) });
  }

  return (
    <VistaCatalogo
      clientes={clientes}
      clienteId={elegido?.id ?? null}
      catalogo={catalogo}
      datos={datos}
      distancias={distancias}
      tramo={tramo}
      lecturaFallida={lecturaFallida}
      sufijo={sufijoTenant(sp)}
      ver={{ ...(sp.tenant ? { tenant: sp.tenant } : {}), ...(sp.rol ? { rol: sp.rol } : {}), ...(sp.vista ? { vista: sp.vista } : {}), ...(flotaPintada ? { flota: flotaPintada } : {}) }}
      acciones={{ guardarFila: guardarFilaCatalogo, importar: importarCatalogoCsv, guardarCliente: guardarClienteCatalogo, guardarRegla: guardarReglaTramoCatalogo, guardarSitio: guardarSitioTramoCatalogo }}
    />
  );
}
