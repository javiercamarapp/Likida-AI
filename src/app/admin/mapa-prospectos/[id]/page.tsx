import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireSuperadmin } from '@/lib/auth/guard';
import { getDetalleProspecto } from '@/lib/admin/prospectos-mapa';
import { leerVendedoresBasico } from '@/lib/backoffice/comisiones';
import { leerONull } from '@/lib/observability/leer_o_null';
import { accionesSeguimiento } from '../acciones-pantalla';
import { Detalle } from './detalle';
import { getT } from '@/lib/i18n/servidor';

export const dynamic = 'force-dynamic';

/**
 * LA FICHA DE UN PROSPECTO — /admin/mapa-prospectos/[id]. Ruta real (no un
 * panel que se abre encima del mapa) para que se pueda enlazar y compartir
 * directo, y para que el botón "atrás" del navegador funcione solo.
 */
export default async function PaginaDetalleProspecto({ params }: { params: Promise<{ id: string }> }) {
  await requireSuperadmin();
  const { id } = await params;
  const [p, vendedores] = await Promise.all([getDetalleProspecto(id), leerONull('ficha_prospecto.vendedores', leerVendedoresBasico())]);
  if (!p) notFound();
  return <Detalle p={p} acciones={accionesSeguimiento()} vendedores={vendedores?.estado === 'ok' ? vendedores.dato.map((v) => ({ id: v.id, nombre: v.nombre })) : null} />;
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('mapa_prospectos.prospecto_titulo') };
}
