import { redirect } from 'next/navigation';
import { resolverTenantEfectivo } from '@/lib/auth/tenant-efectivo';
import { PestanasAgente } from '@/app/dashboard/agentes/piezas/pestanas';
import { sufijoTenant } from '../../sufijo';
import { resolverTenantAtadoAccion, firmarFlotaPintada, MENSAJE_FLOTA_CAMBIO } from '@/lib/auth/tenant-atado';
import { puedeVerRuta, esDuenoDeFlota, puedeOperarAgente } from '@/lib/auth/visibilidad';
import { getPorFacturar, contarConCfdi, validarUuidCfdi } from '@/lib/likida/facturacion/pendientes';
import { mandatoFiscalAceptado, modoEfectivo } from '@/lib/likida/facturacion/modo';
import { mandatoFlotaVigente } from '@/lib/legal/aceptacion';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { PORTALES_CONOCIDOS } from '@/lib/likida/facturacion/adaptadores/registro';
import { COMERCIOS } from '@/lib/likida/facturacion/comercios';
import { repoControl, lotesVivos, fasesDePortales, verificacionDeComercio } from '@/lib/likida/autofactura/control_emision_repo';
import type { DatosControl } from './control-emision';
import { vinculosDePortales } from '@/lib/likida/facturacion/vinculo_portal';
import { autorizarRelogin, permisosDeRelogin, revocarRelogin } from '@/lib/likida/facturacion/relogin_portal';
import { revalidatePath } from 'next/cache';
import type { FilaPortal } from './portales-vinculo';
import { VistaAgenteFacturas } from './vista';
import { SeccionNotificaciones } from '../seccion-notificaciones';
import { FichaCorridas } from '../ficha-corridas';
import { ultimasCorridas } from '@/lib/likida/agentes/corridas';
import type { Metadata } from 'next';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT('agentes')).t('facturas.page.titulo') };
}

export const dynamic = 'force-dynamic';

/**
 * Agente de Facturas — v2 (13-ago-2026: "que se entienda TODO lo que hace"
 * + "quiero que todas las funcionalidades ya estén configuradas"). La
 * puerta trae sesión, datos y LA ACCIÓN del jefe: capturar el folio fiscal
 * cuando facturó él mismo, que saca el ticket de la cola de verdad.
 *
 * LO QUE ESTA PÁGINA NO AFIRMA: emisión que el modo no permite. `emite` es
 * verdad solo con FACTURACION_MODO=emitir Y el mandato aceptado (candado
 * legal de modo.ts) — en ensayo, la vista lo dice tal cual.
 */
