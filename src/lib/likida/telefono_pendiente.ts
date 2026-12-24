// ═══════════════════════════════════════════════════════════════════════════
// EL NÚMERO POR CONFIRMAR (migración 1049).
//
// El teléfono decide de qué flota es un mensaje, y capturarlo no prueba que sea de quien se registra. Un alta o un cambio de
// número se guarda en `telefono_pendiente`; pasa a ser el número vigente cuando su titular lo acepta DESDE ese WhatsApp.
//
//  · El titular escribe primero (la ventana de 24 h queda abierta), así que la pregunta sale con botones normales: no necesita
//    ninguna plantilla nueva de Meta. La invitación que ya existía (`invitacion_operador.ts`) es la que lo invita a escribir.
//  · Mientras no confirma, lo que mandó no se guarda: se le pregunta y se le pide repetirlo después.
//  · Un pendiente NO identifica, no recibe avisos de operación y no le reserva el número a la flota que lo capturó.
//  · A quien ya tiene un número vigente nunca se le interrumpe: la pregunta solo sale donde el bot iba a decir «no te tengo registrado».
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { rateLimit } from '@/lib/ratelimit';
import { sendButtons, sendText } from '@/lib/meta/client';
import { conFlotaQueEnvia } from '@/lib/saas/flota_que_envia';
import { acotada } from './presupuesto';
import { anotarBitacora } from './bitacora_escritura';
import { esMarcadorSinTelefono } from './operador_sin_telefono';
import { esUuidValido } from './intake/cfdi';
import { identidadDeTelefono } from './identidad_telefono';
import { canonicoDeRemitente } from './telefono_variantes';

/** Igual que en `telefono_pendientes` (1049): después de esto la flota tiene que volver a guardarlo. */
export const DIAS_VIGENCIA_PENDIENTE = 90;
/** Tras un «no la conozco», la misma flota no puede volver a pedir ese número durante este plazo. */
export const DIAS_TRAS_RECHAZO = 30;
/** Cuántos operadores con número sin confirmar puede acumular una flota. Deja pasar una carga completa de archivo (2,000 filas). */
export const MAX_PENDIENTES_POR_FLOTA = 2500;
/** Preguntas por número y hora: suficiente para quien insiste, y no convierte al bot en eco. */
const PREGUNTAS_POR_HORA = 10;
const DIA_MS = 86_400_000;

export type TipoPendiente = 'operador' | 'app_user' | 'vigia_contacto';

/** Lo que se escribe en la fila al capturar un número sin confirmar. */
export function columnasPendiente(telefono: string, ahora: Date = new Date()): Record<string, string | null> {
  return { telefono_pendiente: telefono, telefono_pendiente_en: ahora.toISOString(), telefono_rechazado_en: null };
}
/** Lo que se escribe para retirar un pendiente. */
export const SIN_PENDIENTE = { telefono_pendiente: null, telefono_pendiente_en: null, telefono_rechazado_en: null } as const;

export interface TelefonoPorConfirmar { telefono: string; estado: 'por_confirmar' | 'rechazado' | 'vencido' }

/** PURA. De las tres columnas a lo que se enseña; `null` si no hay nada pendiente. */
export function leerPendiente(f: Record<string, unknown> | null | undefined, ahora: Date = new Date()): TelefonoPorConfirmar | null {
  const tel = f?.telefono_pendiente;
  if (typeof tel !== 'string' || tel === '') return null;
  if (f?.telefono_rechazado_en) return { telefono: tel, estado: 'rechazado' };
  const en = Date.parse(String(f?.telefono_pendiente_en ?? ''));
  return { telefono: tel, estado: Number.isFinite(en) && ahora.getTime() - en > DIAS_VIGENCIA_PENDIENTE * DIA_MS ? 'vencido' : 'por_confirmar' };
}

/** PURA. ¿El titular rechazó hace poco? Entonces la flota no puede volver a pedirlo todavía. */
export function rechazoVigente(f: Record<string, unknown> | null | undefined, ahora: Date = new Date()): boolean {
  const en = Date.parse(String(f?.telefono_rechazado_en ?? ''));
  return Number.isFinite(en) && ahora.getTime() - en < DIAS_TRAS_RECHAZO * DIA_MS;
}

