'use client';

import { useCallback, useMemo, type ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import type { PerfilTenant } from '@/lib/auth/visibilidad';
import MarcoProto from '@/app/ui-proto/marco/marco';
import { inicialesDe, type CampanaMarco } from '@/app/ui-proto/marco/tipos';
import { useSufijoYRol } from '../shell/use-menu';
import { useAgentesProximamente } from '../shell/proximos-contexto';
import { flotaDelPie } from '../shell/nav-utiles';
import { TODAS_LAS_RUTAS } from '../rutas';
import { menuDashboardProto } from './menu-dashboard';
import { buscarEnFlota } from './buscar';
import { RelanzarRecorrido } from './relanzar-recorrido';
import AvisoRol from '../aviso-rol';

// ═══════════════════════════════════════════════════════════════════════════
// EL MARCO DE /dashboard: arma el menú del prototipo para el rol con el que se FILTRA (el previsualizado `?rol=` si el real es
// superadmin, y el del dueño si no pidió ninguno: dentro de una flota se ve SU encabezado, nunca el back-office), con el «Próximamente» de la flota, y lo entrega a `MarcoProto`. Puro dibujo: la puerta
// está en `layout.tsx` y en cada página.
// ═══════════════════════════════════════════════════════════════════════════

export default function MarcoDashboard({ nombre, rol, rolEtiqueta, perfil, insignias, organizacion, flotas, campana, salir, volver, children }: {
  nombre: string | null; rol: string; rolEtiqueta: string; perfil?: PerfilTenant | null; insignias?: Record<string, string>;
  organizacion?: { id: string; nombre: string } | null; flotas?: Array<{ id: string; nombre: string }> | null;
  campana: CampanaMarco; salir?: ReactNode;
  /** Solo el superadmin: suelta la flota y regresa a su panel (server action). */
  volver?: () => Promise<void>;
  children: ReactNode;
}) {
  const { sufijo, rolMenu } = useSufijoYRol(rol);
  const sp = useSearchParams();
  const pathname = usePathname();
  const proximos = useAgentesProximamente();
  const menu = useMemo(
    () => menuDashboardProto({ rol: rolMenu, perfil, proximos, sufijo, insignias }),
    [rolMenu, perfil, proximos, sufijo, insignias],
  );
  const tenantUrl = sp.get('tenant');
  const vista = sp.get('vista');
  const rolVista = sp.get('rol');
  const flota = flotaDelPie({ organizacion, flotas, tenantUrl });
  const buscarRemoto = useCallback(
    (q: string) => buscarEnFlota(
      q, { ...(tenantUrl ? { tenant: tenantUrl } : {}), ...(vista ? { vista } : {}), ...(rolVista ? { rol: rolVista } : {}) }, sufijo,
      tenantUrl ?? organizacion?.id ?? null,
    ),
    [tenantUrl, vista, rolVista, sufijo, organizacion?.id],
  );
  const nombreVisible = nombre?.trim() || 'Tu cuenta';
  return (
    <MarcoProto
      inicio={menu.inicio} grupos={menu.grupos} rail={menu.rail} dock={menu.dock} preguntale={menu.preguntale}
      buscables={menu.buscables} buscarRemoto={buscarRemoto}
      usuario={{ nombre: nombreVisible, iniciales: inicialesDe(nombre), rolEtiqueta, flota: flota?.nombre ?? null }}
      ctag={flota?.nombre ?? null} campana={campana} menuCuenta={menu.menuCuenta} tituloSuelto={TODAS_LAS_RUTAS.find((r) => r.href === pathname)?.nombre ?? null}
      extraCuenta={<RelanzarRecorrido />} extraCajon={<RelanzarRecorrido enCajon />} salir={salir} antes={<AvisoRol rolReal={rol} flota={flota?.nombre ?? null} salir={volver} />}
    >
      {children}
    </MarcoProto>
  );
}
