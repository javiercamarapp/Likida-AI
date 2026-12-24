import { redirect } from 'next/navigation';
import { resolverTenantAtadoOLanza } from '@/lib/auth/tenant-atado';
import { puedeOperarAgente } from '@/lib/auth/visibilidad';
import { importeDeNota } from '@/lib/likida/peajes/importe_nota';
import {
  crearReclamoDeCategoria, marcarReclamoEnviado, registrarNotaDeCredito, marcarReclamoRechazado, justificarCruce,
} from '@/lib/likida/peajes/revision_cobros';
import { CATEGORIAS_COBRO, type CategoriaCobro } from '@/lib/likida/peajes/reglas_cobro';
import { guardarMargenLejosM, marcarAtipico } from '@/lib/likida/peajes/datos';
import { actorDePanel } from '@/lib/likida/peajes/actor_panel';
import { logger } from '@/lib/logger';
import { filtrosAQuery, normalizarFiltros } from '@/lib/likida/peajes/candidatos_tabla';
import { getT } from '@/lib/i18n/servidor';
import { ejecutarAccionDeFormulario } from '../acciones-candidatos';

// ═══════════════════════════════════════════════════════════════════════════
// LAS ACCIONES DE EXCEPCIONES Y RECLAMACIONES. Son las mismas server actions que vivían en `reclamacion/page.tsx`, con su puerta, su
// validación y su flota capturada; se sacaron a este módulo porque ahora las usan tres pestañas de una sola página (Conciliación,
// Excepciones y Reclamaciones). La puerta sigue siendo la RUTA de la reclamación: quien no podía abrir aquella pantalla no actúa aquí.
// ═══════════════════════════════════════════════════════════════════════════

export const RUTA = '/dashboard/agentes/peajes/reclamacion';
const RUTA_AGENTE = '/dashboard/agentes/peajes';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** La puerta de cada acción: rol con acceso al área de dinero y, salvo superadmin, la flota de la propia sesión. */
async function puertaReclamos(sp: { vista?: string; tenant?: string; rol?: string } | undefined, tenantId: string): Promise<string | null> {
  const { t: tx } = await getT('agentes');
  const sesion = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
  if (!puedeOperarAgente(sesion.rol, 'peajes')) return tx('rest.tu_rol_no_puede_operar_reclamos');
  if (sesion.rol !== 'superadmin' && sesion.tenantId !== tenantId) return tx('rest.esta_flota_no_es_la_tuya');
  return null;
}
/** Las pestañas de Peajes a las que puede volver una acción (las tres viven en `/dashboard/agentes/peajes`). */
export type PestanaVuelta = 'conciliacion' | 'excepciones' | 'reclamaciones';
const volverReclamos = (tab: PestanaVuelta, sufijo: string, msg: string, desgloseId?: string, filtros?: string): never => {
  const q = new URLSearchParams(sufijo.replace(/^\?/, ''));
  q.set('tab', tab);
  if (desgloseId) q.set('desglose', desgloseId);
  // Los filtros de la tabla de candidatos vuelven saneados (solo claves conocidas, valores validados).
  if (filtros) for (const [k, v] of new URLSearchParams(filtrosAQuery(normalizarFiltros(Object.fromEntries(new URLSearchParams(filtros)))))) q.set(k, v);
  q.set(msg.startsWith('error:') ? 'error' : 'aviso', msg.replace(/^error:/, ''));
  redirect(`${RUTA_AGENTE}?${q.toString()}${filtros !== undefined && tab === 'excepciones' ? '#candidatos' : ''}`);
};

/**
 * Las acciones atadas a la flota que se pintó. Solo capturan datos serializables (tenantId, sufijo, los `?tenant/?vista/?rol`).
 * `tabDecidir`: a qué pestaña vuelve «decidir un candidato» (se puede decidir desde Conciliación o desde Excepciones).
 */
