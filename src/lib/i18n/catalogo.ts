import type { Idioma } from './idioma';
import type { shell as shellEs } from './es/shell';
import type { errores as erroresEs } from './es/errores';
import type { graficas as graficasEs } from './es/graficas';
import type { avisos as avisosEs } from './es/avisos';
import type { monitoreo as monitoreoEs } from './es/monitoreo';
import type { fuentes as fuentesEs } from './es/fuentes';
import type { login as loginEs } from './es/login';
import type { operacion as operacionEs } from './es/operacion';
import type { dinero as dineroEs } from './es/dinero';
import type { agentes as agentesEs } from './es/agentes';
import type { admin_inicio as admin_inicioEs } from './es/admin_inicio';
import type { admin_agentes as admin_agentesEs } from './es/admin_agentes';
import type { admin_flotas as admin_flotasEs } from './es/admin_flotas';
import type { admin_dinero as admin_dineroEs } from './es/admin_dinero';
import type { admin_sistema as admin_sistemaEs } from './es/admin_sistema';
import type { admin_backoffice as admin_backofficeEs } from './es/admin_backoffice';
import type { admin_bo as admin_boEs } from './es/admin_bo';
import type { dashboard_a as dashboard_aEs } from './es/dashboard_a';
import type { dashboard_b as dashboard_bEs } from './es/dashboard_b';
import type { onboarding as onboardingEs } from './es/onboarding';
import type { ui_comun as ui_comunEs } from './es/ui_comun';
import type { admin_resto as admin_restoEs } from './es/admin_resto';
import type { publico as publicoEs } from './es/publico';
import type { correo as correoEs } from './es/correo';
import type { mensajes as mensajesEs } from './es/mensajes';
import type { resto as restoEs } from './es/resto';
import type { proto as protoEs } from './es/proto';
import type { vis_operacion as vis_operacionEs } from './es/vis_operacion';
import type { vis_dinero as vis_dineroEs } from './es/vis_dinero';
import type { vis_cuenta as vis_cuentaEs } from './es/vis_cuenta';
import type { vis_admin as vis_adminEs } from './es/vis_admin';

// ═══════════════════════════════════════════════════════════════════════════
// CATÁLOGO DE NAMESPACES — el único lugar donde se registra un diccionario nuevo.
//
// Un namespace = una pareja de archivos `es/<ns>.ts` + `en/<ns>.ts` (por superficie, p. ej. `shell`, `inicio`, `viajes`) para
// no mandar al navegador más texto del que una pantalla usa. Se carga SOLO el idioma activo (`import()` por idioma), nunca
// los dos. `i18n_paridad.test.ts` recorre este catálogo y además exige que no haya archivos sueltos fuera de él.
//
// Para agregar uno: 1) crear es/<ns>.ts (`as const`) y en/<ns>.ts (`Record<keyof typeof es, string>`); 2) sumarlo en
// `Diccionarios`, en `NAMESPACES` y en los dos cargadores de abajo.
// ═══════════════════════════════════════════════════════════════════════════

/** El tipo de cada namespace, según el diccionario en español (la fuente de verdad). */
export interface Diccionarios {
  shell: typeof shellEs;
  errores: typeof erroresEs;
  graficas: typeof graficasEs;
  avisos: typeof avisosEs;
  monitoreo: typeof monitoreoEs;
  fuentes: typeof fuentesEs;
  login: typeof loginEs;
  operacion: typeof operacionEs;
  dinero: typeof dineroEs;
  agentes: typeof agentesEs;
  admin_inicio: typeof admin_inicioEs;
  admin_agentes: typeof admin_agentesEs;
  admin_flotas: typeof admin_flotasEs;
  admin_dinero: typeof admin_dineroEs;
  admin_sistema: typeof admin_sistemaEs;
  admin_backoffice: typeof admin_backofficeEs;
  admin_bo: typeof admin_boEs;
  dashboard_a: typeof dashboard_aEs;
  dashboard_b: typeof dashboard_bEs;
  onboarding: typeof onboardingEs;
  ui_comun: typeof ui_comunEs;
  admin_resto: typeof admin_restoEs;
  publico: typeof publicoEs;
  correo: typeof correoEs;
  mensajes: typeof mensajesEs;
  resto: typeof restoEs;
  proto: typeof protoEs;
  vis_operacion: typeof vis_operacionEs;
  vis_dinero: typeof vis_dineroEs;
  vis_cuenta: typeof vis_cuentaEs;
  vis_admin: typeof vis_adminEs;
}
export type Namespace = keyof Diccionarios;

/** Forma común a es y en: las MISMAS claves, valores de texto. */
export type DiccionarioDe<N extends Namespace> = { readonly [K in keyof Diccionarios[N]]: string };
export type ClaveDe<N extends Namespace> = keyof Diccionarios[N] & string;

export const NAMESPACES = ['shell', 'errores', 'graficas', 'avisos', 'monitoreo', 'fuentes', 'login', 'operacion', 'dinero', 'agentes', 'admin_inicio', 'admin_agentes', 'admin_flotas', 'admin_dinero', 'admin_sistema', 'admin_backoffice', 'admin_bo', 'dashboard_a', 'dashboard_b', 'onboarding', 'ui_comun', 'admin_resto', 'publico', 'correo', 'mensajes', 'resto', 'proto', 'vis_operacion', 'vis_dinero', 'vis_cuenta', 'vis_admin'] as const satisfies readonly Namespace[];

type Cargadores = { [I in Idioma]: { [N in Namespace]: () => Promise<DiccionarioDe<N>> } };

