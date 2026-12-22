'use client';

import { useCallback, useMemo, type ReactNode } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import type { PerfilTenant } from '@/lib/auth/visibilidad';
import MarcoProto from '@/app/ui-proto/marco/marco';
import { inicialesDe, type Buscable, type CampanaMarco, type GrupoMarco } from '@/app/ui-proto/marco/tipos';
import { useSufijoYRol } from '../shell/use-menu';
import { useAgentesProximamente } from '../shell/proximos-contexto';
import { flotaDelPie } from '../shell/nav-utiles';
import { TODAS_LAS_RUTAS } from '../rutas';
import { menuDashboardProto } from './menu-dashboard';
import { buscarEnFlota } from './buscar';
import { RelanzarRecorrido } from './relanzar-recorrido';

// ═══════════════════════════════════════════════════════════════════════════
// EL MARCO DE /dashboard: arma el menú del prototipo para el rol con el que se FILTRA (el previsualizado `?rol=` si el real es
// superadmin, igual que el resto del panel), con el «Próximamente» de la flota, y lo entrega a `MarcoProto`. Puro dibujo: la puerta
// está en `layout.tsx` y en cada página.
// ═══════════════════════════════════════════════════════════════════════════

export default function MarcoDashboard({ nombre, rol, rolEtiqueta, perfil, insignias, organizacion, flotas, campana, salir, antes, backOffice, children }: {
  nombre: string | null; rol: string; rolEtiqueta: string; perfil?: PerfilTenant | null; insignias?: Record<string, string>;
  organizacion?: { id: string; nombre: string } | null; flotas?: Array<{ id: string; nombre: string }> | null;
  campana: CampanaMarco; salir?: ReactNode; antes?: ReactNode;
  /** Solo el superadmin: los grupos del back-office y su buscador, armados en el servidor (a nadie más le llegan). */
  backOffice?: { grupos: GrupoMarco[]; buscables: Buscable[] } | null;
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
  // Con `?rol=` se mira el panel con los ojos de ese rol: el back-office no aparece (la cinta de arriba trae la salida).
  const propio = backOffice && !rolVista ? backOffice : null;
  const flota = flotaDelPie({ organizacion, flotas, tenantUrl });
  const ctag = flota ? flota.nombre : rol === 'superadmin' ? 'Superadmin' : null;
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
      inicio={menu.inicio} grupos={propio ? [...menu.grupos, ...propio.grupos] : menu.grupos} rail={menu.rail} dock={menu.dock} preguntale={menu.preguntale}
      buscables={propio ? [...menu.buscables, ...propio.buscables] : menu.buscables} buscarRemoto={buscarRemoto}
      usuario={{ nombre: nombreVisible, iniciales: inicialesDe(nombre), rolEtiqueta, flota: flota?.nombre ?? null }}
      ctag={ctag} campana={campana} menuCuenta={menu.menuCuenta} tituloSuelto={TODAS_LAS_RUTAS.find((r) => r.href === pathname)?.nombre ?? null}
      extraCuenta={<RelanzarRecorrido />} extraCajon={<RelanzarRecorrido enCajon />} salir={salir} antes={antes}
    >
      {children}
    </MarcoProto>
  );
}
