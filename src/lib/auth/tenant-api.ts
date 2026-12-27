import { logger } from '@/lib/logger';
import { getSessionTenant } from './session';
import { tenantDemo } from './tenant-demo';
import { leerSeleccionFlota } from './admin-context';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { mfaSuperadminObligatorio, veredictoMfaSuperadmin } from './mfa';
import { apiDenegadaPorPerfil, MOTIVO_PERFIL_API } from './perfil_tenant';
import { descargaDeSuAgente, esRolDeAgente } from './roles';
import { evaluarStepUpAccion, rutaVerificacion, CODIGO_SEGUNDO_FACTOR, type AccionRiesgo } from './stepup';
import { registrarAccesoSuperadmin } from '@/lib/seguridad/acceso_superadmin';
import { exporteExigeStepUp, registrarExporteDinero, registrarMfaFallido } from '@/lib/seguridad/registro_acceso';

// ═══════════════════════════════════════════════════════════════════════════
// DE QUÉ FLOTA HABLA UNA RUTA DE API.
//
// Existe porque el mismo criterio estaba escrito en `/api/dashboard/asistente`
// y FALTABA en los dos endpoints de export, que hacían:
//
//     if (!s || !s.tenantId) return 401
//
// `app_user.tenant_id` de un superadmin es `null` POR DISEÑO (0001: "null =
// superadmin"), así que esa línea le devolvía 401 a Javier. En pantalla: se
// aprieta "Descargar PDF", se abre una pestaña en blanco que dice
// "No autorizado". Es el minuto 4 del guion del demo.
//
// El fallback a la flota demo vivía solo en `guard.ts`, que las rutas de API no
// llaman porque `guard.ts` redirige (y una API no puede redirigir a /login).
//
// ── EL `?tenant=` SE VALIDA, NO SE CREE ──────────────────────────────────
//
// Solo un superadmin puede apuntar a otra flota, y el uuid se comprueba contra
// la tabla antes de usarse. Sin eso, cualquiera con sesión podría exportar las
// liquidaciones de otra empresa cambiando un parámetro de la URL — y un archivo
// con datos de otra flota es peor que un botón muerto.
// ═══════════════════════════════════════════════════════════════════════════


export type ResultadoTenantApi =
  | { ok: true; tenantId: string; rol: string }
  | {
    ok: false; status: 401 | 403 | 503; motivo: string;
    /** Presentes solo cuando lo que falta es el segundo factor: código estable y pantalla donde se teclea. */
    codigo?: typeof CODIGO_SEGUNDO_FACTOR; verificar?: string;
  };

/**
 * Resuelve la flota de una petición de API.
 *
 * Devuelve el motivo en vez de lanzar: quien llama decide el formato de la
 * respuesta (texto plano para una descarga, JSON para el rail), y así los dos
 * comparten el criterio de autorización sin compartir el de presentación.
 *
 * `metodo` (opcional, F47): el verbo de la petición, solo para que la huella «exporte de dinero» no anote como exporte una ESCRITURA a una
 * ruta que comparte camino con una lectura de dinero. No decide ninguna autorización; los exportes de /api/export (todos GET) no lo pasan.
 */