export const CARGADORES: Cargadores = {
  es: { shell: () => import('./es/shell').then((m) => m.shell), errores: () => import('./es/errores').then((m) => m.errores),
    graficas: () => import('./es/graficas').then((m) => m.graficas), avisos: () => import('./es/avisos').then((m) => m.avisos),
    monitoreo: () => import('./es/monitoreo').then((m) => m.monitoreo),
    fuentes: () => import('./es/fuentes').then((m) => m.fuentes),
    login: () => import('./es/login').then((m) => m.login),
    operacion: () => import('./es/operacion').then((m) => m.operacion),
    dinero: () => import('./es/dinero').then((m) => m.dinero),
    agentes: () => import('./es/agentes').then((m) => m.agentes),
    admin_inicio: () => import('./es/admin_inicio').then((m) => m.admin_inicio),
    admin_agentes: () => import('./es/admin_agentes').then((m) => m.admin_agentes),
    admin_flotas: () => import('./es/admin_flotas').then((m) => m.admin_flotas),
    admin_dinero: () => import('./es/admin_dinero').then((m) => m.admin_dinero),
    admin_sistema: () => import('./es/admin_sistema').then((m) => m.admin_sistema),
    admin_backoffice: () => import('./es/admin_backoffice').then((m) => m.admin_backoffice),
    admin_bo: () => import('./es/admin_bo').then((m) => m.admin_bo),
    dashboard_a: () => import('./es/dashboard_a').then((m) => m.dashboard_a),
    dashboard_b: () => import('./es/dashboard_b').then((m) => m.dashboard_b),
    onboarding: () => import('./es/onboarding').then((m) => m.onboarding),
    ui_comun: () => import('./es/ui_comun').then((m) => m.ui_comun),
    admin_resto: () => import('./es/admin_resto').then((m) => m.admin_resto),
    publico: () => import('./es/publico').then((m) => m.publico),
    correo: () => import('./es/correo').then((m) => m.correo),
    mensajes: () => import('./es/mensajes').then((m) => m.mensajes),
    resto: () => import('./es/resto').then((m) => m.resto),
    proto: () => import('./es/proto').then((m) => m.proto),
    vis_operacion: () => import('./es/vis_operacion').then((m) => m.vis_operacion),
    vis_dinero: () => import('./es/vis_dinero').then((m) => m.vis_dinero),
    vis_cuenta: () => import('./es/vis_cuenta').then((m) => m.vis_cuenta),
    vis_admin: () => import('./es/vis_admin').then((m) => m.vis_admin) },
  en: { shell: () => import('./en/shell').then((m) => m.shell), errores: () => import('./en/errores').then((m) => m.errores),
    graficas: () => import('./en/graficas').then((m) => m.graficas), avisos: () => import('./en/avisos').then((m) => m.avisos),
    monitoreo: () => import('./en/monitoreo').then((m) => m.monitoreo),
    fuentes: () => import('./en/fuentes').then((m) => m.fuentes),
    login: () => import('./en/login').then((m) => m.login),
    operacion: () => import('./en/operacion').then((m) => m.operacion),
    dinero: () => import('./en/dinero').then((m) => m.dinero),
    agentes: () => import('./en/agentes').then((m) => m.agentes),
    admin_inicio: () => import('./en/admin_inicio').then((m) => m.admin_inicio),
    admin_agentes: () => import('./en/admin_agentes').then((m) => m.admin_agentes),
    admin_flotas: () => import('./en/admin_flotas').then((m) => m.admin_flotas),
    admin_dinero: () => import('./en/admin_dinero').then((m) => m.admin_dinero),
    admin_sistema: () => import('./en/admin_sistema').then((m) => m.admin_sistema),
    admin_backoffice: () => import('./en/admin_backoffice').then((m) => m.admin_backoffice),
    admin_bo: () => import('./en/admin_bo').then((m) => m.admin_bo),
    dashboard_a: () => import('./en/dashboard_a').then((m) => m.dashboard_a),
    dashboard_b: () => import('./en/dashboard_b').then((m) => m.dashboard_b),
    onboarding: () => import('./en/onboarding').then((m) => m.onboarding),
    ui_comun: () => import('./en/ui_comun').then((m) => m.ui_comun),
    admin_resto: () => import('./en/admin_resto').then((m) => m.admin_resto),
    publico: () => import('./en/publico').then((m) => m.publico),
    correo: () => import('./en/correo').then((m) => m.correo),
    mensajes: () => import('./en/mensajes').then((m) => m.mensajes),
    resto: () => import('./en/resto').then((m) => m.resto),
    proto: () => import('./en/proto').then((m) => m.proto),
    vis_operacion: () => import('./en/vis_operacion').then((m) => m.vis_operacion),
    vis_dinero: () => import('./en/vis_dinero').then((m) => m.vis_dinero),
    vis_cuenta: () => import('./en/vis_cuenta').then((m) => m.vis_cuenta),
    vis_admin: () => import('./en/vis_admin').then((m) => m.vis_admin) },
};

/** Carga SOLO los namespaces pedidos, y SOLO en el idioma pedido. */
export async function cargarDiccionarios<N extends Namespace>(idioma: Idioma, namespaces: readonly N[]): Promise<Pick<{ [K in Namespace]: DiccionarioDe<K> }, N>> {
  const pares = await Promise.all(namespaces.map(async (ns) => [ns, await CARGADORES[idioma][ns]()] as const));
  return Object.fromEntries(pares) as Pick<{ [K in Namespace]: DiccionarioDe<K> }, N>;
}
