// ═══════════════════════════════════════════════════════════════════════════
// A QUÉ FLOTA APUNTA CADA PÁGINA DE /dashboard/* — un solo lugar, no 20 copias.
//
// `requireSessionTenant` ya resuelve el tenant REAL de un flota_admin/
// operador/contador — para esos roles esta función no hace nada extra, solo
// pasa la sesión tal cual. El caso especial es SUPERADMIN, y desde el
// 16-ago-2026 su flota es SIEMPRE explícita (hallazgo #1 de la auditoría
// externa — murió el fallback silencioso a demo):
//
//  · `?tenant=<id>` (desde "Ver dashboard" en /admin/flotas) o `?vista=demo`
//    (el link del sidebar de /admin) — el "ver como" auditado de siempre,
//    firmado abajo. `?rol=` cuenta como la misma intención.
//  · SIN params: la flota que eligió en /admin/elegir-flota (cookie httpOnly
//    firmada — admin-context.ts), que `requireSessionTenant` ya trae en la
//    sesión. Si es una flota real, aquí se resuelve su nombre (la cinta
//    "viendo como superadmin") y se firma la impersonación igual que con
//    `?tenant=` — el acceso más privilegiado nunca vuelve a ser invisible.
//  · Sin params NI selección, `requireSessionTenant` ya lo mandó al selector:
//    a esta altura ese caso no existe. Por eso el viejo rebote `esRaiz` →
//    /admin se retiró: su única razón era "no quedarse viendo la demo por
//    accidente", y ya no hay accidente posible.
import { redirect, notFound } from 'next/navigation';
import { requireSessionTenant } from './guard';
import { tenantDemo } from './tenant-demo';
import { puedeVerRuta, inicioDe, rolEfectivo } from './visibilidad';
import { exigirRutaDePerfil } from './perfil_tenant';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { logger } from '@/lib/logger';
import { registrarPaginaNegada } from '@/lib/seguridad/registro_acceso';
import { esperarRegistro } from '@/lib/seguridad/esperar_registro';
import { registrarAccesoSuperadmin } from '@/lib/seguridad/acceso_superadmin';
import { hoyMx } from '@/lib/formato';
import type { SessionTenant } from './session';
import { exigirEscrituraPermitida } from './ver_como';

export interface TenantEfectivo extends SessionTenant {
  tenantId: string;
  /** Nombre real de la flota SOLO cuando un superadmin está viendo una
   *  flota real distinta de la demo — null en cualquier otro caso (incluida
   *  la demo, que no necesita el badge "viendo como superadmin"). */
  tenantNombre: string | null;
  /**
   * `false` SOLO cuando se comprobó que el uuid al que apunta esta página no
   * tiene fila en `tenant`. Existe porque `DEMO_TENANT_ID` es una variable de
   * entorno, no una llave foránea: cuando la flota demo se borra —como el
   * 4-ago-2026, que dejó la base en cero tenants— el superadmin sigue
   * entrando, todas las consultas salen vacías, y el panel afirma "aún no hay
   * liquidaciones". Es la misma clase de mentira que `estadoPanel` ya evita
   * para una consulta caída: cero filas de una flota que NO EXISTE no es un
   * dato sobre el negocio del cliente.
   *
   * Un error de la consulta deja esto en `true`: no saber si existe no es
   * evidencia de que no exista, y anunciar "no hay flota" por un bache de red
   * sería exactamente el error que se quiere cerrar, en el otro sentido.
   */
  tenantExiste: boolean;
  /** El rol de la SESIÓN real (`rol` es el efectivo, ya recortado por `?rol=`). Sirve para decidir la versión de interfaz. */
  rolReal?: string;
}

/**
 * El `?vista=`/`?tenant=`/`?rol=` que hay que volver a colgar de un redirect
 * de esta función — el equivalente de `sufijoTenant` para el REBOTE.
 *
 * `redirect(inicioDe(rol))` se llevaba una ruta pelona, así que previsualizar
 * al contador desde `/dashboard` (que no es suyo) aterrizaba en
 * `/dashboard/contador` SIN `?rol=contador`: el superadmin acababa mirando la
 * pantalla con sus propios ojos, sin cinta que lo avisara y con el menú
 * completo, creyendo que eso era lo que ve un contador. El modo se apagaba
 * solo, en silencio, justo en el salto que lo estrenaba.
 *
 * Solo se arma para una sesión REAL de superadmin: para cualquier otro rol
 * `rolEfectivo` ignora `?rol=` de todas formas, y arrastrarlo aquí sería
 * pasear un parámetro que no hace nada.
 */
