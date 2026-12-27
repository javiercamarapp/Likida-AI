import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { requireVendedor } from '@/lib/auth/guard';
import { supabaseServer } from '@/lib/supabase/server';
import { IdiomaProvider } from '@/lib/i18n/proveedor';
import { datosParaProveedor, getT } from '@/lib/i18n/servidor';
import { etiquetaRol } from '@/lib/i18n/nav';
import { ROL_BADGE, type RolAppUser } from '@/lib/auth/provisionar';
import MarcoProto from '../ui-proto/marco/marco';
import { SalirMarco } from '../ui-proto/marco/salir';
import { inicialesDe } from '../ui-proto/marco/tipos';
import { menuVendedor } from './menu-vendedor';
// `overlay.css` es el motor de las capas (cajón del prospecto, Ctrl K); el aspecto lo pone `proto.css`.
import '../ui-v2/overlay.css';
import '../ui-proto/proto.css';
import './vendedor.css';

export const dynamic = 'force-dynamic';

// Plantilla del título de pestaña de /vendedor (cada page.tsx aporta su nombre).
export const metadata: Metadata = { title: { default: 'Vendedores · Likida', template: '%s · Vendedores · Likida' } };

/**
 * El marco de /vendedor: el MISMO del prototipo que /dashboard y /admin (barra, riel, dock móvil, Ctrl K), con solo lo suyo
 * (`menu-vendedor.ts`): su tablero, su cuenta y salir.
 *
 * `requireVendedor()` vive AQUÍ, como `requireSuperadmin()` en admin/layout.tsx: gatea el layout entero y ninguna página futura
 * bajo /vendedor puede olvidarlo. Es la SEGUNDA capa — la primera es el proxy (`RUTAS_CON_SESION` incluye /vendedor).
 */
export default async function VendedorLayout({ children }: { children: React.ReactNode }) {
  const { nombre, rol } = await requireVendedor();

  async function cerrarSesion() {
    'use server';
    const sb = await supabaseServer();
    await sb.auth.signOut();
    redirect('/login');
  }

  const [idioma, tr] = await Promise.all([datosParaProveedor(['shell', 'proto', 'ui_comun', 'admin_sistema', 'vis_admin']), getT('shell')]);
  // El superadmin entra por soporte y la barra lo dice: sin la etiqueta, esta pantalla se confundiría con la vista real de un vendedor.
  const soporte = rol === 'superadmin';
  const menu = menuVendedor({ soporte });
  const rolEtiqueta = etiquetaRol(tr as never, rol, ROL_BADGE[rol as RolAppUser] ?? rol);

  return (
    <IdiomaProvider idioma={idioma.idioma} diccionarios={idioma.diccionarios}>
      <div className="vnd-marco">
        <MarcoProto
          inicio={menu.inicio} grupos={menu.grupos} rail={menu.rail} dock={menu.dock} preguntale={null} buscables={menu.buscables}
          usuario={{ nombre: nombre?.trim() || rolEtiqueta, iniciales: inicialesDe(nombre), rolEtiqueta, flota: null }}
          ctag={soporte ? tr.t('nav.n.soporte') : null}
          campana={{ n: 0, href: null, items: [] }}
          menuCuenta={menu.menuCuenta} salir={<SalirMarco accion={cerrarSesion} />}
        >
          {children}
        </MarcoProto>
      </div>
    </IdiomaProvider>
  );
}
