import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { sufijoTenant, querystringCompleto } from '../sufijo';
import { puedeVerRuta, puedeVerArea } from '@/lib/auth/visibilidad';
import { puedeAsignar } from '@/lib/auth/permisos';
import {
  getTableroOperacion, getViajesSinAsignar, getCargaOperadores, crearViaje, avisarAlChofer,
  asignarUnidad,
} from '@/lib/likida/operacion';
import { instruccionesAlCambiarOperador } from '@/lib/likida/convenios/envio';
import { reasignarOperador, buscarCatalogo, contarCatalogo, type OpcionCatalogo, type TipoCatalogo } from '@/lib/likida/repo';
import { alcanceDePatio, patioParaCrear } from '@/lib/auth/patio';
import { crearOperador } from '@/lib/likida/administracion';
import { DatoInvalido } from '@/lib/likida/errores';
import { guardaAsignacion, guardaReaviso, anotarAvisoAlChofer, mensajeDeAsignacion } from '@/lib/likida/despacho_asignacion';
import { viajesEnCursoPaginados, PAGINA_MAX_VIAJES_EN_CURSO } from '@/lib/likida/repo_paginado';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { VistaDespacho } from './vista';
import { pestanasViajes } from '../viajes/marco-viajes';
import { perfilDeTenant } from '@/lib/auth/perfil_tenant';
import { validarIngreso } from '@/lib/likida/ingreso_viaje';
import { getConfig } from '@/lib/likida/config';
import { topeAnticipoParaPanel, evaluarAnticipo, MENSAJE_POLITICA_ILEGIBLE, type TopeAnticipo } from '@/lib/likida/crear_viaje_wa';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.despacho') };
}

export const dynamic = 'force-dynamic';

/**
 * El chequeo que TODA action repite: sesión viva, rol que asigna, y que la
 * flota de la sesión sea la del render (superadmin exento: su tenant efectivo
 * es el del demo/`?tenant=`).
 *
 * ── POR QUÉ VIVE AQUÍ Y NO DENTRO DEL COMPONENTE ──────────────────────────
 *
 * Estaba declarada dentro de la página, y las seis acciones inline la
 * capturaban por closure. Next tiene que serializar las variables capturadas
 * de un `'use server'` inline (`encryptActionBoundArgs`), y UNA FUNCIÓN NO ES
 * SERIALIZABLE: el bundle compilado quedaba
 *
 *     I = z.bind(null, encryptActionBoundArgs("709f…", H, c))
 *                                                       ↑ guardia
 *
 * y producía, en CADA render de /dashboard/despacho, un rechazo no manejado
 * con «Functions cannot be passed directly to Client Components». Sentry lo
 * registró 204 veces en nueve días y su mensaje mostraba literalmente el array
 * de argumentos capturados: `[function H, ..., ...]`.
 *
 * El síntoma visible era otro y por eso costó: el combo de Operador contestaba
 * «No se pudo buscar en el catálogo» — la acción nunca llegaba al servidor, así
 * que no había ni una consulta en los logs de Postgres que mirar.
 *
 * A nivel de módulo no es una variable capturada, es una referencia del módulo.
 * Las acciones ahora solo cierran sobre `tenantId` y `destino`, dos strings.
 */
/** El tope de anticipo que aplica el panel (la MISMA regla que WhatsApp, `crear_viaje_wa.ts`).
 *  `{ ok: false }` = la política no se pudo leer: NO se inventa un tope (el respaldo de 100 mil
 *  era más holgado que una política de 20 mil) y quien captura un anticipo recibe un rechazo
 *  claro. `{ ok: true, tope: null }` = sin tope (dueño sin política explícita). */
async function topeAnticipoDeLaFlota(tenantId: string, puedeVerDinero: boolean): Promise<{ ok: true; tope: TopeAnticipo | null } | { ok: false }> {
  try {
    return { ok: true, tope: topeAnticipoParaPanel((await getConfig(tenantId)).politica, puedeVerDinero) };
  } catch (err) {
    logger.warn('despacho.tope_anticipo_no_disponible', { err: err instanceof Error ? err.message : String(err) });
    return { ok: false };
  }
}

