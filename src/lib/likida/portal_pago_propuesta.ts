import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '@/lib/likida/presupuesto';
import { anotarBitacora } from './bitacora_escritura';
import type { PropuestaValida } from './portal_pago';

// ═══════════════════════════════════════════════════════════════════════════
// EL ÚNICO VERBO QUE ALCANZA UNA PETICIÓN ANÓNIMA.
//
// ── POR QUÉ VIVE SOLO, Y NO EN `portal_pago_escritura.ts` ────────────────
//
// Por lo mismo que `llave-api.ts` vive aparte de `llave-api-escritura.ts`: el
// camino caliente no puede depender de que la pantalla del panel no se haya
// desestabilizado. Aquí, además, se midió el costo de mezclarlos.
//
// `portal_pago_escritura.ts` importa `registrarPago` (para conciliar) y
// `esUuidValido` (de `intake/cfdi`), y esa cadena arrastra **sharp** y
// **zxing-wasm** — el OCR de comprobantes y el lector de códigos QR. Con los
// dos verbos en el mismo archivo, la ruta pública `/api/pago/registrar` los
// cargaba también, porque un `import` de ESM trae el módulo entero:
//
//     ruta mínima (`/api/marketing/evento`)   169 archivos · sin pesados
//     con todo junto                          265 archivos · sharp, zxing-wasm
//
// Noventa y seis archivos y dos binarios nativos de arranque en frío, en la
// única página que abre un tercero desde su teléfono para pagarle a la flota.
// La latencia de ese primer render es la diferencia entre que el cliente pague
// y que cierre la pestaña.
//
// Separarlos no es estética: `registrarPropuesta` no necesita NADA de eso —
// recibe una liga ya resuelta, así que ni siquiera valida un UUID.
//
// ── LA IDEMPOTENCIA ES DEL ÍNDICE, NO DE UN `if` ──────────────────────────
//
// No se pregunta "¿ya existe?" antes de insertar: entre la pregunta y el
// insert cabe el segundo clic. Se inserta, y si choca con el índice
// `portal_pago_propuesta_unica_pendiente` (0237) la función de la 1063 contesta
// "repetida" en vez de un error. La ventana no existe porque no hay dos pasos.
//
// ── Y LO QUE NO HACE ──────────────────────────────────────────────────────
//
// No toca `pago_recibido`, no toca el estatus de la factura, no resta del
// saldo. Escribe en una tabla que la cartera, `factura_saldo` y el auditor de
// cobranza no leen. Lo que entra aquí es un DICHO del cliente, y espera a que
// un humano lo cruce contra su estado de cuenta.
// ═══════════════════════════════════════════════════════════════════════════

const NO_REGISTRADO = 'No pudimos registrar tu pago en este momento. Vuelve a intentarlo en unos minutos.';

/**
 * A37-S54-04: cuántas propuestas PENDIENTES admite una misma factura. Cada propuesta dispara un correo a la flota y
 * el único freno era el límite por IP: con IPs distintas, una liga filtrada inundaba la bandeja. Pasado el tope no se
 * acepta otra hasta que la flota concilie o descarte (no es un dato fiscal: es el freno de un canal público).
 */
export const TOPE_PENDIENTES_POR_FACTURA = 25;

export type ResultadoPropuesta =
  | { ok: true; id: string; repetida: false }
  /** La misma fecha, monto y referencia ya estaban. No es un error: es el
   *  segundo clic, o el cliente comprobando que sí quedó. */
  | { ok: true; id: null; repetida: true }
  /** `limite: true` = se rebasó un tope (por hora o de pendientes por factura): la ruta contesta 429, no 503. */
  | { ok: false; motivo: string; limite?: true };

/** A37-L-06: tope de propuestas por LIGA y por FLOTA en la última hora (cada una manda un correo al contralor). */
export const TOPE_PROPUESTAS_LIGA_HORA = 5;
export const TOPE_PROPUESTAS_FLOTA_HORA = 60;