/**
 * De estos números, los que ya le dijeron «no la conozco» a ESTA flota dentro del plazo. Vive fuera de la ficha (`telefono_rechazo`, 1049):
 * cambiar de número y volver, o dar de baja y reactivar, no lo borra. Lanza si la base no contesta: sin saberlo no se vuelve a pedir.
 */
export async function telefonosRechazados(tenantId: string, telefonos: string[]): Promise<Set<string>> {
  const unicos = [...new Set(telefonos)];
  if (unicos.length === 0) return new Set();
  const { data, error } = await acotada(supabaseAdmin().rpc('telefonos_rechazados', { p_tenant: tenantId, p_telefonos: unicos }), 'telefonosRechazados');
  if (error) throw new Error(`telefonosRechazados: ${error.message}`);
  if (!Array.isArray(data)) throw new Error('telefonosRechazados: la base no devolvió la lista');
  return new Set(data.map(String));
}

/** Los números por confirmar de una página de operadores. Lanza si la base no contesta: sin saberlo no se puede decir «sin teléfono». */
export async function pendientesDeOperadores(tenantId: string, ids: string[]): Promise<Map<string, TelefonoPorConfirmar>> {
  const salida = new Map<string, TelefonoPorConfirmar>();
  const validos = [...new Set(ids.filter(esUuidValido))];
  if (validos.length === 0) return salida;
  const { data, error } = await acotada(
    supabaseAdmin().from('operador').select('id, telefono_pendiente, telefono_pendiente_en, telefono_rechazado_en')
      .eq('tenant_id', tenantId).in('id', validos).not('telefono_pendiente', 'is', null),
    'pendientesDeOperadores',
  );
  if (error) throw new Error(`pendientesDeOperadores: ${error.message}`);
  for (const f of (data ?? []) as Array<Record<string, unknown>>) {
    const p = leerPendiente(f);
    if (p) salida.set(String(f.id), p);
  }
  return salida;
}

/** Cuántos operadores de la flota tienen un número sin confirmar. Lanza si la base no contesta. */
export async function contarPorConfirmar(tenantId: string): Promise<number> {
  const { count, error } = await acotada(
    supabaseAdmin().from('operador').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId).not('telefono_pendiente', 'is', null),
    'contarPorConfirmar',
  );
  if (error) throw new Error(`contarPorConfirmar: ${error.message}`);
  return count ?? 0;
}

// ── El chat del titular ────────────────────────────────────────────────────

export interface MensajeDeTitular {
  from: string;
  type: string;
  text?: string;
  /** Flota dueña de la línea por la que entró; ausente = línea de la plataforma. */
  tenantId?: string | null;
}

interface FilaPendiente { tipo: TipoPendiente; ref_id: string; tenant_id: string; flota: string | null }

const RE_BOTON = /^tel_(si|no):(operador|app_user|vigia_contacto):([0-9a-f-]{36})$/i;

const COMO: Record<TipoPendiente, string> = {
  operador: 'como operador',
  app_user: 'como parte de su equipo de oficina',
  vigia_contacto: 'como contacto de un cliente',
};

function preguntaDe(p: FilaPendiente): string {
  const flota = (p.flota ?? '').trim().slice(0, 80) || 'Una empresa';
  return `Hola. ${flota} registró este número en Likida ${COMO[p.tipo]}. ¿Confirmas que es correcto?\n\n`
    + 'Hasta que confirmes no guardamos lo que mandes por aquí. Si no conoces a esa empresa, elige «No la conozco».';
}

/** Solo los 4 últimos dígitos. */
const enmascarado = (telefono: string): string => `***${telefono.slice(-4)}`;

const baseSinMigrar = (codigo?: string): boolean => codigo === '42883' || codigo === 'PGRST202';

/**
 * La respuesta a la pregunta. Devuelve `true` si el mensaje era eso y ya se contestó. Va al principio del turno: solo mira
 * mensajes con el id de estos botones, así que ningún otro mensaje cambia de camino.
 */
