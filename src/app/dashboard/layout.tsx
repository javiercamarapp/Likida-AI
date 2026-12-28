import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { supabaseServer } from '@/lib/supabase/server';
import { getSessionTenant } from '@/lib/auth/session';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { perfilDeTenant, agentesProximamenteDeTenant } from '@/lib/auth/perfil_tenant';
import { ProveedorProximos } from './shell/proximos-contexto';
import { leerSeleccionFlota } from '@/lib/auth/admin-context';
import { veredictoStepUp } from '@/lib/auth/stepup';
import { veredictoMfaDeSesion } from '@/lib/auth/superadmin-mfa';
// El sistema visual del panel es el del prototipo (`ui-proto/proto.css`). Antes van solo las hojas del motor de overlays, del recorrido
// guiado y del chat; proto.css va al final y gana donde coinciden. CSS por ruta: no llega al login ni a las páginas públicas.
import '../ui-v2/overlay.css';
import '../ui-v2/onboarding.css';
import '../ui-proto/chat.css';
import '../ui-proto/proto.css';
import MarcoDashboard from './marco/marco-dashboard';
import { buscablesBackOffice, gruposBackOffice } from '../admin/marco/menu-admin';
import { ProveedorNotificaciones } from '../admin/ui/notificaciones';
import { ROL_BADGE, type RolAppUser } from '@/lib/auth/provisionar';
import AvisoRol from './aviso-rol';
import { SalirMarco } from '@/app/ui-proto/marco/salir';
import type { AvisoMarco, CampanaMarco } from '@/app/ui-proto/marco/tipos';
import { PulsoProducto } from './pulso-producto';
import { AvisoLegalPendiente } from './aviso-legal';
import { AvisoPlanEnPausa } from './aviso-plan-en-pausa';
import { TourProvider } from '../ui-v2/movimiento/tour';
import { onboardingDeLaSesion } from './recorridos';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { guardarEstadoGuia, leerSenalesDeLaGuia, registrarEventosGuia } from '@/lib/likida/guia/acciones';
import { invitacionEncendida, leerEstado } from '@/lib/likida/guia/repo';
import type { EstadoGuia } from '@/lib/likida/guia/tipos';
import { insigniaDeCookie, nombreCookieAvance } from './puesta-en-marcha/progreso';
import { IdiomaProvider } from '@/lib/i18n/proveedor';
import { datosParaProveedor, getT, idiomaActual } from '@/lib/i18n/servidor';
import { resolverBandeja } from '@/lib/avisos/bandeja';
import { clienteAvisos } from '@/lib/avisos/cliente';
import { leerAvisosFlota } from '@/app/ui-v2/avisos/fuente-flota';

// Título de la pestaña: cada pantalla exporta su nombre (el del menú) y la plantilla le pone «· Likida».
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('dashboard_a');
  return { title: { default: t('lay.titulo'), template: '%s · Likida' } };
}

export const dynamic = 'force-dynamic';

const HREF_AVISOS = '/dashboard/notificaciones';

