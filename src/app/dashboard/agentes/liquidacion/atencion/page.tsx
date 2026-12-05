import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { Metadata } from 'next';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { resolverTenantAtadoAccion, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-atado';
import { puedeVerRuta } from '@/lib/auth/visibilidad';
import { puedeDecidirAtencion } from '@/lib/auth/permisos';
import { getT } from '@/lib/i18n/servidor';
import { cargarBandeja, cargarDetalleExcepcion, cargarDetalleLiquidacion, leerItemsAtencion } from '@/lib/likida/liquidacion_externa/atencion_lectura';
import { decidirAtencion, dependenciasDecisionPorOmision, liberarSinReglaEnBloque } from '@/lib/likida/liquidacion_externa/atencion_decision';
import type { AccionDecision } from '@/lib/likida/liquidacion_externa/atencion';
import {
  PanelDetalleAtencion, RUTA_ATENCION, VistaAtencion, claveObjetivo, leerFiltroAtencion, leerMensajeAtencion, leerObjetivo, paramsDeFiltro,
} from './vista';

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('atn.titulo') };
}

export const dynamic = 'force-dynamic';
// R4: el bloque libera hasta 40 de una en una (lecturas, candado y entregas cada una); sin tope de duración moría a medias.
export const maxDuration = 60;

/**
 * «Necesitan atención» (30-nov-2026): la bandeja de Liquidaciones de lo que espera a una persona. Es una sub-pantalla del agente:
 * su puerta es la de su padre (`/dashboard/agentes/liquidacion`), así que la VE quien ve Liquidaciones —el dueño, el contador, el
 * soporte y Nómina y RH (`nomina`, cuya lista cerrada ya incluye al padre)— sin depender del canal de la flota. DECIDE solo
 * `puedeDecidirAtencion` (dueño, soporte, Nómina y RH): el contador la ve pero no ve botones, y la acción lo vuelve a comprobar.
 */
const RUTA_PADRE = '/dashboard/agentes/liquidacion';

type Sp = {
  tenant?: string; vista?: string; rol?: string;
  tipo?: string; motivo?: string; estado?: string; operador?: string; desde?: string; hasta?: string; p?: string;
  det?: string; msg?: string; lib?: string; rech?: string; rest?: string;
};

// A nivel de módulo a propósito: una acción de servidor serializa lo que captura de la página, y una función ahí tumba el render.
const armarQs = (contexto: Array<[string, string]>, extra: Array<[string, string]>) => `?${new URLSearchParams([...contexto, ...extra]).toString()}`;

