// ═══════════════════════════════════════════════════════════════════════════
// EL ÚNICO ESCRITOR DE `bitacora_auditoria` (0053).
//
// La auditoría 18 (A1) encontró 17 `insert` escritos a mano —cada módulo con
// su copia del mismo bloque de siete campos— y tres formas distintas de firmar
// al actor: con `actor_id` + `actor_email`, solo con `actor_id`, o sin ninguno.
// Una copia ya se había desincronizado (`facturacion/avisar.ts` escribía la
// entidad equivocada con el id del tenant). Un registro de auditoría cuya
// forma no la garantiza nada se audita a mano, que es cuando ya no sirve.
//
// Aquí vive la forma, UNA vez: la entidad es una unión cerrada, el actor se
// firma siempre con las dos columnas (o se declara `'sistema'` a propósito —
// un cron, una corrida sin persona— y quedan en null DICIÉNDOLO en el código),
// y el fallo es best-effort: la acción que se anota YA ocurrió, y tirarla por
// no poder anotarla deja el sistema peor que sin registro. Se loguea, con el
// evento que cada módulo ya tenía, y se sigue.
//
// El lector es `lib/admin/bitacora.ts` (cross-tenant, a propósito). Una prueba
// estructural falla si reaparece un `.from('bitacora_auditoria').insert(`
// fuera de este archivo.
// ═══════════════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/supabase/admin';
import { logger } from '@/lib/logger';
import { acotada } from '@/lib/likida/presupuesto';

