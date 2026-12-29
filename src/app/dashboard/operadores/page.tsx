import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { esRetiradaParaCliente } from '@/lib/auth/retiradas_cliente';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeEditarCatalogoOperativo } from '@/lib/auth/permisos';
import {
  alcanceDePatio, dentroDelAlcance, exigirDentroDelAlcance, movimientoPermitido, patioParaCrear,
} from '@/lib/auth/patio';
import {
  actualizarOperador, crearOperador, mensajeParaPantalla,
  getOperadoresRegistro, getOperadoresConteos, OPERADORES_POR_PAGINA,
} from '@/lib/likida/administracion';
import { getTerminales, terminalDeRegistro, terminalesDeRegistros } from '@/lib/likida/terminales';
import {
  invitarOperadores, reintentarFallidas, estadoInvitaciones, contarPendientes, contarConFallo, mensajeDeInvitacion,
  type InvitacionDeOperador,
} from '@/lib/likida/invitacion_operador';
import { cargarOperadoresDesdeArchivo } from '@/lib/likida/importacion/panel';
import { plantillaOperadoresCsv } from '@/lib/likida/importacion/operadores';
import type { ResultadoImportacionUI } from '@/lib/likida/importacion/resultado_ui';
import { DIAS_AVISO } from '@/lib/likida/vigencias';
import { ahoraMs } from '@/lib/saludo';
import { hoyMx } from '@/lib/formato';
import { sufijoTenant } from '../sufijo';
import { camposDeSufijo } from '../paginar-campos';
import { sanearQ, type PaginaRegistroUI } from '../paginar-registro';
import { MarcoLiquidaciones } from '../agentes/liquidacion/marco-liquidaciones';
import { contactosDeOperadores, type ContactoEnRegistro } from '@/lib/likida/liquidacion_externa/repo_correo';
import { fraseOperadores } from '../frases-operacion';
import { AccionesOperadores, VistaOperadores, type FilaOperador } from './vista';
import { permiteAltaSinTelefono } from '@/lib/likida/operador_sin_telefono_canal';
import type { ResultadoForma } from './forma';
import type { ResultadoInvitar } from './invitaciones';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.operadores') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/operadores';

/**
 * Registro de Operadores (F2 del plan) + su edición (auditoría 2, A2). Área
 * `operacion` y por eso el mapeo de abajo DEJA EN EL SERVIDOR el dinero que
 * `getOperadoresDetalle` trae (anticipoTotal, comprobadoTotal, pctComprobado):
 * fue exactamente la fuga del 4-ago-2026 — "anticipo entregado, comprobado y
 * % por chofer" a la vista del encargado. El dinero por operador vive en el
 * Agente de Liquidación, que sí es pantalla de `dinero`. `licencia` y `rfc` SÍ
 * viajan (no son dinero) porque el formulario de edición los necesita para
 * precargarse.
 *
 * Lo que la lista SIGUE enseñando es la "vigencia que ancla": la licencia
 * (0053) contra el día de México — y "sin registrar" cuando es null, que no
 * es lo mismo que vencida.
 *
 * ── DOS PUERTAS, como en /dashboard/clientes ──────────────────────────────
 *  · VER es área `operacion` (`puedeVerRuta`).
 *  · EDITAR es `puedeEditarCatalogoOperativo` (W2): el dueño, el soporte y el
 *    JEFE DE TRÁFICO — antes solo el dueño, aunque `roles.ts` le anuncia al
 *    encargado «despacha y da seguimiento: viajes, operadores, unidades». Un
 *    jefe con patio asignado (`app_user.terminal_id`, 0460) solo corrige los de
 *    SU patio (`lib/auth/patio.ts`); sin patio, toda la flota. Un operador no
 *    corrige su propia licencia (no tiene login desde el 7-ago-2026).
 *
 * LAS DOS SE VUELVEN A COMPROBAR DENTRO DEL SERVER ACTION: el rol del render
 * es el del momento en que se pintó, y una server action es un endpoint POST
 * alcanzable sin pasar por aquí. El `tenantId` va por CLOSURE desde la sesión
 * re-resuelta — NADA del formulario decide a qué flota pertenece el operador
 * que se edita; eso lo ancla `actualizarOperador` con `.eq('tenant_id', ...)`.
 */
