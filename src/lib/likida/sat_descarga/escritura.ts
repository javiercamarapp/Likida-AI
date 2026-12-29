// ═══════════════════════════════════════════════════════════════════════════
// LO QUE LA PANTALLA DE «DESCARGA DEL SAT» ESCRIBE (0231).
//
// Tres actos, y NINGUNO toca una credencial:
//   · declarar el RFC del buzón y la anticipación del aviso de peaje;
//   · verificar contra el proveedor que la e.firma sigue cargada EN SU BÓVEDA
//     (se guarda la referencia y la vigencia; jamás la llave);
//   · pedir un rango a mano, cuando el contralor quiere un periodo viejo que
//     el cron no va a alcanzar solo.
//
// Todo pasa por `bitacora` porque son actos sobre el circuito fiscal de una
// flota: quién declaró qué RFC y quién pidió qué periodo es exactamente lo
// que alguien va a querer reconstruir dentro de seis meses.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { acotada } from '@/lib/likida/presupuesto';
import { anotarBitacora } from '@/lib/likida/bitacora_escritura';
import { logger } from '@/lib/logger';
import { hoyMx } from '@/lib/formato';
import { datoInvalido } from '../errores';
import { resolverDescargaSat, estadoDescargaSat } from './index';
import { VENTANA_MAX_DIAS, guardarFolioSolicitud } from './ciclo';
import { rfcFiscalDelTenant, normalizarRfc, MENSAJE_RFC_NO_VERIFICADO, mensajeRfcAjeno } from './rfc_tenant';

const RFC = /^[A-ZÑ&0-9]{12,13}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export interface Actor { id?: string; email?: string }

/** Declara el RFC del buzón y la anticipación del aviso de peaje. */
export async function guardarConfigDescarga(
  tenantId: string,
  datos: { rfc: string; modo: string; peajeDiasAviso: number; activa: boolean },
  actor: Actor = {},
): Promise<void> {
  const rfc = datos.rfc.trim().toUpperCase();
  if (!RFC.test(rfc)) {
    throw datoInvalido('escritura.el_rfc_no_tiene_forma');
  }
  if (datos.modo !== 'webservice' && datos.modo !== 'portal') {
    throw datoInvalido('escritura.el_modo_tiene_que_ser');
  }
  if (!Number.isInteger(datos.peajeDiasAviso) || datos.peajeDiasAviso < 1 || datos.peajeDiasAviso > 25) {
    throw datoInvalido('escritura.la_anticipacion_del_aviso_de');
  }
  // A37-S57-01 / A37-S18-01 (CRÍTICO): el RFC del buzón se ata al RFC fiscal
  // VERIFICADO del tenant (su RFC verificado, 0925). La forma no prueba pertenencia: con
  // la cuenta compartida del PAC, una flota podía declarar el RFC de otra.
  const fiscal = await rfcFiscalDelTenant(tenantId);
  if (fiscal === null) throw datoInvalido('sat.rfc_no_verificado');
  if (rfc !== fiscal) throw datoInvalido('sat.rfc_ajeno');
  const { error } = await acotada(supabaseAdmin()
    .from('sat_descarga_config')
    .upsert({
      tenant_id: tenantId,
      rfc,
      modo: datos.modo,
      peaje_dias_aviso: datos.peajeDiasAviso,
      activa: datos.activa,
      actualizado_en: new Date().toISOString(),
      actualizado_por: actor.id ?? null,
    }, { onConflict: 'tenant_id' }), 'sat_descarga.guardar_config');
  if (error) throw new Error(error.message);
  await anotarBitacora({
    tenantId, actor, accion: 'sat_descarga.config',
    entidad: 'sat_descarga_config', entidadId: tenantId,
    detalle: { rfc, modo: datos.modo, activa: datos.activa, peajeDiasAviso: datos.peajeDiasAviso },
  });
}

/** `null` si el RFC declarado ES el fiscal verificado del tenant; si no, el motivo. */
async function rechazoPorRfcAjeno(tenantId: string, declarado: unknown): Promise<string | null> {
  const fiscal = await rfcFiscalDelTenant(tenantId);
  if (fiscal === null) return MENSAJE_RFC_NO_VERIFICADO;
  return normalizarRfc(declarado) === fiscal ? null : mensajeRfcAjeno();
}

export interface ResultadoVerificacionCredencial {
  ok: boolean;
  mensaje: string;
}

/**
 * Pregunta al proveedor si la e.firma sigue en su bóveda y guarda la
 * REFERENCIA. Likida no recibe la credencial ni en esta llamada ni en ninguna:
 * lo que vuelve es un número de serie y una fecha de vigencia.
 */
