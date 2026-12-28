'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import type { PerfilTenant } from '@/lib/auth/visibilidad';
import { useAgentesProximamente } from './proximos-contexto';
import { menuPorPerfil } from './menu-por-perfil';

/**
 * El sufijo `?tenant=/?vista=/?rol=` que cada enlace del panel conserva y el rol con el que se FILTRA el menú: el previsualizado solo si
 * el rol real es superadmin, y el del dueño si no pidió ninguno (la misma regla que `rolEfectivo` del servidor, repetida aquí porque esto corre en el navegador).
 */
export function useSufijoYRol(rol: string): { sufijo: string; rolMenu: string } {
  const sp = useSearchParams();
  const tenant = sp.get('tenant');
  const vista = sp.get('vista');
  const base = tenant ? `?tenant=${tenant}` : vista ? `?vista=${vista}` : '';
  const rolVista = sp.get('rol');
  const sufijo = rolVista ? `${base}${base ? '&' : '?'}rol=${rolVista}` : base;
  return { sufijo, rolMenu: rol === 'superadmin' ? rolVista ?? 'flota_admin' : rol };
}

/** Lo que el área y las pestañas necesitan del navegador: ruta, sufijo y el menú del rol con que se filtra. */
export function useMenuV2(rol: string, perfil?: PerfilTenant | null) {
  const pathname = usePathname();
  const { sufijo, rolMenu } = useSufijoYRol(rol);
  const proximos = useAgentesProximamente();
  return { pathname, sufijo, menu: menuPorPerfil(rolMenu, perfil, proximos) };
}