export async function atenderRespuestaTelefono(msg: MensajeDeTitular): Promise<boolean> {
  const m = msg.type === 'text' ? RE_BOTON.exec(msg.text?.trim() ?? '') : null;
  if (!m) return false;
  const acepta = m[1].toLowerCase() === 'si';
  const tipo = m[2].toLowerCase() as TipoPendiente;
  const refId = m[3].toLowerCase();
  const telefono = canonicoDeRemitente(msg.from);
  if (!telefono || !esUuidValido(refId)) return false;

  const { data, error } = await acotada(
    supabaseAdmin().rpc(acepta ? 'telefono_confirmar' : 'telefono_rechazar', {
      p_tipo: tipo, p_ref: refId, p_telefono: telefono, p_tenant: msg.tenantId ?? null,
    }),
    'telefono_pendiente.respuesta',
  );
  // Se lanza: el turno contesta que hubo una falla y el mensaje se reintenta. Nunca se da por confirmado.
  if (error) throw new Error(`telefono_pendiente: no se pudo registrar la respuesta — ${error.message}`);
  const f = (Array.isArray(data) ? data[0] : data) as { resultado?: string; tenant_id?: string | null; flota?: string | null; anterior?: string | null } | null;
  const flota = (f?.flota ?? '').trim() || 'esa empresa';

  if (f?.resultado === 'confirmado' && f.tenant_id) {
    if (tipo === 'operador') {
      const de = esMarcadorSinTelefono(f.anterior) ? null : f.anterior ?? null;
      await anotarBitacora({
        tenantId: f.tenant_id, actor: {}, accion: 'operador.telefono_cambiado', entidad: 'operador', entidadId: refId,
        detalle: { de, a: telefono, confirmado_por_titular: true },
      });
    } else if (tipo === 'app_user') {
      await anotarBitacora({ tenantId: f.tenant_id, actor: {}, accion: 'usuario.telefono_confirmado', entidad: 'app_user', entidadId: refId, detalle: { confirmado_por_titular: true } });
    }
    logger.info('telefono_pendiente.confirmado', { tenantId: f.tenant_id, tipo, refId });
    await sendText(msg.from, `Listo, tu número quedó confirmado con ${flota}. Ya puedes usar este chat. Si antes mandaste algo, envíalo otra vez: no lo guardamos.`);
    return true;
  }
  if (f?.resultado === 'en_uso') {
    logger.warn('telefono_pendiente.en_uso', { tenantId: f.tenant_id ?? null, tipo, refId });
    await sendText(msg.from, `Tu número todavía está activo en otro registro de Likida y no se puede pasar a ${flota}. Pide que te den de baja ahí y vuelve a escribir por aquí para confirmar.`);
    return true;
  }
  if (f?.resultado === 'rechazado' && f.tenant_id) {
    if (tipo !== 'vigia_contacto') {
      await anotarBitacora({
        tenantId: f.tenant_id, actor: {}, accion: tipo === 'operador' ? 'operador.telefono_rechazado' : 'usuario.telefono_rechazado',
        entidad: tipo, entidadId: refId, detalle: { rechazado_por_titular: true },
      });
    }
    logger.warn('telefono_pendiente.rechazado', { tenantId: f.tenant_id, tipo, refId });
    await sendText(msg.from, 'Entendido. Tu número no queda ligado a esa empresa y no guardamos lo que escribiste.');
    return true;
  }
  await sendText(msg.from, 'Esa solicitud ya no está vigente. Si tu empresa te acaba de registrar, escribe un mensaje y te vuelvo a preguntar.');
  return true;
}

/**
 * Se llama donde el bot iba a contestar «no te tengo registrado». Si alguna flota espera a que este número confirme, pregunta
 * (nombrándola) y devuelve `true`: el turno termina sin guardar el contenido. `false` = nadie lo espera, o el número ya
 * identifica a alguien; el llamador sigue como siempre.
 */
