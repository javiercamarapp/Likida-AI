import { requireSuperadmin } from '@/lib/auth/guard';
import { redirigirPermanente, type ParametrosDeBusqueda } from '@/lib/admin/redirigir-permanente';

export const dynamic = 'force-dynamic';

/** Las conversaciones de WhatsApp viven en Clientes › Soporte y escalaciones › Conversaciones; su gasto, en Consumo de IA. Redirección PERMANENTE (308) con la consulta conservada; registro en `guardas/redirecciones_308.ts`. */
export default async function AgenteWhatsappRetirado({ searchParams }: { searchParams: Promise<ParametrosDeBusqueda> }) {
  await requireSuperadmin();
  redirigirPermanente('/admin/conversaciones', await searchParams);
}
