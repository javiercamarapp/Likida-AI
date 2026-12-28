import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeAdministrar, puedeAsignar } from '@/lib/auth/permisos';
import { apiDenegadaPorPerfil } from '@/lib/auth/perfil_tenant';
import { fuentes } from '@/lib/likida/orquestador/fuentes';
import '@/lib/likida/orquestador/fuentes_reales';
import { rolPuedeLeerTarea } from '@/lib/likida/orquestador/permisos';
import { limpiarResumen } from '@/lib/likida/orquestador/escalamiento';
import { armarTableroViajes } from '@/lib/likida/orquestador/tablero_viajes';
import { logger } from '@/lib/logger';
import { ahoraMs } from '@/lib/saludo';
import { Bloque, EsqTabla } from '../bloque';
import { contarViajesEnCurso } from '../viajes-en-curso';
import { SeccionNotificaciones } from '../agentes/seccion-notificaciones';
import { PreguntaAlAsistente } from './pregunta';
import { TareasAbiertas, VistaViajesEnVivo } from './vista';
import { getT } from '@/lib/i18n/servidor';
import type { Metadata } from 'next';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('operacion');
  return { title: t('meta.viajes-en-vivo') };
}

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RUTA = '/dashboard/viajes-en-vivo';
const TOPE_TAREAS = 20;

/**
 * El tablero de VIAJES EN VIVO (Ola 3b, orquestador): todos los viajes en curso con su último hito del
 * Conductor, la posición del tractor y su antigüedad, y las excepciones que piden a una persona. Más las
 * tareas que el asistente de la pestaña de chat dejó abiertas para una persona.
 *
 * Área `operacion` (el jefe de tráfico): CERO pesos. Los filtros por terminal y cliente se validan contra el
 * CATÁLOGO de la flota (un id que no está en él se ignora: ningún valor de la URL llega a una consulta).
 * Es el mismo modelo (`armarTableroViajes`) que lee la herramienta `tablero_viajes` del asistente.
 */
export default async function PaginaViajesEnVivo({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; terminal?: string; cliente?: string; atencion?: string }>;
}) {
  const { t: tx, idioma } = await getT('resto');
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  const ahora = new Date(ahoraMs());
  // Las cuatro lecturas no dependen entre sí: van a la vez, y cada una falla como antes.
  // F124: el rol se filtra en la consulta y las posibles emergencias van primero; se pide UNA de más para decir si hay más de las que se pintan.
  // A37-L-docs-ux-calidad-01: un fallo de lectura NO es «base sin la 0650» (`null`): se distingue y se dice en pantalla.
  const [entrada, { tareas, hayMas: hayMasTareas, conError: tareasConError }, totalEnCurso, chatDenegado, vis] = await Promise.all([
    fuentes().entradaTablero(tenantId, ahora),
    fuentes().escalacionesAbiertas(tenantId, TOPE_TAREAS + 1, { rol })
      .then((l) => {
        const legibles = l && l.filter((t) => rolPuedeLeerTarea(rol, t));
        return { tareas: legibles && legibles.slice(0, TOPE_TAREAS), hayMas: (legibles?.length ?? 0) > TOPE_TAREAS, conError: false };
      })
      .catch((e) => {
        logger.warn('viajes_en_vivo.tareas_sin_leer', { tenantId, err: e instanceof Error ? e.message : String(e) });
        return { tareas: null, hayMas: false, conError: true };
      }),
    contarViajesEnCurso(tenantId, 'viajes_en_vivo.contarEnCurso'),
    apiDenegadaPorPerfil(tenantId, '/api/dashboard/chat'),
    getT('vis_operacion'),
  ]);
  const terminalId = sp.terminal && UUID.test(sp.terminal) && entrada.terminales.some((t) => t.id === sp.terminal) ? sp.terminal : '';
  const clienteId = sp.cliente && UUID.test(sp.cliente) && entrada.clientes.some((c) => c.id === sp.cliente) ? sp.cliente : '';
  const soloExcepciones = sp.vista === 'excepciones';
  const tablero = armarTableroViajes({ ...entrada, filtros: { terminalId: terminalId || null, clienteId: clienteId || null, soloExcepciones } });
  // Viajes en curso que existen pero el tablero del conductor aún no sigue: la pantalla lo dice, no niega el viaje. Con filtros activos no se afirma.
  const sinSeguimiento = !terminalId && !clienteId && !soloExcepciones && typeof totalEnCurso === 'number' ? Math.max(0, totalEnCurso - tablero.filas.length) : 0;

  const ocultos: Record<string, string> = {};
  if (sp.tenant) ocultos.tenant = sp.tenant;
  if (sp.rol) ocultos.rol = sp.rol;
  const puedeAtender = puedeAsignar(rol);
  // MX-006: la caja habla con /api/dashboard/chat; bajo un perfil que lo niega (cinco_agentes) ese POST da 403, asi que no se monta.
  const conChat = !chatDenegado;

  async function atender(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    // Dos candados: la ruta y la acción (una acción de servidor es un endpoint, no un botón).
    if (!puedeVerRuta(s.rol, RUTA) || !puedeAsignar(s.rol)) return;
    const id = String(fd.get('id') ?? '');
    if (!UUID.test(id)) return;
    // A37-S21-05: el rol se aplica a LA FILA (no solo al pintar la lista) y el resultado se le dice a quien pulsó:
    // si otra persona ya la cerró, su nota no se pierde en silencio.
    // F124: se busca por su id, no dentro de una lista con tope: ahí una tarea vieja parecía «ya atendida».
    const leida = await leerONull('dashboard.viajes_en_vivo.sin_escalaciones_abiertas', async () => ({ fila: await fuentes().escalacionAbierta(s.tenantId, id) }));
    const fila = leida?.fila;
    let motivo: string | null = null;
    if (!leida) motivo = 'no_se_pudo';
    else if (!fila) motivo = 'ya_atendida';
    else if (!rolPuedeLeerTarea(s.rol, fila)) motivo = 'sin_permiso';
    else {
      const ok = await fuentes().atenderEscalacion(s.tenantId, id, { usuarioId: s.userId, nota: limpiarResumen(String(fd.get('nota') ?? '')) || null });
      if (!ok) motivo = 'ya_atendida';
    }
    revalidatePath(RUTA);
    if (motivo) redirect(`${RUTA}?${new URLSearchParams({ ...ocultos, atencion: motivo }).toString()}`);
  }

  return (
    <>
      <VistaViajesEnVivo t={tx} vis={vis}
        tablero={tablero}
        filtros={{ terminalId, clienteId, soloExcepciones }}
        catalogo={{ terminales: entrada.terminales, clientes: entrada.clientes }}
        accionUrl={RUTA}
        ocultos={ocultos}
        sinSeguimiento={sinSeguimiento}
        totalEnCurso={totalEnCurso}
        idioma={idioma}
        pregunta={conChat ? <PreguntaAlAsistente tenantParam={sp.tenant ?? null} /> : null}
        tareas={<TareasAbiertas t={tx} tareas={tareas} hayMas={hayMasTareas} errorLectura={tareasConError} aviso={sp.atencion ?? null} accion={puedeAtender ? atender : null} ocultos={ocultos} />}
        // A quién le llega el aviso de una tarea nueva (apagado por defecto): solo el dueño decide quién recibe los correos de la flota.
        notificaciones={puedeAdministrar(rol) ? (
          <Bloque mensaje={tx('op.no_se_pudo_leer_la_configuracion')} esqueleto={<EsqTabla filas={4} />}>
            <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="orquestador" />
          </Bloque>
        ) : null}
      />
    </>
  );
}