export async function preguntarTelefonoPendiente(msg: MensajeDeTitular): Promise<boolean> {
  const telefono = canonicoDeRemitente(msg.from);
  if (!telefono) return false;
  let filas: FilaPendiente[];
  try {
    const { data, error } = await acotada(supabaseAdmin().rpc('telefono_pendientes', { p_telefono: telefono }), 'telefono_pendiente.leer');
    if (error) {
      if (!baseSinMigrar(error.code)) logger.error('telefono_pendiente.no_leido', { para: enmascarado(telefono), err: error.message });
      return false;
    }
    filas = (Array.isArray(data) ? data : []) as FilaPendiente[];
  } catch (e) {
    logger.error('telefono_pendiente.no_leido', { para: enmascarado(telefono), err: e instanceof Error ? e.message : String(e) });
    return false;
  }
  // Por la línea de una flota solo se habla de esa flota.
  const mias = filas.filter((f) => f && f.ref_id && f.tenant_id && f.tipo in COMO && (!msg.tenantId || f.tenant_id === msg.tenantId));
  if (mias.length === 0) return false;

  // Quien ya está registrado conserva su servicio: solo se pregunta cuando la base AFIRMA que el número no identifica a nadie, o que
  // identifica a alguien de OTRA flota y el mensaje entró por la línea de ésta (ahí ya se le iba a decir que no está registrado).
  const id = await identidadDeTelefono(msg.from);
  const deOtraFlota = Boolean(msg.tenantId && id.tenantId && id.tenantId !== msg.tenantId);
  if (id.resultado !== 'ninguna' && !deOtraFlota) return false;

  if (!(await rateLimit(`tel-pendiente:${telefono}`, PREGUNTAS_POR_HORA, 3_600_000))) return true;
  // Una pregunta por flota, las tres más recientes.
  const vistas = new Set<string>();
  for (const p of mias) {
    if (vistas.has(p.tenant_id) || vistas.size >= 3) continue;
    vistas.add(p.tenant_id);
    await sendButtons(msg.from, preguntaDe(p), [
      { id: `tel_si:${p.tipo}:${p.ref_id}`, titulo: 'Sí, confirmo' },
      { id: `tel_no:${p.tipo}:${p.ref_id}`, titulo: 'No la conozco' },
    ]);
  }
  logger.info('telefono_pendiente.preguntado', { para: enmascarado(telefono), flotas: vistas.size });
  return true;
}

/**
 * Aviso de un cambio de número pedido para un operador que YA tenía uno vigente: al número anterior y al dueño. El número
 * vigente no cambia hasta que el nuevo confirme, así que esto es para que alguien lo note, no una compuerta. Nunca lanza.
 */
export async function avisarCambioDeNumero(a: { tenantId: string; operador: string; anterior: string | null; avisarAlDueno: boolean }): Promise<void> {
  if (a.anterior) {
    try {
      const anterior = a.anterior;
      await conFlotaQueEnvia(a.tenantId, async () => { await sendText(anterior, 'Tu empresa pidió cambiar el número con el que usas Likida. Este sigue siendo tu número hasta que el nuevo confirme. Si tú no lo pediste, avísale a tu empresa.'); });
    } catch (e) {
      logger.warn('telefono_pendiente.aviso_anterior_fallo', { tenantId: a.tenantId, err: e instanceof Error ? e.message : String(e) });
    }
  }
  if (!a.avisarAlDueno) return;
  try {
    const { data, error } = await acotada(
      supabaseAdmin().from('app_user').select('telefono, activo').eq('tenant_id', a.tenantId).eq('rol', 'flota_admin').not('telefono', 'is', null).order('id').limit(5),
      'telefono_pendiente.duenos',
    );
    if (error) throw new Error(error.message);
    const { avisarOficina, parametrosAvisoOficina } = await import('@/lib/meta/aviso_oficina');
    const { appUrl } = await import('@/lib/env');
    for (const d of (data ?? []) as Array<{ telefono: string; activo?: boolean | null }>) {
      if (d.activo === false) continue;
      await avisarOficina(d.telefono, `Se pidió cambiar el WhatsApp de ${a.operador}. El número anterior sigue vigente hasta que el nuevo confirme. Si no lo reconoces, revísalo en Operadores.`, {
        parametros: parametrosAvisoOficina(a.operador, 'cambio de número de WhatsApp por confirmar', `${appUrl()}/dashboard/operadores`),
        contexto: { tenantId: a.tenantId, agente: 'operadores' },
      });
    }
  } catch (e) {
    logger.warn('telefono_pendiente.aviso_dueno_fallo', { tenantId: a.tenantId, err: e instanceof Error ? e.message : String(e) });
  }
}
