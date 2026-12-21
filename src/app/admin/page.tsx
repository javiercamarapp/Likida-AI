import { redirect } from 'next/navigation';
import { requireSuperadmin } from '@/lib/auth/guard';

export const dynamic = 'force-dynamic';

/**
 * La portada de /admin se retiró (auditoría 20 §2d, 21-dic-2026): el back-office abre en Flotas. Lo que enseñaba vive en su pantalla: las
 * decisiones en Aprobaciones, el dinero en Reportes, y los agentes parados y los objetivos de servicio en Salud. La puerta es la misma.
 */
export default async function Admin() {
  await requireSuperadmin();
  redirect('/admin/flotas');
}
