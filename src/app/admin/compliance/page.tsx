import type { Metadata } from 'next';
import { revalidatePath } from 'next/cache';
import { requireSuperadmin } from '@/lib/auth/guard';
import { resolverSolicitudArco } from '@/lib/likida/repo';
import { fechaMx, hoyMx, numero } from '@/lib/formato';
import { ahoraMs } from '@/lib/saludo';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { traerTodo, conteo } from '@/lib/likida/pg';
import { logger } from '@/lib/logger';
import { getSolicitudesArcoPendientes } from '@/lib/admin/escalaciones';
import { agregarDiasHabiles } from '@/lib/admin/dias-habiles';
import { diasHabilesEntre } from '@/lib/backoffice/periodo';
import { mensajeDeFalla } from '../mensaje-falla';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { BotonEnlace, Chips, EncabezadoPagina, FilaKpi, Insignia, Kpi, Tabla, Tarjeta, Vacio, type TonoInsignia } from '@/app/ui-proto/piezas';
import { listarClientesAprobados, listarClientesPendientes } from '@/lib/mcp/oauth';
import { getEventosSeguridad, resumenEventosSeguridad } from '@/lib/seguridad/eventos';
import { coberturaEventosSeguridad } from '@/lib/seguridad/cobertura';
import { opcionesBitacora } from '@/lib/admin/bitacora';
import { leerONull } from '@/lib/observability/leer_o_null';
import { CampoArea, FormaBo } from '../bo/campos';
import { CifraBo } from '../bo/cifra-bo';
import { PieBo } from '../bo/pie-bo';
import { PestanasBo } from '../bo/piezas-bo';
import { BloqueApps, BloqueAppsAprobadas } from './bloque-apps';
import { BloqueSeguridad } from './bloque-seguridad';
import { decidirYAnotar, limpiarYAnotar } from './decidir';
import '../bo/bo.css';
import { getT } from '@/lib/i18n/servidor';
import { type TSistema, T_SISTEMA_ES } from '@/lib/i18n/sistema_tr';

export const dynamic = 'force-dynamic';

const etiquetaTipo = (t: TSistema = T_SISTEMA_ES): Record<string, string> => ({
  acceso: t('compliance.acceso'), rectificacion: t('compliance.rectificacion'), cancelacion: t('compliance.cancelacion'), oposicion: t('compliance.oposicion'),
});
/** El estado de la solicitud como chip: resuelta en verde, pendiente en ámbar, improcedente en neutro. Un estado fuera del catálogo se
 *  pinta crudo en neutro: visible, no roto. */
const chipArco = (t: TSistema = T_SISTEMA_ES): Record<string, { tono: TonoInsignia; etiqueta: string }> => ({
  recibida: { tono: 'alerta', etiqueta: t('compliance.recibida') },
  en_proceso: { tono: 'alerta', etiqueta: t('compliance.en_proceso') },
  resuelta: { tono: 'ok', etiqueta: t('compliance.resuelta') },
  improcedente: { tono: 'gris', etiqueta: t('compliance.improcedente') },
});

/**
 * Compliance y datos — la flota ve sus solicitudes ARCO (registradas cuando un operador escribe PRIVACIDAD por WhatsApp) y responde la
 * que le toca. AUDITORÍA 14: las solicitudes se registraban pero nadie podía verlas; la responsable obligada a contestar en 20 días
 * hábiles (LFPDPPP art. 31) estaba ciega.
 *
 * Lo pendiente va en tarjetas con su formulario DENTRO (cada respuesta se envía tal cual al titular), lo ya resuelto en una tabla. Una lectura
 * caída se dice; no se pinta como «sin solicitudes». Aquí viven además las obligaciones, los eventos de seguridad (antes «Incidentes») y las apps
 * que piden acceso (antes «Apps con acceso»), cada una en su vista (`?vista=`).
 */
