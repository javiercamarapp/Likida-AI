import Link from 'next/link';
import type { SessionTenant } from '@/lib/auth/session';
import { getT } from '@/lib/i18n/servidor';
import { aceptacionesDeFlota, pendientesDeUsuario } from '@/lib/legal/aceptacion';
import './estados.css';

/**
 * El aviso NO bloqueante del layout: si el dueño todavía no aceptó la versión
 * vigente de los Términos o del Aviso (0443), se le invita a hacerlo en
 * /dashboard/legal. Es una franja, no una compuerta: una base que no contesta o
 * un rol que no es dueño NO deben dejar a nadie fuera del panel, así que ante
 * cualquier duda no se pinta nada.
 */
export async function AvisoLegalPendiente({ sesion }: { sesion: Pick<SessionTenant, 'rol' | 'tenantId' | 'userId'> }) {
  if (sesion.rol !== 'flota_admin' || !sesion.tenantId) return null;
  try {
    const filas = await aceptacionesDeFlota(sesion.tenantId);
    if (pendientesDeUsuario(filas, sesion.userId).length === 0) return null;
  } catch {
    return null;
  }
  const { t } = await getT('dashboard_a');
  return (
    // Una línea sobria con punto de estado (pulido 21-dic-2026), sin caja: el lenguaje de `LineaEstado`.
    <p role="note" className="rv-aviso-legal">
      <i aria-hidden="true" className="rv-aviso-legal__punto" />
      <span>
        {t('legal.falta')}{' '}
        <Link href="/dashboard/legal">{t('legal.revisar')}</Link>
      </span>
    </p>
  );
}
