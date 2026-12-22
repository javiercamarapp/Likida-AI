'use server';

import { revalidatePath } from 'next/cache';
import { requireSuperadmin } from '@/lib/auth/guard';
import { anotarAccionAdmin, AVISO_SIN_BITACORA, pasoExtraSuperadmin } from '@/lib/admin/acciones_riesgo';
import { mensajeDeFalla } from '../mensaje-falla';
import { facturasACsv } from '@/lib/saas/facturas-csv';
import { conciliar, emitirMensualidad, listarFacturasSaas, TECHO_FACTURAS_SAAS, tenantDeFacturaSaas, timbrarFactura } from '@/lib/saas/transferencia';
import { hoyMx, mxn } from '@/lib/formato';
import { getT } from '@/lib/i18n/servidor';
import { leerONull } from '@/lib/observability/leer_o_null';
import type { ResultadoAccion } from '@/app/ui-proto/logica/resultado';
import { aplicarVista, leerFiltros, rangoAlReves } from './filtros';
import { periodoMesActualMx } from './periodo';

// ═══════════════════════════════════════════════════════════════════════════
// EXPORTAR PARA EL CONTADOR (FUNC-DINERO, P1). El archivo se arma EN EL SERVIDOR con los mismos filtros que valida la pantalla, de modo
// que lo que el contador recibe es exactamente lo que se ve, y el rastro (`facturas.exportadas`: quién, cuántas filas, con qué filtros)
// lo escribe la acción antes de entregarlo. Si la bitácora no pudo escribir se dice, pero el archivo se entrega: es información de la
// propia empresa y la acción ya ocurrió. Si la base tiene más facturas que el techo del archivo, NO se entrega un archivo parcial.
// ═══════════════════════════════════════════════════════════════════════════

export type ResultadoExportacion =
  | { ok: true; csv: string; nombre: string; filas: number; aviso: string | null }
  | { ok: false; error: string };

export async function accionExportarFacturas(fd: FormData): Promise<ResultadoExportacion> {
  const s = await requireSuperadmin();
  const { t } = await getT('admin_dinero');
  const filtros = leerFiltros({ estado: fd.get('estado'), desde: fd.get('desde'), hasta: fd.get('hasta') });
  if (rangoAlReves(filtros)) return { ok: false, error: t('neg5.fa_err_rango') };
  try {
    const { vista, ...deBase } = filtros;
    const { filas: leidas, total, truncado } = await listarFacturasSaas({ ...deBase, limite: TECHO_FACTURAS_SAAS });
    if (truncado) {
      return { ok: false, error: t('neg5.fa_err_tope', { total, max: TECHO_FACTURAS_SAAS }) };
    }
    const filas = aplicarVista(leidas, vista, hoyMx());
    const anotado = await anotarAccionAdmin({
      actor: s, tenantId: null, accion: 'facturas.exportadas', entidad: 'factura_saas', entidadId: 'exportacion',
      detalle: { filas: filas.length, estado: vista ?? filtros.estado ?? null, desde: filtros.desde ?? null, hasta: filtros.hasta ?? null },
    });
    return {
      ok: true, csv: facturasACsv(filas), nombre: `facturas-likida-${hoyMx()}.csv`, filas: filas.length,
      aviso: anotado ? null : AVISO_SIN_BITACORA.trim(),
    };
  } catch (e) {
    return { ok: false, error: await mensajeDeFalla(e, 'verbo.fact_armar_archivo') };
  }
}

/**
 * Emite la mensualidad de una flota.
 */