/** Lo que `entidad` puede decir. Ampliar AQUÍ, no en el llamador. */
export type EntidadBitacora =
  // Back-office propio de Likida (15-nov-2026): cada acto de dinero, cierre o contrato del superadmin deja rastro.
  | 'vigia_cliente_alias'
  | 'bo_entidad'
  | 'bo_cierre'
  | 'bo_gasto'
  | 'bo_proveedor'
  | 'bo_comision'
  | 'bo_pago_vendedor'
  | 'bo_contrato'
  | 'bo_contratista'
  | 'bo_obligacion'
  | 'bo_asiento'
  | 'bo_tesoreria'
  | 'tenant'
  | 'app_user'
  | 'operador'
  | 'viaje'
  | 'gasto'
  | 'cliente'
  | 'tarifa'
  | 'factura_emitida'
  | 'pago_recibido'
  | 'conector_credencial'
  | 'tenant_whatsapp_linea'
  | 'tenant_api_key'
  | 'campana'
  | 'agente_definicion'
  | 'cola_aprobacion'
  | 'interruptor'
  | 'runner'
  // A19 (0229): las vigilancias que la flota declara en lenguaje natural.
  // Quién confirmó una regla que manda WhatsApps —y quién la pausó— es
  // exactamente la clase de acto que esta tabla existe para recordar.
  | 'regla_vigilancia'
  // A18 (0228): el portal de pago del cliente. Quién emitió el enlace de una
  // factura, quién lo revocó, y quién decidió sobre lo que un tercero afirmó
  // haber pagado — los tres son actos que hay que poder reconstruir.
  | 'portal_pago_liga'
  | 'portal_pago_propuesta'
  | 'rep_emitido'
  // 1045: a qué proveedor se le dio acceso al portal, quién lo invitó y quién lo revocó.
  | 'proveedor_acceso'
  // 0231: la descarga masiva del SAT. Quién declaró CUÁL RFC se descarga y
  // quién pidió QUÉ periodo son los dos actos que hay que poder reconstruir:
  // el primero decide de qué contribuyente se lee el buzón, y el segundo
  // consume el tope diario que ese RFC tiene ante el SAT.
  | 'sat_descarga_config'
  | 'sat_descarga_solicitud'
  // Lo que Likida le cobra a una flota (0052/0057): el plan (su price), la suscripción y la mensualidad por transferencia.
  | 'plan'
  | 'suscripcion'
  | 'factura_saas'
  // 0243: la bandeja de conciliación. Ligar un CFDI a un gasto, archivarlo o
  // DESHACER cualquiera de las dos cosas son afirmaciones sobre dinero
  // deducible: «este comprobante ampara este gasto» es lo que el contador va a
  // defender ante el SAT. La anotación vive además EN LA FILA
  // (`resuelto_por_email`) y en el expediente `sat_cfdi_resolucion`; esto es la
  // copia cross-tenant que /admin reconstruye — mismo reparto que `jornada_dia`.
  | 'sat_cfdi_descargado'
  // El permiso de la flota para que Likida guarde su contraseña de portal y
  // reconecte sola (0233). Es un CONSENTIMIENTO: quién lo dio, cuándo, quién
  // lo revocó, y cada vez que la máquina lo ejerció. Sin esto, «reconecté
  // sola el 9 de agosto» sería una frase sin respaldo.
  | 'portal_relogin'
  // 0268: el ciclo del ticket de soporte. Quién lo TOMÓ y quién lo CERRÓ son
  // los dos actos que la fila sola no reconstruye: `asignado_a` guarda al dueño
  // ACTUAL (se sobrescribe al reasignar) y `estado` guarda el último, no la
  // secuencia. El hilo (`ticket_mensaje`, con su `autor_id`) ya es el registro
  // de qué se dijo; esto es el de qué se decidió.
  | 'ticket_soporte'
  // 0241: el registro de jornada de la LFT 132 fr. XXXIV. Corregir una hora de
  // un trabajador, o cerrar su día, son actos con consecuencia jurídica: el
  // 805 de la propia LFT hace que la ausencia o el desaseo de este documento se
  // vuelva una presunción en contra del patrón. La anotación vive además EN LA
  // FILA (`anulado_por_email`, `cerrado_por_email`); esto es la copia
  // cross-tenant que /admin puede reconstruir sin tocar el expediente.
  | 'jornada_dia'
  // Comandos de administración de PLATAFORMA recibidos por WhatsApp (0059,
  // `admin_comandos_wa.ts`): "aprobar <id>", "correr <rutina>", "estatus".
  // Van sin tenant (`tenantId: null`, igual que 'cola_aprobacion') porque las
  // tablas que tocan (`cola_aprobacion`, `bus_*`) tampoco tienen una — son de
  // Javier, no de una flota. `entidadId` es el id de la pieza, el nombre de
  // la rutina, o 'general' para un "estatus" sin argumento.
  | 'comando_admin_wa'
  // 0260/0265: los accesos MCP (Claude, ChatGPT) de un usuario a los datos de
  // su flota. Cortarlos es un acto sobre una credencial —de la misma clase que
  // revocar una `tenant_api_key`— y quién lo cortó no tiene columna en
  // `mcp_oauth_token`: esta anotación es su única memoria.
  | 'mcp_oauth_token'
  // 0440: la aprobación o el rechazo de un cliente OAuth desconocido por el
  // superadmin (/admin/mcp-clientes): decide qué dominios pueden recibir accesos.
  | 'mcp_oauth_cliente'
  // A37-S07-04: las fotos de personajes del estudio de marketing. Quién subió la
  // foto de una persona (con su consentimiento declarado) y quién la dio de baja
  // es lo que hay que poder reconstruir ante un ARCO. Solo ids: nunca el nombre.
  | 'marketing_referencia'
  // Auditoría 20 (H4): el estado operativo de una unidad. Mandarla a taller o
  // DARLA DE BAJA son actos sobre un activo de la empresa —un camión vendido,
  // chocado o siniestrado— que cambian lo que el despacho puede ofrecer y el
  // denominador de todo lo que se mide por unidad. Quién lo decidió y cuándo
  // es exactamente lo que hay que poder reconstruir meses después.
  | 'unidad'
  // ADM-8 (auditoría 24): una exportación CSV del Cerebro de ventas
  // (mapa-prospectos/cerebro.tsx) descarga hasta 33k prospectos con
  // teléfono/correo de decisores y no dejaba ningún rastro. `entidadId`
  // es 'csv' (no hay una fila de prospecto singular que nombrar — es la
  // cartera filtrada completa); `detalle` lleva el conteo y los filtros
  // elegidos, nunca datos de un prospecto.
  | 'prospecto'
  // W2 «producto»: los patios. Crear, editar y BORRAR uno cambia dónde caen
  // operadores, unidades y jefes (borrarlo los deja sin patio), y quién lo hizo
  // es lo que hay que poder reconstruir. Hasta hoy `crearTerminal` firmaba como
  // `tenant`; el id del patio vive en `entidadId`.
  | 'terminal'
  // Ola 3, Agente 5 «Conductor»: quién cambió la estrategia de recordatorios, la ventana, el tope diario o a quién
  // se escala (cambia CUÁNDO se le insiste a cada chofer y a quién se despierta) y quién dio de alta, rotó o
  // apagó el webhook hacia el sistema del cliente. Solo nombres de llaves y conteos: nunca teléfonos ni secretos.
  | 'conductor_config'
  | 'conductor_webhook'
  // Ola 3, Vigía: grupos de clientes (críticos o no) y el histórico exportado que se importó. Ids y conteos: nunca texto del chat.
  | 'vigia_grupo'
  | 'vigia_historial'
  // T-A4-23: la configuración del aviso de viaje (encendido, modo, canal, «listo», horario, reenvíos y qué datos del operador
  // salen al cliente). Decide cuándo y qué se le manda a un cliente: quién lo cambió y el antes/después es lo que hay que poder
  // reconstruir. `entidadId` es el id de la flota; el detalle lleva solo nombres de campo y valores de configuración.
  | 'vigia_aviso_config'
  // Ronda 08, P5: quién aprobó o retiró una respuesta rápida del Vigía (0647). Id, tema y largos: nunca el texto.
  | 'vigia_respuesta_rapida'
  // W3 «autofacturación» (agente 6): la vinculación asistida de un portal (quién la
  // pidió, cuándo se reclamó y cerró), la bandera ensayo→real por flota, los límites,
  // la confirmación humana de cada lote y las reversas. `entidadId` es el comercio, el
  // lote o el gasto según la acción; el detalle nunca lleva cookies, códigos ni RFC.
  | 'portal_vinculacion'
  | 'autofactura'
  // CT-A345-09: lo que el correo entrante de Carta Porte NO leyó (extensión no admitida, sin identificador, ilegible, cuerpo corto).
  // `entidadId` es el id del correo en Resend; el detalle lleva conteos por motivo y extensiones, nunca nombres de archivo ni texto.
  | 'cp_correo'
  // La factura de un proveedor aprobada CON advertencias (el SAT no contestó, no cuadra, receptor ajeno), el XML que se eligió cuando
  // llegaron dos con el mismo folio, y el PDF que una persona colgó a mano. Id de la factura; nunca RFC ni nombres.
  | 'factura_proveedor';