async function guardiaDespacho(sp: { vista?: string; tenant?: string; rol?: string } | undefined, tenantId: string, requiereDinero = false): Promise<string | null> {
  const { t } = await getT('operacion');
  const sesion = await resolverTenantAtadoOLanza('/dashboard/despacho', sp, tenantId);
  if (!puedeAsignar(sesion.rol)) return t('dsp.a.rol');
  if (requiereDinero && !puedeVerArea(sesion.rol, 'dinero')) return t('dsp.a.dinero');
  if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return t('dsp.a.ajeno');
  return null;
}

function safe<T>(fn: () => Promise<T>): Promise<T | null> {
  return leerONull('dashboard.despacho.seccion_sin_leer', fn);
}

/**
 * Despacho — la página donde se ACTÚA (13-ago-2026): crear viaje, asignar
 * y avisar en un paso, insistirle al chofer que no acepta, y dar de alta
 * operadores sin brincar de página. La foto de solo lectura de la mañana
 * vive en el Resumen del encargado; aquí viven los botones.
 *
 * Área `operacion`: el jefe de tráfico entra y no ve ingresos ni clientes; la
 * única cifra que captura es el ANTICIPO, acotado por el tope de la política
 * de la flota (decisión de Javier, E1-B).
 * Toda action re-verifica sesión y permiso ADENTRO (alcanzables por POST
 * directo), y el tenant viaja por closure del render, nunca del cliente.
 */
