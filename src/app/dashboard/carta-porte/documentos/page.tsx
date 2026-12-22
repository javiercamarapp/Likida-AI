import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { querystringCompleto } from '../../sufijo';
import { pestanaDeEnvioViejo } from '../../agentes/carta-porte/filas';

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/carta-porte/documentos';

/**
 * La bandeja de documentos ya es parte de Carta Porte: esta URL sigue viva (hay correos y mensajes de WhatsApp que la enlazan) y lleva a la
 * pestaña que corresponde con los mismos filtros. Primero pasa su propia puerta. La revisión de un documento sigue en `documentos/<id>`.
 */
export default async function PaginaDocumentos({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { envio, ...sp } = await searchParams;
  const { rol } = await resolverTenantEfectivo(RUTA, sp, querystringCompleto({ ...sp, envio }));
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  redirect(`/dashboard/agentes/carta-porte${querystringCompleto({ ...sp, ...pestanaDeEnvioViejo(envio) })}`);
}