export default async function CompliancePage({ searchParams }: { searchParams: Promise<{ pagina?: string; vista?: string }> }) {
  const { t, tp, idioma } = await getT('admin_sistema');
  const { t: tb } = await getT('admin_bo');
  // A39-S05-01/S06-01: puerta PROPIA en el render (el layout no se re-ejecuta en una petición RSC parcial).
  await requireSuperadmin();
  async function accionResolver(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    const { t } = await getT('admin_sistema');
    await requireSuperadmin();
    const solicitudId = String(fd.get('solicitudId') ?? '');
    const resolucion = String(fd.get('resolucion') ?? '').trim();
    if (!solicitudId) return { error: t('compliance.falta_la_solicitud') };
    if (resolucion.length < 5) return { error: t('compliance.escribe_la_respuesta_que_se_entrega') };
    // El tenant: la solicitud se resuelve bajo la flota responsable. Se busca
    // el tenant de la solicitud para no depender del orden del listado.
    //
    // ADM-10 (auditoría 24, MEDIO): el `error` de esta lectura se descartaba
    // — una base caída y una solicitud inexistente se pintaban con el MISMO
    // mensaje ("La solicitud no existe."), que es "fallar cerrado" pero
    // mintiendo sobre el porqué: quien lo lee busca la solicitud a mano y no
    // la encuentra porque la lectura ni siquiera corrió.
    const { data: sol, error: errSol } = await supabaseAdmin().from('solicitud_arco').select('tenant_id').eq('id', solicitudId).maybeSingle();
    if (errSol) return { error: t('compliance.no_se_pudo_leer_la_solicitud', { message: errSol.message }) };
    if (!sol?.tenant_id) return { error: t('compliance.la_solicitud_no_existe') };
    let r: { enviada: boolean; error?: string };
    try {
      r = await resolverSolicitudArco(sol.tenant_id as string, solicitudId, resolucion);
    } catch (e) {
      return { error: await mensajeDeFalla(e, 'verbo.cmp_resolver_solicitud') };
    }
    revalidatePath('/admin/compliance');
    // A37-S05-04: el resultado del envío NO se descarta — la pantalla no
    // afirma un WhatsApp que no salió (mismo texto que /dashboard/arco).
    return r.enviada
      ? { ok: t('compliance.solicitud_resuelta_y_la_respuesta_se') }
      : { ok: t('compliance.solicitud_resuelta_la_respuesta_no_se', { v: r.error ? ` (${r.error})` : '' }) };
  }

  async function accionAprobar(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    return decidirYAnotar('aprobado', fd);
  }
  async function accionRechazar(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
    'use server';
    return decidirYAnotar('rechazado', fd);
  }
  async function accionLimpiar(_previo: ResultadoAccion, _fd: FormData): Promise<ResultadoAccion> {
    'use server';
    return limpiarYAnotar();
  }

  let lectura: { solicitudes: SolicitudArcoPanel[]; pendientesVencen: number } | null;
  try {
    lectura = await datosDeCompliance();
  } catch (e) {
    logger.error('admin.compliance', { err: e instanceof Error ? e.message : String(e) });
    lectura = null;
  }
  const solicitudes = lectura?.solicitudes ?? [];
  // Lo más próximo a vencer primero (el plazo legal es lo que ordena el trabajo).
  const pendientes = solicitudes.filter((s) => s.estado === 'recibida' || s.estado === 'en_proceso').sort((a, b) => a.venceEn.localeCompare(b.venceEn));
  const resueltas = solicitudes.filter((s) => s.estado !== 'recibida' && s.estado !== 'en_proceso');
  // AUDITORÍA 15, CRÍTICO: la pantalla vive en /admin (superadmin), cuyo tenant de sesión es null — filtrar por tenant dejaba la
  // pantalla SIEMPRE vacía. El superadmin ve TODAS las flotas, con la flota en cada solicitud.
  const hoy = hoyMx(new Date(ahoraMs()));
  const sp = (await searchParams) ?? {};
  const vista: VistaCompliance = VISTAS.find((v) => v === sp.vista) ?? 'pendientes';
  const paginas = Math.max(1, Math.ceil(resueltas.length / POR_PAGINA));
  const pagina = Math.min(paginas, Math.max(1, Number.parseInt(sp.pagina ?? '1', 10) || 1));
  // Las apps por aprobar se cuentan siempre (es un pendiente); los eventos solo se leen en su vista. Cada lectura cae por su lado.
  const apps = await leerONull('admin.mcp_clientes.lectura', () => listarClientesPendientes());
  const aprobadas = vista === 'apps' ? await leerONull('admin.mcp_clientes.aprobadas', () => listarClientesAprobados()) : null;
  const [eventos, resumenEventos, cobertura, opciones] = vista === 'seguridad'
    ? await Promise.all([
      leerONull('admin.seguridad.eventos', () => getEventosSeguridad(50)), leerONull('admin.seguridad.resumen', () => resumenEventosSeguridad()),
      leerONull('admin.seguridad.cobertura', () => coberturaEventosSeguridad()), leerONull('admin.seguridad.nombres', () => opcionesBitacora()),
    ])
    : [null, null, null, null];

  // EL PLAZO LEGAL, POR SOLICITUD (LFPDPPP art. 31: 20 días hábiles para comunicar la determinación). Se cuenta desde la fecha REAL de
  // registro (día de México), con el mismo calendario lunes-viernes que usa el registro (`agregarDiasHabiles`); sin festivos, así que el
  // número es un máximo. `restantes` > 0: quedan; 0: vence hoy; < 0: días hábiles que lleva vencida.
  const plazoDe = (s: SolicitudArcoPanel) => {
    const vence = agregarDiasHabiles(hoyMx(new Date(s.recibidaEn)), DIAS_HABILES_ARCO);
    const restantes = vence >= hoy ? diasHabilesEntre(hoy, vence) : -(diasHabilesEntre(vence, hoy) ?? 0);
    return { vence, restantes };
  };
  const chipPlazo = (s: SolicitudArcoPanel): { tono: TonoInsignia; texto: string } => {
    const { restantes } = plazoDe(s);
    if (restantes === null) return { tono: 'gris', texto: '—' };
    if (restantes < 0) return { tono: 'critico', texto: tp('f4f.arco_vencida_hace', -restantes, { n: -restantes }) };
    if (restantes === 0) return { tono: 'critico', texto: t('f4f.arco_vence_hoy') };
    return { tono: restantes <= 5 ? 'alerta' : 'gris', texto: tp('f4f.arco_quedan', restantes, { n: restantes }) };
  };

  // Las obligaciones salen de lo que la pantalla PUEDE medir con las solicitudes leídas; lo que no tiene flujo construido dice «Sin medición».
  const vencidasN = pendientes.filter((s) => plazoDe(s).vence < hoy).length;
  const ejecutables = pendientes.filter((s) => s.tipo === 'cancelacion' || s.tipo === 'oposicion').length;
  const obligaciones: FilaObligacion[] = [
    { id: 'plazo', obligacion: t('compliance.ob_plazo'), base: t('compliance.ob_plazo_base'), tono: lectura === null ? 'gris' : vencidasN > 0 ? 'critico' : 'ok', estado: lectura === null ? t('compliance.ob_sin_lectura') : vencidasN > 0 ? t('compliance.ob_vencidas', { n: vencidasN }) : t('compliance.ob_al_dia'), detalle: t('compliance.ob_plazo_detalle') },
    { id: 'ejecucion', obligacion: t('compliance.ob_ejecucion'), base: t('compliance.ob_ejecucion_base'), tono: lectura === null ? 'gris' : ejecutables > 0 ? 'alerta' : 'ok', estado: lectura === null ? t('compliance.ob_sin_lectura') : ejecutables > 0 ? t('compliance.ob_por_ejecutar', { n: ejecutables }) : t('compliance.ob_al_dia'), detalle: t('compliance.ob_ejecucion_detalle') },
    { id: 'retencion', obligacion: t('compliance.ob_retencion'), base: 'CFF art. 30', tono: 'gris', estado: t('compliance.ob_sin_medicion'), detalle: t('compliance.ob_retencion_detalle') },
    { id: 'avisos', obligacion: t('compliance.ob_avisos'), base: 'LFPDPPP', tono: 'gris', estado: t('compliance.ob_sin_medicion'), detalle: t('compliance.ob_avisos_detalle') },
  ];
  const href = (v: VistaCompliance) => (v === 'pendientes' ? '/admin/compliance' : `/admin/compliance?vista=${v}`);
  const noLeido = <Tarjeta><Vacio titulo={tb('comun.no_se_pudo_leer')} sub={t('compliance.no_se_pudieron_leer_las_solicitudes_2')} icono="alert" /></Tarjeta>;

  return (
    <>
      <EncabezadoPagina
        titulo={tb('tab.cumplimiento')}
        sub={lectura === null || solicitudes.length === 0
          ? t('f4f.privacidad_apoyo')
          : t('f4f.privacidad_frase', { n: numero(pendientes.length, idioma), vencidas: numero(vencidasN, idioma) })}
      />
      <PestanasBo grupo="salud" activa="/admin/compliance" t={tb} />
      <div className="mb">
        <Chips
          etiqueta={t('compliance.vistas')}
          items={[
            { href: href('pendientes'), nombre: t('compliance.por_responder'), n: lectura === null ? null : pendientes.length, activo: vista === 'pendientes' },
            { href: href('resueltas'), nombre: t('compliance.ya_resueltas'), n: lectura === null ? null : resueltas.length, activo: vista === 'resueltas' },
            { href: href('obligaciones'), nombre: t('compliance.ob_pestana'), activo: vista === 'obligaciones' },
            { href: href('seguridad'), nombre: tb('cum.seguridad'), activo: vista === 'seguridad' },
            { href: href('apps'), nombre: tb('cum.apps'), n: apps?.length ?? null, activo: vista === 'apps' },
          ]}
        />
      </div>

      {vista === 'seguridad' ? (
        <BloqueSeguridad
          eventos={eventos} resumen={resumenEventos} cobertura={cobertura} t={t} tb={tb} idioma={idioma}
          nombres={{ flotas: new Map((opciones?.flotas ?? []).map((f) => [f.id, f.nombre])), personas: new Map((opciones?.personas ?? []).map((u) => [u.id, u.nombre])) }}
        />
      ) : null}
      {vista === 'apps' ? (
        <>
          <BloqueApps pendientes={apps} accionAprobar={accionAprobar} accionRechazar={accionRechazar} t={t} tb={tb} />
          <BloqueAppsAprobadas aprobadas={aprobadas} accionRechazar={accionRechazar} accionLimpiar={accionLimpiar} t={t} tb={tb} />
        </>
      ) : null}

      {vista === 'pendientes' ? (
        lectura === null ? noLeido : (
          <>
            {solicitudes.length > 0 ? (
              <FilaKpi columnas={3}>
                <Kpi icono="mail" etiqueta={t('compliance.por_responder')} valor={<CifraBo valor={pendientes.length} sinDato={tb('comun.sin_dato')} />} />
                <Kpi icono="clock" etiqueta={t('compliance.vencen_pronto')} valor={<CifraBo valor={lectura.pendientesVencen} sinDato={tb('comun.sin_dato')} />} sub={t('compliance.plazo_en_5_dias_habiles_o')} />
                <Kpi icono="checkc" etiqueta={t('compliance.kpi_resueltas')} valor={<CifraBo valor={resueltas.length} sinDato={tb('comun.sin_dato')} />} />
              </FilaKpi>
            ) : null}
            {pendientes.length === 0 ? (
              <Tarjeta titulo={t('compliance.solicitudes_arco')}>
                {solicitudes.length === 0
                  ? <Vacio titulo={t('compliance.ninguna_solicitud_arco_registrada')} sub={t('compliance.cuando_un_operador_escribe_privacidad_por')} icono="shield" />
                  : <Vacio titulo={t('compliance.nada_por_responder')} sub={t('compliance.todas_las_solicitudes_registradas_ya_tienen')} icono="checkc" />}
              </Tarjeta>
            ) : pendientes.map((s) => {
              const chip = chipArco(t)[s.estado] ?? { tono: 'gris' as const, etiqueta: s.estado };
              const plazo = chipPlazo(s);
              return (
                <Tarjeta key={s.id} clase="mb" titulo={`${etiquetaTipo(t)[s.tipo] ?? s.tipo} · ${s.flotaNombre}`} accion={<><Insignia tono={chip.tono}>{chip.etiqueta}</Insignia><Insignia tono={plazo.tono}>{plazo.texto}</Insignia></>}>
                  <dl className="kv mb">
                    <dt>{t('compliance.recibida')}</dt><dd>{fechaMx(s.recibidaEn, idioma)}</dd>
                    <dt>{tb('cum.vence')}</dt><dd>{fechaMx(plazoDe(s).vence, idioma)}</dd>
                    <dt>{tb('cum.titular')}</dt><dd>{s.operadorNombre ?? '—'} <span className="muted sm">{s.titularRef}</span></dd>
                  </dl>
                  {s.tipo === 'cancelacion' || s.tipo === 'oposicion' ? (
                    // A37-S05-04: una cancelación se EJECUTA (anonimiza al titular) y una oposición lleva su propio trámite; ninguna se cierra
                    // con texto. La ejecución real vive en /dashboard/arco.
                    <BotonEnlace href={`/dashboard/arco?tenant=${encodeURIComponent(s.tenantId)}`} tam="sm">
                      {s.tipo === 'cancelacion' ? t('compliance.ejecutar_cancelacion_en_la_bandeja_arco') : t('compliance.atender_la_oposicion_en_la_bandeja')}
                    </BotonEnlace>
                  ) : (
                    <FormaBo accion={accionResolver} boton={t('compliance.responder')}>
                      <input type="hidden" name="solicitudId" value={s.id} />
                      <CampoArea etiqueta={t('compliance.respuesta_al_titular')} name="resolucion" required rows={3} placeholder={t('compliance.que_se_resolvio_y_como')} ayuda={t('compliance.se_envia_tal_cual_por_whatsapp')} />
                    </FormaBo>
                  )}
                </Tarjeta>
              );
            })}
          </>
        )
      ) : null}

      {vista === 'resueltas' ? (
        lectura === null ? noLeido : (
          <Tarjeta variante="flush" etiqueta={t('compliance.ya_resueltas')}>
            <Tabla
              etiqueta={t('compliance.solicitudes_de_derechos_de_los_titulares')}
              columnas={[{ titulo: t('observabilidad.flota') }, { titulo: t('compliance.recibida') }, { titulo: t('compliance.derecho') }, { titulo: t('salud_sistema.estado') }, { titulo: t('compliance.resolucion') }]}
              vacio={{ titulo: t('compliance.aun_no_hay_resueltas'), sub: t('compliance.aparecen_aqui_en_cuanto_se_contesta'), icono: 'shield' }}
              filas={resueltas.slice((pagina - 1) * POR_PAGINA, pagina * POR_PAGINA).map((s) => {
                const chip = chipArco(t)[s.estado] ?? { tono: 'gris' as const, etiqueta: s.estado };
                return {
                  clave: s.id,
                  celdas: [<b key="f">{s.flotaNombre}</b>, fechaMx(s.recibidaEn, idioma), etiquetaTipo(t)[s.tipo] ?? s.tipo, <Insignia key="e" tono={chip.tono}>{chip.etiqueta}</Insignia>, <span key="r" className="bo-dos">{s.resolucion ?? '—'}</span>],
                };
              })}
            />
            <PieBo base="/admin/compliance" params={{ vista: 'resueltas' }} pagina={pagina} paginas={paginas} total={resueltas.length} tamano={POR_PAGINA} clave="pagina" t={tb} />
          </Tarjeta>
        )
      ) : null}

      {vista === 'obligaciones' ? (
        <Tarjeta variante="flush" etiqueta={t('compliance.ob_etiqueta')}>
          <Tabla
            etiqueta={t('compliance.ob_etiqueta')}
            columnas={[{ titulo: t('compliance.ob_col_obligacion') }, { titulo: t('compliance.ob_col_base') }, { titulo: t('salud_sistema.estado') }, { titulo: t('compliance.detalle') }]}
            filas={obligaciones.map((o) => ({ clave: o.id, celdas: [<b key="o">{o.obligacion}</b>, o.base, <Insignia key="e" tono={o.tono}>{o.estado}</Insignia>, <span key="d" className="bo-dos">{o.detalle}</span>] }))}
          />
        </Tarjeta>
      ) : null}
    </>
  );
}