export default async function PaginaOperadores({
  searchParams,
}: {
  /** FE-12: `?q=` busca, `?p=` pagina y `?editar=<id>` abre UNA forma. */
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; q?: string; p?: string; editar?: string }>;
}) {
  const sp = await searchParams;
  const { t: ta } = await getT('dashboard_a');
  const { tenantId, rol, userId } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');
  const sufijo = sufijoTenant(sp);

  // ── EL ALCANCE (W2). `null` = no edita (rol sin el permiso, o un jefe cuyo
  // patio no se pudo leer: «no sé de qué patio es» no es «de toda la flota»).
  // Va junto con las otras lecturas que no dependen de él (abajo); cada una conserva su propia salida cuando falla.
  // El día del CHOFER (México), no el UTC del servidor — a las 6pm de CDMX
  // una licencia que vence "hoy" ya se marcaba vencida con el día UTC.
  const hoy = hoyMx(new Date(ahoraMs()));
  const q = sanearQ(sp.q);
  const pCruda = Number(sp.p);
  const paginaPedida = Number.isInteger(pCruda) && pCruda >= 1 ? pCruda : 1;
  const [alcance, patios, lecturas] = await Promise.all([
    alcanceDePatio(tenantId, userId, rol),
    // Sin patios el selector no se pinta; el servidor sigue exigiendo el alcance.
    (async (): Promise<Awaited<ReturnType<typeof getTerminales>>> => { try { return await getTerminales(tenantId); } catch { return []; } })(),
    // Los KPIs son de la FLOTA ENTERA, no de la página: un semáforo calculado sobre 25 de 800 diría que no hay licencias vencidas porque
    // cayeron en la página 12. `null` = no se pudo contar, y la vista pinta «—».
    (async () => {
      try {
        return await Promise.all([
          getOperadoresRegistro(tenantId, { q, pagina: paginaPedida, porPagina: OPERADORES_POR_PAGINA }),
          getOperadoresConteos(tenantId, hoy, DIAS_AVISO),
        ]);
      } catch { return null; }
    })(),
  ]);
  const puedeEditar = alcance !== null;
  const patioDelJefe = alcance?.tipo === 'patio'
    ? (patios.find((p) => p.id === alcance.terminalId)?.nombre ?? ta('pat.tuPatio'))
    : null;
  const camposOcultos = camposDeSufijo(sp);

  // ── LA PÁGINA LA CORTA LA BASE, NO LA PANTALLA (auditoría 24, ADM-2) ─────
  //
  // Antes: `getOperadoresDetalle(tenantId)` traía el padrón COMPLETO y
  // `paginarRegistro` lo filtraba y rebanaba en memoria. Con el padrón de una
  // flota de 800 tractos —varios cientos de choferes— eso es traer el catálogo
  // entero a cada pintado para enseñar 25 filas, y encima los KPIs se contaban
  // sobre la lista cargada.
  //
  // Ahora `operadores_registro_tenant` (0298) corta la página sobre un orden
  // TOTAL y devuelve el `total` en la MISMA respuesta, y
  // `operadores_conteos_tenant` cuenta los KPIs sobre la FLOTA ENTERA. El
  // «25 de N» del pie vuelve a ser verdad sin traerse las N filas.

  // ── UNA LECTURA CAÍDA NO TUMBA LA PANTALLA (auditoría de frontend, FE-3) ─
  // Estas lecturas LANZAN cuando no pueden demostrar lo que devuelven. Sin
  // este catch, la excepción sube al render y el usuario ve la pantalla de
  // error de Next en lugar del registro: pierde también la edición, que no
  // depende de esa lectura. Con él, la vista pinta la sección caída
  // DICIÉNDOLO, que no es lo mismo que una lista vacía ("aún no hay
  // operadores dados de alta" sería mentira, y la peor).
  const registro = lecturas?.[0] ?? null;
  const conteos = lecturas?.[1] ?? null;

  // El patio y la invitación de CADA fila de la página, en un `in(...)` cada uno
  // (no una consulta por fila). Si no se pueden leer, no se inventa: sin patio
  // conocido, un jefe con patio no edita la fila; sin invitación conocida, no se
  // pinta el estado.
  const idsPagina = (registro?.filas ?? []).map((o) => o.operadorId);
  const [patioPorId, invitacionPorId, contactoPorId, invitaciones, sinWhatsApp, tr] = await Promise.all([
    (async (): Promise<Map<string, string | null> | null> => { try { return await terminalesDeRegistros('operador', tenantId, idsPagina); } catch { return null; } })(),
    (async (): Promise<Map<string, InvitacionDeOperador> | null> => { try { return await estadoInvitaciones(tenantId, idsPagina); } catch { return null; } })(),
    // Sin esta lectura la celda dice que no se pudo leer, no «sin correo».
    (async (): Promise<Map<string, ContactoEnRegistro> | null> => { try { return await contactosDeOperadores(tenantId, idsPagina); } catch { return null; } })(),
    // Si no se pudieron contar, la tarjeta no se pinta: contar mal sería afirmar «0 pendientes».
    (async (): Promise<{ pendientes: number; conFallo: number } | null> => {
      if (!alcance) return null;
      try {
        const [pendientes, conFallo] = await Promise.all([contarPendientes(tenantId, alcance), contarConFallo(tenantId, alcance)]);
        return { pendientes, conFallo };
      } catch { return null; }
    })(),
    // Flota con el desglose por correo (0932): el alta admite operadores sin WhatsApp (nº de empleado + correo).
    puedeEditar ? permiteAltaSinTelefono(tenantId) : Promise.resolve(false),
    getT('operacion'),
  ]);
  const nombreDePatio = new Map(patios.map((p) => [p.id, p.nombre] as const));

  /** El patio de esta fila no se leyó, o su nombre no está en la lista: no es «sin patio» y no se ofrece cambiarlo (guardar lo borraría). */
  const patioIlegible = (id: string): boolean => {
    if (patioPorId === null) return true;
    const patio = patioPorId.get(id) ?? null;
    return patio !== null && !nombreDePatio.has(patio);
  };

  const filas: FilaOperador[] = (registro?.filas ?? []).map((o) => ({
    patioIlegible: patioIlegible(o.operadorId),
    terminalId: patioPorId?.get(o.operadorId) ?? null,
    terminalNombre: nombreDePatio.get(patioPorId?.get(o.operadorId) ?? '') ?? null,
    invitacion: invitacionPorId?.get(o.operadorId) ?? null,
    contacto: contactoPorId?.get(o.operadorId) ?? null,
    // Con alcance de flota se edita todo; con patio, solo lo que se pudo LEER
    // como de ese patio (`patioPorId` nulo = no se pudo leer = no se edita).
    editable: alcance?.tipo === 'flota' || (patioPorId !== null && dentroDelAlcance(alcance, patioPorId.get(o.operadorId) ?? null)),
    operadorId: o.operadorId,
    nombre: o.nombre,
    telefono: o.telefono,
    telefonoPorConfirmar: o.telefonoPorConfirmar ?? null,
    numeroEmpleado: o.numeroEmpleado,
    activo: o.activo,
    viajes: o.viajes,
    licencia: o.licencia,
    licenciaTipo: o.licenciaTipo,
    licenciaVence: o.licenciaVence,
    rfc: o.rfc,
  }));

  // ── EL «N de M» DEL PIE TIENE QUE SER VERDAD ────────────────────────────
  //
  // `filtrados` es el conteo REAL de los que casan con la búsqueda (lo cuenta
  // la base, no es el largo de esta página). `total` es el padrón entero, y
  // sale de `conteos` — que es la única lectura que lo sabe. Si `conteos` no
  // respondió Y hay búsqueda, el «de M» no se puede afirmar: se deja igual a
  // `filtrados` SOLO cuando no hay filtro (donde los dos son el mismo número
  // por definición), y con filtro la vista lo dice en vez de inventarlo.
  const filtrados = registro?.total ?? 0;
  const totalFlota = conteos?.total ?? (q === '' ? filtrados : null);

  const pag: PaginaRegistroUI<FilaOperador> = {
    filas,
    pagina: registro?.pagina ?? 1,
    paginas: registro?.paginas ?? 1,
    total: totalFlota ?? filtrados,
    filtrados,
    q,
    // Solo la fila que `?editar=` nombra Y que está en ESTA página trae su
    // formulario: uno abierto que no se ve sería HTML de una fila que nadie
    // está mirando.
    editando: (() => {
      const e = (sp.editar ?? '').trim().slice(0, 64);
      return e && filas.some((f) => f.operadorId === e) ? e : null;
    })(),
  };

  async function guardarOperador(_previo: ResultadoForma, fd: FormData): Promise<ResultadoForma> {
    'use server';
  const { t, idioma } = await getT('operacion');
    const { t: ta2 } = await getT('dashboard_a');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: t('op.a.rolver') };
    if (!puedeEditarCatalogoOperativo(s.rol)) {
      return { ok: false, error: t('op.a.rolcorregir') };
    }
    const alcanceAccion = await alcanceDePatio(s.tenantId, s.userId, s.rol);
    if (!alcanceAccion) return { ok: false, error: t('op.a.patio.guardar') };

    const operadorId = String(fd.get('operadorId') ?? '').trim();
    try {
      // El patio del registro sale de la BASE, no del formulario: un POST directo
      // con el id de un operador de otro patio rebota aquí, antes de escribir.
      const actual = await terminalDeRegistro('operador', s.tenantId, operadorId);
      if (!actual.encontrado) return { ok: false, error: t('op.a.noencontro') };
      exigirDentroDelAlcance(alcanceAccion, actual.terminalId);

      // El patio nuevo, solo si la forma lo mandó. Un jefe con patio no puede
      // mover al operador a otro patio (ni sacarlo de su patio).
      let terminalId: string | null | undefined;
      if (fd.has('terminalId')) {
        const pedido = String(fd.get('terminalId') ?? '').trim() || null;
        if (pedido !== actual.terminalId) {
          if (!movimientoPermitido(alcanceAccion, pedido)) {
            return { ok: false, error: t('op.a.patio.mover') };
          }
          terminalId = pedido;
        }
      }

      // La baja y la reactivación son BOTONES (no un checkbox): `accion` lo dice.
      // Sin `accion` (guardar) el estado de alta NO se toca.
      const accion = String(fd.get('accion') ?? 'guardar');
      const activo = accion === 'baja' ? false : accion === 'reactivar' ? true : undefined;

      // `actualizarOperador` es la que manda (misma función que prueba
      // `administracion.test.ts`); anota la bitácora con el actor, y la baja y
      // la reactivación con su propio nombre.
      const r = await actualizarOperador(s.tenantId, operadorId, {
        nombre: String(fd.get('nombre') ?? ''),
        telefono: String(fd.get('telefono') ?? ''),
        numeroEmpleado: String(fd.get('numeroEmpleado') ?? ''),
        licencia: String(fd.get('licencia') ?? ''),
        licenciaTipo: String(fd.get('licenciaTipo') ?? ''),
        licenciaVence: String(fd.get('licenciaVence') ?? ''),
        rfc: String(fd.get('rfc') ?? ''),
        ...(activo !== undefined ? { activo } : {}),
        ...(terminalId !== undefined ? { terminalId } : {}),
      }, { id: s.userId, rol: s.rol });

      revalidatePath(RUTA);
      // El mensaje DICE lo que pasó. "Datos actualizados" sobre una baja
      // esconde justo el efecto que hay que confirmar: que el chofer dejó de
      // recibir mensajes del bot y de aparecer en despacho.
      return {
        ok: true,
        mensaje: activo === false
          ? t('op.a.baja')
          : r?.telefonoPorConfirmar ? t('op.a.telefono.pendiente')
          : activo === true ? t('op.a.reactivado')
            : ta2('opr.actualizado'),
      };
    } catch (e) {
      // `DatoInvalido` sale VERBATIM (dice qué corregir); cualquier otra cosa
      // se loguea y sale como falla del sistema.
      return { ok: false, error: mensajeParaPantalla(e, 'guardar los datos del operador', idioma) };
    }
  }

  /** El alta de UN operador (la guía de arranque mandaba aquí y solo se editaba). */
  async function altaOperador(_previo: ResultadoForma, fd: FormData): Promise<ResultadoForma> {
    'use server';
  const { t, idioma } = await getT('operacion');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: t('op.a.rolver') };
    if (!puedeEditarCatalogoOperativo(s.rol)) return { ok: false, error: t('op.a.rolalta') };
    const alcanceAccion = await alcanceDePatio(s.tenantId, s.userId, s.rol);
    if (!alcanceAccion) return { ok: false, error: t('op.a.patio.alta') };
    try {
      const nombre = String(fd.get('nombre') ?? '');
      await crearOperador(s.tenantId, {
        nombre,
        telefono: String(fd.get('telefono') ?? ''),
        numeroEmpleado: String(fd.get('numeroEmpleado') ?? '') || undefined,
        correo: String(fd.get('correo') ?? '') || undefined,
        // Un jefe con patio da de alta SIEMPRE en el suyo; el dueño, donde pida.
        terminalId: patioParaCrear(alcanceAccion, String(fd.get('terminalId') ?? '')),
      }, { id: s.userId });
      revalidatePath(RUTA);
      const sinTel = String(fd.get('telefono') ?? '').trim() === '';
      return {
        ok: true,
        mensaje: sinTel
          ? t('op.a.alta.sinwa', { nombre: nombre.trim() })
          : t('op.a.alta.ok', { nombre: nombre.trim() }),
      };
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'dar de alta al operador', idioma) };
    }
  }

  /** La carga masiva: revisar (no escribe) y confirmar. Mismo motor que `POST /v1/operadores`. */
  async function cargarOperadores(_previo: ResultadoImportacionUI | null, fd: FormData): Promise<ResultadoImportacionUI | null> {
    'use server';
  const { t } = await getT('operacion');
    const vacio = (error: string): ResultadoImportacionUI => ({
      error, paso: 'previsualizar', huella: '', archivo: '', leidas: 0, nuevas: 0, yaEstaban: 0, conProblema: 0,
      muestra: [], problemas: [], patiosDesconocidos: [], avisos: [], excedeTope: false,
    });
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return vacio(t('op.a.rolver'));
    if (!puedeEditarCatalogoOperativo(s.rol)) return vacio(t('op.a.rolalta'));
    const alcanceAccion = await alcanceDePatio(s.tenantId, s.userId, s.rol);
    if (!alcanceAccion) return vacio(t('op.a.patio.carga'));
    const r = await cargarOperadoresDesdeArchivo({ tenantId: s.tenantId, alcance: alcanceAccion, actor: { id: s.userId }, datos: fd });
    if (r.confirmado) revalidatePath(RUTA);
    return r;
  }

  /** Las invitaciones por WhatsApp: a uno, a los pendientes, o reintento de los fallidos. */
  async function invitar(_previo: ResultadoInvitar, fd: FormData): Promise<ResultadoInvitar> {
    'use server';
  const { t, idioma } = await getT('operacion');
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    if (!puedeVerRuta(s.rol, RUTA)) return { ok: false, error: t('op.a.rolver') };
    if (!puedeEditarCatalogoOperativo(s.rol)) return { ok: false, error: t('op.a.rolinvitar') };
    const alcanceAccion = await alcanceDePatio(s.tenantId, s.userId, s.rol);
    if (!alcanceAccion) return { ok: false, error: t('op.a.patio.invitar') };
    try {
      const modo = String(fd.get('modo') ?? '');
      const actor = { id: s.userId };
      const r = modo === 'uno'
        ? await invitarOperadores(s.tenantId, { ids: [String(fd.get('operadorId') ?? '')], alcance: alcanceAccion, actor })
        : modo === 'fallidas'
          ? await reintentarFallidas(s.tenantId, { alcance: alcanceAccion, actor })
          : await invitarOperadores(s.tenantId, { alcance: alcanceAccion, actor });
      revalidatePath(RUTA);
      return mensajeDeInvitacion(r);
    } catch (e) {
      return { ok: false, error: mensajeParaPantalla(e, 'enviar las invitaciones', idioma) };
    }
  }

  return (
    <MarcoLiquidaciones
      activa="operadores" rol={rol} tenantId={tenantId} sufijo={sufijo} sub={fraseOperadores(conteos, tr)}
      acciones={puedeEditar ? (
        <AccionesOperadores
          tr={tr} patios={patios.map((p) => ({ id: p.id, nombre: p.nombre }))} patioDelJefe={patioDelJefe} sinWhatsApp={sinWhatsApp}
          altaOperador={altaOperador} cargarOperadores={cargarOperadores} plantillaCsv={plantillaOperadoresCsv()} hrefPatios={`/dashboard/patios${sufijo}`}
        />
      ) : undefined}
    >
      <VistaOperadores
        tr={tr} filas={filas} pag={pag} totalConocido={totalFlota !== null} sufijo={sufijo} camposOcultos={camposOcultos}
        ilegible={registro === null} hoy={hoy} puedeEditar={puedeEditar} guardarOperador={guardarOperador}
        patios={patios.map((p) => ({ id: p.id, nombre: p.nombre }))} patioDelJefe={patioDelJefe} invitar={invitar} invitaciones={invitaciones}
        // La guía del arranque del chofer (/dashboard/whatsapp) se retiró del cliente y rebota aquí mismo: solo el superadmin recibe el enlace.
        hrefGuia={esRetiradaParaCliente('/dashboard/whatsapp', rol) ? undefined : `/dashboard/whatsapp${sufijo}`}
      />
    </MarcoLiquidaciones>
  );
}