export default async function PaginaDespacho({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; p?: string; q?: string }>;
}) {
  const sp = await searchParams;
  // Querystring REAL (`?p=`/`?q=`): si la sesión expira a media navegación,
  // el rebote a /login la conserva — ver el comentario largo en guard.ts.
  const { tenantId, rol } = await resolverTenantEfectivo('/dashboard/despacho', sp, querystringCompleto(sp));
  if (!puedeVerRuta(rol, '/dashboard/despacho')) redirect('/dashboard');

  const puedeCapturarDinero = puedeVerArea(rol, 'dinero');
  // Quien despacha (`puedeAsignar`) captura anticipo; ver `crear` abajo.
  const puedeCapturarAnticipo = puedeAsignar(rol);
  const topeLeido = puedeCapturarAnticipo ? await topeAnticipoDeLaFlota(tenantId, puedeCapturarDinero) : null;
  const topeAnticipo = topeLeido?.ok ? (topeLeido.tope?.tope ?? undefined) : undefined;
  const topeAnticipoOrigen = topeLeido?.ok ? topeLeido.tope?.origen : undefined;
  const sufijo = sufijoTenant(sp);
  const destino = `/dashboard/despacho${sufijo}`;
  // `leerPagina` (repo_paginado.ts) ya clampa a `PAGINA_MAX_VIAJES_EN_CURSO`
  // internamente, pero pedir `?p=999999999` de todos modos manda esa cifra
  // absurda al log de cada lectura fallida y a la URL que arma la
  // paginación — clamparla aquí es una sola línea y evita pedir páginas que
  // NUNCA van a existir. El comportamiento honesto de FE-M1 (declarar
  // "esta página no tiene viajes" con el total real) sigue siendo necesario
  // de todos modos: el total solo se conoce DESPUÉS de la consulta, así que
  // hasta un `?p=` dentro del rango puede caer en una página vacía si la
  // cola avanzó desde que se guardó el link.
  const paginaPedida = Math.min(Math.max(1, Number.parseInt(sp.p ?? '1', 10) || 1), PAGINA_MAX_VIAJES_EN_CURSO);
  const folioPedido = (sp.q ?? '').trim();

  // ── FE-2: LOS CATÁLOGOS YA NO SE CARGAN ─────────────────────────────────
  // Aquí se traían los tres ENTEROS (operadores, clientes, unidades) para
  // pintarlos como `<option>`; a 7,500/5,000 filas eran megabytes de HTML, y
  // los tres los recortaba PostgREST a 1,000 EN SILENCIO — el chofer 1,001 no
  // existía para el despacho. Ahora solo se CUENTAN (`count exact, head`: cero
  // filas de vuelta) y la búsqueda vive en `buscarCatalogoAccion`, que la UI
  // llama al escribir. El conteo es lo único que la pantalla necesita saber
  // sin traer nada: distingue "todavía no das de alta a nadie" (0) de "no se
  // pudo contar" (`null`), y alimenta la pista "20 de N" del combo.
  //
  // `contarCatalogo` no lanza (devuelve `null` y loguea): un conteo caído no
  // puede tumbar el despacho, igual que antes un catálogo caído no lo hacía.
  // FE-2: "En curso" ya no es un recorte de "los últimos 100 viajes creados"
  // filtrado en memoria — es su propia consulta, ordenada por urgencia
  // (primero lo no aceptado, y entre eso lo avisado hace más tiempo), con
  // `count: 'exact'` y un buscador por folio (`?q=`).
  const [tablero, sinAsignar, activos, carga, totalOperadores, totalClientes, totalUnidades] = await Promise.all([
    safe(() => getTableroOperacion(tenantId)),
    // 12 = `MAX_FILAS` de la vista: solo se trae lo que se pinta, y el total real viaja aparte.
    getViajesSinAsignar(tenantId, 12),
    viajesEnCursoPaginados(tenantId, { pagina: paginaPedida, folio: folioPedido }),
    safe(() => getCargaOperadores(tenantId)),
    contarCatalogo(tenantId, 'operador'),
    puedeCapturarDinero ? contarCatalogo(tenantId, 'cliente') : Promise.resolve(null),
    contarCatalogo(tenantId, 'unidad'),
  ]);


  /**
   * La búsqueda de catálogo del panel, como server action: el `tenantId` va
   * por CLOSURE del render — el cliente manda el texto y el tipo, nunca la
   * flota. Devuelve a lo más 20 opciones (`TOPE_CATALOGO`).
   *
   * Repite la guardia completa igual que las mutaciones: es alcanzable por
   * POST directo, y aunque solo devuelva nombres de choferes y unidades, ésos
   * son datos de UNA flota.
   *
   * LANZA ante rechazo o fallo — no devuelve lista vacía. Una lista vacía es
   * una AFIRMACIÓN ("no hay ningún chofer que se llame así") y sería falsa;
   * `ComboCatalogo` atrapa el fallo y escribe "No se pudo buscar en el
   * catálogo", que es lo que de verdad pasó.
   */
  async function buscarCatalogoAccion(tipo: TipoCatalogo, q: string): Promise<OpcionCatalogo[]> {
    'use server';
  const { t } = await getT('operacion');
    const rechazo = await guardiaDespacho(sp, tenantId, tipo === 'cliente');
    if (rechazo) throw new Error(rechazo);
    if (tipo !== 'operador' && tipo !== 'cliente' && tipo !== 'unidad') {
      throw new Error(t('dsp.a.catalogo'));
    }
    try {
      return await buscarCatalogo(tenantId, tipo, typeof q === 'string' ? q : '');
    } catch (err) {
      logger.error('despacho.catalogo.fallo', { tipo, err: err instanceof Error ? err.message : String(err) });
      throw new Error(t('dsp.a.busqueda'));
    }
  }

  async function crear(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
    'use server';
  const { t } = await getT('operacion');
    // La presencia se valida antes de leer valores: un POST manual, incluso
    // vacío o con claves repetidas, no concede al encargado captura financiera.
    // E1-B (P0-7, decisión de Javier): el ANTICIPO ya no exige el área `dinero` —
    // el encargado puede darlo, acotado por el tope de la política (abajo), igual
    // que por WhatsApp. El ingreso del flete y el cliente siguen siendo dinero.
    const requiereDinero = ['ingresoFlete', 'clienteId'].some((campo) => fd.has(campo));
    const rechazo = await guardiaDespacho(sp, tenantId, requiereDinero);
    if (rechazo) return { error: rechazo };

    const texto = (n: string, max: number) => {
      const v = fd.get(n);
      return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
    };
    const anticipoCrudo = fd.get('anticipo');
    const anticipo = typeof anticipoCrudo === 'string' && anticipoCrudo.trim() !== '' ? Number(anticipoCrudo) : 0;
    // Sin anticipo no hace falta leer la política (un cero no se topa). Con anticipo, la regla es la
    // de la política VIVA y el rol VIVO: el dueño no queda topado salvo política explícita (M3).
    let tope: TopeAnticipo | number = Number.MAX_SAFE_INTEGER;
    if (anticipo > 0) {
      const sesion = await resolverTenantAtadoOLanza('/dashboard/despacho', sp, tenantId);
      const topeVivo = await topeAnticipoDeLaFlota(tenantId, puedeVerArea(sesion.rol, 'dinero'));
      if (!topeVivo.ok) return { error: MENSAJE_POLITICA_ILEGIBLE };
      if (topeVivo.tope) tope = topeVivo.tope;
    }
    const veredicto = evaluarAnticipo(anticipo, tope);
    if (!veredicto.ok) return { error: veredicto.motivo };
    // `viaje.operador_id` es NOT NULL (0001). Sin este guard, elegir "sin
    // operador" llegaba a la base y volvía como un 23502 traducido a "No se
    // pudo crear el viaje": un mensaje que no dice qué arreglar.
    if (!texto('operadorId', 64)) {
      return { error: t('dsp.a.sinoperador') };
    }
    const fecha = texto('fechaInicio', 10);
    if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
      return { error: t('dsp.a.fecha') };
    }
    try {
      // `crearViaje` re-valida que el operador sea de ESTA flota y manda el
      // aviso de WhatsApp él mismo (y se traga el fallo del aviso a
      // propósito: el viaje ya existe y "Reavisar" vive aquí abajo).
      // El lado del ingreso. `validarIngreso` distingue VACÍO de CERO, que es
      // la distinción de la que depende toda la medición de margen: con
      // `Number('')` un viaje sin capturar se contaría como uno que no produjo
      // nada, y su -100% se vería perfectamente plausible.
      const ing = validarIngreso({
        clienteId: String(fd.get('clienteId') ?? ''),
        ingresoFlete: String(fd.get('ingresoFlete') ?? ''),
        kmRecorridos: String(fd.get('kmRecorridos') ?? ''),
      });

      const operadorId = texto('operadorId', 64);
      await crearViaje(tenantId, {
        folio: texto('folio', 40),
        origen: texto('origen', 120),
        destino: texto('destino', 120),
        fechaInicio: fecha,
        anticipo,
        operadorId,
        // '' → null (sin unidad, que la base admite). Que el id sea de ESTA
        // flota lo re-verifica `crearViaje` (`unidadPropia`), igual que hace
        // con el operador — el `<select>` es UI, no servidor.
        unidadId: texto('unidadId', 64),
        clienteId: ing.clienteId,
        ingresoFlete: ing.ingresoFlete,
        kmRecorridos: ing.kmRecorridos,
      });
    } catch (err) {
      // FE-13: `crearViaje` ya distingue "operador/unidad dado de baja" con
      // `DatoInvalido` (mensaje escrito para pantalla) — antes ese catch lo
      // aplastaba igual que cualquier otro fallo ("Revisa los datos…"), el
      // mensaje MENOS útil posible para el error que a 500 viajes/día va a
      // ser el más común: "ese operador ya trae un viaje abierto"
      // (`uq_viaje_abierto_por_operador`, 0029) llega como un 23505 genérico
      // envuelto por operacion.ts, sin `.code` — el nombre del índice sigue
      // en el texto del mensaje de Postgres, así que se detecta ahí.
      if (err instanceof DatoInvalido) return { error: err.message };
      const detalle = err instanceof Error ? err.message : String(err);
      if (detalle.includes('uq_viaje_abierto_por_operador')) {
        const operadorId = texto('operadorId', 64);
        // El filtro de abajo (tenant+operador+estatus vivo) es exactamente
        // el de `uq_viaje_abierto_por_operador` (0029): a lo más UNA fila.
        const { data: abierto } = await supabaseAdmin()
          .from('viaje').select('folio')
          .eq('tenant_id', tenantId).eq('operador_id', operadorId)
          // orden-no-importa: índice único parcial (0029) garantiza ≤1 fila
          .in('estatus', ['abierto', 'en_cuadre']).limit(1).maybeSingle();
        const folio = (abierto?.folio as string | undefined) || null;
        return {
          error: folio
            ? t('dsp.a.ocupado.folio', { folio })
            : t('dsp.a.ocupado'),
        };
      }
      logger.error('despacho.crear.fallo', { err: detalle });
      return { error: t('dsp.a.nocreo') };
    }
    redirect(destino);
  }

  async function asignarYAvisar(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
    'use server';
  const { t } = await getT('operacion');
    const rechazo = await guardiaDespacho(sp, tenantId);
    if (rechazo) return { error: rechazo };

    const viajeId = typeof fd.get('viajeId') === 'string' ? (fd.get('viajeId') as string).trim().slice(0, 64) : '';
    const operadorId = typeof fd.get('operadorId') === 'string' ? (fd.get('operadorId') as string).trim().slice(0, 64) : '';
    if (!viajeId || !operadorId) return { error: t('dsp.a.falta') };

    // A37-S18-04: el viaje tiene que existir en ESTA flota y seguir abierto; y si «asignar» es al MISMO chofer que ya lo tiene,
    // es un reaviso disfrazado (clic repetido / pestaña vieja) y pasa por las mismas guardas que Reavisar (aceptó, baja, cooldown).
    const guarda = await guardaAsignacion(tenantId, viajeId, operadorId);
    if (!guarda.ok) return { error: guarda.motivo };

    let cambio: Awaited<ReturnType<typeof reasignarOperador>>;
    try {
      // `reasignarOperador` verifica que el operador sea de ESTA flota y el
      // update ancla tenant y exige una fila afectada — un id ajeno no encuentra fila.
      cambio = await reasignarOperador(tenantId, viajeId, operadorId);
    } catch (err) {
      logger.error('despacho.asignar.fallo', { viajeId, err: err instanceof Error ? err.message : String(err) });
      // A37-S18-05: el motivo determinista (operador/unidad con viaje abierto, baja) se DICE; lo demás es el genérico.
      return { error: mensajeDeAsignacion(err, t('dsp.a.noasigno')) };
    }
    let avisoFallo = false;
    let salio = false;
    try {
      salio = (await avisarAlChofer(tenantId, operadorId, viajeId)) !== false;
      avisoFallo = !salio;
    } catch (err) {
      // Asignado SÍ quedó; el aviso no salió — se dice y "Reavisar" existe.
      logger.error('despacho.aviso.fallo', { viajeId, err: err instanceof Error ? err.message : String(err) });
      avisoFallo = true;
    }
    if (salio) {
      const sesion = await resolverTenantAtadoOLanza('/dashboard/despacho', sp, tenantId);
      await anotarAvisoAlChofer(tenantId, viajeId, operadorId, { contarReaviso: guarda.reaviso && guarda.contarReaviso, avisosEnviados: guarda.avisosEnviados, actor: { id: sesion.userId } });
    }
    // Después del aviso del viaje, las instrucciones del convenio (primera asignación o cambio de chofer). Nunca lanza, y un
    // aviso que no salió no las frena: el chofer ya es el del viaje.
    await instruccionesAlCambiarOperador(tenantId, viajeId, cambio);
    if (avisoFallo) return { error: t('dsp.a.sinaviso') };
    redirect(destino);
  }

  async function asignarUnidadViaje(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
    'use server';
  const { t } = await getT('operacion');
    const rechazo = await guardiaDespacho(sp, tenantId);
    if (rechazo) return { error: rechazo };

    const viajeId = typeof fd.get('viajeId') === 'string' ? (fd.get('viajeId') as string).trim().slice(0, 64) : '';
    const unidadId = typeof fd.get('unidadId') === 'string' ? (fd.get('unidadId') as string).trim().slice(0, 64) : '';
    if (!viajeId) return { error: t('dsp.a.faltaviaje') };

    try {
      // `asignarUnidad` verifica que la unidad sea de ESTA flota, ancla el
      // update a tenant Y comprueba filas afectadas: un viaje ajeno no se
      // reporta como "asignado". `'' → null` desasigna — opción legítima,
      // `viaje.unidad_id` es nullable.
      await asignarUnidad(tenantId, viajeId, unidadId || null);
    } catch (err) {
      logger.error('despacho.asignar_unidad.fallo', { viajeId, err: err instanceof Error ? err.message : String(err) });
      // A37-S18-05: «unidad dada de baja», «unidad ya en otro viaje abierto» y «viaje inexistente» tienen mensaje de pantalla.
      return { error: mensajeDeAsignacion(err, t('dsp.a.nounidad')) };
    }
    redirect(destino);
  }

  async function reenviarAviso(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
    'use server';
  const { t } = await getT('operacion');
    const rechazo = await guardiaDespacho(sp, tenantId);
    if (rechazo) return { error: rechazo };

    const viajeId = typeof fd.get('viajeId') === 'string' ? (fd.get('viajeId') as string).trim().slice(0, 64) : '';
    if (!viajeId) return { error: t('dsp.a.faltaviaje') };

    // El destinatario se resuelve AQUÍ, anclado al tenant — el cliente no elige a quién se le manda el WhatsApp. A37-S18-04: y
    // la acción VUELVE a comprobar lo que la UI solo oculta (viaje abierto, chofer sin aceptar, operador activo, cooldown).
    const guarda = await guardaReaviso(tenantId, viajeId);
    if (!guarda.ok) return { error: guarda.motivo };
    let salio = false;
    try {
      salio = (await avisarAlChofer(tenantId, guarda.operadorId, viajeId)) !== false;
    } catch (err) {
      logger.error('despacho.reaviso.fallo', { viajeId, err: err instanceof Error ? err.message : String(err) });
      return { error: t('dsp.a.avisono') };
    }
    if (!salio) return { error: t('dsp.a.avisono.tel') };
    const sesion = await resolverTenantAtadoOLanza('/dashboard/despacho', sp, tenantId);
    await anotarAvisoAlChofer(tenantId, viajeId, guarda.operadorId, { contarReaviso: guarda.contarReaviso, avisosEnviados: guarda.avisosEnviados, actor: { id: sesion.userId } });
    redirect(destino);
  }

  async function altaOperador(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
    'use server';
  const { t } = await getT('operacion');
    const rechazo = await guardiaDespacho(sp, tenantId);
    if (rechazo) return { error: rechazo };

    const nombre = typeof fd.get('nombre') === 'string' ? (fd.get('nombre') as string).trim().slice(0, 120) : '';
    const telefono = typeof fd.get('telefono') === 'string' ? (fd.get('telefono') as string).trim().slice(0, 20) : '';
    if (!nombre || !telefono) return { error: t('dsp.a.faltadatos') };

    const sesion = await resolverTenantAtadoOLanza('/dashboard/despacho', sp, tenantId);
    // W2: un jefe de tráfico CON patio da de alta SIEMPRE en el suyo. Si su patio
    // no se pudo leer, no se da de alta a nadie: un operador sin patio quedaría
    // fuera de su alcance y nadie de su patio podría corregirlo.
    const alcance = await alcanceDePatio(tenantId, sesion.userId, sesion.rol);
    if (!alcance) return { error: t('dsp.a.patio') };
    try {
      // `crearOperador` normaliza la lada 52 y falla CERRADO ante duplicados
      // (incluso entre flotas) — sus mensajes están escritos para pantalla.
      await crearOperador(tenantId, { nombre, telefono, terminalId: patioParaCrear(alcance, null) }, { id: sesion.userId });
    } catch (err) {
      if (err instanceof DatoInvalido) return { error: err.message };
      logger.error('despacho.alta_operador.fallo', { err: err instanceof Error ? err.message : String(err) });
      return { error: t('dsp.a.noalta') };
    }
    redirect(destino);
  }

  const tr = await getT('operacion');
  return (
    <VistaDespacho
      tr={tr}
      vis={await getT('vis_operacion')}
      pestanas={pestanasViajes({ activa: 'despacho', rol, perfil: await perfilDeTenant(tenantId), sufijo, tr })}
      puedeCapturarDinero={puedeCapturarDinero}
      puedeCapturarAnticipo={puedeCapturarAnticipo}
      topeAnticipo={topeAnticipo}
      topeAnticipoOrigen={topeAnticipoOrigen}
      tablero={tablero}
      sinAsignar={sinAsignar.filas}
      totalSinAsignar={sinAsignar.total}
      activos={activos}
      sufijo={sufijo}
      folioPedido={folioPedido}
      buscarCatalogo={buscarCatalogoAccion}
      totalOperadores={totalOperadores}
      totalClientes={totalClientes}
      totalUnidades={totalUnidades}
      carga={carga}
      crear={crear}
      asignarYAvisar={asignarYAvisar}
      asignarUnidadViaje={asignarUnidadViaje}
      reenviarAviso={reenviarAviso}
      altaOperador={altaOperador}
    />
  );
}
