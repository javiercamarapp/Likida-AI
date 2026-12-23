import type { ItemPestana } from '@/app/ui-proto/piezas';
import { puedeVerRuta, type PerfilTenant } from '@/lib/auth/visibilidad';
import type { TResto } from '@/lib/i18n/resto_tr';

/** Las cuatro secciones de «Mi perfil y seguridad» del panel. Cada una conserva su URL (hay enlaces ya enviados). */
const DEL_PANEL = [
  ['/dashboard/mi-perfil', 'cta.pf.tab_perfil'],
  ['/dashboard/notificaciones', 'cta.pf.tab_avisos'],
  ['/dashboard/reglas', 'cta.pf.tab_reglas'],
  ['/dashboard/arco', 'cta.pf.tab_arco'],
] as const;

/** Solo las que el rol Y el perfil de la flota dejan ver: una pestaña que rebota no se pinta. `sufijo` = `sufijoTenant(sp)`. */
export function pestanasPerfil(t: TResto, rol: string, sufijo: string, activa: (typeof DEL_PANEL)[number][0], perfil: PerfilTenant | null): ItemPestana[] {
  return DEL_PANEL.filter(([ruta]) => puedeVerRuta(rol, ruta, perfil))
    .map(([ruta, clave]) => ({ href: `${ruta}${sufijo}`, nombre: t(clave), activo: ruta === activa }));
}

/** Las de la consola: ahí no hay reglas ni ARCO de una flota. */
export function pestanasPerfilAdmin(t: TResto, activa: '/admin/mi-perfil' | '/admin/notificaciones'): ItemPestana[] {
  return [
    { href: '/admin/mi-perfil', nombre: t('cta.pf.tab_perfil'), activo: activa === '/admin/mi-perfil' },
    { href: '/admin/notificaciones', nombre: t('cta.pf.tab_avisos'), activo: activa === '/admin/notificaciones' },
  ];
}
