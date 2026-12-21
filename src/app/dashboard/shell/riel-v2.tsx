'use client';

import Link from 'next/link';
import type { PerfilTenant } from '@/lib/auth/visibilidad';
import LogoV2 from './logo-v2';
import { ALTO_LOGO_PX } from '../../marco-v2';
import { PieMenu, useMenuV2 } from './navegacion-v2';
import { Tooltip } from '../../ui-v2/componentes/overlay';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { etiquetaNav } from '@/lib/i18n/nav';
import { useT } from '@/lib/i18n/proveedor';
import { TRAZO_ICONO } from '../../ui-v2/componentes/icono';
import { hrefActivo } from './menu-por-perfil';

/**
 * El riel flotante OSCURO de escritorio (≥768 px; rediseño del 21-dic-2026, estilo «01 · Base»): 64 px de ancho, siempre en iconos. Arriba el
 * símbolo del logo (SVG real, claro sobre tinta) que lleva a la «casa» del rol y «Pregunta a tus datos»; abajo el pie de siempre (organización,
 * Avisos con su punto, acceso cruzado, idioma, tema y la tarjeta de cuenta). El árbol de navegación NO vive aquí: lo lleva la barra superior.
 * Bajo 768 px no se ve (`display: none`): ahí mandan la cabecera móvil y su hoja «Más».
 */
export default function RielV2({ rol, rolEtiqueta, nombre, perfil, usoIa, cerrarSesion, insignias, organizacion, flotas }: {
  rol: string; rolEtiqueta: string; nombre: string | null; perfil?: PerfilTenant | null; usoIa?: { pct: number } | null;
  cerrarSesion?: () => Promise<void>; insignias?: Record<string, string>;
  organizacion?: { id: string; nombre: string } | null;
  /** Solo el superadmin: las flotas (para resolver `?tenant=` en el pie). `null` = lectura caída; ausente = no aplica. */
  flotas?: Array<{ id: string; nombre: string }> | null;
}) {
  const { pathname, sufijo, menu } = useMenuV2(rol, perfil);
  const tr = useT('shell', shellEs);
  const { t } = tr;
  const casa = menu.resumen[0]?.href ?? menu.grupos[0]?.items[0]?.href ?? '/dashboard';
  const chat = menu.resumen.find((i) => i.href === '/dashboard/chat');
  const activo = hrefActivo(pathname, menu);
  return (
    <aside className="rv-riel" aria-label={t('riel.acciones')}>
      <div className="rv-riel__marca">
        <Link href={`${casa}${sufijo}`} className="rv-riel__logo" aria-label={t('marca.irInicio')}>
          <LogoV2 alto={ALTO_LOGO_PX.riel} variante="simbolo" />
        </Link>
      </div>
      <div className="rv-riel__acciones">
        {chat && (
          <Tooltip texto={etiquetaNav(tr, chat.nombre)} lado="derecha">
            <Link href={`${chat.href}${sufijo}`} className="rv-riel__btn" aria-label={etiquetaNav(tr, chat.nombre)} aria-current={activo === chat.href ? 'page' : undefined} data-tour="nav-chat">
              <chat.Icono width={18} height={18} strokeWidth={TRAZO_ICONO} aria-hidden />
            </Link>
          </Tooltip>
        )}
      </div>
      <div className="rv-riel__pie">
        <PieMenu menu={menu} sufijo={sufijo} pathname={pathname} perfil={perfil} rol={rol} rolEtiqueta={rolEtiqueta} nombre={nombre}
          usoIa={usoIa} cerrarSesion={cerrarSesion} insignias={insignias} organizacion={organizacion} flotas={flotas} />
      </div>
    </aside>
  );
}