function sufijoPrevisualizacion(
  esSuperadmin: boolean,
  sp: { vista?: string; tenant?: string; rol?: string } | undefined,
): string {
  if (!esSuperadmin || !sp) return '';
  const qs = new URLSearchParams();
  if (sp.tenant) qs.set('tenant', sp.tenant);
  else if (sp.vista) qs.set('vista', sp.vista);
  if (sp.rol) qs.set('rol', sp.rol);
  const s = qs.toString();
  return s ? `?${s}` : '';
}

/** Hoy en día MX (`AAAA-MM-DD`), que es el "día" del dedup de impersonación:
 *  el reloj de quien opera el sistema, no el de UTC — a las 7pm de CDMX ya es
 *  mañana en UTC y el dedup partiría una sesión de revisión en dos firmas. */
function diaMx(): string {
  // `en-CA` porque su formato de fecha ES `AAAA-MM-DD` — no hay que rearmar.
  return hoyMx();
}

/**
 * LA IMPERSONACIÓN SE FIRMA (0110, pieza 3 del informe): cuando un superadmin
 * abre el panel de una flota REAL con `?tenant=` — no la demo, no `?vista=demo`
 * —, queda una entrada en `bitacora_auditoria`. La auditoría encontró que el
 * "ver como" no dejaba rastro: el acceso más privilegiado del sistema era el
 * único invisible.
 *
 * UNA VEZ POR (actor, flota, día MX), no por carga de página: una sesión de
 * revisión son decenas de páginas y firmar cada una enterraría la bitácora en
 * su propio ruido. El dedup es el PK de `impersonacion_dia` (0110): el upsert
 * con `ignoreDuplicates` devuelve fila SOLO cuando ganó el insert, y solo ese
 * camino escribe la bitácora — dos pestañas simultáneas no duplican la firma
 * porque la base decide quién ganó, no un `select` previo con carrera.
 *
 * JAMÁS ROMPE LA RESOLUCIÓN: todo fallo se traga con logger. Dejar a un
 * superadmin fuera del panel de un cliente porque la firma no se pudo
 * escribir sería bloquear la operación por su propia auditoría. Se AWAITEA a
 * propósito (no fire-and-forget puro): una promesa suelta en una función
 * serverless puede morir con la invocación y la firma se perdería en
 * silencio; el costo es un upsert indexado en la carga de página que ya hizo
 * la consulta del tenant.
 */
export async function firmarImpersonacion(actorId: string, tenantId: string): Promise<void> {
  try {
    const dia = diaMx();
    const { data, error } = await supabaseAdmin()
      .from('impersonacion_dia')
      .upsert(
        { actor_id: actorId, tenant_id: tenantId, dia },
        { onConflict: 'actor_id,tenant_id,dia', ignoreDuplicates: true },
      )
      .select('dia');
    if (error) {
      logger.warn('impersonacion.no_firmada', { tenant: tenantId, err: error.message });
      return;
    }
    // Sin fila devuelta = ya estaba firmado hoy. No se re-escribe la bitácora.
    if (!data || data.length === 0) return;

    await anotarBitacora(
      { tenantId, actor: { id: actorId }, accion: 'impersonacion.dashboard', entidad: 'tenant', entidadId: tenantId, detalle: { dia } },
      { evento: 'impersonacion.bitacora_no_escribio', contexto: { tenant: tenantId } },
    );
  } catch (e) {
    logger.warn('impersonacion.no_firmada', {
      tenant: tenantId, err: e instanceof Error ? e.message : String(e),
    });
  }
}

