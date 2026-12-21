'use client';

import Link from 'next/link';
import { ArrowLeftRight, LifeBuoy, UserRound } from 'lucide-react';
import PieSidebar, { TarjetaUsuario, inicialesDe } from '../ui-v2/componentes/pie-sidebar';
import { useRequiereAccion } from './cabecera-admin';
import LogoV2 from '../dashboard/shell/logo-v2';
import { ALTO_LOGO_PX } from '../marco-v2';
import { shell as shellEs } from '@/lib/i18n/es/shell';
import { useT } from '@/lib/i18n/proveedor';
import { etiquetaNav, etiquetaRol } from '@/lib/i18n/nav';
import { TRAZO_ICONO } from '../ui-v2/componentes/icono';

// /admin usa el MISMO marco que el dashboard (rediseño del 21-dic-2026): un riel flotante oscuro de 64 px (logo, pie y cuenta) y la barra superior en
// píldora con los grupos desplegables (`cabecera-admin.tsx`, datos de `rutas.ts`). El árbol ya no vive en un sidebar.

/** El riel flotante oscuro de /admin: el símbolo del logo (a Resumen) y, abajo, el pie compartido (`PieAdmin`). */
export function RielAdmin({ children }: { children: React.ReactNode }) {
  const { t } = useT('shell', shellEs);
  return (
    <aside className="rv-riel" aria-label={t('riel.acciones')}>
      <div className="rv-riel__marca">
        <Link href="/admin" className="rv-riel__logo" aria-label={t('marca.irInicio')}>
          <LogoV2 alto={ALTO_LOGO_PX.riel} variante="simbolo" />
        </Link>
      </div>
      <div className="rv-riel__pie">{children}</div>
    </aside>
  );
}

/**
 * El pie de /admin: el MISMO `PieSidebar` del dashboard. Organización = selector de flota con «Ver como» (la flota se abre en el
 * dashboard con `?tenant=`, el mecanismo de siempre, sin escribir nada; «Elegir flota» lleva al flujo de `elegir-flota`). «Avisos» lee
 * el conteo real de `requiere-accion.ts` (lectura caída = «sin dato»). Acceso cruzado al panel del cliente. `salir` llega ya armado
 * por el servidor (el `<form>` de cerrar sesión): aquí no viaja ninguna función.
 */
export function PieAdmin({ nombre, avatarUrl, flotas, flotaActual, salir, alNavegar }: {
  nombre: string | null; avatarUrl: string | null;
  /** `null` = la lista de flotas no se pudo leer (se dice «Sin dato»); `undefined` = no se pidió (render de prueba). */
  flotas?: Array<{ id: string; nombre: string }> | null;
  flotaActual?: string | null;
  salir?: React.ReactNode;
  /** La hoja «Más» del móvil la cierra al navegar. */
  alNavegar?: () => void;
}) {
  const tr = useT('shell', shellEs);
  const r = useRequiereAccion();
  const n = (nombre ?? '').trim();
  return (
    <PieSidebar
      alNavegar={alNavegar}
      organizacion={{
        opciones: flotas === undefined ? [] : flotas === null ? null : flotas.map((f) => ({ valor: f.id, nombre: f.nombre })),
        actual: flotaActual ?? null,
        hrefIr: (id) => `/dashboard?tenant=${encodeURIComponent(id)}`,
        textoIr: tr.t('admin.verComo'),
        hrefSinOpcion: '/admin/elegir-flota',
      }}
      avisos={{ href: '/admin/notificaciones', pendientes: r ? r.pendientes : undefined, urgente: r?.hayUrgente }}
      acceso={{ href: '/dashboard', texto: tr.t('admin.panelCliente'), Icono: ArrowLeftRight }}
      tarjeta={(
        <TarjetaUsuario nombre={nombre} rolEtiqueta={etiquetaRol(tr, 'superadmin', 'Superadmin')} iniciales={inicialesDe(n || 'J')} avatarUrl={avatarUrl} salir={salir} alElegir={alNavegar}
          menu={(
            <>
              <Link role="menuitem" tabIndex={-1} href="/admin/mi-perfil" className="rv-menu__item" onClick={() => alNavegar?.()}>
                <span className="rv-menu__icono" aria-hidden><UserRound width={16} height={16} strokeWidth={TRAZO_ICONO} /></span>
                <span>{etiquetaNav(tr, 'Mi perfil')}</span>
              </Link>
              {/* La misma fila «Ayuda» que trae el menú de la tarjeta del dashboard. */}
              <Link role="menuitem" tabIndex={-1} href="/dashboard/soporte" className="rv-menu__item" onClick={() => alNavegar?.()}>
                <span className="rv-menu__icono" aria-hidden><LifeBuoy width={16} height={16} strokeWidth={TRAZO_ICONO} /></span>
                <span>{tr.t('cuenta.ayuda')}</span>
              </Link>
            </>
          )} />
      )}
    />
  );
}
