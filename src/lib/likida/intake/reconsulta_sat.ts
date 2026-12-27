// ═══════════════════════════════════════════════════════════════════════════
// RECONSULTA AL SAT — lo que quedó sin veredicto se vuelve a preguntar solo.
//
// Un folio fiscal sin respuesta del SAT está «por confirmar» y no cuenta como
// deducible (`cuadre/engine.ts`). Si nadie volviera a preguntar, una caída del
// SAT de una hora le costaría la deducción a la flota. Corre dentro del cron
// `buzon-entrega` (cada 15 minutos).
//
//   · Turnos: `reclamar_cfdi_por_confirmar` (1065) reparte uno por flota antes
//     del segundo de cualquiera, y aparta lo reclamado mientras se pregunta.
//   · Espera creciente: 15 min, 30, 1 h… hasta 24 h. Plazo: 15 días; vencido,
//     queda «agotado» y lo ve la oficina en sus avisos.
//   · El veredicto se aplica con la MISMA política que a la entrada
//     (`procedencia_cfdi.ts`). Un gasto de un viaje ya liquidado nunca se toca.
//   · «No encontrado» es ambiguo (un RFC o un total mal leídos dan lo mismo) y
//     el SAT tarda en publicar lo recién timbrado: solo se concluye pasadas 72 h
//     y con el XML a la vista. Sin archivo queda por confirmar: el total del
//     gasto puede traer propina o venir de una lectura.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '../presupuesto';
import { anotarBitacora } from '../bitacora_escritura';
import { conPool } from '../lotes';
import { aplicarVeredictoSat, guardarXmlConProcedencia, leerXmlGuardado, updateGastoCfdiXml } from '../repo';
import { esConsolidado, parseCfdiXml, type CfdiXmlData } from './cfdi_xml';
import { guardarYConciliarConsolidado } from './consolidado';
import { ingerirRep, parseRepXml, type RepXmlData } from './rep';
import { comprobarCfdi, esVerificada, rfcsDeFlota, type OrigenCfdi, type Procedencia } from './procedencia_cfdi';

export const TOPE_POR_PASADA = 40;
const EN_VUELO = 4;
/** Lo que dura apartado un folio reclamado: más que el techo de la función, para que otra pasada no lo repita. */
const ARRIENDO_SEG = 300;
const MIN_MS = 60_000;
const HORA_MS = 60 * MIN_MS;
export const ESPERA_INICIAL_MS = 15 * MIN_MS;
export const ESPERA_MAXIMA_MS = 24 * HORA_MS;
export const PLAZO_MS = 15 * 24 * HORA_MS;
export const GRACIA_NO_ENCONTRADO_MS = 72 * HORA_MS;
/** Tantas seguidas sin respuesta = el SAT está caído: se deja de insistir en esta pasada. */
const SIN_RESPUESTA_SEGUIDAS = 6;

export interface FilaReconsulta {
  tenant_id: string; cfdi_uuid: string; intentos: number; primero_en: string;
  /** Gastos con ese folio, y cuántos siguen en un viaje sin liquidar. */
  gastos: number; abiertos: number; gasto_id: string | null; viaje_id: string | null;
  total: number | string | null; rfc_emisor: string | null; rfc_receptor: string | null;
  emision_propia: boolean; ya_verificado: boolean; tiene_xml: boolean; xml_origen: string | null;
}

export interface ResumenReconsulta {
  reclamados: number; vigentes: number; cancelados: number; noEncontrados: number;
  /** Siguen sin respuesta: vuelven a tocar más tarde. */
  enEspera: number; agotados: number; errores: number;
  /** Reclamados que no se alcanzaron a preguntar (reloj o SAT caído): su turno se devuelve. */
  devueltos: number;
}

/** Espera antes del intento siguiente al número `intentos`. */
export function esperaTras(intentos: number): number {
  return Math.min(ESPERA_MAXIMA_MS, ESPERA_INICIAL_MS * 2 ** Math.min(Math.max(intentos, 1) - 1, 10));
}

type Veredicto = 'vigente' | 'cancelado' | 'no_encontrado' | 'pendiente' | 'agotado';

async function anotar(f: FilaReconsulta, cambios: Record<string, unknown>): Promise<void> {
  const { error } = await acotada(supabaseAdmin().from('cfdi_reconsulta').update(cambios)
    .eq('tenant_id', f.tenant_id).eq('cfdi_uuid', f.cfdi_uuid), 'reconsulta.anotar');
  // Sin anotar, el arriendo vence solo y se vuelve a preguntar: se repite una consulta, no se pierde nada.
  if (error) logger.warn('reconsulta.anotar', { tenant: f.tenant_id, err: error.message });
}

