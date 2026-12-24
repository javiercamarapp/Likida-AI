import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { puedeAdministrar } from '@/lib/auth/permisos';
import { MENSAJE_FLOTA_CAMBIO, resolverTenantAtado, resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { fechaHoraEnZona, numero, TZ_MX } from '@/lib/formato';
import { logger } from '@/lib/logger';
import { zonaOCdmx } from '@/lib/likida/conductor/config';
import { armarListaConv, ESTADOS_CONV, mensajeOficinaAlDia, type EstadoConv } from '@/lib/likida/conductor/conversaciones';
import { leerConversacion, leerListaConversaciones, MINUTOS_PERSONA_ATENDIENDO, type DatosConversacion } from '@/lib/likida/conductor/repo_conversaciones';
import {
  cambiarInterruptorOficina, evaluarRespuesta, MAX_TEXTO_AL_OPERADOR, responderAlOperador, type ContextoRespuesta, type ErrorRespuesta,
} from '@/lib/likida/conductor/responder';
import { emailDeUsuario } from '@/lib/likida/conductor/trabajo';
import { leerCatalogosFiltro } from '@/lib/likida/conductor/repo_validacion';
import { getZonaHorariaTenant } from '@/lib/likida/repo';
import { ahoraMs } from '@/lib/saludo';
import type { ResultadoUI } from '@/app/dashboard/agentes/piezas';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { VistaConversaciones } from './vista';
import type { PropsResponder } from './responder-forma';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('agentes');
  return { title: t('cop.titulo') };
}

export const dynamic = 'force-dynamic';

const RUTA = '/dashboard/agentes/conductores/conversaciones';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Quién hace la acción: la flota es la que se pintó; el rol y la persona salen de su sesión. Un texto = por qué no. */
async function contextoAccion(sp: { vista?: string; tenant?: string; rol?: string }, tenantId: string): Promise<ContextoRespuesta | string> {
  const s = await resolverTenantAtado(RUTA, sp, tenantId);
  if (!s) return MENSAJE_FLOTA_CAMBIO;
  if (!puedeVerRuta(s.rol, RUTA)) return (await getT('agentes')).t('cop.resp.no.sin_permiso');
  return { tenantId: s.tenantId, rol: s.rol, usuarioId: s.userId, email: await leerONull('conversaciones.sin_correo_de_quien_firma', () => emailDeUsuario(s.userId)) };
}

function textoError(t: Awaited<ReturnType<typeof getT<'agentes'>>>['t'], motivo: ErrorRespuesta): string {
  return motivo === 'texto_largo' ? t('cop.resp.no.texto_largo', { n: numero(MAX_TEXTO_AL_OPERADOR) }) : t(`cop.resp.no.${motivo}`);
}

/**
 * Conversaciones con operadores: el chat del agente con cada operador (avisos, respuestas con su hora, validación contra la
 * ubicación y escalaciones), con los que NO responden arriba. La persona autorizada le responde desde el hilo (1044, apagado por omisión): las
 * compuertas viven en `conductor/responder.ts`. Cero pesos (área `operacion`).
 */
export default async function PaginaConversaciones({ searchParams }: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string; estado?: string; terminal?: string; chofer?: string; viaje?: string }>;
}) {
  const sp = await searchParams;
  const tr = await getT('agentes');
  const { t: tx } = tr;
  const { tenantId, rol, userId } = await resolverTenantEfectivo(RUTA, sp);
  if (!puedeVerRuta(rol, RUTA)) redirect('/dashboard');

  const uuidONada = (v: string | undefined) => (v && UUID.test(v) ? v.toLowerCase() : '');
  const filtros = {
    estado: ((ESTADOS_CONV as readonly string[]).includes(sp.estado ?? '') ? sp.estado : '') as EstadoConv | '',
    terminalId: uuidONada(sp.terminal), operadorId: uuidONada(sp.chofer),
  };
  const seleccion = uuidONada(sp.viaje);

  const zona = await getZonaHorariaTenant(tenantId).then(zonaOCdmx).catch(() => null) ?? TZ_MX;
  const catalogos = await leerONull('dashboard.conversaciones.sin_catalogos', () => leerCatalogosFiltro(tenantId));
  let filas: ReturnType<typeof armarListaConv> = [];
  let hayMas = false;
  let error: string | null = null;
  try {
    const datos = await leerListaConversaciones(tenantId, { terminalId: filtros.terminalId || undefined, operadorId: filtros.operadorId || undefined });
    filas = armarListaConv(datos.viajes, datos.hitos, new Date(ahoraMs()));
    hayMas = datos.hayMas;
  } catch (e) {
    logger.error('conversaciones.lista_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    error = tx('cop.lista.error');
  }

  let hilo: DatosConversacion | null = null;
  let hiloError = false;
  if (seleccion && !error) {
    try { hilo = await leerConversacion(tenantId, seleccion); } catch (e) {
      hiloError = true;
      logger.error('conversaciones.hilo_fallo', { tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }

  async function responder(fd: FormData): Promise<ResultadoUI> {
    'use server';
    const { t } = await getT('agentes');
    const ctx = await contextoAccion(sp, tenantId);
    if (typeof ctx === 'string') return { ok: false, error: ctx };
    const r = await responderAlOperador(ctx, fd);
    revalidatePath(RUTA);
    return r.ok ? { ok: true, mensaje: t('cop.resp.ok') } : { ok: false, error: textoError(t, r.motivo) };
  }

  async function cambiarInterruptor(fd: FormData): Promise<ResultadoUI> {
    'use server';
    const { t } = await getT('agentes');
    const ctx = await contextoAccion(sp, tenantId);
    if (typeof ctx === 'string') return { ok: false, error: ctx };
    const responde = fd.get('responde') === 'si';
    const r = await cambiarInterruptorOficina(ctx, responde);
    revalidatePath(RUTA);
    return r.ok ? { ok: true, mensaje: t(responde ? 'cop.resp.encendido_ok' : 'cop.resp.apagado_ok') } : { ok: false, error: textoError(t, r.motivo) };
  }

  let respuesta: PropsResponder | null = null;
  if (hilo) {
    const ahora = new Date(ahoraMs());
    const estado = await evaluarRespuesta({ tenantId, rol, usuarioId: userId, email: null }, hilo.viaje.id, ahora);
    respuesta = {
      viajeId: hilo.viaje.id, estado, hasta: estado.puede && estado.expiraEn ? fechaHoraEnZona(new Date(estado.expiraEn), zona) : null,
      puedeConfigurar: puedeAdministrar(rol), maximo: MAX_TEXTO_AL_OPERADOR, minutosPausa: MINUTOS_PERSONA_ATENDIENDO,
      enCola: (hilo.oficina ?? []).some((m) => mensajeOficinaAlDia(m, ahora).estado === 'en_cola'), responder, cambiarInterruptor,
    };
  }

  const ocultos: Record<string, string> = {};
  if (sp.tenant) ocultos.tenant = sp.tenant; else if (sp.vista) ocultos.vista = sp.vista;
  if (sp.rol) ocultos.rol = sp.rol;

  return (
    <VistaConversaciones
      pestanas={<PestanasAgente ficha="conductores" activa="conversaciones" sp={sp} rol={rol} tenantId={tenantId} />} filtros={filtros} catalogos={catalogos} filas={filas} hayMas={hayMas} error={error}
      seleccion={seleccion} hilo={hilo} hiloError={hiloError} ocultos={ocultos} zonaHoraria={zona} tr={tr} respuesta={respuesta} />
  );
}