export async function verificarCredencial(
  tenantId: string,
  actor: Actor = {},
): Promise<ResultadoVerificacionCredencial> {
  const prov = resolverDescargaSat();
  if (prov === null) {
    return { ok: false, mensaje: estadoDescargaSat().motivo ?? 'La descarga masiva no está configurada.' };
  }
  const { data, error } = await acotada(supabaseAdmin()
    .from('sat_descarga_config')
    .select('rfc')
    .eq('tenant_id', tenantId)
    .maybeSingle(), 'sat_descarga.rfc_para_verificar');
  if (error) throw new Error(error.message);
  if (data === null) {
    return { ok: false, mensaje: 'Todavía no has declarado el RFC del buzón que se va a descargar.' };
  }
  // Una fila declarada ANTES de este candado (o cuyo RFC verificado (0925) cambió) no
  // autoriza a preguntarle al PAC por la e.firma de un RFC ajeno: 'Verificar'
  // revelaría si otra flota es cliente y la serie/vigencia de su FIEL.
  const rechazo = await rechazoPorRfcAjeno(tenantId, data.rfc);
  if (rechazo !== null) return { ok: false, mensaje: rechazo };

  const r = await prov.credencial(data.rfc as string);
  if (!r.ok) {
    // El mensaje del proveedor TAL CUAL, y se guarda para que la pantalla lo
    // enseñe sin volver a llamar.
    await acotada(supabaseAdmin().from('sat_descarga_config')
      .update({ verificada_en: new Date().toISOString(), certificado_numero: null, certificado_vence_en: null })
      .eq('tenant_id', tenantId), 'sat_descarga.credencial_no');
    return { ok: false, mensaje: r.mensaje };
  }
  const { error: errUpd } = await acotada(supabaseAdmin()
    .from('sat_descarga_config')
    .update({
      certificado_numero: r.numero,
      certificado_vence_en: r.venceEn,
      verificada_en: new Date().toISOString(),
    })
    .eq('tenant_id', tenantId), 'sat_descarga.credencial_si');
  if (errUpd) logger.warn('sat_descarga.credencial_no_guardada', { tenantId, err: errUpd.message });
  // El detalle guarda la REFERENCIA y la vigencia. Nunca la credencial: no
  // la tenemos, y si la tuviéramos tampoco iría a una bitácora.
  await anotarBitacora({
    tenantId, actor, accion: 'sat_descarga.credencial_verificada',
    entidad: 'sat_descarga_config', entidadId: tenantId,
    detalle: { certificado: r.numero, venceEn: r.venceEn },
  });
  return {
    ok: true,
    mensaje: `e.firma cargada en la bóveda del proveedor${r.venceEn ? ` — vence el ${r.venceEn}` : ''}. Likida no la guarda: solo su número de referencia.`,
  };
}

/**
 * Pide un rango a mano. Es el botón para el periodo viejo que el cron no va a
 * alcanzar solo, no un atajo para saltarse la cola: si ese rango ya tiene un
 * trámite vivo, la base lo rebota y aquí se dice.
 */
