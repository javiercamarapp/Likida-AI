'use client';

import Link from 'next/link';
import { useT } from '@/lib/i18n/proveedor';
import { publico } from '@/lib/i18n/es/publico';

/** El pie legal del marco de acceso, en el idioma de quien mira. */
export function EnlacesLegales() {
  const { t } = useT('publico', publico);
  return (
    <nav aria-label={t('acceso.legal')}>
      <Link href="/terminos">{t('acceso.terminos')}</Link>
      <Link href="/privacidad">{t('acceso.privacidad')}</Link>
      <Link href="/seguridad">{t('acceso.seguridad')}</Link>
      <Link href="/estado">{t('acceso.estado')}</Link>
    </nav>
  );
}
