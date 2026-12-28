import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { sufijoTenant } from './sufijo';
import { leerInsightsResumen } from './inicio-insights';
import { InicioProto } from './inicio-proto';
import { agentesProximamenteDeTenant, perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { getPerfilCrudo } from '@/lib/likida/repo';
import { onboardingFiscalListo, onboardingPospuesto } from '@/lib/likida/perfil/preguntas';
import { puedeVerArea, puedeVerRuta } from '@/lib/auth/visibilidad';
import { fechaHoraMx } from '@/lib/formato';
import '@/lib/likida/orquestador/fuentes_reales';
import { leerTareasDeDinero } from '@/lib/likida/orquestador/tareas_de_dinero';
import { getT } from '@/lib/i18n/servidor';
import { TarjetaConfigFiscal } from './contador/config-fiscal';
import { EstimuloPeaje } from './contador/estimulo-peaje';
import { PerfilErp } from './contador/perfil-erp';
import { Timbrado } from './contador/timbrado';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Resumen' };

export const dynamic = 'force-dynamic';

/** La página real: resuelve quién eres y a qué flota apuntas, y pinta el
 *  Inicio del prototipo (`inicio-proto.tsx`, el mismo para toda flota: con perfil, los agentes y enlaces se
 *  limitan a ese perfil). El respaldo v1 (`InicioContenido`/`InicioOperacion`) se retiró el
 *  11-nov-2026: ninguna flota lo usaba en producción. Un superadmin sin `?tenant=`/`?vista=demo` NI flota elegida
 *  ya no llega aquí: `requireSessionTenant` lo manda
 *  al selector — el tenant implícito murió el 16-ago-2026 (ver guard.ts). */
export default async function DashboardInicio({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rango?: string; rol?: string }>;
}) {
  const sp = await searchParams;
  const { tenantId, tenantNombre, nombre, rol, rolReal, tenantExiste } = await resolverTenantEfectivo('/dashboard', sp);

  // EL PERFIL DE LA FLOTA (0770): una flota con perfil `cinco_agentes` tiene su
  // propio Resumen reducido a los cinco agentes y NO pasa por el onboarding
  // fiscal (su pantalla está en stand-by: redirigir allá sería un bucle contra
  // el propio perfil). Sin perfil, todo sigue como antes.
  // Con el perfil se leen los agentes «Próximamente» de ESTA flota (1038): la ficha de cada uno lo dice en «Tus agentes». La lectura
  // está en caché (el layout ya la hizo) y falla cerrado (todos «Próximamente») en su propio módulo.
  const [perfilFlota, proximos] = await Promise.all([perfilDeTenant(tenantId), agentesProximamenteDeTenant(tenantId)]);
  // El criterio de las dos casas es «¿ve dinero?» y no «¿es encargado?»: el Resumen v2 recibe `veDinero` y pinta los mismos
  // recuadros con conteos (sin ningún peso) para un rol sin dinero; un rol nuevo que tampoco vea finanzas cae ahí solo.
  // El MISMO contrato de sufijo que el menú (shell/use-menu.ts): los links
  // que esta página emite (tabla de viajes → detalle de liquidación) cargan
  // el ?tenant=/?vista= del superadmin; para roles reales queda vacío.
  const sufijo = sufijoTenant(sp);

  // El dueño declara el perfil ANTES de ver cifras. Sin el umbral de peaje el
  // motor es fail-closed: el estímulo queda en $0 hasta declarar (FISCAL
  // 19C2, forma.tsx), así que sin este paso el Resumen abriría mostrando un
  // $0 que probablemente no es el número real de la flota.
  // Un bache leyendo el perfil NO atrapa: mejor el panel a medias que la
  // puerta cerrada. El superadmin no se redirige — está viendo, no onboarding.
  //
  // AUDITORÍA 19, FE-19-1 (CRÍTICO): el `redirect()` NO puede vivir dentro
  // del `try`. Next lo implementa LANZANDO un `NEXT_REDIRECT` que el
  // framework atrapa arriba (docs empaquetados, `redirect.md:53`: «redirect
  // throws an error so it should be called **outside** the try block»), y el
  // `catch` desnudo que protege el bache de lectura se lo tragaba igual: la
  // compuerta no disparó nunca y el dueño aterrizaba SIEMPRE en el Resumen.
  // Por eso el `try` ahora envuelve SOLO la lectura, y la decisión sale
  // fuera: el bache sigue sin cerrar la puerta (`faltaOnboarding` se queda
  // en `false`), pero el redirect ya no tiene quién se lo coma.
  let faltaOnboarding = false;
  // W2: quien eligió «lo confirmo con mi contador» NO queda sin Resumen (el candado
  // dejaba inalcanzable el Resumen a un director que no conoce sus ingresos anuales
  // de memoria). El Resumen se abre con un aviso permanente de que el estímulo de
  // peaje sigue en $0 hasta declarar — ver `avisoFiscalPospuesto` abajo.
  let avisoFiscalPospuesto = false;
  if (rol === 'flota_admin' && tenantExiste && !perfilFlota) {
    try {
      const perfil = await getPerfilCrudo(tenantId);
      const listo = onboardingFiscalListo(perfil);
      const pospuesto = onboardingPospuesto(perfil);
      faltaOnboarding = !listo && !pospuesto;
      avisoFiscalPospuesto = !listo && pospuesto;
    } catch { /* sigue al resumen */ }
  }
  // Por el rol REAL: un superadmin que mira la cuenta como el dueño no contesta su alta.
  if (faltaOnboarding && rolReal !== 'superadmin') redirect(`/dashboard/onboarding${sufijo}`);

  // Los enlaces y los insights del Resumen se limitan a lo que ESE rol abre (y, con perfil, a lo que el perfil deja operar).
  const { principales, fallidos } = await leerInsightsResumen(tenantId, rol, perfilFlota);
  // EL CONTADOR (sin operación) tuvo panel propio hasta el 21-dic-2026: su Inicio trae ahora las tareas de dinero que el asistente le dejó y
  // su configuración fiscal. La puerta de esos tres formularios sigue siendo la de `/dashboard/contador` (rol y perfil).
  const esContador = tenantExiste && !puedeVerArea(rol, 'operacion') && puedeVerRuta(rol, '/dashboard/contador', perfilFlota);
  const [{ t }, lectura] = await Promise.all([getT('dinero'), esContador ? leerTareasDeDinero(tenantId, rol) : null]);
  const tareas = lectura?.estado === 'ok' ? lectura.tareas.map((x) => ({ id: x.id, titulo: x.resumen, sub: [fechaHoraMx(x.creadaEn), x.viajeFolio].filter(Boolean).join(' · ') }))
    : lectura?.estado === 'error' ? [{ id: 'tareas-error', titulo: t('contador.tareas_error'), sub: t('contador.tareas_error_sub') }] : [];
  const extra = esContador ? (
    <TarjetaConfigFiscal titulo={t('contador.panel.configTitulo')} descripcion={t('contador.panel.configNota')} boton={t('contador.panel.config')}>
      <EstimuloPeaje searchParams={sp} tenantExiste={tenantExiste} />
      <PerfilErp searchParams={sp} tenantExiste={tenantExiste} />
      <Timbrado searchParams={sp} tenantExiste={tenantExiste} sufijo={sufijo} />
    </TarjetaConfigFiscal>
  ) : null;
  return (
    <InicioProto
      tenantId={tenantId} tenantNombre={tenantNombre} nombre={nombre} tenantExiste={tenantExiste} sufijo={sufijo} rol={rol}
      perfil={perfilFlota} principales={principales} fallidos={fallidos} proximos={proximos} avisoFiscalPospuesto={avisoFiscalPospuesto} tareas={tareas} extra={extra}
    />
  );
}