export async function pedirRangoManual(
  tenantId: string,
  datos: { desde: string; hasta: string; tipo: 'recibidos' | 'emitidos' },
  actor: Actor = {},
): Promise<{ ok: boolean; mensaje: string }> {
  if (!FECHA.test(datos.desde) || !FECHA.test(datos.hasta)) {
    throw datoInvalido('escritura.las_fechas_van_en_formato');
  }
  // A37-S18-09: la forma AAAA-MM-DD no basta: '2026-02-31' pasaba (Date.parse da
  // NaN y NaN no supera el tope) y reventaba en la base. Se exige día real y
  // que el rango no llegue al futuro (se pediría al SAT gastando el tope del RFC).
  for (const f of [datos.desde, datos.hasta]) {
    const d = new Date(`${f}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== f) {
      throw datoInvalido('escritura.no_es_una_fecha_real', { f });
    }
  }
  if (datos.hasta > hoyMx()) {
    throw datoInvalido('escritura.la_fecha_final_no_puede');
  }
  if (datos.hasta < datos.desde) {
    throw datoInvalido('escritura.la_fecha_final_no_puede_2');
  }
  const dias = Math.round(
    (Date.parse(`${datos.hasta}T00:00:00Z`) - Date.parse(`${datos.desde}T00:00:00Z`)) / 86_400_000,
  ) + 1;
  if (dias > VENTANA_MAX_DIAS) {
    throw datoInvalido('escritura.el_rango_maximo_por_solicitud', { VENTANA_MAX_DIAS, dias });
  }

  const prov = resolverDescargaSat();
  if (prov === null) {
    return { ok: false, mensaje: estadoDescargaSat().motivo ?? 'La descarga masiva no está configurada.' };
  }
  const { data: cfg, error } = await acotada(supabaseAdmin()
    .from('sat_descarga_config')
    .select('rfc, activa')
    .eq('tenant_id', tenantId)
    .maybeSingle(), 'sat_descarga.rfc_para_pedir');
  if (error) throw new Error(error.message);
  if (cfg === null) return { ok: false, mensaje: 'Todavía no has declarado el RFC del buzón que se va a descargar.' };
  if (!cfg.activa) return { ok: false, mensaje: 'La descarga está pausada para esta flota. Actívala antes de pedir un rango.' };
  const rechazo = await rechazoPorRfcAjeno(tenantId, cfg.rfc);
  if (rechazo !== null) return { ok: false, mensaje: rechazo };

  // Reserva-antes-de-llamar (patrón 0227): la fila existe antes de tocar la
  // red, así que un timeout ambiguo no deja el rango pidiéndose dos veces.
  const { data: fila, error: errIns } = await acotada(supabaseAdmin()
    .from('sat_descarga_solicitud')
    .insert({
      tenant_id: tenantId, proveedor: prov.nombre, tipo: datos.tipo,
      desde: datos.desde, hasta: datos.hasta, estado: 'solicitada', intentos: 1,
    })
    .select('id')
    .single(), 'sat_descarga.reservar_manual');
  if (errIns || fila === null) {
    // EL REBOTE DEL CANDADO NO ES EL ÚNICO ERROR POSIBLE, y contestarle al
    // contralor «ya hay una en curso» cuando lo que pasó fue que la base no
    // respondió es afirmar un hecho que nadie comprobó. 23505 es el índice
    // único; 23P01, la restricción de exclusión que la 0236 puso para cubrir
    // el TRASLAPE (dos rangos distintos sobre los mismos días). Cualquier
    // otro código se dice tal cual.
    const codigo = errIns !== null && typeof errIns === 'object' && 'code' in errIns
      ? (errIns as { code?: unknown }).code : undefined;
    if (codigo === '23505' || codigo === '23P01') {
      return {
        ok: false,
        mensaje: 'Ese rango ya tiene una solicitud en curso ante el SAT —o se traslapa con una que sí la tiene—. Espera a que termine (puede tardar hasta 6 días) antes de volver a pedirlo: reintentarlo consume el tope diario del RFC.',
      };
    }
    const detalle = errIns?.message ?? 'la base no devolvió la fila reservada';
    logger.error('sat_descarga.reserva_manual_fallo', { tenantId, codigo, err: detalle });
    // A37-S18-09: el texto de Postgres va al log, no a la pantalla.
    return {
      ok: false,
      mensaje: 'No se pudo registrar la solicitud, así que NO se pidió nada al SAT. Inténtalo de nuevo en unos minutos; si sigue igual, avisa a Likida.',
    };
  }

  const r = await prov.solicitar({ rfc: cfg.rfc as string, ...datos });
  if (!r.ok) {
    await acotada(supabaseAdmin().from('sat_descarga_solicitud')
      .update({ proveedor_mensaje: r.mensaje, ...(r.clase === 'red' ? {} : { estado: 'error' }) })
      .eq('tenant_id', tenantId).eq('id', fila.id), 'sat_descarga.manual_err');
    return { ok: false, mensaje: r.mensaje };
  }
  const { error: errFolio } = await guardarFolioSolicitud(tenantId, fila.id as string, r.requestId);
  if (errFolio) logger.error('sat_descarga.folio_no_guardado', { tenantId, solicitudId: fila.id, requestId: r.requestId, err: errFolio.message });
  await anotarBitacora({
    tenantId, actor, accion: 'sat_descarga.solicitud_manual',
    entidad: 'sat_descarga_solicitud', entidadId: fila.id as string,
    detalle: { tipo: datos.tipo, desde: datos.desde, hasta: datos.hasta, requestId: r.requestId },
  });
  if (errFolio) {
    // El trámite existe ante el SAT, pero sin el folio guardado nadie lo va a revisar solo: decir lo contrario sería falso.
    return {
      ok: false,
      mensaje: `El SAT abrió la solicitud (${r.requestId}), pero Likida no pudo guardar ese folio y no la va a revisar sola. No la pidas otra vez: avisa a Likida con ese número.`,
    };
  }
  return {
    ok: true,
    mensaje: `Solicitud abierta ante el SAT (${r.requestId}). El SAT tarda: hasta 6 días por web service. Likida la revisa sola cada 6 horas y aquí se ve cuando lleguen los comprobantes.`,
  };
}