/**
 * Quién lo hizo. `'sistema'` es una decisión, no un olvido: un cron o una
 * corrida de plataforma sin persona detrás. El lector pinta "sistema" cuando
 * las dos columnas son null — y así se distingue en el código el escritor que
 * lo declaró del que olvidó firmar.
 */
export type ActorBitacora =
  | { id?: string | null; email?: string | null }
  | 'sistema';

export interface EntradaBitacora {
  /** `null` cuando la acción es de PLATAFORMA (interruptores, runner, cola). */
  tenantId: string | null;
  actor: ActorBitacora;
  accion: string;
  entidad: EntidadBitacora;
  entidadId: string;
  /** Contexto SIN datos personales ni secretos: la tabla sobrevive a un borrado ARCO. */
  detalle?: Record<string, unknown> | null;
}

export interface OpcionesBitacora {
  /** Evento del log si no se pudo escribir. Por omisión `bitacora.no_escribio`. */
  evento?: string;
  /** Campos extra para ese log (p. ej. `{ interruptor: nombre }`). */
  contexto?: Record<string, unknown>;
  /**
   * Idempotente por (tenant, acción, entidad, entidadId): si ya hay una fila igual no se inserta otra y se devuelve `true`.
   * Para eventos que un reintento (p. ej. el webhook de Resend reenviando el mismo emailId) volvería a anotar.
   * `bitacora_auditoria` no tiene índice único para esa llave, así que es consulta previa (no atómica: dos reintentos
   * simultáneos podrían duplicar; ver «pendientes» del informe r4/robustez para el índice recomendado).
   */
  unica?: boolean;
}

/** La fila tal como va a la tabla. Exportado para que las pruebas la tipen. */
export interface FilaBitacora {
  tenant_id: string | null;
  actor_id: string | null;
  actor_email: string | null;
  accion: string;
  entidad: EntidadBitacora;
  entidad_id: string;
  detalle: Record<string, unknown> | null;
}

// ── F20 (d): `detalle` NO guarda valores personales ──────────────────────────
// La tabla sobrevive a un borrado ARCO, así que un correo, un RFC, un teléfono o una CLABE dentro de `detalle` no se puede borrar
// después. El contrato siempre fue «contexto sin datos personales»; esto lo hace cumplir en el ÚNICO escritor: el valor sospechoso
// se sustituye por una marca y se avisa por log (con la ruta del campo, nunca con el valor). `actor_email` es otra columna y es
// la firma del actor, no parte del detalle.
const PERSONAL_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;
const PERSONAL_RFC = /(?<![A-Za-z0-9])[A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3}(?![A-Za-z0-9])/;
const PERSONAL_TEL = /(?<![\w-])(?:\+52[\d\s-]{10,14}|\d{10})(?![\w-])/;
const PERSONAL_CLABE = /(?<![\w-])\d{18}(?![\w-])/;
const UUID_COMPLETO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MARCA_DATO_PERSONAL = '[omitido: dato personal]';