export async function resolverTenantEfectivo(
  destino: string,
  sp: { vista?: string; tenant?: string; rol?: string } | undefined,
  /**
   * El querystring REAL de la página (filtros, paginación — `?f=...&q=...&
   * c=...` en /dashboard/viajes, por ejemplo), ya serializado con su `?`
   * inicial. Se reenvía tal cual a `requireSessionTenant` para que, si la
   * sesión expira a media navegación, el rebote a /login (o al selector de
   * flota) conserve esos filtros — ver el comentario largo en guard.ts.
   * Opcional: los callers que no lo pasan se comportan exactamente igual
   * que antes.
   */
  querystring?: string,
): Promise<TenantEfectivo> {
  // `sp` viaja a la puerta: con intención de "ver como" el superadmin
  // conserva la base demo del flujo auditado; sin ella, la puerta devuelve
  // su selección explícita o lo manda al selector (guard.ts).
  const sesionReal = await requireSessionTenant(destino, sp, querystring);

  // "Ver como": un superadmin puede mirar el panel con los ojos de otro rol
  // (`?rol=encargado`) para comparar qué ve cada quien. Solo QUITA visibilidad
  // y solo si la sesión real es superadmin — ver `rolEfectivo`.
  const rol = rolEfectivo(sesionReal.rol, sp?.rol);
  const sesion = { ...sesionReal, rol };

  // ¿ESTA PANTALLA EXISTE PARA ESTE ROL? — antes de resolver nada más.
  //
  // Hasta aquí, encargado y contador entraban al mismo panel que el dueño y
  // veían todo: rentabilidad, cobranza, facturación, clientes. RLS no podía
  // evitarlo (`tenant_data` es por tenant, no por rol: los tres comparten
  // exactamente las mismas filas) y esconder el link tampoco — se teclea la
  // URL. Se gatea aquí porque `destino` ES la ruta y todas las páginas de
  // /dashboard con datos ya pasan por esta función.
  //
  // El rebote CONSERVA la previsualización (`sufijoPrevisualizacion`): un
  // superadmin que entra "como contador" por una ruta que el contador no ve
  // tiene que aterrizar en la de él SIGUIENDO siendo contador. No abre nada:
  // `rolEfectivo` vuelve a filtrar el parámetro en la página de destino, y
  // para un rol real el sufijo sale vacío. Y no hay bucle: el destino es
  // `inicioDe(rolEfectivo)`, que por construcción ese rol sí puede ver.
  if (!puedeVerRuta(sesion.rol, destino)) {
    // CT-SEG-11: la pantalla negada por rol deja fila de cobertura (se espera con tope corto; fail-closed aunque falle).
    await esperarRegistro(registrarPaginaNegada({ ruta: destino, rol: sesion.rol, causa: 'rol', tenantId: sesionReal.tenantId, userId: sesionReal.userId }));
    redirect(`${inicioDe(sesion.rol)}${sufijoPrevisualizacion(sesionReal.rol === 'superadmin', sp)}`);
  }

  let tenantId = sesion.tenantId;
  let tenantNombre: string | null = null;
  let tenantExiste = true;
  if (sesionReal.rol === 'superadmin' && sp?.tenant) {
    const { data: t, error } = await supabaseAdmin().from('tenant').select('id, nombre').eq('id', sp.tenant).maybeSingle();
    // H2 (auditoría 24): sin leer `error`, un parpadeo de Supabase convertía
    // `?tenant=<Flota B>` en «me quedo con el tenant de la sesión» — es decir,
    // la DEMO— y la página seguía pintando bajo el mismo encabezado. Una
    // lectura caída no es «esa flota no existe»: se falla cerrado y se dice,
    // como `resolverTenantApi` contesta 503 para este mismo caso.
    if (error) {
      logger.warn('tenant_efectivo.lectura_fallo', { tenant: sp.tenant, err: error.message });
      throw new Error(`No se pudo comprobar a qué flota apunta esta pantalla (${error.message}). Recarga en un momento.`);
    }
    // MX-002 / P06-21: un `?tenant=` que se comprobó que NO existe es 404, no un
    // «me quedo con la flota de la sesión» (la cookie o la demo): ahí una acción
    // escribía en una flota que el superadmin nunca pidió.
    if (!t) notFound();
    tenantId = t.id as string;
    tenantNombre = t.nombre as string;
    // Solo aquí: `?tenant=` que RESOLVIÓ a una flota real. `?vista=demo` no
    // pasa por este if y no se firma — mirar la demo no es mirar a un
    // cliente. Ver `firmarImpersonacion` para el dedup y el porqué de que
    // un fallo del registro nunca tumbe esta página.
    await firmarImpersonacion(sesionReal.userId, t.id as string);
    void registrarAccesoSuperadmin({ actor: sesionReal.userId, tenantId: t.id as string, tipo: 'ver_como', ruta: destino });
  }

  // ¿LA FLOTA ELEGIDA EN EL SELECTOR? — superadmin SIN params de preview y
  // con un tenant que no es la demo: solo puede venir de la cookie firmada de
  // admin-context.ts. Se resuelve el nombre (la cinta "viendo como
  // superadmin" del panel dice la verdad también en este camino) y se FIRMA
  // la impersonación con el mismo dedup por día que el `?tenant=` de arriba:
  // que la selección viaje por cookie no la vuelve menos privilegiada.
  // ADM-11 (auditoría 24): `?rol=` dejó de descalificar la selección. Antes,
  // con flota elegida y `?rol=contador` en la URL, la flota real venía de la
  // cookie pero esta rama no corría: ni cinta con el nombre, ni firma de
  // impersonación. Mirar el panel de un cliente con los ojos de otro rol
  // sigue siendo mirar el panel de un cliente.
  const esSeleccionExplicita = sesionReal.rol === 'superadmin'
    && !sp?.tenant && sp?.vista !== 'demo'
    && tenantId !== tenantDemo();
  if (esSeleccionExplicita) {
    const { data: t, error } = await supabaseAdmin().from('tenant').select('id, nombre').eq('id', tenantId).maybeSingle();
    if (t) {
      tenantNombre = t.nombre as string;
      await firmarImpersonacion(sesionReal.userId, tenantId);
      void registrarAccesoSuperadmin({ actor: sesionReal.userId, tenantId, tipo: 'ver_como', ruta: destino });
    } else if (!error) {
      // Igual que abajo: solo un "no" COMPROBADO marca la flota inexistente.
      tenantExiste = false;
    }
  } else if (sesionReal.rol === 'superadmin' && tenantNombre === null) {
    // ¿EXISTE LA FLOTA QUE ESTA PÁGINA VA A CONSULTAR?
    //
    // Solo para superadmin, y no por ahorrar: `app_user.tenant_id` tiene llave
    // foránea contra `tenant` (app_user_tenant_id_fkey), así que el tenant de un
    // dueño, un contador o un encargado NO PUEDE no existir. El del superadmin
    // sí: sale de `DEMO_TENANT_ID`, una variable de entorno que nada obliga a
    // apuntar a una fila viva. Preguntarlo para todos sería una consulta de más
    // en cada carga de cada cliente para responder algo que el esquema ya
    // garantiza.
    const { data, error } = await supabaseAdmin().from('tenant').select('id').eq('id', tenantId).maybeSingle();
    if (!error) tenantExiste = data !== null;
  }

  // EL PERFIL DE LA FLOTA (0770), sobre el tenant EFECTIVO. Va aquí y no antes
  // porque el tenant que importa es el que esta página va a consultar: un
  // superadmin con `?tenant=` ve lo que ve el cliente (así se prueba el
  // perfil). Todas las páginas Y las server actions de /dashboard pasan por esta
  // función con la ruta de su pantalla, así que una pantalla en stand-by queda
  // cerrada para ambas. Sin perfil, no hace nada.
  await exigirRutaDePerfil(tenantId, destino, sesion.rol);

  return { ...sesion, tenantId, tenantNombre, tenantExiste, rolReal: sesionReal.rol };
}