export default async function PaginaAtencion({ searchParams }: { searchParams: Promise<Sp> }) {
  const sp = await searchParams;
  const { tenantId, rol } = await resolverTenantEfectivo(RUTA_PADRE, sp);
  if (!puedeVerRuta(rol, RUTA_PADRE)) redirect('/dashboard');
  const tr = await getT('agentes');

  const contexto: Array<[string, string]> = [
    ...(sp.tenant ? [['tenant', sp.tenant] as [string, string]] : []),
    ...(sp.vista ? [['vista', sp.vista] as [string, string]] : []),
    ...(sp.rol ? [['rol', sp.rol] as [string, string]] : []),
  ];
  const filtro = leerFiltroAtencion(sp);
  const pCruda = Number(sp.p);
  const pagina = Number.isInteger(pCruda) && pCruda >= 1 ? pCruda : 1;
  const objetivo = leerObjetivo(sp.det);
  const paramsLista: Array<[string, string]> = [...paramsDeFiltro(filtro), ['p', String(pagina)]];
  const qs = (extra: Array<[string, string]>) => armarQs(contexto, extra);

  /** Decide sobre UNA bitácora o excepción. Alcanzable por POST directo: re-gatea con la sesión REAL y vuelve con un código. */
  async function decidir(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion(RUTA_PADRE, sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    const obj = leerObjetivo(String(fd.get('obj') ?? ''));
    const accionCruda = String(fd.get('accion') ?? '');
    let codigo: string;
    if (!obj || !['liberar', 'pendiente', 'descartar'].includes(accionCruda)) {
      codigo = 'r_entrada';
    } else if (!puedeVerRuta(s.rol, RUTA_PADRE) || !puedeDecidirAtencion(s.rol)) {
      codigo = 'r_sin_permiso';
    } else {
      try {
        const r = await decidirAtencion(s.tenantId, obj, accionCruda as AccionDecision, { userId: s.userId, rol: s.rol }, String(fd.get('nota') ?? ''),
          await dependenciasDecisionPorOmision());
        codigo = r.estado === 'ok' ? `ok_${r.accion}` : `r_${r.motivo}`;
      } catch {
        codigo = 'r_error';
      }
    }
    revalidatePath(RUTA_ATENCION);
    revalidatePath(RUTA_PADRE);
    redirect(`${RUTA_ATENCION}${armarQs(contexto, [...paramsLista, ...(obj ? [['det', claveObjetivo(obj)] as [string, string]] : []), ['msg', codigo]])}#detalle-atencion`);
  }

  /**
   * Liberar de un solo gesto las retenidas cuyo ÚNICO motivo es «tipo de operador sin regla». NO decide la política: es la misma decisión
   * `liberar` de una en una (mismo permiso, candado y destinatarios), con confirmación en el navegador. Alcanzable por POST directo:
   * re-gatea con la sesión REAL, y la lista de bitácoras se recalcula aquí (jamás viene del formulario).
   */
  async function liberarEnBloque(fd: FormData): Promise<void> {
    'use server';
    const s = await resolverTenantAtadoAccion(RUTA_PADRE, sp, tenantId);
    if (!s) throw new Error(MENSAJE_FLOTA_CAMBIO);
    let codigo: string;
    const extra: Array<[string, string]> = [];
    if (!puedeVerRuta(s.rol, RUTA_PADRE) || !puedeDecidirAtencion(s.rol)) {
      codigo = 'r_sin_permiso';
    } else {
      try {
        const r = await liberarSinReglaEnBloque(s.tenantId, String(fd.get('tipo') ?? '').slice(0, 80), await leerItemsAtencion(s.tenantId), { userId: s.userId, rol: s.rol }, String(fd.get('nota') ?? ''),
          await dependenciasDecisionPorOmision());
        if (r.estado === 'rechazado') {
          codigo = r.motivo === 'sin_permiso' ? 'r_sin_permiso' : 'r_nada_que_liberar';
        } else {
          codigo = r.rechazadas > 0 ? 'r_bloque_parcial' : r.restantes > 0 ? 'ok_bloque_resto' : 'ok_bloque';
          extra.push(['lib', String(r.liberadas)], ['rech', String(r.rechazadas)], ['rest', String(r.restantes)]);
        }
      } catch {
        codigo = 'r_error';
      }
    }
    revalidatePath(RUTA_ATENCION);
    revalidatePath(RUTA_PADRE);
    redirect(`${RUTA_ATENCION}${armarQs(contexto, [...paramsLista, ['msg', codigo], ...extra])}#bandeja`);
  }

  const [lectura, detalle] = await Promise.all([
    cargarBandeja(tenantId, filtro, pagina),
    objetivo ? (objetivo.tipo === 'liquidacion' ? cargarDetalleLiquidacion(tenantId, objetivo.id) : cargarDetalleExcepcion(tenantId, objetivo.id)) : null,
  ]);
  const verOperadores = puedeVerRuta(rol, '/dashboard/operadores');

  return (
    <VistaAtencion
      tr={tr} lectura={lectura} filtro={filtro} contexto={contexto} mensaje={leerMensajeAtencion(sp.msg, tr.t, { liberadas: sp.lib, rechazadas: sp.rech, restantes: sp.rest })}
      liberarEnBloque={puedeDecidirAtencion(rol) ? liberarEnBloque : undefined}
      hrefVolver={`${RUTA_PADRE}${contexto.length ? qs([]) : ''}`}
      detalle={detalle && (
        <PanelDetalleAtencion
          tr={tr} lectura={detalle} decidir={decidir} puedeDecidir={puedeDecidirAtencion(rol)}
          hrefOperador={verOperadores ? (id) => `/dashboard/operadores/${id}${contexto.length ? qs([]) : ''}` : null}
          hrefCerrar={`${RUTA_ATENCION}${qs(paramsLista)}#bandeja`}
          hrefLiquidacion={(id) => `${RUTA_ATENCION}${qs([...paramsLista, ['det', `liq:${id}`]])}#detalle-atencion`}
        />
      )}
    />
  );
}