/** El rastro para una persona. El aviso visible sale de `cfdi_por_atender` (campana) y de la diferencia en el cuadre del viaje. */
async function avisar(f: FilaReconsulta, que: 'cancelado' | 'no_encontrado' | 'agotado' | 'no_corregible', detalle: Record<string, unknown> = {}): Promise<void> {
  logger.warn('reconsulta.requiere_persona', { tenant: f.tenant_id, que, gastos: f.abiertos });
  await anotarBitacora({
    tenantId: f.tenant_id, actor: 'sistema', accion: `cfdi.reconsulta_${que}`, entidad: 'gasto', entidadId: f.gasto_id ?? f.cfdi_uuid,
    detalle: { cfdi_uuid: f.cfdi_uuid, gastos: f.abiertos, intentos: f.intentos, ...detalle },
  }, { unica: true });
}

type Archivo = { xml: string; origen: Exclude<OrigenCfdi, 'sat'>; conocido: boolean } & ({ tipo: 'factura'; x: CfdiXmlData } | { tipo: 'pago'; x: RepXmlData });

/** El XML guardado, ya leído. `null` = no hay, o lo que hay no es ese comprobante. */
async function archivoDe(f: FilaReconsulta): Promise<Archivo | null> {
  if (!f.tiene_xml) return null;
  const g = await leerXmlGuardado(f.tenant_id, f.cfdi_uuid);
  if (!g || g.procedencia.origen === 'sat') return null;
  const base = { xml: g.xml, origen: g.procedencia.origen, conocido: f.xml_origen !== null };
  const x = parseCfdiXml(g.xml);
  if (x?.tipoComprobante === 'P') {
    const rep = parseRepXml(g.xml);
    return rep && rep.uuid.toLowerCase() === f.cfdi_uuid ? { ...base, tipo: 'pago', x: rep } : null;
  }
  return x && x.uuid?.toLowerCase() === f.cfdi_uuid ? { ...base, tipo: 'factura', x } : null;
}

/** Pregunta con lo que hay capturado en el gasto: sin archivo, el RFC receptor puede faltar y se prueba con los de la flota. */
async function preguntarSinArchivo(f: FilaReconsulta, timeoutMs: number): Promise<{ p: Procedencia; receptor?: string; datosPropios: boolean }> {
  const receptores = f.rfc_receptor ? [f.rfc_receptor] : (await rfcsDeFlota(f.tenant_id)).slice(0, 3);
  let p: Procedencia = { origen: 'oficina', confianza: 0, estadoSat: 'pendiente', noVerificable: receptores.length === 0 };
  let sinRespuesta = false;
  for (const receptor of receptores) {
    p = await comprobarCfdi({ uuid: f.cfdi_uuid, rfcEmisor: f.rfc_emisor ?? '', rfcReceptor: receptor, total: Number(f.total ?? NaN) }, 'oficina', timeoutMs);
    if (p.estadoSat === 'vigente' || p.estadoSat === 'cancelado') return { p, receptor, datosPropios: true };
    sinRespuesta ||= p.estadoSat === 'pendiente';
  }
  // «No encontrado» solo vale si contestó por TODOS los receptores probados.
  if (sinRespuesta && !p.noVerificable) p = { ...p, estadoSat: 'pendiente' };
  // Sin archivo, el total y los RFC son los del gasto: pueden venir de una lectura o traer la propina. Que el SAT no lo encuentre
  // con esos datos no dice nada de la factura; se sigue preguntando y, al vencer el plazo, lo ve una persona.
  return { p, datosPropios: false };
}

/** Vigente con archivo: lo mismo que se habría hecho a la entrada si el SAT hubiera contestado. `false` = hay que repetirlo. */
async function aplicarArchivo(f: FilaReconsulta, a: Archivo, p: Procedencia, venceEn: number): Promise<boolean> {
  if (!a.conocido) return true; // anterior a la 1065: no se sabe quién lo entregó, solo se anota el estado
  if (a.tipo === 'pago') {
    // El de un chofer sigue esperando a la oficina; confirmarlo no lo vuelve suyo.
    if (a.origen !== 'chofer') {
      const r = await ingerirRep(f.tenant_id, a.x, a.xml, a.origen, venceEn);
      return r.aviso !== 'sat_pendiente' && r.pendientes === 0;
    }
  } else if (esConsolidado(a.x) && a.origen === 'oficina') {
    return (await guardarYConciliarConsolidado(f.tenant_id, a.x, a.xml, 'oficina', venceEn)).aviso !== 'sat_pendiente';
  }
  const guardado = await guardarXmlConProcedencia(f.tenant_id, f.cfdi_uuid, null, a.xml, p);
  if (guardado.resultado === 'error') return false;
  const unoAUno = a.tipo === 'factura' && !esConsolidado(a.x) && (a.x.tipoComprobante === undefined || a.x.tipoComprobante === 'I');
  if (!unoAUno || !esVerificada(p) || f.gastos !== 1 || f.abiertos !== 1 || !f.gasto_id || f.ya_verificado) return true;
  try {
    await updateGastoCfdiXml(f.tenant_id, f.gasto_id, { ...a.x, fecha: a.x.fecha?.slice(0, 10) }, p);
  } catch (e) {
    const code = (e as { code?: string }).code;
    // CU001: el viaje se liquidó entre medias. CU017: el importe ya estaba verificado con otro total. Reintentar no lo cambia.
    if (code !== 'CU001' && code !== 'CU017') throw e;
    await avisar(f, 'no_corregible', { motivo: code === 'CU001' ? 'viaje liquidado' : 'importe ya verificado' });
  }
  return true;
}