export default async function PaginaAgenteFacturas({
  searchParams,
}: {
  searchParams: Promise<{ vista?: string; tenant?: string; rol?: string }>;
}) {
  const sp = await searchParams;
  const tr = await getT('agentes');
  const { tenantId, rol, userId } = await resolverTenantEfectivo('/dashboard/agentes/facturas', sp);
  if (!puedeVerRuta(rol, '/dashboard/agentes/facturas')) redirect('/dashboard');

  const sufijo = sufijoTenant(sp);

  // Sin catch: base caída = página caída, no una lista vacía que afirma
  // "todo facturado" estando ciega. El contador degrada solo (null = se dice).
  const [tickets, conCfdi, corridas, vinculos, permisos, controlLeido, lotes, fases] = await Promise.all([
    getPorFacturar(tenantId),
    contarConCfdi(tenantId),
    // La ficha de corridas (B3): null = no se pudo leer, y la ficha lo dice.
    leerONull('dashboard.facturas.sin_corridas', () => ultimasCorridas(tenantId, 'facturas')),
    // El estado del vínculo por portal. `null` = no se pudo leer, y la sección
    // lo dice tal cual: pintar «sin vincular» sobre una lectura caída mandaría
    // al contralor a re-vincular portales que están bien.
    vinculosDePortales(tenantId),
    // El permiso de re-login automático (0233). Misma regla: `null` = ciego,
    // y los controles lo dicen en vez de enseñar la casilla desmarcada — que
    // invitaría a re-autorizar algo que ya está autorizado.
    permisosDeRelogin(tenantId),
    // 0542: el control de la emisión real. Cada lectura devuelve null si la base no contestó (la sección lo dice).
    repoControl.control(tenantId),
    lotesVivos(tenantId),
    fasesDePortales(tenantId),
  ]);

  // Los portales que ESTA pantalla enseña: los del catálogo que piden cuenta,
  // más cualquiera que ya tenga un vínculo anotado (un portal sin cuenta puede
  // haber vinculado sesión de todos modos). Se deriva del catálogo y del
  // estado — nunca de una lista escrita a mano, que es la que se desincroniza.
  const conVinculo = new Set(vinculos?.keys() ?? []);
  const portales: FilaPortal[] = COMERCIOS
    .filter((c) => c.requiereCuenta || conVinculo.has(c.clave))
    .map((c) => {
      const v = vinculos?.get(c.clave);
      const p = permisos?.get(c.clave);
      return {
        clave: c.clave,
        nombre: c.nombre,
        portal: c.portal,
        // Sin fila = sin vincular. Es lo que dice la 0232 y lo que significa.
        estado: v?.estado ?? 'sin_vincular',
        vinculadaEn: v?.vinculadaEn ?? null,
        caducadaEn: v?.caducadaEn ?? null,
        motivo: v?.motivo ?? null,
        // `permisos === null` es «no se pudo leer» y viaja como `null` hasta
        // la pantalla; sin fila, en cambio, es «nadie lo ha autorizado», que
        // es un hecho y se puede afirmar (0233).
        relogin: permisos === null ? null : {
          permitido: p?.permitido ?? false,
          permitidoPor: p?.permitidoPor ?? null,
          permitidoEn: p?.permitidoEn ?? null,
          ultimoExitoEn: p?.ultimoExitoEn ?? null,
          ultimoMotivo: p?.ultimoMotivo ?? null,
          ultimaClase: p?.ultimaClase ?? null,
          intentosDia: p?.intentosDia ?? 0,
          bloqueado: p?.bloqueado ?? false,
        },
      };
    });

  // 0443: `emite` es verdad solo con el candado GLOBAL (modo + interruptor) Y el
  // mandato vigente de ESTA flota — el mismo que aplica al_vuelo.ts (`modoDeFlota`).
  // Falla cerrado (`mandatoFlotaVigente` devuelve false ante una base caída).
  // Fase 4b: las dos primeras llaves (modo global y mandato de la flota) dicen si la emisión real ya está ACTIVADA para esta flota; sin ellas
  // la vista no ofrece la sección de emisión real (lo que aún no corre se oculta hasta activarse).
  const emisionDisponible = modoEfectivo(
    process.env.FACTURACION_MODO === 'emitir' ? 'emitir' : 'ensayo',
    mandatoFiscalAceptado(),
  ) === 'emitir' && await mandatoFlotaVigente(tenantId);
  const emite = emisionDisponible
    // 0542: y la bandera de la flota (la tercera llave). Con ella apagada el agente ensaya aunque lo demás esté puesto.
    && controlLeido !== null && controlLeido !== 'sin_fila' && controlLeido.emisionReal;

  const nombreDe = (clave: string) => COMERCIOS.find((c) => c.clave === clave)?.nombre ?? (clave === 'capufe' ? 'CAPUFE' : clave);
  const control: DatosControl = {
    control: controlLeido,
    lotes: lotes === null ? null : lotes.map((l) => ({ id: l.id, comercio: l.comercio, nombre: nombreDe(l.comercio), tickets: l.gastoIds.length, montoTotal: l.montoTotal, estado: l.estado, propuestoEn: l.propuestoEn, expiraEn: l.expiraEn })),
    portales: (fases ?? []).map((f) => ({ clave: f.comercio, nombre: nombreDe(f.comercio), verificacion: verificacionDeComercio(f.comercio), fase: f.fase, emisionesConfirmadas: f.emisionesConfirmadas })),
    minimoParaAutonoma: 3,
    esDueno: esDuenoDeFlota(rol),
    flotaPintada: firmarFlotaPintada(tenantId, userId),
  };

  async function marcarFacturada(_prev: { error?: string } | null, fd: FormData): Promise<{ error?: string } | null> {
    'use server';
    const { t: tx } = await getT('agentes');
    // EL CHEQUEO SE REPITE ADENTRO (patrón del repo): esta action es
    // alcanzable por POST directo y re-verifica sesión y permiso. El tenant
    // viaja por CLOSURE del render — el cliente no lo manda ni lo elige — y
    // aun así se cruza contra el de la sesión.
    // MX-002: la flota que se pintó es la que escribe (antes el superadmin se saltaba este cruce).
    const sesion = await resolverTenantAtadoAccion('/dashboard/agentes/facturas', sp, tenantId);
    if (!sesion) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeOperarAgente(sesion.rol, 'comprobantes')) {
      return { error: tx('rest.tu_rol_no_puede_capturar_facturas') };
    }

    const crudoId = fd.get('gastoId');
    const gastoId = typeof crudoId === 'string' ? crudoId.trim().slice(0, 64) : '';
    const uuid = validarUuidCfdi(fd.get('uuid'));
    if (!gastoId) return { error: tx('rest.falta_el_ticket') };
    if (!uuid) {
      return { error: tx('rest.ese_folio_no_tiene_la_forma') };
    }

    // Anclado a tenant Y a cfdi_uuid nulo: no se pisa una factura ya
    // amarrada, y un gastoId ajeno simplemente no encuentra fila.
    const { data, error } = await supabaseAdmin()
      .from('gasto')
      .update({ cfdi_uuid: uuid, cfdi_orden: 1 })
      .eq('id', gastoId)
      .eq('tenant_id', tenantId)
      .is('cfdi_uuid', null)
      .select('id');
    if (error) {
      // El índice único (tenant, uuid, orden) atrapa el folio repetido.
      if (error.code === '23505') {
        return { error: tx('rest.ese_folio_fiscal_ya_esta_amarrado') };
      }
      logger.error('facturas.marcar.fallo', { gastoId, err: error.message });
      return { error: tx('rest.no_se_pudo_guardar_intentalo_de') };
    }
    if (!data || data.length === 0) {
      return { error: tx('rest.ese_ticket_ya_no_esta_en') };
    }
    logger.info('facturas.marcada_a_mano', { tenantId, gastoId });
    // A37-S13-01: el UUID se TECLEÓ a mano y solo se validó su forma (no hay cfdi_xml, RFC ni total que lo respalden). Queda
    // QUIÉN lo capturó y que NO está verificado, para que el contralor lo distinga de uno emitido/pescado del XML.
    await anotarBitacora(
      { tenantId, actor: { id: sesion.userId }, accion: 'facturas.cfdi_capturado_a_mano', entidad: 'gasto', entidadId: gastoId, detalle: { cfdi_uuid: uuid, verificado: false } },
      { evento: 'facturas.bitacora_no_escribio' },
    );
    redirect(`/dashboard/agentes/facturas${sufijo}`);
  }

  /**
   * LA PUERTA DEL CONSENTIMIENTO (0233). Es la acción con la que una flota
   * autoriza que Likida guarde su contraseña de un portal, así que se protege
   * como la que escribe un CFDI y por las mismas razones:
   *
   *   · re-verifica sesión, rol y flota ADENTRO (esto es alcanzable por POST
   *     directo, y el tenant viaja por CLOSURE — el cliente no lo elige);
   *   · exige el área `dinero`, el mismo permiso que capturar una factura:
   *     quien no puede tocar el dinero de la flota tampoco decide sobre sus
   *     accesos;
   *   · el comercio se valida contra el CATÁLOGO, no se acepta como texto: una
   *     clave inventada crearía una fila de permiso sobre un portal que no
   *     existe, y esa fila nadie la vería nunca para borrarla.
   */
  async function accionAutorizarRelogin(
    _prev: { error?: string; ok?: string } | null,
    fd: FormData,
  ): Promise<{ error?: string; ok?: string } | null> {
    'use server';
    const { t: tx } = await getT('agentes');
    const guardia = await guardarPermiso(fd);
    if ('error' in guardia) return guardia;

    try {
      await autorizarRelogin({
        tenantId,
        comercio: guardia.comercio,
        actor: { id: guardia.userId },
        firma: guardia.firma,
        ahora: new Date().toISOString(),
      });
    } catch (e) {
      logger.error('relogin.autorizar.fallo', { tenantId, comercio: guardia.comercio, err: e instanceof Error ? e.message : 'error' });
      return { error: tx('rest.no_se_pudo_guardar_el_permiso') };
    }
    revalidatePath('/dashboard/agentes/facturas');
    return { ok: tx('rest.listo_likida_va_a_reconectar_sola') };
  }

  /** Y la de deshacerlo, que BORRA la contraseña guardada. Mismas guardas. */
  async function accionRevocarRelogin(
    _prev: { error?: string; ok?: string } | null,
    fd: FormData,
  ): Promise<{ error?: string; ok?: string } | null> {
    'use server';
    const { t: tx } = await getT('agentes');
    const guardia = await guardarPermiso(fd);
    if ('error' in guardia) return guardia;

    let borrada = false;
    try {
      ({ contrasenaBorrada: borrada } = await revocarRelogin({
        tenantId,
        comercio: guardia.comercio,
        actor: { id: guardia.userId },
        firma: guardia.firma,
        ahora: new Date().toISOString(),
      }));
    } catch (e) {
      logger.error('relogin.revocar.fallo', { tenantId, comercio: guardia.comercio, err: e instanceof Error ? e.message : 'error' });
      return { error: tx('rest.no_se_pudo_revocar_el_permiso') };
    }
    revalidatePath('/dashboard/agentes/facturas');
    // Se dice LO QUE PASÓ, no lo que se esperaba: si no había contraseña que
    // borrar, afirmar que se borró sería una tranquilidad falsa.
    return {
      ok: borrada
        ? tx('rest.borrada_cuando_el_portal_cierre_tu')
        : tx('rest.permiso_quitado_no_habia_ninguna_contrasena'),
    };
  }

  /** Sesión + rol + flota + comercio del catálogo, en un solo sitio. */
  async function guardarPermiso(
    fd: FormData,
  ): Promise<{ error: string } | { comercio: string; userId: string; firma: string | null }> {
    'use server';
    const { t: tx } = await getT('agentes');
    const sesion = await resolverTenantAtadoAccion('/dashboard/agentes/facturas', sp, tenantId);
    if (!sesion) return { error: MENSAJE_FLOTA_CAMBIO };
    if (!puedeOperarAgente(sesion.rol, 'comprobantes')) {
      return { error: tx('rest.tu_rol_no_puede_decidir_sobre_2') };
    }

    const crudo = fd.get('comercio');
    const clave = typeof crudo === 'string' ? crudo.trim().slice(0, 64) : '';
    if (!clave || !COMERCIOS.some((c) => c.clave === clave)) {
      return { error: tx('rest.ese_portal_no_esta_en_el') };
    }
    return { comercio: clave, userId: sesion.userId, firma: sesion.nombre };
  }

  return (
    <VistaAgenteFacturas
      pestanas={<PestanasAgente ficha="comprobantes" activa="facturas" sp={sp} rol={rol} tenantId={tenantId} />}
      tr={tr}
      tickets={tickets}
      portalesConAdaptador={PORTALES_CONOCIDOS}
      portales={portales}
      vinculosLeidos={vinculos !== null}
      autorizarRelogin={accionAutorizarRelogin}
      revocarRelogin={accionRevocarRelogin}
      control={control}
      extra={{ conCfdi, emite, emisionDisponible }}
      marcarFacturada={marcarFacturada}
      notificaciones={
        <>
          <FichaCorridas corridas={corridas} />
          <SeccionNotificaciones tenantId={tenantId} sp={sp} agenteId="facturas" />
        </>
      }
    />
  );
}