/** ¿Este texto contiene un valor personal (correo, RFC, teléfono, CLABE)? Un UUID completo nunca lo es. */
export function textoConDatoPersonal(t: string): boolean {
  if (UUID_COMPLETO.test(t)) return false;
  return PERSONAL_EMAIL.test(t) || PERSONAL_RFC.test(t) || PERSONAL_TEL.test(t) || PERSONAL_CLABE.test(t);
}

/** Rutas (`a.b[0].c`) de los valores de texto de `detalle` que traen un dato personal. Puro. */
export function rutasConDatoPersonal(detalle: unknown, ruta = ''): string[] {
  if (typeof detalle === 'string') return textoConDatoPersonal(detalle) ? [ruta || '(raíz)'] : [];
  if (Array.isArray(detalle)) return detalle.flatMap((v, i) => rutasConDatoPersonal(v, `${ruta}[${i}]`));
  if (detalle && typeof detalle === 'object') {
    return Object.entries(detalle as Record<string, unknown>).flatMap(([k, v]) => rutasConDatoPersonal(v, ruta ? `${ruta}.${k}` : k));
  }
  return [];
}

/** Copia de `detalle` con cada valor personal sustituido por la marca. Puro; no muta el original. */
export function detalleSinDatoPersonal<T>(detalle: T): T {
  if (typeof detalle === 'string') return (textoConDatoPersonal(detalle) ? MARCA_DATO_PERSONAL : detalle) as T;
  if (Array.isArray(detalle)) return detalle.map((v) => detalleSinDatoPersonal(v)) as T;
  if (detalle && typeof detalle === 'object') {
    return Object.fromEntries(Object.entries(detalle as Record<string, unknown>).map(([k, v]) => [k, detalleSinDatoPersonal(v)])) as T;
  }
  return detalle;
}

export function filaBitacora(e: EntradaBitacora): FilaBitacora {
  const actor = e.actor === 'sistema' ? null : e.actor;
  return {
    tenant_id: e.tenantId,
    actor_id: actor?.id ?? null,
    actor_email: actor?.email ?? null,
    accion: e.accion,
    entidad: e.entidad,
    entidad_id: e.entidadId,
    detalle: e.detalle ? detalleSinDatoPersonal(e.detalle) : null,
  };
}

/**
 * Anota una acción en la bitácora. NUNCA lanza: devuelve `true` si quedó
 * escrita y `false` (ya logueado) si no.
 */
export async function anotarBitacora(
  entrada: EntradaBitacora,
  opciones: OpcionesBitacora = {},
): Promise<boolean> {
  const evento = opciones.evento ?? 'bitacora.no_escribio';
  const contexto = { ...(opciones.contexto ?? {}), accion: entrada.accion };
  const personales = entrada.detalle ? rutasConDatoPersonal(entrada.detalle) : [];
  if (personales.length > 0) logger.warn('bitacora.detalle_con_dato_personal', { ...contexto, campos: personales });
  try {
    if (opciones.unica) {
      // El filtro de tenant va dentro de cada cadena (lo exige el guardián de consultas de supabaseAdmin).
      const consulta = entrada.tenantId === null
        ? supabaseAdmin().from('bitacora_auditoria').select('id').is('tenant_id', null).eq('accion', entrada.accion).eq('entidad', entrada.entidad).eq('entidad_id', entrada.entidadId)
        : supabaseAdmin().from('bitacora_auditoria').select('id').eq('tenant_id', entrada.tenantId).eq('accion', entrada.accion).eq('entidad', entrada.entidad).eq('entidad_id', entrada.entidadId);
      // orden-no-importa: solo comprueba si existe alguna fila; no usa su contenido ni su orden
      const previa = await acotada(consulta.limit(1), 'bitacora.existe');
      // Si la consulta falla se anota igual: un duplicado es mejor que perder el rastro.
      if (!previa.error && (previa.data?.length ?? 0) > 0) return true;
    }
    const { error } = await acotada(supabaseAdmin().from('bitacora_auditoria').insert(filaBitacora(entrada)), 'bitacora.insert');
    if (error) {
      logger.warn(evento, { ...contexto, err: error.message });
      return false;
    }
    return true;
  } catch (e) {
    logger.warn(evento, { ...contexto, err: e instanceof Error ? e.message : String(e) });
    return false;
  }
}