const POR_PAGINA = 25;
/** LFPDPPP art. 31: días hábiles para comunicar la determinación de una solicitud ARCO. */
const DIAS_HABILES_ARCO = 20;

const VISTAS = ['pendientes', 'resueltas', 'obligaciones', 'seguridad', 'apps'] as const;
type VistaCompliance = (typeof VISTAS)[number];
interface FilaObligacion { id: string; obligacion: string; base: string; tono: TonoInsignia; estado: string; detalle: string }

// ── Datos del server component (sin hooks de cliente) ───────────────────────
interface SolicitudArcoPanel {
  id: string; tipo: string; estado: string; titularRef: string; recibidaEn: string;
  venceEn: string; resueltaEn: string | null; resolucion: string | null;
  operadorNombre: string | null; flotaNombre: string; tenantId: string;
}

async function datosDeCompliance(): Promise<{ solicitudes: SolicitudArcoPanel[]; pendientesVencen: number }> {
  const { getSessionTenant } = await import('@/lib/auth/session');
  const s = await getSessionTenant();
  if (!s) return { solicitudes: [], pendientesVencen: 0 };
  // El superadmin ve TODAS las flotas (su tenant es null por diseño). La
  // columna de flota viene del join con tenant.
  const [solicitudes, pendientes] = await Promise.all([
    traerTodo<Record<string, unknown>>(
      (d, h) => supabaseAdmin().from('solicitud_arco').select(
        'id, tipo, canal, estado, titular_ref, recibida_en, vence_en, resuelta_en, resolucion, tenant_id, operador:operador_id(nombre), flota:tenant_id(nombre)', conteo(d),
      ).order('recibida_en', { ascending: false }).order('id', { ascending: false }).range(d, h),
      'compliance.todas',
    ),
    // La MISMA lectura de pendientes que la bandeja de escalaciones —
    // extraída a lib/admin/escalaciones.ts para no contarlas dos veces con
    // dos consultas que puedan divergir.
    getSolicitudesArcoPendientes(),
  ]);
  const mapeadas = solicitudes.map((f) => ({
    id: f.id as string,
    tipo: f.tipo as string,
    canal: (f.canal as string | null) ?? 'whatsapp',
    estado: f.estado as string,
    titularRef: (f.titular_ref as string | null) ?? '',
    recibidaEn: f.recibida_en as string,
    venceEn: f.vence_en as string,
    resueltaEn: (f.resuelta_en as string | null) ?? null,
    resolucion: (f.resolucion as string | null) ?? null,
    operadorNombre: ((f.operador as { nombre?: string } | null)?.nombre) ?? null,
    flotaNombre: ((f.flota as { nombre?: string } | null)?.nombre) ?? '—',
    tenantId: (f.tenant_id as string | null) ?? '',
  }));
  // DAT-08 (auditoría prod): el corte era el día UTC. De 18:00 a 24:00 hora de
  // México el "dentro de 5 días" era en realidad dentro de 6, y el plazo del
  // art. 31 de la LFPDPPP se cuenta en días de México.
  const corte = agregarDiasHabiles(hoyMx(new Date(ahoraMs())), 5);
  const vence = pendientes.filter((p) => p.venceEn <= corte).length;
  return { solicitudes: mapeadas as SolicitudArcoPanel[], pendientesVencen: vence };
}

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await getT('admin_bo');
  return { title: t('tab.cumplimiento') };
}