export async function accionEmitir(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
  const { t } = await getT('admin_dinero');
  const s = await requireSuperadmin();
  const tenantId = String(fd.get('tenantId') ?? '');
  if (!tenantId) return { error: t('costos_facturacion.elige_una_flota') };
  // Confirmación extra (step-up reutilizado): emitir es decirle a una flota cuánto transferir.
  const pasoMfa = await pasoExtraSuperadmin('dinero_saas', s, tenantId);
  if (pasoMfa) return { error: pasoMfa };

  const { ini, fin } = periodoMesActualMx();

  try {
    const r = await emitirMensualidad(tenantId, ini, fin);
    revalidatePath('/admin/facturas');
    revalidatePath('/admin/cobranza');
    revalidatePath('/admin/costos-facturacion');
    revalidatePath('/dashboard/suscripcion');
    const anotado = await anotarAccionAdmin({
      actor: s, tenantId, accion: 'mensualidad.emitida', entidad: 'factura_saas', entidadId: r.id,
      detalle: { periodo_inicio: ini, periodo_fin: fin, monto: r.monto, subtotal: r.subtotal, iva: r.iva, referencia: r.referencia },
    });
    // Se dicen las TRES cifras. El total es lo que la flota transfiere y el
    // desglose es lo que va a salir en su CFDI: verlos juntos en la misma frase
    // es lo que permite cachar el día uno que el IVA quedó del lado equivocado.
    return { ok: t('neg5.cf_mensualidad_emitida', { monto: mxn(r.monto), subtotal: mxn(r.subtotal), iva: mxn(r.iva), referencia: r.referencia, nota: anotado ? '' : AVISO_SIN_BITACORA }) };
  } catch (e) {
    return { error: await mensajeDeFalla(e, 'verbo.costos_emitir_mensualidad') };
  }
}

/**
 * Da una factura por pagada. Es el paso que ningún webhook puede hacer: BBVA no
 * le avisa a la app, así que alguien mira el estado de cuenta y lo marca — y
 * queda registrado quién y con qué movimiento.
 */
export async function accionConciliar(_previo: ResultadoAccion, fd: FormData): Promise<ResultadoAccion> {
  const { t } = await getT('admin_dinero');
  const s = await requireSuperadmin();
  // Confirmación extra (step-up reutilizado): marcar pagada dispara además el timbrado de un CFDI real.
  const pasoMfa = await pasoExtraSuperadmin('dinero_saas', s);
  if (pasoMfa) return { error: pasoMfa };
  try {
    const id = String(fd.get('facturaId') ?? '');
    await conciliar(id, String(fd.get('referenciaBanco') ?? ''), s.userId);
    // Huella del pago (pago.conciliado). La flota se lee DESPUÉS, solo para atribuir el asiento; si no se pudo leer, el asiento
    // sale sin flota (la factura va en `entidad_id`) en vez de perderse. La referencia del banco queda en la propia factura.
    const tenantFactura = await leerONull('admin.costos_facturacion.sin_flota_de_factura', () => tenantDeFacturaSaas(id));
    const anotado = await anotarAccionAdmin({
      actor: s, tenantId: tenantFactura, accion: 'pago.conciliado', entidad: 'factura_saas', entidadId: id,
      detalle: { con_referencia_banco: true },
    });

    // El timbrado va DESPUÉS y con su propio try: el pago ya quedó registrado y
    // un PAC caído no puede deshacer un hecho del banco.
    let nota = '';
    try {
      const r = await timbrarFactura(id);
      nota = 'uuid' in r ? t('neg5.cf_cfdi_timbrado', { uuid: r.uuid.slice(0, 8) }) : ` ${r.pendiente}`;
    } catch (e) {
      // A37-L-03: timeout/5xx/respuesta ilegible del PAC = el CFDI PUDO crearse. Decir
      // «NO se timbró» mandaba a timbrar a mano y emitía un segundo CFDI real.
      nota = (e as { ambiguo?: boolean } | null)?.ambiguo === true
        ? t('costos_facturacion.el_pago_quedo_registrado', { e: await mensajeDeFalla(e, 'verbo.costos_timbrar') })
        : t('costos_facturacion.el_pago_quedo_registrado_2', { e: await mensajeDeFalla(e, 'verbo.costos_timbrar') });
    }

    revalidatePath('/admin/facturas');
    revalidatePath('/admin/cobranza');
    revalidatePath('/admin/costos-facturacion');
    revalidatePath('/dashboard/suscripcion');
    return { ok: t('costos_facturacion.factura_marcada_como_pagada', { nota, anotado: anotado ? '' : AVISO_SIN_BITACORA }) };
  } catch (e) {
    return { error: await mensajeDeFalla(e, 'verbo.costos_conciliar_pago') };
  }
}