export function accionesDeReclamos(spCompleto: { vista?: string; tenant?: string; rol?: string }, tenantId: string, sufijo: string, tabDecidir: PestanaVuelta = 'excepciones') {
  const sp = { vista: spCompleto.vista, tenant: spCompleto.tenant, rol: spCompleto.rol };
  // ── Las acciones del seguimiento: cada una repite su puerta ADENTRO (una action es un endpoint por POST directo). ──
  async function accionCrearReclamo(fd: FormData) {
    'use server';
    const { t: tx } = await getT('agentes');
    const no = await puertaReclamos(sp, tenantId);
    const desgloseId = String(fd.get('desglose') ?? '').trim().toLowerCase();
    if (no) volverReclamos('reclamaciones', sufijo, `error:${no}`, UUID.test(desgloseId) ? desgloseId : undefined);
    const categoria = String(fd.get('categoria') ?? '');
    if (!UUID.test(desgloseId) || !(CATEGORIAS_COBRO as readonly string[]).includes(categoria)) volverReclamos('reclamaciones', sufijo, tx('rest.error_falta_el_desglose_o_la'));
    const r = await crearReclamoDeCategoria(tenantId, {
      desgloseId, categoria: categoria as CategoriaCobro,
      enviadoEn: String(fd.get('enviado_en') ?? '').trim() || null, referenciaPortal: String(fd.get('referencia') ?? '') || null,
    });
    volverReclamos('reclamaciones', sufijo, r.ok ? tx('rest.reclamo_registrado_el_plazo_de_3') : `error:${r.motivo}`, desgloseId);
  }
  async function accionMarcarEnviado(fd: FormData) {
    'use server';
    const no = await puertaReclamos(sp, tenantId);
    if (no) volverReclamos('reclamaciones', sufijo, `error:${no}`);
    const r = await marcarReclamoEnviado(tenantId, String(fd.get('reclamo') ?? ''), String(fd.get('enviado_en') ?? ''), String(fd.get('referencia') ?? '') || null);
    volverReclamos('reclamaciones', sufijo, r.ok ? 'Reclamo marcado como enviado.' : `error:${r.motivo}`);
  }
  async function accionRegistrarNota(fd: FormData) {
    'use server';
    const { t: tx } = await getT('agentes');
    const no = await puertaReclamos(sp, tenantId);
    if (no) volverReclamos('reclamaciones', sufijo, `error:${no}`);
    const importe = importeDeNota(String(fd.get('monto') ?? ''));
    if (!importe.ok) volverReclamos('reclamaciones', sufijo, `error:${importe.motivo}`);
    const r = await registrarNotaDeCredito(tenantId, {
      reclamoId: String(fd.get('reclamo') ?? ''), monto: importe.ok ? importe.monto : Number.NaN, fecha: String(fd.get('fecha') ?? ''), referencia: String(fd.get('referencia') ?? '') || null,
      versionVista: fd.has('version_vista') ? String(fd.get('version_vista')) : null, // A33-06: idempotencia del doble envío (migración 0860)
    });
    volverReclamos('reclamaciones', sufijo, r.ok ? tx('rest.nota_de_credito_registrada') : `error:${r.motivo}`);
  }
  async function accionJustificarCruce(fd: FormData) {
    'use server';
    const { t: tx } = await getT('agentes');
    const no = await puertaReclamos(sp, tenantId);
    const desgloseId = String(fd.get('desglose') ?? '').trim().toLowerCase();
    if (no) volverReclamos('excepciones', sufijo, `error:${no}`, UUID.test(desgloseId) ? desgloseId : undefined);
    if (!UUID.test(desgloseId)) volverReclamos('excepciones', sufijo, tx('rest.error_falta_el_desglose_del_cruce'));
    const r = await justificarCruce(tenantId, { desgloseId, indice: Number(String(fd.get('indice') ?? '').trim()), motivo: String(fd.get('motivo') ?? '') });
    volverReclamos('excepciones', sufijo, r.ok ? tx('rest.cruce_justificado_sigue_en_el_historial') : `error:${r.motivo}`, desgloseId);
  }
  // T-A2-28b: reclamar / descartar / justificar un candidato (o un lote por filtro). La puerta, el motivo y la idempotencia
  // viven en `acciones-candidatos.ts`; aquí solo se captura la flota y se decide a dónde volver.
  async function accionDecidirCandidato(fd: FormData) {
    'use server';
    // La puerta con perfil se repite AQUÍ (una action es un endpoint por POST directo): si el perfil de la flota niega la ruta,
    // `requireSessionTenant` rebota antes de tocar un dato. El borde del formulario la repite otra vez (defensa en profundidad).
    const no = await puertaReclamos(sp, tenantId);
    const desgloseId = String(fd.get('desglose') ?? '').trim().toLowerCase();
    if (no) volverReclamos(tabDecidir, sufijo, `error:${no}`, UUID.test(desgloseId) ? desgloseId : undefined, String(fd.get('retorno') ?? ''));
    const r = await ejecutarAccionDeFormulario(tenantId, fd);
    volverReclamos(tabDecidir, sufijo, r.ok ? r.mensaje : `error:${r.error}`, UUID.test(desgloseId) ? desgloseId : undefined, String(fd.get('retorno') ?? ''));
  }
  // T-A2-24: el margen «lejos de la caseta» de la flota (el cliente fijará 200 o 500 m). Repite su puerta ADENTRO y valida antes de escribir.
  async function accionGuardarMargen(fd: FormData) {
    'use server';
    const { t: tx } = await getT('agentes');
    const no = await puertaReclamos(sp, tenantId);
    const desgloseId = String(fd.get('desglose') ?? '').trim().toLowerCase();
    const volver = UUID.test(desgloseId) ? desgloseId : undefined;
    if (no) volverReclamos('excepciones', sufijo, `error:${no}`, volver);
    const texto = String(fd.get('margen') ?? '').trim();
    const r = await guardarMargenLejosM(tenantId, /^\d{1,5}$/.test(texto) ? Number(texto) : null);
    volverReclamos('excepciones', sufijo, r.ok ? tx('rest.margen_guardado_m_vuelve_a_conciliar', { valor: r.valor }) : `error:${r.motivo}`, volver);
  }
  // B7: cierra el hallazgo guardado que originó el aviso (revisado o justificado). Mientras no se cierre, un aviso pendiente sale igual.
  async function accionMarcarInusual(fd: FormData) {
    'use server';
    const { t: tx } = await getT('agentes');
    const no = await puertaReclamos(sp, tenantId);
    const desgloseId = String(fd.get('desglose') ?? '').trim().toLowerCase();
    const volver = UUID.test(desgloseId) ? desgloseId : undefined;
    if (no) volverReclamos('excepciones', sufijo, `error:${no}`, volver);
    const id = String(fd.get('hallazgo') ?? '').trim().toLowerCase();
    const estado = String(fd.get('estado') ?? '');
    if (!UUID.test(id) || (estado !== 'revisado' && estado !== 'justificado')) return volverReclamos('excepciones', sufijo, `error:${tx('pjp.i.falta')}`, volver);
    // Quién lo cierra sale de la sesión, nunca del formulario.
    const sesion = await resolverTenantAtadoOLanza(RUTA, sp, tenantId);
    let r: Awaited<ReturnType<typeof marcarAtipico>>;
    try {
      r = await marcarAtipico(tenantId, id, { estado, por: actorDePanel(sesion), nota: String(fd.get('motivo') ?? '') });
    } catch (e) {
      logger.error('peajes.marcar_inusual', { tenant: tenantId, err: e instanceof Error ? e.message : String(e) });
      r = { ok: false, motivo: tx('pjp.i.no_se_pudo') };
    }
    return volverReclamos('excepciones', sufijo, r.ok ? tx(estado === 'revisado' ? 'pjp.i.ok_revisado' : 'pjp.i.ok_justificado') : `error:${r.motivo}`, volver);
  }
  async function accionRechazar(fd: FormData) {
    'use server';
    const { t: tx } = await getT('agentes');
    const no = await puertaReclamos(sp, tenantId);
    if (no) volverReclamos('reclamaciones', sufijo, `error:${no}`);
    const res = await marcarReclamoRechazado(tenantId, String(fd.get('reclamo') ?? ''));
    volverReclamos('reclamaciones', sufijo,
      res === 'rechazado' ? 'Reclamo marcado como rechazado.'
        : res === 'sin_cambio' ? tx('rest.error_el_reclamo_no_cambio_ya')
          : tx('rest.error_no_se_pudo_actualizar_el'));
  }

  return { accionCrearReclamo, accionMarcarEnviado, accionRegistrarNota, accionJustificarCruce, accionDecidirCandidato, accionGuardarMargen, accionRechazar, accionMarcarInusual };
}