async function reprogramar(f: FilaReconsulta, ahora: number, detalle: string): Promise<Veredicto> {
  const espera = esperaTras(f.intentos);
  if (ahora + espera > Date.parse(f.primero_en) + PLAZO_MS) {
    await anotar(f, { estado: 'agotado', detalle });
    await avisar(f, 'agotado', { motivo: detalle });
    return 'agotado';
  }
  await anotar(f, { proximo_en: new Date(ahora + espera).toISOString(), detalle });
  return 'pendiente';
}

async function reconsultarUno(f: FilaReconsulta, ahora: number, venceEn: number, timeoutMs: number): Promise<{ veredicto: Veredicto; contesto: boolean }> {
  const archivo = await archivoDe(f);
  const { p, receptor, datosPropios } = archivo
    ? { p: await comprobarCfdi(archivo.x, archivo.origen, timeoutMs), receptor: undefined, datosPropios: true }
    : await preguntarSinArchivo(f, timeoutMs);

  if (p.estadoSat === 'pendiente' || p.estadoSat === null) {
    return { veredicto: await reprogramar(f, ahora, p.noVerificable ? 'faltan datos para preguntar' : 'el SAT no contestó'), contesto: p.noVerificable === true };
  }
  if (p.estadoSat === 'no_encontrado' && (!datosPropios || ahora < Date.parse(f.primero_en) + GRACIA_NO_ENCONTRADO_MS)) {
    return { veredicto: await reprogramar(f, ahora, datosPropios ? 'el SAT no lo encuentra' : 'por confirmar: el SAT no lo encuentra con los datos capturados'), contesto: true };
  }
  if (p.estadoSat === 'vigente' && archivo && !(await aplicarArchivo(f, archivo, p, venceEn))) {
    return { veredicto: await reprogramar(f, ahora, 'confirmado, falta aplicarlo'), contesto: true };
  }
  const r = await aplicarVeredictoSat(f.tenant_id, f.cfdi_uuid, p.estadoSat, { efos: p.efos, efosRevisar: p.efosRevisar, rfcReceptor: receptor });
  await anotar(f, { estado: 'resuelto', detalle: p.estadoSat });
  if (p.estadoSat !== 'vigente') await avisar(f, p.estadoSat, { liquidados: r.liquidados });
  return { veredicto: p.estadoSat, contesto: true };
}

/**
 * Una pasada. `venceEn` = a partir de cuándo ya no se empieza ninguno. Lanza solo si no se pudo reclamar; el fallo de un
 * folio no detiene a los demás.
 */
export async function reconsultarPendientesSat(o: { venceEn: number; tope?: number; timeoutMs?: number }): Promise<ResumenReconsulta> {
  const r: ResumenReconsulta = { reclamados: 0, vigentes: 0, cancelados: 0, noEncontrados: 0, enEspera: 0, agotados: 0, errores: 0, devueltos: 0 };
  const { data, error } = await acotada(supabaseAdmin().rpc('reclamar_cfdi_por_confirmar', {
    p_limite: o.tope ?? TOPE_POR_PASADA, p_arriendo_seg: ARRIENDO_SEG,
  }), 'reconsulta.reclamar');
  if (error) throw new Error(`reconsultarPendientesSat: ${error.message}`);
  const filas = (data ?? []) as FilaReconsulta[];
  r.reclamados = filas.length;

  let seguidas = 0;
  await conPool(filas, EN_VUELO, async (f) => {
    if (Date.now() >= o.venceEn || seguidas >= SIN_RESPUESTA_SEGUIDAS) {
      r.devueltos++;
      await anotar(f, { intentos: Math.max(0, f.intentos - 1), proximo_en: new Date(Date.now() + ESPERA_INICIAL_MS).toISOString() });
      return;
    }
    let uno: { veredicto: Veredicto; contesto: boolean };
    try {
      uno = await reconsultarUno(f, Date.now(), o.venceEn, o.timeoutMs ?? 4000);
    } catch (e) {
      // Con la misma espera y el mismo plazo: uno que siempre falla no puede repetirse cada pasada para siempre.
      r.errores++;
      logger.error('reconsulta.fallo', { tenant: f.tenant_id, err: e instanceof Error ? e.message : String(e) });
      await reprogramar(f, Date.now(), 'no se pudo aplicar');
      return;
    }
    const { veredicto, contesto } = uno;
    seguidas = contesto ? 0 : seguidas + 1;
    if (veredicto === 'vigente') r.vigentes++;
    else if (veredicto === 'cancelado') r.cancelados++;
    else if (veredicto === 'no_encontrado') r.noEncontrados++;
    else if (veredicto === 'agotado') r.agotados++;
    else r.enEspera++;
  });
  return r;
}
