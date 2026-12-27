import type { Metadata } from 'next';
import { requireSuperadmin } from '@/lib/auth/guard';
import { detalleLatidos } from '@/lib/admin/salud';
import { logger } from '@/lib/logger';
import { VistaCrons } from './vista';
import { getT } from '@/lib/i18n/servidor';

export const dynamic = 'force-dynamic';

/**
 * La puerta y la consulta; el render vive en `vista.tsx` (patrón de la casa:
 * `rentabilidad/page.tsx`). `requireSuperadmin()` ya lo hizo el layout de
 * /admin para renderizar, y esta pantalla no tiene server actions que
 * re-gatear porque no dispara nada: solo mira.
 */
export default async function CronsPage() {
  // A37-S05-01/S06-01: puerta propia; el layout puede no ejecutarse en una petición RSC parcial.
  await requireSuperadmin();
  const { t, idioma } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  const { t: tv } = await getT('vis_admin');
  // El `.catch(() => null)` de la casa: `null` significa «no se pudo leer», y
  // la vista lo DICE. Lo que no se hace es devolver una tabla vacía — una
  // tabla de renglones grises se leería como relojes tranquilos, que es la
  // manera exacta de que una base caída pase por sistema sano.
  const latidos = await detalleLatidos().catch((e: unknown) => {
    logger.error('admin.crons.sin_latidos', { err: e instanceof Error ? e.message : String(e) });
    return null;
  });

  return <VistaCrons latidos={latidos} t={t} tb={tb} tv={tv} idioma={idioma} />;
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.tareas') };
}
