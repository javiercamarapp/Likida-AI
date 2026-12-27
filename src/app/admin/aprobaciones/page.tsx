import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { leerONull } from '@/lib/observability/leer_o_null';
import { requireSuperadmin } from '@/lib/auth/guard';
import {
  bandejaPendiente, aprobadasSinEnviar, ultimasResueltas,
  rebotesRecientes, correosSuprimidos,
  aprobarPieza, rechazarPieza, enviarPiezaPorCorreo, liberarEnvioAmbiguo,
} from '@/lib/likida/agentes/cola';
import { contarVencidas, DIAS_VENCIDA_POR_OMISION, vaciarVencidas, leerResumenBandeja, normalizarParametros } from '@/lib/admin/cola-aprobacion';
import { conteoDeFuente, getBandejaEscalaciones, type BandejaEscalaciones, type FuenteEscalacion } from '@/lib/admin/escalaciones';
import { fechaHoraMx } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { ahoraMs } from '@/lib/saludo';
import { BotonEnlace, Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Rejilla, Tabla, Tarjeta, Vacio } from '@/app/ui-proto/piezas';
import { mensajeDeFalla } from '../mensaje-falla';
import { BotonCapa } from '../bo/capas-bo';
import { CifraBo } from '../bo/cifra-bo';
import { conParams, PestanasBo, uno, type ParamsPagina } from '../bo/piezas-bo';
import { FormaPieza, FormaEnvio, FormaLiberarAmbiguo, type ResultadoPieza } from './forma-pieza';
import { RebotesYBajas } from './rebotes';
import { TOPE_POR_CONFIRMAR } from './tope-por-confirmar';
import { listarRespuestasPendientes } from '@/lib/correo/respuesta_pendiente';
import { decidirRespuestaPendiente, type DecisionRespuesta } from '@/lib/correo/respuesta_pendiente_decidir';
import { LimpiezaLote, type ResultadoConteo, type ResultadoVaciado } from './lote';
import { leerEsperadas, leerParametrosLote } from './lote-parametros';
import '../bo/bo.css';

export const dynamic = 'force-dynamic';

const BASE = '/admin/aprobaciones';

/** Las escalaciones abiertas de todas las fuentes; sin dato si alguna no se pudo leer (nunca una suma a medias). */
function escalacionesAbiertas(b: BandejaEscalaciones | null): number | null {
  if (!b) return null;
  let suma = 0;
  for (const f of Object.keys(b.fuentes) as FuenteEscalacion[]) {
    const c = b.fuentes[f].error === null ? conteoDeFuente(f, b.conteos) : null;
    if (c === null) return null;
    suma += c;
  }
  return suma;
}

/**
 * Bandeja · Por decidir (prototipo `bo-aprobaciones`): lo que los agentes redactaron y no sale sin una persona. Tres listas en una sola página:
 * pendientes, aprobadas por enviar (el envío es OTRO clic, con su candado contra el doble clic) e historial. «Monto por aprobar» del prototipo
 * no existe: la cola es de correos y mensajes, no de dinero.
 */