/**
 * La puerta de /dashboard — el panel del CLIENTE (flota_admin). El marco
 * visual vive en `chrome.tsx`; aquí solo la autorización.
 *
 * El gate es DELIBERADAMENTE ligero (solo "hay sesión"): la resolución real
 * de tenant/rol/superadmin-viendo-flota vive en `resolverTenantEfectivo` y
 * la corre CADA página, porque necesita sus propios `searchParams`
 * (`?tenant=`/`?vista=demo`) — algo que un layout de Next.js no recibe. Sin
 * sesión del todo, no hace falta esperar a la página para rebotar a /login.
 */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const sesion = await getSessionTenant();
  if (!sesion) redirect('/login?next=%2Fdashboard');

  // F16 (escaneo de seguridad, 2-dic-2026). La puerta del segundo factor del SUPERADMIN (`exigirMfaSuperadmin`) corre en cada página, nunca
  // aquí, y Mi perfil queda exenta a propósito (ahí se inscribe o se teclea el código): una sesión de superadmin en AAL1 (un enlace mágico
  // phisheado) o con el AAL2 vencido recibía este layout con la lista COMPLETA de flotas (nombre y uuid, hasta 1,000) dentro del payload.
  // El mismo veredicto, ANTES de cualquier lectura con el service-role: si no es `ok`, no se lee ni se manda ninguna flota. F127: lo mismo
  // para dueño y contador —Mi perfil también está exenta para ellos y este layout le mandaba los avisos de la flota a una sesión sin el
  // código—. Un rol o una cuenta sin factor que la política no alcanza sale `ok` sin tocar Supabase y todo queda idéntico.
  // Si el veredicto ni siquiera se puede calcular (Auth caído, una env var ausente), se falla CERRADO —sin flotas— y la pantalla sigue
  // pintando: Mi perfil es justo donde se arregla el segundo factor, y un layout que lanza la tumbaría.
  let sinPuertaMfa = false;
  try {
    sinPuertaMfa = (sesion.rol === 'superadmin'
      ? await veredictoMfaDeSesion(sesion)
      : await veredictoStepUp(sesion.rol, { factorInscrito: sesion.factorInscrito })) !== 'ok';
  } catch { sinPuertaMfa = true; }
  // El nombre y el menú de SU PROPIA flota no son datos que proteger de esta sesión: para dueño y contador se recortan los avisos, el
  // estado de la guía y el plan, y el marco sigue pintándose completo para que llegue a teclear su código.
  const sinFlotaDeMenu = sinPuertaMfa && sesion.rol === 'superadmin';

  // El widget de uso del sidebar (16-ago-2026): cuánto del presupuesto
  // diario de análisis con IA lleva usado HOY el tenant — el MISMO número
  // que frena al endpoint del chat (./api/dashboard/chat/tope.ts). Solo
  // para roles reales con acceso al análisis: en el preview del superadmin
  // el tenant de la sesión no es el que se está viendo, y un widget con el
  // tenant equivocado mentiría. `null` = no se pudo leer, y se dice.
  // El perfil de la flota (0770) recorta el menú. Para un superadmin es la flota
  // que eligió en el selector; con `?tenant=` el layout no ve el parámetro (limitación
  // de Next), pero las PÁGINAS sí aplican el perfil de la flota que miran.
  // Un superadmin que no pasó la puerta (F16) no tiene flota de menú: ni la elegida por cookie, ni su nombre, ni su perfil.
  const tenantDelMenu = sinFlotaDeMenu ? null : (sesion.tenantId ?? (sesion.rol === 'superadmin' ? await leerSeleccionFlota() : null));
  const jarra = await cookies();
  // «Próximamente» por flota (1038): qué agentes se ven en el menú con la etiqueta y sin enlace. Misma flota de menú que el perfil.
  // Ya no hay dos marcos: `tenant_ui` (v1/v2) dejó de decidir el dibujo; todas las flotas ven el marco del prototipo.
  // Las cuatro lecturas de este bloque no dependen entre sí y van a la vez: el marco se pinta en TODAS las páginas y en fila sumaban su espera.
  // Cada una conserva su propia respuesta cuando falla; ninguna empieza antes del veredicto del segundo factor de arriba.

  // Nombre de la flota para la etiqueta de la barra. `null` = no se pudo leer: no se nombra ninguna flota.
  const leerOrganizacion = async (): Promise<{ id: string; nombre: string } | null | undefined> => {
    if (sinFlotaDeMenu) return null; // F16: sin lectura; el pie dice «Sin dato» (nunca el nombre de una flota a una sesión sin segundo factor)
    if (!tenantDelMenu) return undefined;
    try {
      const { data, error } = await supabaseAdmin().from('tenant').select('nombre').eq('id', tenantDelMenu).maybeSingle();
      return !error && data?.nombre ? { id: tenantDelMenu, nombre: String(data.nombre) } : null;
    } catch { return null; }
  };

  // Solo el SUPERADMIN: la lista de flotas para la etiqueta de la barra. El layout no ve `?tenant=`; el pie (cliente) elige el nombre con esta lista y la URL.
  // Lectura acotada, con orden y desempate; caída = `null` y el pie dice «Sin dato» (nunca el nombre de otra flota). Quien es de flota no la recibe.
  const leerFlotas = async (): Promise<Array<{ id: string; nombre: string }> | null | undefined> => {
    if (sinFlotaDeMenu) return null; // F16: ni la lista ni un solo nombre ni uuid de flota viajan a una sesión que no pasó la puerta del segundo factor
    if (sesion.rol !== 'superadmin') return undefined;
    try {
      const { data, error } = await supabaseAdmin().from('tenant').select('id, nombre').order('nombre').order('id').limit(1000);
      return !error && data ? data.map((t) => ({ id: String(t.id), nombre: String(t.nombre ?? t.id) })) : null;
    } catch { return null; }
  };
  const [perfil, proximos, organizacion, flotas] = await Promise.all([
    perfilDeTenant(tenantDelMenu), agentesProximamenteDeTenant(tenantDelMenu), leerOrganizacion(), leerFlotas(),
  ]);

  async function cerrarSesion() {
    'use server';
    const sb = await supabaseServer();
    await sb.auth.signOut();
    redirect('/login');
  }

  // El avance de «Puesta en marcha» como insignia del menú (la pantalla del asistente deja en una cookie solo
  // «listos/total»; `insigniaDeCookie` descarta cualquier otro valor) y el motor del recorrido guiado, que nunca se abre
  // solo. Los pasos del recorrido se limitan a las rutas que ESTE rol ve en ESTE perfil.
  const avance = perfil && tenantDelMenu ? insigniaDeCookie(jarra.get(nombreCookieAvance(tenantDelMenu))?.value) : null;
  const onb = onboardingDeLaSesion(sesion.rol, perfil, await idiomaActual());
  const rutasDelRecorrido = (onb?.rutas ?? []).filter((r) => puedeVerRuta(sesion.rol, r, perfil));
  // Estado de la guía por persona y flota (0983) e interruptor de la invitación por flota: una lectura por carga del panel. Si la tabla
  // no existe todavía o la base falla, la guía sigue con su respaldo local y la invitación sigue el interruptor global. «Ver como» no lee ni escribe.
  const leerGuia = async (): Promise<{ guia: { estado: EstadoGuia; version: number } | null; invitacion: boolean }> => {
    if (!(onb?.principal && tenantDelMenu && !sinPuertaMfa && sesion.rol !== 'superadmin')) return { guia: null, invitacion: false };
    try {
      const db = supabaseAdmin();
      const [leido, encendida] = await Promise.all([leerEstado(db, sesion.userId, tenantDelMenu), invitacionEncendida(db, tenantDelMenu)]);
      return { guia: leido.ok ? { estado: leido.estado, version: leido.version } : null, invitacion: encendida };
    } catch { return { guia: null, invitacion: false }; /* respaldo local */ }
  };
  // El número de «Avisos» del pie: los no leídos de ESTA persona, de la MISMA bandeja que pinta /dashboard/notificaciones. Solo para roles
  // reales de una flota: un superadmin «viendo como» puede estar mirando otra flota que la del layout (que no ve `?tenant=`), y un número
  // de otra flota bajo este encabezado mentiría; ahí el pie no lleva cifra. Lectura caída = sin cifra, nunca 0.
  const leerCampana = async (): Promise<CampanaMarco> => {
    const sinCifra: CampanaMarco = { n: null, href: null, items: [] };
    if (sesion.rol === 'superadmin' || sinPuertaMfa || !sesion.tenantId || !puedeVerRuta(sesion.rol, HREF_AVISOS, perfil)) return sinCifra;
    try {
      const b = await resolverBandeja(clienteAvisos(), { tipo: 'flota', tenantId: sesion.tenantId }, sesion.userId, await leerAvisosFlota(sesion.tenantId, sesion.rol));
      // La campana: los no leídos más recientes de la MISMA bandeja (máx. 5), con su pantalla donde se resuelven.
      const items: AvisoMarco[] = b.avisos.filter((a) => !b.leidas.has(a.clave)).slice(0, 5).map((a) => ({
        href: a.href ?? HREF_AVISOS, titulo: a.titulo, ...(a.detalle ? { sub: a.detalle } : {}),
        icono: a.severidad === 'critica' ? 'alert' : 'bell',
      }));
      return { n: b.noLeidos, href: HREF_AVISOS, items };
    } catch { return sinCifra; }
  };
  const [{ guia: estadoGuia, invitacion: invitacionDeLaFlota }, campana] = await Promise.all([leerGuia(), leerCampana()]);
  const avisosPendientes = campana.n !== null ? String(campana.n) : undefined;
  const insignias: Record<string, string> = {
    ...(avance ? { '/dashboard/puesta-en-marcha': avance } : {}),
    ...(avisosPendientes !== undefined ? { [HREF_AVISOS]: avisosPendientes } : {}),
  };
  const contenido = (
    <>
      {/* El pulso de producto (0251): un POST de fuego-y-olvido por cambio de
          ruta. El servidor decide tenant (sesión) y pantalla (catálogo
          cerrado); el superadmin en preview se descarta allá. */}
      <PulsoProducto />
      {/* La excepción: con el plan en pausa nada sale, y eso no puede quedar al final de la página. */}
      {sinPuertaMfa ? null : <div className="sk-avisos sk-avisos-alto"><AvisoPlanEnPausa tenantId={tenantDelMenu} /></div>}
      {children}
      {/* Después de la pantalla, no antes: el aviso no bloquea y no debe quedar por encima del título de cada página. */}
      <div className="sk-avisos">
        <AvisoLegalPendiente sesion={sesion} />
      </div>
    </>
  );

  // «Cerrar sesión»: la server action se arma aquí (servidor) y baja dentro del formulario del marco.
  const salir = <SalirMarco key="salir" accion={cerrarSesion} />;
  // Un superadmin sin flota de menú no tiene campana de flota: no se pinta un número que no es de nadie.
  const campanaFinal: CampanaMarco = sesion.rol === 'superadmin' ? { n: 0, href: null, items: [] } : campana;

  const marco = (
    <ProveedorProximos agentes={proximos}>
      <ProveedorNotificaciones>
        <MarcoDashboard
          nombre={sesion.nombre} rol={sesion.rol} rolEtiqueta={ROL_BADGE[sesion.rol as RolAppUser] ?? sesion.rol} perfil={perfil}
          {...(Object.keys(insignias).length > 0 ? { insignias } : {})}
          {...(organizacion !== undefined ? { organizacion } : {})}
          {...(flotas !== undefined ? { flotas } : {})}
          {...(sesion.rol === 'superadmin' ? { backOffice: { grupos: gruposBackOffice(), buscables: buscablesBackOffice() } } : {})}
          campana={campanaFinal} salir={salir} antes={<AvisoRol key="rol" rolReal={sesion.rol} />}
        >
          {/* El área del menú (la etiqueta y las pestañas sobre cada título de las páginas que aún no se rediseñan). */}
          {contenido}
        </MarcoDashboard>
      </ProveedorNotificaciones>
    </ProveedorProximos>
  );

  // El motor del recorrido envuelve TODO el chrome (no solo la página): el menú Guía vive en la barra superior y necesita su contexto.
  // Idioma de la interfaz (i18n P0): cookie > preferencia del usuario > es. El layout RAÍZ no lo lee (públicas estáticas).
  const idiomaDatos = await datosParaProveedor(['shell', 'operacion', 'avisos', 'resto', 'errores', 'graficas', 'dinero', 'agentes', 'mensajes', 'dashboard_a', 'dashboard_b', 'onboarding', 'ui_comun', 'proto', 'vis_operacion', 'vis_dinero', 'vis_cuenta']);
  const arbol = onb && onb.principal ? (
    <TourProvider
      recorridos={onb.recorridos} ambito={`${tenantDelMenu ?? 'sin'}:${sesion.userId}`}
      soloLectura={sesion.rol === 'superadmin'} rutasPermitidas={rutasDelRecorrido}
      principal={onb.principal} asistente={onb.asistente} pistas={onb.pistas} invitacion={(process.env.ONBOARDING_INVITACION === '1' || invitacionDeLaFlota) && jarra.get('likida_onb_visto')?.value !== '1'}
      estadoServidor={estadoGuia} guardarRemoto={guardarEstadoGuia} leerSenales={leerSenalesDeLaGuia} registrarEventos={registrarEventosGuia}
    >
      {marco}
    </TourProvider>
  ) : marco;
  return <IdiomaProvider idioma={idiomaDatos.idioma} diccionarios={idiomaDatos.diccionarios}>{arbol}</IdiomaProvider>;
}