/**
 * Guarda lo que el cliente dice que pagó.
 *
 * NUNCA LANZA: quien la llama es una página pública, y una excepción ahí se
 * convierte en una pantalla de error genérica que no le dice al cliente si su
 * pago quedó registrado o no — que es la única pregunta que trae.
 */
export async function registrarPropuesta(
  liga: { ligaId: string; tenantId: string; facturaId: string },
  v: PropuestaValida,
): Promise<ResultadoPropuesta> {
  try {
    // A37-S54-02: el índice único solo cubre las PENDIENTES. Si ese depósito (misma fecha, monto y referencia equivalente) ya
    // tiene su abono —conciliado o capturado a mano—, no entra otra pendiente que acabe en un segundo abono real: se contesta
    // lo mismo que al segundo clic. Si no se puede preguntar NO se bloquea al cliente (queda el índice y la revisión del
    // contralor, y `conciliarPropuesta` repite esta pregunta fail-closed antes de crear dinero).
    try {
      if (await abonoEquivalente(liga.tenantId, { facturaId: liga.facturaId, fecha: v.fecha, monto: v.monto, referencia: v.referencia })) {
        logger.info('portal_pago.propuesta_ya_conciliada', { factura: liga.facturaId });
        return { ok: true, id: null, repetida: true };
      }
    } catch (e) {
      logger.warn('portal_pago.propuesta_duplicado_no_comprobado', { err: e instanceof Error ? e.message : String(e) });
    }
    // F102: contar e insertar es UN paso en la base, bajo un candado por flota (1063). Separados, varias peticiones a la vez leían el
    // mismo conteo y entraban todas, cada una con su correo. Si la función no contesta, no se registra: el cliente reintenta.
    const { data, error } = await acotada(supabaseAdmin().rpc('portal_pago_propuesta_registrar', {
      p_tenant: liga.tenantId,
      p_liga: liga.ligaId,
      p_factura: liga.facturaId,
      p_fecha: v.fecha,
      p_monto: v.monto,
      p_referencia: v.referencia,
      p_metodo: v.metodo,
      p_tope_liga_hora: TOPE_PROPUESTAS_LIGA_HORA,
      p_tope_flota_hora: TOPE_PROPUESTAS_FLOTA_HORA,
      p_tope_factura: TOPE_PENDIENTES_POR_FACTURA,
    }), 'registrarPropuesta');
    if (error) {
      logger.error('portal_pago.propuesta', { err: error.message });
      return { ok: false, motivo: NO_REGISTRADO };
    }
    const r = (data ?? {}) as { codigo?: unknown; id?: unknown };
    if (r.codigo === 'repetida') return { ok: true, id: null, repetida: true };
    if (r.codigo === 'tope_hora') {
      logger.warn('portal_pago.propuesta_tope_rebasado', { tenant: liga.tenantId });
      return { ok: false, limite: true, motivo: 'Ya hay varios pagos registrados por confirmar en esta factura. Espera a que quien te la emitió los revise, o escríbele directamente.' };
    }
    if (r.codigo === 'tope_factura') {
      logger.warn('portal_pago.propuesta_tope', { facturaId: liga.facturaId });
      return { ok: false, limite: true, motivo: 'Esta factura ya tiene varios pagos registrados por conciliar. Avísale a tu contacto en la empresa para que los revise.' };
    }
    const id = r.codigo === 'creada' ? r.id : null;
    if (!id) {
      logger.error('portal_pago.propuesta', { err: 'la base no devolvió el id de la propuesta' });
      return { ok: false, motivo: NO_REGISTRADO };
    }

    // La bitácora del panel: el contralor tiene que poder ver el hecho aunque
    // el correo del aviso se pierda. El actor es `'sistema'` a propósito —no
    // hay una cuenta detrás, hay un tercero con un token.
    await anotarBitacora(
      {
        tenantId: liga.tenantId, actor: 'sistema',
        accion: 'portal_pago.propuesta_registrada',
        entidad: 'portal_pago_propuesta', entidadId: String(id),
        detalle: { facturaId: liga.facturaId, fecha: v.fecha, monto: v.monto, metodo: v.metodo },
      },
      { evento: 'portal_pago.bitacora_no_escribio' },
    );

    return { ok: true, id: String(id), repetida: false };
  } catch (e) {
    logger.error('portal_pago.propuesta', { err: e instanceof Error ? e.message : String(e) });
    return { ok: false, motivo: NO_REGISTRADO };
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// A37-S54-02 — «ESE DEPÓSITO YA ESTÁ CONCILIADO».
//
// El índice único de la bandeja (0237, `portal_pago_propuesta_unica_pendiente`) es PARCIAL sobre las PENDIENTES a propósito: una
// propuesta descartada no debe impedir que el cliente vuelva a registrar su depósito. El costo es que una propuesta ya
// CONCILIADA tampoco compite: el cliente (o un segundo clic horas después, o la misma referencia con otra ortografía) registra
// de nuevo la misma fecha, monto y referencia, entra otra pendiente, y el contralor genera un segundo abono REAL — la
// idempotencia de `conciliarPropuesta` es solo por `propuestaId`.
//
// Este módulo responde UNA pregunta: ¿ya existe, en `pago_recibido` de ESTA factura, un abono con la misma fecha, el mismo monto
// y una referencia equivalente? Toda propuesta conciliada tiene su abono (`pago_id`), así que mirar el abono cubre también a las
// propuestas conciliadas y a los abonos capturados a mano. Vive aquí, en el módulo ligero de la ruta pública (solo
// `supabaseAdmin`): no debe arrastrar la cadena de facturación, y `portal_pago_escritura.ts` lo importa de aquí para conciliar.
// ═══════════════════════════════════════════════════════════════════════════

/**
 * La referencia bancaria reducida a lo que identifica el movimiento: mayúsculas y solo letras y dígitos. «spei-8891 »,
 * «SPEI 8891» y «Spei8891» son el mismo depósito. Vacío = no hay con qué comparar (nunca coincide).
 */
export function referenciaNormalizada(r: string | null | undefined): string {
  return (r ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * El id del abono equivalente que ya existe en la factura, o `null`. LANZA si no pudo preguntar: cada llamador decide si ese
 * silencio es fail-open (la ruta pública, que tiene detrás el índice y la revisión humana) o fail-closed (conciliar dinero).
 *
 * `excluirPropuestaId`: el abono de ESA propuesta no cuenta como duplicado (el rescate de una conciliación que murió entre crear
 * el abono y sellar la propuesta tiene que poder terminar).
 */
export async function abonoEquivalente(
  tenantId: string,
  p: { facturaId: string; fecha: string; monto: number; referencia: string },
  excluirPropuestaId?: string,
): Promise<string | null> {
  const ref = referenciaNormalizada(p.referencia);
  if (ref === '') return null;
  const { data, error } = await acotada(supabaseAdmin().from('pago_recibido')
    .select('id, referencia, propuesta_id')
    .eq('tenant_id', tenantId).eq('factura_id', p.facturaId)
    .eq('fecha', p.fecha).eq('monto', p.monto)
    .order('id').limit(50), 'portal_pago.abono_equivalente');
  if (error) throw new Error(`abonoEquivalente: ${error.message}`);
  for (const f of (Array.isArray(data) ? data : []) as Array<{ id?: unknown; referencia?: unknown; propuesta_id?: unknown }>) {
    if (excluirPropuestaId && String(f.propuesta_id ?? '') === excluirPropuestaId) continue;
    if (referenciaNormalizada(typeof f.referencia === 'string' ? f.referencia : null) === ref) return String(f.id);
  }
  return null;
}