export { MENSAJE_FLOTA_CAMBIO } from './flota_cambio';

/**
 * A37-S13-02 — para las ACCIONES de servidor de una pantalla: igual que
 * `resolverTenantEfectivo`, pero ATADA a la flota que esa pantalla pintó.
 *
 * Una acción vuelve a resolver la flota al enviarse el formulario; para un
 * superadmin SIN `?tenant=` eso es la cookie de selección, que es compartida
 * entre pestañas: elegir la flota Y en otra pestaña hacía que «Guardar» en la
 * pestaña de la flota X escribiera sobre Y. `tenantRenderizado` es el que la
 * página resolvió al pintar (viaja por closure, nunca del cliente). Si no
 * coincide devuelve `null` y la acción debe negarse con `MENSAJE_FLOTA_CAMBIO`.
 */
export async function resolverTenantAtado(
  destino: string,
  sp: { vista?: string; tenant?: string; rol?: string } | undefined,
  tenantRenderizado: string,
): Promise<TenantEfectivo | null> {
  const s = await resolverTenantEfectivo(destino, sp);
  if (s.tenantId !== tenantRenderizado) return null;
  // F138: igual que sus hermanas de `tenant-atado.ts`, en «ver como» de solo lectura la acción no llega a escribir.
  exigirEscrituraPermitida(s);
  return s;
}
