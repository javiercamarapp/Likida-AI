import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { ConsolaVendedores } from './consola-vendedores';
import { getT } from '@/lib/i18n/servidor';

export const dynamic = 'force-dynamic';

/**
 * /admin/vendedores: SOLO la puerta; el contenido vive en `consola-vendedores.tsx` (exportado, para poder montarlo en pruebas sin sesión).
 * La puerta está DOBLE a propósito: el layout ya la hace por todo /admin y esta página no debe depender de que siga haciéndolo.
 */
export default async function VendedoresPage() {
  await requireSuperadmin();
  return <ConsolaVendedores />;
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_sistema');
  return { title: t('vendedores.vendedores') };
}