export default async function PaginaAprobaciones({ searchParams }: { searchParams: Promise<ParamsPagina> }) {
  const { t } = await getT('admin_inicio');
  const { t: td } = await getT('admin_dinero');
  const { t: tb } = await getT('admin_bo');
  await requireSuperadmin();
  const sp = (await searchParams) ?? {};
  const ahora = ahoraMs();

  // Cada lectura cae POR SU LADO: la urgente caída no esconde la normal ni al revés, y «no se pudo leer» jamás se pinta como «no hay nada».
  const [urgente, normal, porEnviar, resueltas, rebotes, suprimidos, porConfirmar, estadoBandeja, vencidas, escalaciones] = await Promise.all([
    leerONull('admin.aprobaciones.sin_urgentes', bandejaPendiente('urgente')),
    leerONull('admin.aprobaciones.sin_normales', bandejaPendiente('normal')),
    leerONull('admin.aprobaciones.sin_por_enviar', aprobadasSinEnviar()),
    leerONull('admin.aprobaciones.sin_resueltas', ultimasResueltas(8)),
    leerONull('admin.aprobaciones.sin_rebotes', rebotesRecientes(15)),
    leerONull('admin.aprobaciones.sin_suprimidos', correosSuprimidos(25)),
    leerONull('admin.aprobaciones.sin_por_confirmar', listarRespuestasPendientes(TOPE_POR_CONFIRMAR)),
    leerResumenBandeja(ahora),
    leerONull('admin.aprobaciones.sin_vencidas', contarVencidas({ dias: DIAS_VENCIDA_POR_OMISION })),
    leerONull('admin.aprobaciones.sin_escalaciones', getBandejaEscalaciones(ahora)),
  ]);

  async function accionResolver(_previo: ResultadoPieza, fd: FormData): Promise<ResultadoPieza> {
    'use server';
    const { t } = await getT('admin_inicio');
    const s = await requireSuperadmin();
    const id = String(fd.get('pieza') ?? '');
    const operacion = String(fd.get('operacion') ?? '');
    try {
      if (operacion === 'aprobar') {
        const edicion = String(fd.get('cuerpoEditado') ?? '').trim();
        // A37-S05-08: con el modo edición activo el campo SÍ viaja; si llega vacío NO se aprueba el
        // borrador original (el operador pudo borrarlo para neutralizar el correo): se rechaza con error.
        if (fd.has('cuerpoEditado') && !edicion) {
          return { error: t('aprobaciones.el_cuerpo_editado_esta') };
        }
        await aprobarPieza(id, s.userId, edicion || undefined);
        revalidatePath('/admin/aprobaciones');
        return { ok: edicion ? t('aprobaciones.aprobada_con_tu_edicion') : t('aprobaciones.aprobada_tal_cual_el') };
      }
      if (operacion === 'rechazar') {
        await rechazarPieza(id, s.userId, String(fd.get('motivo') ?? ''));
        revalidatePath('/admin/aprobaciones');
        return { ok: t('aprobaciones.rechazada_con_motivo_quedo') };
      }
      return { error: t('aprobaciones.esa_operacion_no_existe') };
    } catch (e) {
      return { error: await mensajeDeFalla(e, operacion === 'rechazar' ? 'verbo.apr_rechazar_pieza' : 'verbo.apr_aprobar_pieza') };
    }
  }

  async function accionEnviar(_previo: ResultadoPieza, fd: FormData): Promise<ResultadoPieza> {
    'use server';
    const { t } = await getT('admin_inicio');
    const s = await requireSuperadmin();
    try {
      const r = await enviarPiezaPorCorreo(String(fd.get('pieza') ?? ''), s.userId);
      revalidatePath('/admin/aprobaciones');
      return { ok: t('aprobaciones.enviada_a_resend_la', { destinatario: r.destinatario, providerId: r.providerId }) };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.apr_enviar_pieza') };
    }
  }

  // A36-R11-01: salida del callejón del envío ambiguo. Quien aprieta el botón
  // afirma que verificó en Resend que el correo NO salió.
  async function accionLiberar(_previo: ResultadoPieza, fd: FormData): Promise<ResultadoPieza> {
    'use server';
    const { t } = await getT('admin_inicio');
    const s = await requireSuperadmin();
    try {
      const r = await liberarEnvioAmbiguo(String(fd.get('pieza') ?? ''), s.userId);
      revalidatePath('/admin/aprobaciones');
      return r.reservaLiberada
        ? { ok: t('aprobaciones.liberada_vuelve_a_aprobadas') }
        : { ok: t('aprobaciones.liberada_pero_no_se') };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.apr_liberar_envio') };
    }
  }

  // 1060: la respuesta de campaña cuyo remitente no se pudo comprobar la decide una persona.
  async function accionRespuesta(_previo: ResultadoPieza, fd: FormData): Promise<ResultadoPieza> {
    'use server';
    const { t } = await getT('admin_inicio');
    const s = await requireSuperadmin();
    const hecho: Record<DecisionRespuesta, string> = {
      dar_de_baja: t('aprobaciones_rebotes.baja_hecha'), es_real: t('aprobaciones_rebotes.real_hecha'), descartar: t('aprobaciones_rebotes.descartada'),
    };
    const decision = String(fd.get('decision') ?? '');
    if (!Object.hasOwn(hecho, decision)) return { error: t('aprobaciones.esa_operacion_no_existe') };
    try {
      const estaba = await decidirRespuestaPendiente(String(fd.get('respuesta') ?? ''), decision as DecisionRespuesta, s.userId);
      revalidatePath('/admin/aprobaciones');
      return { ok: estaba ? hecho[decision as DecisionRespuesta] : t('aprobaciones_rebotes.ya_no_estaba') };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.apr_decidir_respuesta') };
    }
  }

  // ── Vaciado por lotes (auditoría admin, P0). Contar NO escribe; ejecutar re-cuenta y se niega si la cifra cambió. ──
  async function accionContarLote(_previo: ResultadoConteo, fd: FormData): Promise<ResultadoConteo> {
    'use server';
    await requireSuperadmin();
    try {
      const params = leerParametrosLote(fd);
      normalizarParametros(params); // rechaza 0 días, límites absurdos y tipos mal formados antes de tocar la base
      const resumen = await contarVencidas(params);
      return {
        resumen,
        entrada: { dias: String(fd.get('dias') ?? ''), limite: String(fd.get('limite') ?? ''), tipos: String(fd.get('tipos') ?? '') },
      };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.apr_contar_vencidas') };
    }
  }

  async function accionVaciarLote(_previo: ResultadoVaciado, fd: FormData): Promise<ResultadoVaciado> {
    'use server';
    const { t } = await getT('admin_inicio');
    const s = await requireSuperadmin();
    try {
      const params = leerParametrosLote(fd);
      normalizarParametros(params);
      const esperadas = leerEsperadas(fd);
      if (esperadas === null) return { error: t('aprobaciones.falta_la_cifra_contada') };
      // Re-cuenta en el servidor: si la bandeja cambió desde que se contó, NO se ejecuta a ciegas.
      const ahora = await contarVencidas(params);
      if (ahora.enElLote !== esperadas) {
        return { error: t('aprobaciones.la_bandeja_cambio_contaste', { esperadas, enElLote: ahora.enElLote }) };
      }
      const r = await vaciarVencidas(s.userId, { ...params, dryRun: false });
      revalidatePath('/admin/aprobaciones');
      const resto = r.restantes > 0 ? t('aprobaciones.quedan_vencidas_para_otro', { restantes: r.restantes }) : '';
      const bitacora = r.bitacoraEscrita === false ? t('aprobaciones.ojo_el_lote_se') : t('aprobaciones.quedo_firmado_en_la');
      return { ok: t('aprobaciones.archivadas_piezas_vencidas', { resueltas: r.resueltas, resto, bitacora }) };
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.apr_archivar_vencidas') };
    }
  }

  const leidas = [...(urgente ?? []), ...(normal ?? [])];
  const completa = urgente !== null && normal !== null;
  // El total exacto lo cuenta la base; si solo falló ese conteo, vale el de las listas (que vienen acotadas) cuando se leyeron las dos.
  const pendientes = estadoBandeja?.pendientes ?? (completa ? leidas.length : null);
  const tipos = [...new Set(leidas.map((p) => p.tipo))].sort();
  const tipo = tipos.includes(uno(sp.tipo)) ? uno(sp.tipo) : null;
  const visibles = tipo ? leidas.filter((p) => p.tipo === tipo) : leidas;
  const abiertas = escalacionesAbiertas(escalaciones);
  const sd = tb('comun.sin_dato');
  const noLeido = tb('comun.no_se_pudo_leer');

  return (
    <>
      <EncabezadoPagina
        titulo={tb('ban.titulo')} sub={tb('ban.sub')}
        acciones={(
          <>
            <BotonCapa texto={porConfirmar?.length ? `${tb('ban.rebotes')} (${porConfirmar.length})` : tb('ban.rebotes')} titulo={tb('ban.rebotes')} tipo="cajon" icono="mail"><RebotesYBajas rebotes={rebotes} suprimidos={suprimidos} porConfirmar={porConfirmar} decidir={accionRespuesta} t={t} /></BotonCapa>
            <BotonCapa texto={tb('ban.vaciar')} titulo={tb('ban.vaciar')} icono="trash" ancho={560}>
              <LimpiezaLote contar={accionContarLote} vaciar={accionVaciarLote} bandeja={estadoBandeja ?? null} />
            </BotonCapa>
          </>
        )}
      />
      <PestanasBo grupo="bandeja" activa={BASE} conteos={{ [BASE]: pendientes, '/admin/escalaciones': abiertas }} t={tb} />

      <FilaKpi columnas={3}>
        <Kpi icono="box" tono="dark" etiqueta={tb('ban.pendientes')} valor={<CifraBo valor={pendientes} sinDato={sd} />}
          sub={pendientes === null ? noLeido : urgente?.length ? t('aprobaciones.kpi_n_urgentes', { n: urgente.length }) : tb('ban.pendientes_sub')} />
        <Kpi icono="clock" etiqueta={tb('ban.vencidas')} valor={<CifraBo valor={vencidas?.vencidas} sinDato={sd} />} sub={vencidas ? tb('ban.vencidas_sub', { n: DIAS_VENCIDA_POR_OMISION }) : noLeido} />
        <Kpi icono="flag" etiqueta={tb('ban.escalaciones')} valor={<CifraBo valor={abiertas} sinDato={sd} />} sub={abiertas === null ? noLeido : tb('ban.escalaciones_sub')} href="/admin/escalaciones" />
      </FilaKpi>

      {estadoBandeja?.frenaAlRunner ? (
        <div className="card soft mt" role="alert"><div className="card-b row"><Insignia tono="alerta">{tb('ban.frena')}</Insignia><span className="muted sp">{tb('ban.frena_sub')}</span></div></div>
      ) : null}

      {tipos.length > 1 ? (
        <div className="toolbar mt">
          <Chips etiqueta={tb('comun.filtros')} items={[
            { href: conParams(BASE, sp, { tipo: null }), nombre: tb('comun.todas'), activo: tipo === null },
            ...tipos.map((x) => ({ href: conParams(BASE, sp, { tipo: x }), nombre: x, activo: tipo === x })),
          ]} />
        </div>
      ) : null}

      <h2 className="bo-h2">{tb('ban.pendientes')}{pendientes ? <Insignia tono="contador">{pendientes}</Insignia> : null}</h2>
      {!completa ? (
        <div className="card soft mb" role="alert"><div className="card-b row"><Insignia tono="critico">{noLeido}</Insignia><span className="muted sp">{t('aprobaciones.no_se_pudo_leer')}</span><BotonEnlace href={BASE} tam="sm" icono="refresh">{tb('comun.reintentar')}</BotonEnlace></div></div>
      ) : null}
      {visibles.length > 0
        ? <Rejilla cols="g2">{visibles.map((p) => <FormaPieza key={p.id} pieza={p} accion={accionResolver} />)}</Rejilla>
        : completa ? <Tarjeta><Vacio titulo={tb('ban.nada')} sub={tb('ban.nada_sub')} icono="checkc" /></Tarjeta> : null}

      {/* LA COLA DE SALIDA: aprobada no es enviada. Sale la versión final, y que Resend acepte no quiere decir que el prospecto recibió. */}
      {porEnviar === null ? (
        <><h2 className="bo-h2">{tb('ban.por_enviar')}</h2><Tarjeta><Vacio titulo={t('aprobaciones.no_se_pudo_leer_2')} icono="alert" /></Tarjeta></>
      ) : porEnviar.length > 0 ? (
        <><h2 className="bo-h2">{tb('ban.por_enviar')}</h2><Rejilla cols="g2">{porEnviar.map((p) => <FormaEnvio key={p.id} pieza={p} accion={accionEnviar} />)}</Rejilla></>
      ) : null}

      <h2 className="bo-h2">{tb('ban.historial')}</h2>
      <Tarjeta variante="flush" etiqueta={tb('ban.historial')}>
        {resueltas === null ? <Vacio titulo={t('aprobaciones.no_se_pudo_leer_3')} icono="alert" /> : (
          <Tabla
            etiqueta={tb('ban.historial')}
            columnas={[{ titulo: tb('ban.col_fecha') }, { titulo: tb('ban.col_tipo') }, { titulo: tb('ban.col_asunto') }, { titulo: tb('ban.col_decision') }]}
            vacio={{ titulo: tb('ban.sin_historial'), icono: 'clock' }}
            filas={resueltas.map((p) => ({
              clave: p.id,
              celdas: [
                fechaHoraMx(p.creadoEn), p.tipo,
                <span key="a">{p.titulo}{p.resueltoPorEmail ? <span className="muted sm"> · {td('neg5.ap_por', { email: p.resueltoPorEmail })}</span> : null}</span>,
                <span key="d">
                  <Insignia tono={p.estado === 'aprobado' ? 'ok' : 'gris'}>
                    {p.estado === 'aprobado' ? (p.cuerpoFinal ? t('aprobaciones.aprobada_con_edicion') : t('aprobaciones.aprobada')) : td('neg5.ap_rechazada')}
                  </Insignia>
                  {/* La inconsistencia VISIBLE: enviada estampada sin prueba del proveedor (el proceso murió entre envío y guardado). */}
                  {p.enviadoEn ? <span className="muted sm"> {p.providerMessageId ? td('neg5.ap_enviada_el', { fecha: fechaHoraMx(p.enviadoEn) }) : t('aprobaciones.enviada_sin_prueba_del')}</span> : null}
                  {/* A36-R11-01: el motivo («AMBIGUO… verificar en Resend») se ve también con enviado_en puesto, y hay salida. */}
                  {p.enviadoEn && !p.providerMessageId && p.envioError ? <span className="muted sm"> {p.envioError}</span> : null}
                  {p.enviadoEn && !p.providerMessageId && p.envioError?.startsWith('AMBIGUO') ? <FormaLiberarAmbiguo pieza={p} accion={accionLiberar} /> : null}
                  {!p.enviadoEn && p.envioError ? <span className="muted sm"> {t('aprobaciones.envio_fallo_reintentable')}</span> : null}
                </span>,
              ],
            }))}
          />
        )}
      </Tarjeta>
    </>
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('ban.titulo') };
}