export async function resolverTenantApi(url: string, metodo?: string): Promise<ResultadoTenantApi> {
  const s = await getSessionTenant();
  if (!s) return { ok: false, status: 401, motivo: 'Necesitas iniciar sesión.' };

  // Los roles de agente (`nomina` 0949 y los de la 1037) NO tienen API de sesión, salvo la lista cerrada de descargas de SU agente
  // (`descargaDeSuAgente`): sus vistas se arman en el servidor, sin pasar por /api. Lo demás se niega aquí,
  // en la puerta común de /api/export/*, /api/v1 por cookie y /api/dashboard/*, antes de resolver siquiera la flota: deny-by-default,
  // sin depender de que cada ruta se acuerde de revisar el área.
  if (esRolDeAgente(s.rol) && !descargaDeSuAgente(s.rol, new URL(url).pathname)) return { ok: false, status: 403, motivo: 'Tu rol no tiene acceso a esta parte del producto.' };

  // AUDITORÍA 25, SEGURIDAD (ALTO, línea 166, REINCIDENTE). `guard.ts` cierra
  // /admin con el segundo factor (SEG-3, auditoría 24) cuando
  // `LIKIDA_SUPERADMIN_MFA=obligatorio`, pero esta puerta —la que de verdad
  // decide de qué flota habla cada ruta de `/api/export/*` y `/api/v1`— no lo
  // preguntaba: una cookie de superadmin phishada (sin el factor) seguía
  // entregando la exportación de CUALQUIER flota con solo cambiar `?tenant=`.
  // Mismo veredicto que `guard.ts`, sin duplicar su lógica: fail cerrado ante
  // `no_verificable`, igual que allá.
  if (s.rol === 'superadmin' && mfaSuperadminObligatorio()) {
    const { supabaseServer } = await import('@/lib/supabase/server');
    const veredicto = await veredictoMfaSuperadmin(await supabaseServer());
    if (veredicto !== 'ok') {
      logger.warn('mfa.superadmin_exigido_api', { veredicto });
      // CT-SEG-11: el segundo factor que no está al día deja evento (best-effort, no espera).
      void registrarMfaFallido({ veredicto, destino: new URL(url).pathname, via: 'api', userId: s.userId });
      return { ok: false, status: 403, motivo: 'Verifica tu segundo factor para continuar.', codigo: CODIGO_SEGUNDO_FACTOR, verificar: rutaVerificacion(veredicto) };
    }
  }

  let tenantId = s.tenantId;
  if (!tenantId) {
    // Sin tenant propio, solo el superadmin sigue: cae a la flota demo, que es
    // lo mismo que hace `requireSessionTenant` para las páginas.
    if (s.rol !== 'superadmin') {
      return { ok: false, status: 403, motivo: 'Tu cuenta no está asignada a una flota.' };
    }
    // A37-S24-03: la flota ELEGIDA en /admin/elegir-flota (cookie firmada) manda
    // sobre la demo — igual que `requireSessionTenant` para las páginas. Antes
    // un link sin `?tenant=` (y TODO /v1 por cookie, que lo borra) exportaba
    // y ESCRIBÍA en la demo bajo el rótulo de la flota elegida.
    let seleccion: string | null = null;
    try {
      seleccion = await leerSeleccionFlota();
    } catch (e) {
      // Fuera de una petición `cookies()` lanza: se cae a la demo (lo previo).
      logger.warn('tenant.api_seleccion_ilegible', { err: e instanceof Error ? e.message : String(e) });
    }
    tenantId = seleccion ?? tenantDemo();
  }

  const pedido = new URL(url).searchParams.get('tenant');
  if (pedido && s.rol === 'superadmin') {
    // AUDITORÍA 13, MEDIO (residual del BAJO #8 de la ronda 12): sin revisar
    // `error`, un bache de red se ve idéntico a "ese uuid no existe" — el
    // `data` es null en los dos — y el superadmin escribe en el tenant de su
    // sesión en silencio. Un parpadeo de lectura con escritura posterior
    // exitosa alcanza a escribir en la flota equivocada.
    const { data, error } = await supabaseAdmin().from('tenant').select('id').eq('id', pedido).maybeSingle();
    if (error) {
      logger.error('tenant.api_pedido', { err: error.message });
      return { ok: false, status: 503, motivo: 'No se pudo verificar la flota pedida. Intenta de nuevo.' };
    }
    // Un uuid que no existe se IGNORA en silencio y se sigue con el de la
    // sesión. Fallar aquí convertiría un enlace viejo en un error, y lo que se
    // exporta con el tenant de la sesión es correcto, solo que no era el
    // pedido — el rótulo de la pantalla ya dice de qué flota se trata.
    if (data) tenantId = data.id as string;
  }

  // EL PERFIL DE LA FLOTA (0770), sobre la flota que de verdad se va a leer: las
  // descargas `/api/export/*` y las rutas `/v1` por cookie pasan por aquí. Con
  // perfil, solo vive lo que `API_PERFIL_CINCO_AGENTES` declara por ruta; una
  // ruta nueva que nadie clasifique se niega. Sin perfil no hace nada.
  if (await apiDenegadaPorPerfil(tenantId, new URL(url).pathname)) {
    return { ok: false, status: 403, motivo: MOTIVO_PERFIL_API };
  }

  // F9 (CT-SEG-05) + F5/F43/F47/F48 + F32 + F38: el segundo factor (obligatorio con la bandera D8; sin ella, a quien ya lo inscribió, F40) cubre TODA petición que
  // llega aquí por cookie, no una lista de rutas. Antes solo lo pedía `exporteExigeStepUp(url)` y lo demás —/api/v1 por cookie
  // (dinero y escrituras), el exporte de jornada, el XML timbrado— se quedaba con la cookie sola mientras el panel ya exigía el
  // código: una cookie AAL1 robada leía márgenes y liquidaciones por /api/v1. Lista de permitidos por URL = una ruta nueva se cuela;
  // aquí es lo contrario: el paso se pide siempre y solo cambia el rótulo del rechazo. Alcanza a dueño y contador (`rolConStepUp`);
  // el superadmin tiene su propia puerta arriba, y la LLAVE de API no pasa nunca por esta función (`abrir()` resuelve el Bearer
  // antes), así que el TMS de un cliente no cambia.
  const accion: AccionRiesgo = exporteExigeStepUp(url) ? 'exporte_dinero' : 'acceso_api';
  const pasoMfa = await evaluarStepUpAccion(s.rol, accion, { tenantId, userId: s.userId }, { factorInscrito: s.factorInscrito });
  if (pasoMfa) return { ok: false, status: 403, motivo: pasoMfa.mensaje, codigo: CODIGO_SEGUNDO_FACTOR, verificar: pasoMfa.verificar };

  // F9 (CT-ENT-01): lectura/descarga de un superadmin sobre una flota real, en la bitácora 0997 (apagada por omisión, best-effort).
  if (s.rol === 'superadmin' && tenantId !== tenantDemo()) {
    const ruta = new URL(url).pathname;
    void registrarAccesoSuperadmin({ actor: s.userId, tenantId, tipo: ruta.startsWith('/api/export/') ? 'descarga' : 'lectura', ruta });
  }

  // CT-SEG-11: quién descargó dinero. Solo registra las rutas de exporte de dinero; autorizada la descarga, no terminada.
  void registrarExporteDinero({ url, tenantId, rol: s.rol, userId: s.userId, ...(metodo ? { metodo } : {}) });

  return { ok: true, tenantId, rol: s.rol };
}

/**
 * Resuelve el `?tenant=` de superadmin distinguiendo "ese uuid no existe"
 * (fallback silencioso a la sesión — correcto para un enlace viejo) de "no
 * pude preguntar" (error de red — el `data` es null en los DOS casos, y
 * escribir en silencio en el tenant de la sesión escribía en la flota
 * EQUIVOCADA). Auditoría 12, BAJO backend: los ~14 sitios que resolvían el
 * pedido a mano sin mirar `error` hoy usan esto.
 */
export async function resolverTenantPedido(
  admin: ReturnType<typeof supabaseAdmin>,
  tenantDeSesion: string,
  pedido: string | null | undefined,
): Promise<string> {
  if (!pedido) return tenantDeSesion;
  const { data, error } = await admin.from('tenant').select('id').eq('id', pedido).maybeSingle();
  if (error) {
    // Fail-loud: un parpadeo de red no puede convertirse en escribir en la
    // flota equivocada. El error llega a la UI, no a la base.
    logger.error('tenant.pedido', { err: error.message });
    throw new Error('No se pudo verificar la flota pedida. Intenta de nuevo.');
  }
  return (data?.id as string | undefined) ?? tenantDeSesion;
}
