import { requireSuperadmin } from '@/lib/auth/guard';
import { supabaseServer } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { leerSeleccionFlota } from '@/lib/auth/admin-context';
import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import { obtenerPanoramaAccion } from './requiere-accion';
import { resolverBandeja } from '@/lib/avisos/bandeja';
import { clienteAvisos } from '@/lib/avisos/cliente';
import { leerAvisosAdmin } from '@/app/ui-v2/avisos/fuente-admin';
import { conteosDePestanas } from './conteos-pestanas';
import { IdiomaProvider } from '@/lib/i18n/proveedor';
import { datosParaProveedor } from '@/lib/i18n/servidor';
// El motor único de diálogos, menús y avisos flotantes (sus medidas y su comportamiento) y, al final, el sistema del prototipo, que le da el aspecto.
import '../ui-v2/overlay.css';
import '../ui-proto/proto.css';
import MarcoProto from '../ui-proto/marco/marco';
import { SalirMarco } from '../ui-proto/marco/salir';
import { inicialesDe, normalizar, type AvisoMarco, type Buscable, type CampanaMarco } from '../ui-proto/marco/tipos';
import { ProveedorNotificaciones } from '../ui-proto/notificaciones';
import CopilotoPanel from './copiloto-panel';
import { menuAdminProto } from './marco/menu-admin';
import { menuDashboardProto } from '../dashboard/marco/menu-dashboard';
import { agentesProximamenteDeTenant, perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { leerONull } from '@/lib/observability/leer_o_null';

export const dynamic = 'force-dynamic';

// Plantilla del título de pestaña de /admin (cada page.tsx aporta su nombre).
export const metadata: Metadata = { title: { default: 'Admin · Likida', template: '%s · Admin · Likida' } };

/**
 * La puerta de /admin — el `requireSuperadmin()` vive AQUÍ y gatea el layout
 * entero: ninguna página nueva bajo /admin puede olvidarlo. El marco visual
 * vive en `chrome.tsx` (mismo reparto que /dashboard: layout = puerta,
 * chrome = dibujo verificable sin sesión).
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { nombre, userId } = await requireSuperadmin();
  // UNA lectura (caché de 45 s; nunca lanza, lectura caída = «sin dato») alimenta la campana de la cabecera (cuántas cosas esperan a un
  // humano) y los números de las pestañas (hoy Escalaciones): así campana y pestaña no pueden discrepar ni leer la base dos veces.
  const panorama = obtenerPanoramaAccion();
  // El número de «Avisos» del pie: la MISMA bandeja que pinta /admin/notificaciones (`resolverBandeja`): no leídos de ESTA persona, sin
  // dato (`null`) si no se pudo leer qué ya leyó. Nunca la suma de conteos de antes (19 en el pie y una lista que no los mostraba).
  const leerAvisos = () => leerONull('admin.layout.sin_avisos', async () => {
    await panorama; // los avisos salen de esa misma lectura: esperan a que quede en caché en vez de repetirla
    return resolverBandeja(clienteAvisos(), { tipo: 'admin' }, userId, await leerAvisosAdmin());
  });

  // Flotas para el selector del pie. Fallar cerrado y decirlo: si la lectura cae, el pie dice «Sin dato» (no una lista vacía).
  const leerFlotas = async (): Promise<Array<{ id: string; nombre: string }> | null> => {
    try {
      const { data, error } = await supabaseAdmin().from('tenant').select('id, nombre').order('nombre');
      return !error && data ? data.map((t) => ({ id: t.id as string, nombre: (t.nombre as string) ?? (t.id as string) })) : null;
    } catch { return null; }
  };
  // Lo que no depende entre sí va a la vez, DESPUÉS de la puerta de arriba: el marco se pinta en todas las páginas de la consola.
  const [{ bandeja, cola }, avisos, flotas, flotaActual] = await Promise.all([
    panorama, leerAvisos(), leerFlotas(), leerONull('admin.layout.sin_seleccion_flota', () => leerSeleccionFlota()),
  ]);
  const conteosPestanas = conteosDePestanas(bandeja, cola);

  async function cerrarSesion() {
    'use server';
    const sb = await supabaseServer();
    await sb.auth.signOut();
    redirect('/login');
  }

  // Idioma de la interfaz (i18n P0): cookie > preferencia del usuario > es. Solo viajan al navegador los namespaces de /admin que usan
  // componentes de cliente (`useT`); los de servidor leen el suyo con `getT` y no mandan nada.
  const idiomaDatos = await datosParaProveedor(['shell', 'avisos', 'errores', 'graficas', 'admin_inicio', 'admin_agentes', 'admin_sistema', 'admin_dinero', 'admin_flotas', 'admin_backoffice', 'admin_resto', 'onboarding', 'ui_comun', 'vis_admin', 'resto', 'proto', 'admin_bo']);

  // El marco del prototipo: menú armado desde `rutas.ts`, con el conteo vivo de la Bandeja; las flotas entran al buscador (Ctrl K).
  const contadores: Record<string, number | null> = Object.fromEntries(
    Object.entries(conteosPestanas).map(([href, c]) => [href, c.conteo]),
  );
  // Con una flota elegida, sus grupos (Inicio, Operación, Cuenta) van antes que los del back-office, con el perfil y el «Próximamente» de ESA flota.
  const [perfil, proximos] = flotaActual ? await Promise.all([perfilDeTenant(flotaActual), agentesProximamenteDeTenant(flotaActual)]) : [null, []];
  // Se abren como los ve el cliente (`rol=flota_admin`), igual que con «Entrar».
  const menu = menuAdminProto(contadores, flotaActual ? menuDashboardProto({ rol: 'flota_admin', perfil, proximos, sufijo: `?tenant=${flotaActual}&rol=flota_admin` }) : null);
  const buscables: Buscable[] = [
    ...menu.buscables,
    ...(flotas ?? []).map((f) => ({ href: `/admin/flotas/${f.id}`, nombre: f.nombre, tipo: 'Flota' as const, icono: 'truck' as const, busca: normalizar(f.nombre) })),
  ];
  const items: AvisoMarco[] = avisos
    ? avisos.avisos.filter((a) => !avisos.leidas.has(a.clave)).slice(0, 5).map((a) => ({
      href: a.href ?? '/admin/notificaciones', titulo: a.titulo, ...(a.detalle ? { sub: a.detalle } : {}), icono: a.severidad === 'critica' ? 'alert' : 'bell',
    }))
    : [];
  const campana: CampanaMarco = { n: avisos ? avisos.noLeidos : null, href: '/admin/notificaciones', items };
  const flotaVista = flotaActual && flotas ? flotas.find((f) => f.id === flotaActual)?.nombre ?? null : null;
  // «Cerrar sesión»: la server action se arma aquí (servidor) y baja dentro del formulario del marco.
  const salir = <SalirMarco accion={cerrarSesion} key="salir" />;

  return (
    <IdiomaProvider idioma={idiomaDatos.idioma} diccionarios={idiomaDatos.diccionarios}>
      <ProveedorNotificaciones>
        <MarcoProto
          inicio={menu.inicio} grupos={menu.grupos} rail={menu.rail} dock={menu.dock} preguntale={menu.preguntale} buscables={buscables}
          usuario={{ nombre: nombre?.trim() || 'Tu cuenta', iniciales: inicialesDe(nombre), rolEtiqueta: 'Superadmin', flota: flotaVista }}
          ctag={flotaVista ?? 'Back-office'} campana={campana} menuCuenta={menu.menuCuenta} salir={salir}
          despues={<CopilotoPanel key="copiloto" />}
        >
          {children}
        </MarcoProto>
      </ProveedorNotificaciones>
    </IdiomaProvider>
  );
}
