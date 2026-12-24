// ═══════════════════════════════════════════════════════════════════════════
// ENTREGA DEL DESGLOSE POR CORREO (T-A1-16): reclamar → enviar con Resend → anotar el estado → reintentar.
//
// Una fila de `liquidacion_entrega_correo` es UN destinatario de UNA generación de UN desglose. Este servicio la saca de la
// cola (lease atómico, `reclamarEntregas`), arma un correo SOBRIO con el .xlsx adjunto y anota el resultado.
//
// Reglas que garantiza (cada una tiene su prueba):
//   · Asunto y cuerpo NUNCA llevan importes ni el nombre de la flota: el dato va solo en el adjunto.
//   · Idempotencia fuerte: la `Idempotency-Key` es `liqcorreo:<liquidación>:g<generación>:<rol>`, estable entre reintentos
//     (Resend la respeta 24 h). Una fila reclamada que YA trae `resend_id`, o cuyo intento previo quedó ambiguo (red caída
//     mientras se enviaba) y ya pasó la vigencia de la llave, NO se reenvía sola: pasa a `fallida` «sin confirmar» para que
//     una persona decida (un doble envío de un pago no se arregla).
//   · Reintento: 429/5xx/red/descarga fallida ⇒ vuelve a `pendiente` con espera 2/4/8/16 min; al 5.º intento, `fallida`.
//   · 400/422 y demás 4xx del destinatario ⇒ `fallida` sin reintento + excepción para la oficina.
//   · 401/403 (llave o dominio sin verificar) no es culpa del destinatario: la fila NO gasta intento, se queda `pendiente` y
//     el resumen lo reporta como «correo no configurado». Igual `sin_configurar`. Jamás se dice «enviado» sin que Resend acepte.
//   · `enviar_desde_hora` (hora de México): antes de esa hora la fila se libera sin gastar intento.
//   · Primer destinatario aceptado del rol `operador` ⇒ la liquidación pasa de `pendiente` a `enviada` (transición condicional).
//   · Los logs llevan el correo enmascarado (`a***@dominio`), nunca completo.
//   · Rol `revisor` (0933, «modo primer mes»): la copia de revisión de nómina/RH. Mismo Excel, asunto «[Revisión] …» y un párrafo que dice
//     si el desglose salió al operador o quedó RETENIDO (con el motivo, que nunca trae importes). Una entrega fallida del revisor NO
//     abre excepción del operador (igual que el archivo): solo el log y la entrega `fallida` visible.
//   · Rol `rh` en LOTE (28-nov-2026, decisión del dueño de la flota): los buzones de RH/nómina reciben UN correo por corrida con todos
//     los Excel adjuntos, no uno por bitácora. Con `agruparRh` encendido (las dependencias reales lo encienden), las entregas `rh`
//     se juntan por flota y por corrida COMPLETA (C01, 30-nov-2026: nunca se parte un desglose ni se repite uno que ya salió); se espera
//     a que la corrida termine de llegar (ESPERA_LOTE_MS desde la entrega más nueva) y sale un correo por conjunto de buzones con hasta
//     MAX_ADJUNTOS_LOTE Excel. El lote se marca en sus filas antes de enviar y se anota en una sola sentencia (C02); la respuesta y la
//     copia (un aviso sin adjuntos) salen de la configuración de la flota, ventas@ solo por omisión (C10). Mismas reglas que una entrega
//     suelta: interruptor, ventana, huella del Excel, reintentos y nada de importes en el asunto ni en el cuerpo.
//   · PUNTO DE EXTENSIÓN del transporte del cliente (M365/Graph/SMTP, T-A1-27, NO construido): el envío sale por `EnvioCorreoPuerto`
//     (`dependenciasEntregaCorreo().enviar`, hoy Resend). Un transporte propio es otra función con esa misma firma que, si la flota
//     tiene `remitente_correo` y credenciales autorizadas por su TI, manda DESDE ese correo (para que llene su «Enviados») y devuelve
//     el mismo `ResultadoEnvio`; el resto —cola, lease, idempotencia, reintentos, ventana— no cambia. Ver docs/operacion/liquidacion-desglose-correo.md.
// ═══════════════════════════════════════════════════════════════════════════

import { hoyMx } from '@/lib/formato';
import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import { enviarCorreo, reinicioDeCuota, type OpcionesEnvio, type ResultadoEnvio } from '@/lib/correo/enviar';
import type { Correo } from '@/lib/correo/plantilla';
import { aInstanteMx } from '../peajes/formatos';
import { esPolizaProvisional, MARCA_POLIZA_PROVISIONAL } from './poliza_provisional';
import { bitacoraVisible } from './desglose_contrato';
import { leerLogoCliente, leerPorId, leerRazonSocial, registrarEvento, transicionar, type TipoEvento } from './repo';
import {
  abrirExcepcion, anotarLoteEnviado, entregasRhDe, firmarXlsx, leerConfigCorreo, leerContactoOperador, leerDesglose, marcarEnviada, marcarFallida, marcarLotePrevio,
  masNuevaRhEnCola, reclamarColaRhFlota, reclamarEntregas, reprogramarEntrega, reprogramarEntregasEnLote,
  contarDesglosesEnviadosRhDesde, leerEventosAtencion, leerLlegadasDesde,
  CONFIG_CORREO_POR_DEFECTO, responderAEfectivo, TOPE_COLA_RH_POR_PASADA,
  type ConfigCorreo, type EntregaCorreo, type TipoExcepcion,
} from './repo_correo';
import { ACCION_COPIA_CORRIDA, bloqueCorrida, huellaCorrida, resumirCorrida, totalRetenidas, type ResumenCorrida } from './resumen_corrida';
import { correoEmisorDeFlota, nombreRemitenteSeguro, REMITENTE_DE_SISTEMA } from './remitente_flota_correo';

// ── Constantes ──────────────────────────────────────────────────────────────

/** Al 5.º intento fallido la entrega pasa a `fallida`. */
export const MAX_INTENTOS_CORREO = 5;
/** Lote por pasada del cron (maxDuration = 60 s). El resto sale en la siguiente. */
export const LIMITE_POR_PASADA = 25;
/** Presupuesto de tiempo de una pasada: lo que no alcance se libera sin gastar intento. */
const PRESUPUESTO_MS = 40_000;
/** Vigencia de la `Idempotency-Key` en Resend, con 1 h de margen. */
const VIGENCIA_LLAVE_MS = 23 * 3_600_000;
const ESPERA_CONFIG_MS = 15 * 60_000;
const MARCA_AMBIGUO = 'ambiguo:';
/** A37-S49-01: una fila de una flota con el envío apagado (o sin «Responder a») espera HORAS, no 15 min: con 15 min vuelve a
 *  vencer en cada pasada y, con más de ~75 filas, acapara la cola global y los correos de las flotas activas esperan detrás.
 *  Al activar o corregir la configuración, `guardarConfigCorreo` adelanta esas filas a «ya». */
const ESPERA_FLOTA_APAGADA_MS = 6 * 3_600_000;
/** A37-S49-02: el instante del PRIMER intento ambiguo viaja dentro de `ultimo_error` (`ambiguo: [desde <ISO>] …`) y las
 *  esperas no lo renuevan; `proximo_intento_en` sí se renueva en cada espera, por eso no sirve para medir las 23 h. */
const RE_DESDE_AMBIGUO = /^ambiguo:\s*\[desde (\d{4}-\d{2}-\d{2}T[\d:.]+Z)\]/;
const desdeAmbiguo = (ultimoError: string | null): Date | null => {
  const m = RE_DESDE_AMBIGUO.exec(ultimoError ?? '');
  if (!m) return null;
  const d = new Date(m[1]);
  return Number.isNaN(d.getTime()) ? null : d;
};
/** Excel → base64 para el adjunto (un solo lugar para la entrega suelta y el lote). */
const aBase64 = (b: Uint8Array): string => Buffer.from(b).toString('base64');
const TIPO_XLSX_CORREO = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** Lote de RH: la corrida del TMS llega en ~2 min; se espera este tiempo desde la entrega más nueva antes de mandar el correo. */
export const ESPERA_LOTE_MS = 10 * 60_000;
/** Con el lote encendido se reclaman más filas por pasada para que una corrida completa quepa en un solo correo. */
export const LIMITE_RECLAMO_LOTE = 150;
/** Adjuntos por correo del lote; una corrida más grande sale en varias partes. */
export const MAX_ADJUNTOS_LOTE = 60;
/** Remitente, «Responder a» y copia del lote de RH cuando la flota no configuró los suyos (decisión del dueño, 28-nov-2026; C10). */
export const REMITENTE_LOTE_RH = REMITENTE_DE_SISTEMA;

/**
 * F27: el «Responder a» de la flota —el suyo o, si falta, su correo emisor— con el correo emisor ya sin direcciones del dominio de Likida
 * (ver `remitente_flota_correo.ts`).
 */
export const responderADeFlota = (c: ConfigCorreo): string | null =>
  responderAEfectivo({ responderA: c.responderA, remitenteCorreo: correoEmisorDeFlota(c.remitenteCorreo) });
/** F27: el nombre visible del remitente solo si es seguro; si no, el correo sale con el nombre de siempre (`Likida`). */
export const opcionNombreRemitente = (c: ConfigCorreo): { remitenteNombre?: string } => {
  const nombre = nombreRemitenteSeguro(c.remitenteNombre);
  return nombre ? { remitenteNombre: nombre } : {};
};

// ── Puertos ─────────────────────────────────────────────────────────────────

/** Quién envía de verdad. Por omisión Resend (`enviarCorreo`); T-A1-27 aporta SMTP/Graph del cliente. */
export type EnvioCorreoPuerto = (para: string | string[], correo: Correo, op: OpcionesEnvio) => Promise<ResultadoEnvio>;

export interface ContextoLiquidacion {
  claveExterna: string; periodoDesde: string; periodoHasta: string;
  /** 0933: por qué el desglose quedó RETENIDO (sin cifras), o null/ausente = no retenido. Solo lo usa la copia del revisor. */
  retenidaMotivo?: string | null;
  /** El desglose se guardó con póliza provisional: el asunto y el cuerpo lo dicen (decisión del dueño). */
  polizaProvisional?: boolean;
  /** 0929: el ordinal guardado de la corrección (0 = original). Sin él (sin encabezado) se mira la clave. */
  correccionN?: number;
  /** A37-A1-liquidaciones-10: la bitácora REAL del desglose (`liquidacion_desglose.bitacora`). Sin ella se infiere de la clave. */
  bitacora?: string;
  /** Nombre del operador: nombra el adjunto como lo hace la nómina del cliente («NOMBRE DEL OPERADOR.xlsx», 26-nov-2026). */
  operadorNombre?: string;
  /** 1040: cancelada o reemplazada mientras esta entrega estaba tomada: ya no debe salir. */
  fueraDeTotales?: boolean;
}

/**
 * Nombre del adjunto. Con operador: «NOMBRE DEL OPERADOR.xlsx», como los archivos que arma la nómina del cliente (acentos y
 * espacios se conservan; solo se quitan los caracteres que un sistema de archivos no acepta). Sin operador: `desglose-<bitácora>.xlsx`.
 */
export function nombreAdjuntoDesglose(bitacora: string, operadorNombre?: string): string {
  const nombre = (operadorNombre ?? '').replace(/[\\/:*?"<>|\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).trim();
  if (nombre !== '' && /[\p{L}\p{N}]/u.test(nombre)) return `${nombre}.xlsx`;
  const seguro = bitacora.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60) || 'bitacora';
  return `desglose-${seguro}.xlsx`;
}

export interface MarcaFlotaCorreo {
  logo?: { base64: string; contentType: string; nombre: string };
  nombre?: string;
}

export interface DependenciasEntregaCorreo {
  ahora: () => Date;
  enviar: EnvioCorreoPuerto;
  leerConfig: (tenantId: string) => Promise<ConfigCorreo>;
  /**
   * El reclamo global. Devuelve las filas, o `{ filas, repartoFallo }` cuando el reparto por turnos entre flotas (1036) falló por algo que no es «aún
   * no se aplicó» y se reclamó por antigüedad (R4-T3): el resumen lo cuenta y el cron late `parcial`. Un arreglo plano sigue valiendo.
   */
  reclamar: (limite: number, ahora: Date) => Promise<EntregaCorreo[] | { filas: EntregaCorreo[]; repartoFallo?: boolean }>;
  leerContexto: (tenantId: string, liquidacionId: string) => Promise<ContextoLiquidacion | null>;
  descargarXlsx: (tenantId: string, ruta: string) => Promise<Uint8Array>;
  /** La marca de la flota para la cabecera del correo (logo y razón social). Opcional: sin ella, el correo lleva solo el logo de Likida. */
  leerMarca?: (tenantId: string) => Promise<MarcaFlotaCorreo>;
  marcarEnviada: (tenantId: string, id: string, claimToken: string, resendId: string, ahora: Date) => Promise<boolean>;
  marcarFallida: (tenantId: string, id: string, claimToken: string | null, error: string) => Promise<boolean>;
  reprogramar: (tenantId: string, id: string, claimToken: string, intentos: number, proximo: Date, error: string | null) => Promise<boolean>;
  /** `true` si la liquidación pasó de `pendiente` a `enviada` en esta llamada. `soloSinPdf`: solo si no tiene PDF (canal `ambos`). */
  liquidacionEnviada: (tenantId: string, liquidacionId: string, ahora: Date, opciones?: { soloSinPdf?: boolean }) => Promise<boolean>;
  registrarEvento: (tenantId: string, liquidacionId: string, tipo: TipoEvento, detalle?: Record<string, unknown>) => Promise<void>;
  abrirExcepcion: (tenantId: string, claveExterna: string, tipo: TipoExcepcion, detalle: Record<string, unknown>, ahora: Date) => Promise<unknown>;
  /** 28-nov-2026: las entregas `rh` salen en UN correo por corrida (lote). Las dependencias reales lo encienden. */
  agruparRh?: boolean;
  /**
   * 30-nov-2026: la entrega `rh` más nueva de la flota que sigue en cola (`pendiente` o `enviando`), reclamada o no. La espera del
   * lote se mide contra ella: si solo se miraran las filas reclamadas, una corrida que llega en dos tandas sale en dos correos.
   */
  masNuevaRhEnCola?: (tenantId: string) => Promise<string | null>;
  /** C01 (auditoría 30-nov-2026): reclama la cola `rh` lista de la flota completa (la corrida entera, no las filas que tocaron en el reclamo global). */
  reclamarColaRh?: (tenantId: string, ahora: Date) => Promise<EntregaCorreo[]>;
  /** C01/C04: todas las entregas `rh` de esas liquidaciones (cualquier estado): completitud del desglose y fusible de repetidos. */
  leerEntregasRh?: (tenantId: string, liquidacionIds: string[]) => Promise<EntregaCorreo[]>;
  /**
   * F15: devuelve a la cola varias entregas de UNA flota en pocas peticiones y SIN gastar intento (`error` indefinido deja el `ultimo_error` de
   * cada fila). Es lo que se usa para soltar lo reclamado que no alcanzó el reloj: fila por fila cuesta una petición por fila, justo cuando ya
   * no hay tiempo. Opcional: sin ella se reprograma fila por fila con `reprogramar`.
   */
  reprogramarLote?: (tenantId: string, filas: FilaLote[], proximo: Date, error?: string | null) => Promise<number>;
  /** C02: escribe la marca del lote en todas sus filas en UN update (antes del envío). Devuelve cuántas marcó. */
  marcarLotePrevio?: (tenantId: string, filas: FilaLote[], marca: string) => Promise<number>;
  /** C02: anota `enviada` con `<resendId>/<fila>` en todas las filas del correo en UNA sentencia (RPC 1016). Devuelve cuántas anotó. */
  anotarLote?: (tenantId: string, filas: FilaLote[], resendId: string, ahora: Date) => Promise<number>;
  /**
   * 1-dic-2026: lo que llegó del TMS HOY (hora de México) y cuántas quedaron retenidas, por motivo, para el bloque de la copia a la
   * oficina (`resumen_corrida.ts`). Best-effort: si lanza o tarda, la copia sale sin el bloque (nunca retrasa el correo a RH).
   */
  resumenRetenidas?: (tenantId: string, ahora: Date) => Promise<ResumenCorrida | null>;
  /** Huellas de los avisos de «corrida sin envíos» que ya salieron desde `desde` (evita repetir el mismo aviso cada pasada). */
  avisosCorridaDesde?: (tenantId: string, desde: string) => Promise<string[]>;
}

/** Una fila del correo de lote con el token de su lease. */
export interface FilaLote { id: string; claimToken: string }

export interface ResumenEntregasCorreo {
  reclamadas: number;
  enviadas: number;
  /** Quedaron `pendiente` con nuevo intento (429/5xx/red). */
  reintentar: number;
  fallidas: number;
  /** Correo sin llave, sin dominio verificado o sin «Responder a» configurado: no se gastó intento. */
  sinConfigurar: number;
  /** Antes de `enviar_desde_hora`. */
  fueraDeVentana: number;
  /** «Activar el envío» apagado (`activa=false`): no salió nada, no se gastó intento; la fila espera a que se encienda. */
  apagada: number;
  /** Pasadas a `fallida` «sin confirmar» (decisión humana). */
  sinConfirmar: number;
  /** Error inesperado en una fila (la fila queda reclamada hasta que venza su lease). */
  errores: number;
  /** Entregas `rh` que esperan a que termine de llegar la corrida para salir en un solo correo. */
  esperandoLote?: number;
  /** Correos de lote aceptados por el proveedor (cada uno cuenta sus entregas en `enviadas`). */
  correosLote?: number;
  /** C04: filas de un correo ACEPTADO que no se pudieron anotar (el cron alerta). */
  sinAnotar?: number;
  /** C04: desgloses que el fusible detuvo porque ya habían salido a RH en otro correo (el cron alerta). */
  duplicadosDetenidos?: number;
  /**
   * F15: entregas `rh` que volvieron a la cola SIN gastar intento porque el reloj de la pasada (o el turno de su flota) no alcanzó. Solo
   * aparece cuando pasó: es la señal de que una flota tiene más cola de la que cabe en una pasada y sale en las siguientes.
   */
  aplazadasPorTiempo?: number;
  /**
   * R4-T3: `1` si en esta pasada el reparto por turnos entre flotas (RPC 1036) falló por algo que NO es «aún no se aplicó» y el reclamo cayó a la
   * 0787 (por antigüedad: F15 reabierto, sin que el correo se detenga). Solo aparece cuando pasó; el cron la cuenta como trabajo sin terminar.
   */
  reclamoEquitativoFallo?: number;
  /** Entregas que esperan a que se reinicie la cuota del proveedor de correo: no gastaron intento ni quedaron `fallida`. Solo aparece cuando pasó. */
  sinCuota?: number;
}

const RESUMEN_VACIO = (): ResumenEntregasCorreo => ({
  reclamadas: 0, enviadas: 0, reintentar: 0, fallidas: 0, sinConfigurar: 0, fueraDeVentana: 0, apagada: 0, sinConfirmar: 0, errores: 0,
  esperandoLote: 0, correosLote: 0, sinAnotar: 0, duplicadosDetenidos: 0,
});

// ── Utilidades puras ────────────────────────────────────────────────────────

/** 2, 4, 8, 16 minutos (mismo criterio que el reintento de WhatsApp). */
export function esperaCorreoMs(intentos: number): number {
  return Math.min(2 ** intentos, 30) * 60_000;
}

/** Ejemplo sintetico: la forma `a***@dominio` (primera letra del usuario y el dominio). Sin arroba: `***`. */
export function enmascararCorreo(correo: string): string {
  const i = correo.indexOf('@');
  if (i < 1) return '***';
  return `${correo[0]}***${correo.slice(i)}`;
}

/**
 * El detalle que devuelve el proveedor suele repetir la dirección («Invalid to: x@y»): antes de guardarlo (ultimo_error,
 * liquidacion_excepcion.detalle) o loguearlo, toda dirección se enmascara. El resto del texto se conserva.
 */
export function sinCorreos(detalle: string): string {
  return detalle.replace(/[^\s@<>"',;:()\[\]]+@[^\s@<>"',;:()\[\]]+/g, (m) => enmascararCorreo(m));
}

/**
 * La Idempotency-Key: estable entre reintentos, distinta por generación y por rol. A37-A1-liquidaciones-05: el rol `rh`
 * admite varios buzones por generación; con la misma llave y otro destinatario Resend responde 409 (que aquí es
 * reintentable) y los buzones siguientes quedaban `fallida`. Para `rh` la llave lleva la huella del correo (normalizado,
 * nunca el correo). Los demás roles tienen UN correo por generación: su llave no cambia (un reintento en vuelo conserva la suya).
 */
export function llaveIdempotencia(e: Pick<EntregaCorreo, 'liquidacionExternaId' | 'generacion' | 'rol'> & { correo?: string }): string {
  const base = `liqcorreo:${e.liquidacionExternaId}:g${e.generacion}:${e.rol}`;
  // `revisor` también admite varios buzones por generación (uno por departamento): misma razón que `rh`.
  if ((e.rol !== 'rh' && e.rol !== 'revisor') || !e.correo) return base;
  return `${base}:${createHash('sha256').update(e.correo.trim().toLowerCase(), 'utf8').digest('hex').slice(0, 12)}`;
}

const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/** «9 al 14 oct», «28 sep al 2 oct», «9 oct». Sin importes. Fecha ilegible ⇒ cadena vacía. */
export function rangoCorto(desde: string, hasta: string): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(desde);
  const h = /^(\d{4})-(\d{2})-(\d{2})/.exec(hasta);
  if (!d || !h) return '';
  const dd = Number(d[3]), hd = Number(h[3]), dm = Number(d[2]), hm = Number(h[2]);
  if (dm < 1 || dm > 12 || hm < 1 || hm > 12) return '';
  if (desde.slice(0, 10) === hasta.slice(0, 10)) return `${dd} ${MESES_CORTOS[dm - 1]}`;
  if (d[1] === h[1] && dm === hm) return `${dd} al ${hd} ${MESES_CORTOS[hm - 1]}`;
  return `${dd} ${MESES_CORTOS[dm - 1]} al ${hd} ${MESES_CORTOS[hm - 1]}`;
}

/** La bitácora sale de la clave `BIT-<terminal>-<bitácora>`; una clave de otra forma se usa completa. */
export function bitacoraDeClave(clave: string): string {
  const m = /^BIT-[^-]+-(.+)$/.exec(clave);
  if (m?.[1]) return m[1];
  const m2 = /^BIT-(.+)$/.exec(clave);
  return m2?.[1] ?? clave;
}

/** Texto de una línea y sin importes que se le dice al revisor. */
function sinSaltos(t: string): string { return t.replace(/\s+/g, ' ').trim().slice(0, 300); }

/** Datos de la copia de revisión (rol `revisor`, 0933): el departamento del revisor y si el desglose quedó retenido. */
export interface RevisionCorreo { departamento: string | null; retenidoMotivo: string | null }

/** ¿Es la corrección de un desglose anterior? Manda lo GUARDADO: el texto de la clave lo elige quien envía. */
const esCorreccionDe = (ctx: ContextoLiquidacion): boolean => (ctx.correccionN !== undefined ? ctx.correccionN > 0 : /-R\d+$/.test(ctx.claveExterna));

/** Asunto neutro y cuerpo de 3 líneas. NINGUNA cifra de dinero ni nombre de empresa: el dato va en el adjunto. */
export function armarCorreoDesglose(ctx: ContextoLiquidacion, revision?: RevisionCorreo): { correo: Correo; nombreAdjunto: string } {
  const bitacora = ctx.bitacora && ctx.bitacora.trim() !== '' ? ctx.bitacora.trim() : bitacoraDeClave(ctx.claveExterna);
  const rango = rangoCorto(ctx.periodoDesde, ctx.periodoHasta);
  // A37-A1-02: es la CORRECCIÓN de un desglose ya enviado: el operador debe saberlo de inmediato.
  const esCorreccion = esCorreccionDe(ctx);
  const provisional = ctx.polizaProvisional === true;
  const asunto = `${revision ? '[Revisión] ' : ''}${revision?.retenidoMotivo ? 'RETENIDO — ' : ''}${provisional ? `${MARCA_POLIZA_PROVISIONAL.toUpperCase()} — ` : ''}${esCorreccion ? 'CORRECCIÓN — ' : ''}Desglose de pago — bitácora ${bitacora}${rango ? ` — ${rango}` : ''}`;
  const nombreAdjunto = nombreAdjuntoDesglose(bitacora, ctx.operadorNombre);
  if (revision) {
    const depto = revision.departamento ? ` (${revision.departamento})` : '';
    return {
      nombreAdjunto,
      correo: {
        asunto,
        avance: revision.retenidoMotivo ? 'Desglose RETENIDO: revisión pendiente.' : 'Copia de revisión del desglose de pago.',
        titulo: revision.retenidoMotivo ? 'Desglose retenido (revisión)' : 'Desglose de pago (revisión)',
        parrafos: [
          ...(provisional ? ['PÓLIZA PROVISIONAL: la póliza real aún no llega; el desglose lleva esa marca y requiere tu revisión.'] : []),
          ...(esCorreccion ? ['CORRECCIÓN: este desglose reemplaza al que se envió antes de esta bitácora.'] : []),
          revision.retenidoMotivo
            ? `El desglose de la bitácora ${bitacora} NO se envió al operador: quedó retenido. Motivo: ${sinSaltos(revision.retenidoMotivo)}`
            : `Copia de revisión del primer mes${depto}: el desglose de la bitácora ${bitacora} se envía al operador.`,
          'Va adjunto el Excel tal como lo ve el operador.',
          ...(revision.retenidoMotivo ? ['Revísalo en el panel del agente de liquidación: ahí se decide si se libera o se corrige en el origen.'] : []),
        ],
        rotulo: revision.retenidoMotivo ? 'Revisión · retenido' : 'Revisión previa al envío',
        datos: [['Bitácora', bitacora], ['Periodo', rango]],
        archivo: { nombre: nombreAdjunto, detalle: 'Excel · tal como lo ve el operador' },
        porQueLoRecibes: `Recibes este correo como revisor${depto} durante el primer mes del envío de desgloses.`,
      },
    };
  }
  return {
    nombreAdjunto,
    correo: {
      asunto,
      avance: esCorreccion ? 'CORRECCIÓN: desglose de pago adjunto.' : 'Desglose de pago adjunto.',
      titulo: esCorreccion ? 'Desglose de pago (corrección)' : 'Desglose de pago',
      parrafos: [
        ...(provisional ? ['PÓLIZA PROVISIONAL: este desglose se envía sin la póliza definitiva y fue revisado por una persona.'] : []),
        ...(esCorreccion ? ['CORRECCIÓN: este desglose reemplaza al que se envió antes de esta bitácora; el anterior ya no es válido.'] : []),
        `Va adjunto el desglose de pago de la bitácora ${bitacora}.`,
        'El detalle de percepciones y deducciones está en el archivo de Excel.',
      ],
      rotulo: esCorreccion ? 'Liquidación de viaje · corrección' : 'Liquidación de viaje',
      datos: [['Bitácora', bitacora], ['Periodo', rango]],
      archivo: { nombre: nombreAdjunto, detalle: 'Excel · percepciones y deducciones' },
      nota: 'Si algo no coincide, responde a este correo.',
      porQueLoRecibes: 'Recibes este correo como destinatario del desglose de pago.',
    },
  };
}

/** Un desglose dentro del correo de lote. */
export interface ItemLote {
  ctx: ContextoLiquidacion; bitacora: string;
  /** 30-nov-2026: la entrega nació de «Liberar y enviar» (estaba retenida): el correo lo dice («Liberada tras revisión»). */
  liberada?: boolean;
}

/**
 * Nombres de adjunto únicos dentro de un lote: el mismo operador con dos bitácoras lleva « - bitacora <n>» en ambos archivos,
 * igual que la carpeta que arma la oficina.
 */
export function nombresAdjuntosLote(items: ReadonlyArray<ItemLote>): string[] {
  const base = items.map((i) => nombreAdjuntoDesglose(i.bitacora, i.ctx.operadorNombre));
  const cuenta = new Map<string, number>();
  for (const b of base) cuenta.set(b, (cuenta.get(b) ?? 0) + 1);
  const usados = new Set<string>();
  return base.map((b, k) => {
    let n = (cuenta.get(b) ?? 0) > 1 ? `${b.replace(/\.xlsx$/, '')} - bitacora ${items[k].bitacora.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)}.xlsx` : b;
    for (let i = 2; usados.has(n); i += 1) n = `${b.replace(/\.xlsx$/, '')} (${i}).xlsx`;
    usados.add(n);
    return n;
  });
}

/** Id de proveedor para la fila n > 1 de un correo de lote: único por fila (índice de `resend_id`) y rastreable al correo. */
export function idLoteDeFila(resendId: string, entregaId: string): string {
  return `${resendId}/${entregaId}`.slice(0, 200);
}

/**
 * Correo de lote para RH: asunto y cuerpo SIN importes; el dato va en cada Excel. `parte`/`partes` cuando la corrida no cabe en uno.
 * `partes = 0` es «parte `parte` sin total» (R4-T5): la pasada que lo arma NO lleva la corrida completa y no puede decir «de N».
 */
export function armarCorreoLoteRh(items: ReadonlyArray<ItemLote>, ahora: Date, parte = 1, partes = 1): Correo {
  const n = items.length;
  const fecha = rangoCorto(hoyMx(ahora), hoyMx(ahora));
  const desde = items.map((i) => i.ctx.periodoDesde.slice(0, 10)).sort()[0] ?? '';
  const hasta = items.map((i) => i.ctx.periodoHasta.slice(0, 10)).sort().slice(-1)[0] ?? '';
  const correcciones = items.filter((i) => esCorreccionDe(i.ctx)).length;
  const provisionales = items.filter((i) => i.ctx.polizaProvisional === true).length;
  const sufijoParte = partes > 1 ? ` (parte ${parte} de ${partes})` : partes === 0 ? ` (parte ${parte})` : '';
  const palabra = n === 1 ? 'desglose' : 'desgloses';
  // 30-nov-2026: una bitácora liberada tras revisión llega DESPUÉS del lote de su corrida: el asunto lo dice para que RH no la confunda
  // con un duplicado. Todo el correo liberado ⇒ prefijo; mezcla ⇒ sufijo con cuántas.
  const liberadas = items.filter((i) => i.liberada === true);
  const marcaLiberada = liberadas.length === 0 ? '' : liberadas.length === n ? `${n === 1 ? 'Liberada' : 'Liberadas'} tras revisión — ` : '';
  const sufijoLiberadas = liberadas.length > 0 && liberadas.length < n ? ` — ${liberadas.length} ${liberadas.length === 1 ? 'liberada' : 'liberadas'} tras revisión` : '';
  return {
    asunto: `${marcaLiberada}Desgloses de pago — ${n} ${n === 1 ? 'bitácora' : 'bitácoras'}${fecha ? ` — ${fecha}` : ''}${sufijoLiberadas}${sufijoParte}`,
    avance: `${n} ${palabra} de pago adjuntos, uno por bitácora.`,
    titulo: 'Desgloses de pago',
    parrafos: [
      `Van adjuntos ${n} ${palabra} de pago de la corrida${sufijoParte}, uno por bitácora. Cada archivo lleva el nombre del operador.`,
      ...(correcciones > 0 ? [`${correcciones} ${correcciones === 1 ? 'es CORRECCIÓN' : 'son CORRECCIONES'} de un desglose enviado antes: reemplaza al anterior.`] : []),
      ...(provisionales > 0 ? [`${provisionales} ${provisionales === 1 ? 'lleva' : 'llevan'} PÓLIZA PROVISIONAL y requiere revisión.`] : []),
      ...(liberadas.length > 0 ? [`${liberadas.length === 1 ? 'Una bitácora estaba retenida y fue LIBERADA' : `${liberadas.length} bitácoras estaban retenidas y fueron LIBERADAS`} tras revisión: ${liberadas.map((i) => i.bitacora).join(', ')}.`.slice(0, 800)] : []),
      `Bitácoras: ${items.map((i) => i.bitacora).join(', ')}.`.slice(0, 1500),
      'El detalle de percepciones y deducciones está en cada archivo de Excel.',
    ],
    rotulo: 'Liquidación de viaje · corrida',
    datos: [['Desgloses', String(n)], ['Periodos', rangoCorto(desde, hasta)]],
    archivo: { nombre: `${n} ${n === 1 ? 'archivo' : 'archivos'} de Excel`, detalle: 'uno por bitácora · percepciones y deducciones' },
    nota: 'Si algo no coincide, responde a este correo.',
    porQueLoRecibes: 'Recibes este correo como buzón de nómina o RH de los desgloses de pago.',
  };
}

/** El instante en que abre la ventana de envío de HOY (hora de México). `null` si no hay hora configurada o no es válida. */
export function inicioVentanaHoy(ahora: Date, hora: number | null): Date | null {
  if (hora == null || !Number.isInteger(hora) || hora < 0 || hora > 23) return null;
  const iso = aInstanteMx(hoyMx(ahora), `${String(hora).padStart(2, '0')}:00:00`);
  return iso ? new Date(iso) : null;
}

const esTransitorio = (status: number | undefined): boolean =>
  status === 408 || status === 409 || status === 425 || status === 429 || (status !== undefined && status >= 500);
/**
 * La cuota del plan se agotó: la entrega espera al reinicio SIN gastar intento. Una que pudo haber salido antes (`desde`) no puede esperar más
 * que la vigencia de su llave de idempotencia: se reintenta antes de que venza, o quedaría «sin confirmar» sin haberlo intentado.
 */
export function esperaCuota(ahora: Date, desde: Date | null): Date {
  const reinicio = reinicioDeCuota(ahora);
  if (!desde) return reinicio;
  const limite = Math.max(ahora.getTime() + ESPERA_CONFIG_MS, desde.getTime() + VIGENCIA_LLAVE_MS - 30 * 60_000);
  return new Date(Math.min(reinicio.getTime(), limite));
}
const TEXTO_CUOTA = 'en espera: se agotó la cuota diaria de correos; sale al reiniciarse';
/** Devuelve a la cola estas entregas por cuota, cada una con su propia espera. `texto` indefinido conserva lo que cada fila ya decía. */
async function esperarCuota(xs: readonly EntregaCorreo[], ahora: Date, texto: string | undefined, deps: DependenciasEntregaCorreo, resumen: ResumenEntregasCorreo): Promise<void> {
  const grupos = new Map<number, EntregaCorreo[]>();
  for (const x of xs) {
    const cuando = esperaCuota(ahora, desdeAmbiguo(x.ultimoError) ?? leerMarcaLote(x.ultimoError)?.desde ?? null).getTime();
    grupos.set(cuando, [...(grupos.get(cuando) ?? []), x]);
  }
  for (const [cuando, filas] of grupos) {
    // Lo que pudo haber salido conserva su marca: es lo que evita mandarlo dos veces.
    const [conMarca, limpias] = [filas.filter((x) => /^(ambiguo|lote):/.test(x.ultimoError ?? '')), filas.filter((x) => !/^(ambiguo|lote):/.test(x.ultimoError ?? ''))];
    if (conMarca.length > 0) await devolverACola(conMarca, new Date(cuando), undefined, deps);
    if (limpias.length > 0) await devolverACola(limpias, new Date(cuando), texto, deps);
  }
  resumen.sinCuota = (resumen.sinCuota ?? 0) + xs.length;
}
const esDeConfiguracion = (status: number | undefined): boolean => status === 401 || status === 403;

// ── Dependencias reales ─────────────────────────────────────────────────────

const TTL_MARCA_MS = 10 * 60_000;
const cacheMarca = new Map<string, { hasta: number; marca: MarcaFlotaCorreo }>();

/** Logo y razón social de la flota, con caché de 10 min: una tanda de 40 entregas no baja el mismo logo 40 veces. */
async function leerMarcaConCache(tenantId: string): Promise<MarcaFlotaCorreo> {
  const hit = cacheMarca.get(tenantId);
  if (hit && hit.hasta > Date.now()) return hit.marca;
  const [logo, nombre] = await Promise.all([leerLogoCliente(tenantId), leerRazonSocial(tenantId).catch(() => null)]);
  const marca: MarcaFlotaCorreo = { ...(logo ? { logo } : {}), ...(nombre ? { nombre } : {}) };
  cacheMarca.set(tenantId, { hasta: Date.now() + TTL_MARCA_MS, marca });
  return marca;
}

export function dependenciasEntregaCorreo(): DependenciasEntregaCorreo {
  return {
    ahora: () => new Date(),
    enviar: (para, correo, op) => enviarCorreo(para, correo, op),
    leerConfig: async (tenantId) => {
      const c = await leerConfigCorreo(tenantId);
      return c.ok ? c.valor : CONFIG_CORREO_POR_DEFECTO;
    },
    reclamar: async (limite, ahora) => {
      const r = await reclamarEntregas(limite, ahora);
      const filas = r.ok ? r.valor : [];
      return r.repartoFallo ? { filas, repartoFallo: true } : filas;
    },
    leerContexto: async (tenantId, id) => {
      const l = await leerPorId(tenantId, id);
      if (!l) return null;
      // A37-A1-liquidaciones-10: la bitácora sale del encabezado del desglose; si no se puede leer, se infiere de la clave.
      let bitacora: string | undefined;
      let retenidaMotivo: string | null = null;
      let polizaProvisional = false;
      let correccionN: number | undefined;
      try {
        const d = await leerDesglose(tenantId, id);
        // 1003: el folio de origen (lo que conoce el operador) manda sobre el identificador interno.
        if (d.ok && d.valor?.bitacora) bitacora = bitacoraVisible(d.valor);
        if (d.ok && d.valor?.retenidaMotivo) retenidaMotivo = d.valor.retenidaMotivo;
        if (d.ok && esPolizaProvisional(d.valor?.poliza)) polizaProvisional = true;
        if (d.ok) correccionN = d.valor?.correccionN;
      } catch { /* sin encabezado: se usa la clave */ }
      // El nombre solo nombra el adjunto: si no se puede leer, el desglose sale igual con `desglose-<bitácora>.xlsx`.
      const contacto = l.operadorId ? await leerContactoOperador(tenantId, l.operadorId).catch(() => null) : null;
      const operadorNombre = contacto?.ok ? contacto.valor?.nombre : undefined;
      return {
        claveExterna: l.claveExterna, periodoDesde: l.periodoDesde, periodoHasta: l.periodoHasta, retenidaMotivo,
        ...(polizaProvisional ? { polizaProvisional } : {}), ...(correccionN !== undefined ? { correccionN } : {}), ...(bitacora ? { bitacora } : {}), ...(operadorNombre ? { operadorNombre } : {}),
        ...(l.fueraDeTotales ? { fueraDeTotales: true } : {}),
      };
    },
    leerMarca: leerMarcaConCache,
    descargarXlsx: async (tenantId, ruta) => {
      // La URL firmada se pide con el módulo que valida que la ruta sea de la flota; se descarga con tope de tiempo.
      const url = await firmarXlsx(tenantId, ruta, 120);
      const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(`descarga del Excel: HTTP ${r.status}`);
      return new Uint8Array(await r.arrayBuffer());
    },
    marcarEnviada,
    marcarFallida,
    reprogramar: reprogramarEntrega,
    liquidacionEnviada: (tenantId, id, ahora, opciones) =>
      // A37-S49-03: también desde 'fallida' (liquidaciones de desglose que el camino WhatsApp marcó así antes de este arreglo):
      // si el correo del operador salió, la verdad es 'enviada'.
      transicionar(tenantId, id, ['pendiente', 'fallida'], { estado: 'enviada', enviada_en: ahora.toISOString() },
        { soloSinPdf: opciones?.soloSinPdf === true }),
    registrarEvento,
    abrirExcepcion,
    agruparRh: true,
    masNuevaRhEnCola,
    reclamarColaRh: async (tenantId, ahora) => {
      const r = await reclamarColaRhFlota(tenantId, ahora);
      // R4-T5: una lectura caída NO es «no hay más cola»: lanza y `procesarLoteRh` (que ya lo atrapa y sigue con lo reclamado) sabe que NO tiene
      // la corrida completa de la flota.
      if (!r.ok) throw new Error('cola RH no disponible');
      return r.valor;
    },
    leerEntregasRh: entregasRhDe,
    reprogramarLote: reprogramarEntregasEnLote,
    marcarLotePrevio,
    anotarLote: anotarLoteEnviado,
    resumenRetenidas: async (tenantId, ahora) => {
      const desde = inicioDiaMx(ahora).toISOString();
      const [llegadas, enviadas] = await Promise.all([
        leerLlegadasDesde(tenantId, desde),
        // Si el conteo de enviadas falla, el bloque sigue con lo que salió en este envío (y el aviso de «sin envíos» no se manda).
        contarDesglosesEnviadosRhDesde(tenantId, desde).catch((err) => {
          logger.warn('liqcorreo.corrida_enviadas_sin_leer', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
          return undefined;
        }),
      ]);
      return resumirCorrida(llegadas, enviadas);
    },
    avisosCorridaDesde: async (tenantId, desde) =>
      (await leerEventosAtencion(tenantId, [ACCION_COPIA_CORRIDA], desde)).map((e) => String(e.detalle.huella ?? '')).filter(Boolean),
  };
}

/** 00:00 de HOY en hora de México: el inicio de «la corrida» del bloque de la copia (ver `resumen_corrida.ts`). */
export function inicioDiaMx(ahora: Date): Date {
  const iso = aInstanteMx(hoyMx(ahora), '00:00:00');
  const d = iso ? new Date(iso) : null;
  return d && Number.isFinite(d.getTime()) ? d : new Date(ahora.getTime() - 24 * 3600_000);
}

/** Tope del resumen de la copia: lo que tarde más sale sin bloque. */
const TOPE_RESUMEN_MS = 5_000;

/** Lee el resumen de la corrida SIN arriesgar el envío: cualquier fallo o demora devuelve `null` (y un `warn`). */
async function leerResumenCorrida(tenantId: string, ahora: Date, deps: DependenciasEntregaCorreo): Promise<ResumenCorrida | null> {
  if (!deps.resumenRetenidas) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      deps.resumenRetenidas(tenantId, ahora),
      new Promise<never>((_, rechazar) => { timer = setTimeout(() => rechazar(new Error('el resumen de la corrida tardó demasiado')), TOPE_RESUMEN_MS); }),
    ]);
  } catch (err) {
    logger.warn('liqcorreo.copia_sin_resumen', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export type ResultadoAvisoCorrida =
  | { estado: 'no_aplica' }
  | { estado: 'ya_avisada' }
  | { estado: 'enviado'; retenidas: number }
  | { estado: 'no_enviado'; motivo: string };

/**
 * 1-dic-2026: una corrida con bitácoras RETENIDAS y CERO enviadas no crea entregas de RH, así que el lote (y su copia) no corre y la
 * oficina no se entera. Esta pasada, una vez por flota, avisa al correo emisor de la flota (ventas@ por omisión) con el mismo bloque.
 *
 * Idempotencia: la llave es fecha + flota + huella del contenido (recibidas, bitácoras por motivo): el mismo contenido manda UN solo aviso
 * al día; si cambia (llegan más, liberan una), manda otro. Se recuerda con un evento `aviso_oficina` (`accion = copia_corrida`) anclado a
 * una retenida y la llave viaja también al proveedor (`liqcorrida:<fecha>:<huella>`), así que si el correo salió y el evento falló, el
 * reintento no duplica. Solo avisa si la flota tiene el desglose por correo activo, hoy NO salió ningún desglose a RH y no hay entregas
 * esperando en la cola (en ese caso, el lote que viene lleva el bloque en su copia).
 */
export async function avisarCorridaSinEnvios(tenantId: string, deps: DependenciasEntregaCorreo): Promise<ResultadoAvisoCorrida> {
  if (!deps.resumenRetenidas || !deps.avisosCorridaDesde) return { estado: 'no_aplica' };
  const config = await deps.leerConfig(tenantId);
  if (!config.activa || config.canal === 'whatsapp') return { estado: 'no_aplica' };
  const ahora = deps.ahora();
  const resumen = await leerResumenCorrida(tenantId, ahora, deps);
  if (!resumen || totalRetenidas(resumen) === 0 || resumen.recibidasHoy === 0 || resumen.enviadasHoy !== 0) return { estado: 'no_aplica' };
  if (deps.masNuevaRhEnCola) {
    try { if (await deps.masNuevaRhEnCola(tenantId)) return { estado: 'no_aplica' }; } catch { return { estado: 'no_aplica' }; }
  }
  const fecha = hoyMx(ahora);
  const huella = huellaCorrida(tenantId, fecha, resumen, 0);
  try {
    if ((await deps.avisosCorridaDesde(tenantId, inicioDiaMx(ahora).toISOString())).includes(huella)) return { estado: 'ya_avisada' };
  } catch (err) {
    // Sin poder saber si ya salió, no se arriesga repetirlo cada 5 minutos: espera a la siguiente pasada.
    logger.warn('liqcorreo.aviso_corrida_sin_historial', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
    return { estado: 'no_aplica' };
  }
  const k = totalRetenidas(resumen);
  // F27: una dirección del dominio de Likida elegida por la flota se sustituye por el remitente del sistema.
  const remitente = correoEmisorDeFlota(config.remitenteCorreo) ?? REMITENTE_LOTE_RH;
  const correo: Correo = {
    asunto: `Liquidaciones: llegaron ${resumen.recibidasHoy}, ninguna salió, ${k} ${k === 1 ? 'retenida' : 'retenidas'}`,
    avance: `${k} ${k === 1 ? 'bitácora retenida' : 'bitácoras retenidas'} y ningún desglose enviado a RH hoy.`,
    titulo: 'Corrida de liquidaciones sin envíos',
    parrafos: [
      'En la corrida de hoy no salió ningún desglose a nómina o RH: lo que llegó del TMS quedó retenido.',
      ...bloqueCorrida(resumen, 0),
    ],
    porQueLoRecibes: 'Recibes este aviso como correo emisor de los desgloses de pago de la flota.',
  };
  const res = await deps.enviar([remitente], correo, {
    idempotencyKey: `liqcorrida:${fecha}:${huella}`, tenantId, remitenteCorreo: remitente, replyTo: responderADeFlota(config) ?? REMITENTE_LOTE_RH, sobrio: true,
    ...opcionNombreRemitente(config),
  });
  if (!res.ok) {
    logger.warn('liqcorreo.aviso_corrida_no_salio', { tenant: tenantId, motivo: res.motivo });
    return { estado: 'no_enviado', motivo: res.motivo };
  }
  if (resumen.ancla) {
    await deps.registrarEvento(tenantId, resumen.ancla, 'aviso_oficina', { accion: ACCION_COPIA_CORRIDA, huella, retenidas: k, recibidas: resumen.recibidasHoy })
      .catch((err) => logger.warn('liqcorreo.aviso_corrida_sin_evento', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) }));
  }
  return { estado: 'enviado', retenidas: k };
}

// ── Servicio ────────────────────────────────────────────────────────────────

/**
 * Procesa hasta `limite` entregas listas. Nunca lanza por una fila: lo que falle queda contado en `errores` y en el log, y
 * la fila vuelve a salir cuando venza su lease (con la misma Idempotency-Key).
 */
export async function procesarEntregasCorreo(
  deps: DependenciasEntregaCorreo = dependenciasEntregaCorreo(),
  limite: number = LIMITE_POR_PASADA,
  /** C02: el reloj de la corrida del cron (epoch ms). El trabajo de esta fase no empieza nada que no alcance a anotar antes de él. */
  venceEn?: number,
): Promise<ResumenEntregasCorreo> {
  const resumen = RESUMEN_VACIO();
  const inicio = deps.ahora();
  const relojFin = Math.min(inicio.getTime() + PRESUPUESTO_MS, venceEn ?? Infinity);
  const tope = Math.max(1, Math.min(Math.trunc(limite), LIMITE_POR_PASADA));
  const reclamo = await deps.reclamar(deps.agruparRh ? LIMITE_RECLAMO_LOTE : tope, inicio);
  const todas = Array.isArray(reclamo) ? reclamo : reclamo.filas;
  if (!Array.isArray(reclamo) && reclamo.repartoFallo) resumen.reclamoEquitativoFallo = 1;
  resumen.reclamadas = todas.length;
  // Lote de RH: esas filas salen juntas en un correo por buzón. Las demás siguen una por una, con el mismo tope de antes; lo que
  // pase del tope se libera para la siguiente pasada sin gastar intento.
  const lote = deps.agruparRh ? todas.filter((f) => f.rol === 'rh') : [];
  const sueltas = deps.agruparRh ? todas.filter((f) => f.rol !== 'rh') : todas;
  // F15: el tope de sueltas se reparte por turnos entre las flotas (la primera de cada una, luego la siguiente…): con «las primeras `tope`
  // del reclamo» una flota con muchas filas se las llevaba todas. Con una sola flota son las mismas `tope` de siempre.
  const filas = repartirPorFlota(sueltas, tope);
  const elegidas = new Set(filas.map((f) => f.id));
  await devolverACola(sueltas.filter((f) => !elegidas.has(f.id)), inicio, undefined, deps, true);

  const configs = new Map<string, ConfigCorreo>();
  const configDe = async (tenantId: string): Promise<ConfigCorreo> => {
    const c = configs.get(tenantId);
    if (c) return c;
    const nueva = await deps.leerConfig(tenantId);
    configs.set(tenantId, nueva);
    return nueva;
  };

  for (const e of filas) {
    try {
      const ahora = deps.ahora();
      // La cuota es de toda la cuenta: agotada en esta pasada, nadie más la vuelve a intentar.
      if (resumen.sinCuota && e.claimToken) { await esperarCuota([e], ahora, TEXTO_CUOTA, deps, resumen); continue; }
      const agotado = ahora.getTime() > relojFin;
      await procesarUna(e, ahora, agotado, deps, configDe, resumen);
    } catch (err) {
      resumen.errores += 1;
      logger.error('liqcorreo.entrega_error', {
        entrega: e.id, rol: e.rol, correo: enmascararCorreo(e.correo), err: err instanceof Error ? err.message : String(err),
      });
    }
  }
  if (lote.length > 0) {
    try {
      if (resumen.sinCuota) await esperarCuota(lote.filter((x) => x.claimToken), deps.ahora(), TEXTO_CUOTA, deps, resumen);
      else
      await procesarLoteRh(lote, relojFin, deps, configDe, resumen);
    } catch (err) {
      resumen.errores += 1;
      logger.error('liqcorreo.lote_error', { filas: lote.length, err: err instanceof Error ? err.message : String(err) });
    }
  }
  if (resumen.reclamadas > 0) logger.info('liqcorreo.pasada', { ...resumen });
  return resumen;
}

/**
 * F15: reparte `tope` entre las flotas por TURNOS (la primera entrega de cada flota, luego la segunda de cada una…). Dentro de una flota respeta
 * el orden en que llegaron del reclamo: con UNA sola flota devuelve exactamente las primeras `tope`, como siempre. Nunca devuelve más de `tope`
 * ni repite filas.
 */
export function repartirPorFlota<T extends { tenantId: string }>(filas: readonly T[], tope: number): T[] {
  const colas = new Map<string, T[]>();
  for (const f of filas) {
    const cola = colas.get(f.tenantId);
    if (cola) cola.push(f); else colas.set(f.tenantId, [f]);
  }
  const ordenadas = [...colas.values()];
  const salida: T[] = [];
  for (let turno = 0; salida.length < tope; turno += 1) {
    let hubo = false;
    for (const cola of ordenadas) {
      if (turno >= cola.length) continue;
      hubo = true;
      salida.push(cola[turno]);
      if (salida.length >= tope) break;
    }
    if (!hubo) break;
  }
  return salida;
}

/**
 * F15: devuelve a la cola, SIN gastar intento, entregas que esta pasada reclamó y no va a hacer (sin reloj, sin turno, fuera de tope). Con
 * `reprogramarLote` es una petición por cada tanda de filas de una flota (`FILAS_POR_PETICION_LIBERAR`, hoy 60, en repo_correo.ts); sin ella,
 * fila por fila como siempre. `error` indefinido deja el
 * `ultimo_error` de cada fila (una con marca de lote la conserva). `tolerante`: un fallo de base no corta la liberación (la fila que no se
 * soltó vuelve sola cuando vence su lease, con la misma Idempotency-Key).
 */
async function devolverACola(
  xs: readonly EntregaCorreo[], cuando: Date, error: string | null | undefined, deps: DependenciasEntregaCorreo, tolerante = false,
): Promise<void> {
  const mias = xs.filter((x) => x.claimToken);
  const intentar = async (f: () => Promise<unknown>): Promise<void> => {
    if (!tolerante) { await f(); return; }
    try { await f(); } catch { /* la fila vuelve sola al vencer su lease */ }
  };
  const lote = deps.reprogramarLote;
  if (lote) {
    const porFlota = new Map<string, EntregaCorreo[]>();
    for (const x of mias) {
      const l = porFlota.get(x.tenantId);
      if (l) l.push(x); else porFlota.set(x.tenantId, [x]);
    }
    for (const [tenantId, filas] of porFlota) await intentar(() => lote(tenantId, filas.map((f) => ({ id: f.id, claimToken: f.claimToken! })), cuando, error));
    return;
  }
  for (const x of mias) await intentar(() => deps.reprogramar(x.tenantId, x.id, x.claimToken!, x.intentos, cuando, error === undefined ? x.ultimoError : error));
}

/** Concurrencia de lecturas del lote (contexto + Excel): rápido sin saturar la base ni Storage. */
const PARALELO_LOTE = 6;
async function enParalelo<T, R>(xs: readonly T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  const trabajador = async (): Promise<void> => { while (i < xs.length) { const k = i++; out[k] = await f(xs[k]); } };
  const trabajadores: Array<Promise<void>> = [];
  for (let t = 0; t < Math.min(PARALELO_LOTE, xs.length); t += 1) trabajadores.push(trabajador());
  await Promise.all(trabajadores);
  return out;
}

/** Llave de un desglose dentro del lote: liquidación y generación (sus filas `rh` son una por buzón). */
const llaveDesglose = (e: Pick<EntregaCorreo, 'liquidacionExternaId' | 'generacion'>): string => `${e.liquidacionExternaId}:g${e.generacion}`;
const normal = (c: string): string => c.trim().toLowerCase();
const ESTADOS_YA_SALIO = new Set(['enviada', 'entregada', 'rebotada', 'queja']);
const EN_COLA = new Set(['pendiente', 'enviando']);
/** Margen que debe quedar en el reloj para enviar una parte Y anotarla; si no alcanza, la parte espera a la siguiente pasada. */
const MARGEN_ENVIO_MS = 8_000;
/**
 * F15: el reloj de una pasada se reparte entre las flotas con filas de RH; ninguna tiene menos de este turno (salvo que ya no quede más reloj).
 * Con una sola flota el turno es toda la pasada, como siempre.
 */
const TURNO_MINIMO_MS = 2 * MARGEN_ENVIO_MS;
/** F15: holgura que se suma al margen de envío para decidir si todavía se empieza otra descarga (ver `RESERVA_DESCARGA_MS`). */
const HOLGURA_DESCARGA_MS = 2_000;
/** F15: con menos reloj que esto no se EMPIEZA a descargar otro Excel: hay que dejar el margen para enviar y anotar lo ya descargado. */
export const RESERVA_DESCARGA_MS = MARGEN_ENVIO_MS + HOLGURA_DESCARGA_MS;
/** F15: lo que el reloj aplazó vuelve a estar listo en este plazo (corto: no gasta intento y la siguiente pasada lo retoma). */
export const ESPERA_APLAZADA_MS = 60_000;

/**
 * C02 (auditoría 30-nov-2026): la marca que se escribe en TODAS las filas de un correo de lote ANTES de llamar al proveedor (un solo
 * UPDATE por conjunto). Es el identificador persistente del lote: si la invocación muere entre el envío y la anotación, la fila vuelve
 * con esta marca y la siguiente pasada sabe que ese correo pudo haber salido. Solo se reintenta con la MISMA llave, el MISMO cuerpo y
 * dentro de la vigencia de la llave (Resend deduplica o contesta 409); en cualquier otro caso, «sin confirmar».
 */
export function marcaLote(desde: Date, llave: string, parte: number, partes: number): string {
  return `${MARCA_LOTE} [desde ${desde.toISOString()}] [llave ${llave}] [parte ${parte}/${partes}]`;
}
export const MARCA_LOTE = 'lote:';
const RE_MARCA_LOTE = /^lote:\s*\[desde (\d{4}-\d{2}-\d{2}T[\d:.]+Z)\]\s*\[llave (liqlote:[0-9a-f]{8,64})\]\s*\[parte (\d+)\/(\d+)\]/;
export function leerMarcaLote(ultimoError: string | null): { desde: Date; llave: string; parte: number; partes: number } | null {
  const m = RE_MARCA_LOTE.exec(ultimoError ?? '');
  if (!m) return null;
  const desde = new Date(m[1]);
  if (Number.isNaN(desde.getTime())) return null;
  return { desde, llave: m[2], parte: Number(m[3]), partes: Number(m[4]) };
}

/**
 * C02: la llave de idempotencia del correo de lote depende de QUÉ desgloses lleva y a QUÉ buzones, no de las filas que se reclamaron
 * en la pasada: el mismo correo reconstruido en otra pasada lleva la misma llave y el proveedor no lo duplica.
 */
export function llaveLote(tenantId: string, desgloses: readonly string[], buzones: readonly string[]): string {
  const base = `${tenantId}|${[...desgloses].sort().join(',')}|${[...buzones].map(normal).sort().join(',')}`;
  return `liqlote:${createHash('sha256').update(base, 'utf8').digest('hex').slice(0, 32)}`;
}

/** C10: la copia del lote para la oficina es un AVISO sin adjuntos (la nómina no se copia a otro buzón). */
export function armarCopiaLoteRh(correo: Correo, buzones: number, bloque?: ReadonlyArray<string>): Correo {
  return {
    ...correo,
    asunto: `[Copia] ${correo.asunto}`,
    parrafos: [
      `Copia sin adjuntos: los archivos de Excel salieron a ${buzones} ${buzones === 1 ? 'buzón' : 'buzones'} de nómina o RH.`,
      // 1-dic-2026: qué llegó del TMS, qué salió y qué quedó retenido (con motivo). Sin importes.
      ...(bloque ?? []),
      ...correo.parrafos.filter((p) => !p.startsWith('Van adjuntos')),
    ],
    archivo: undefined,
    porQueLoRecibes: 'Recibes esta copia como remitente de los desgloses de pago de la flota.',
  };
}

interface DesgloseLote { llave: string; filas: EntregaCorreo[]; buzones: string[] }

/**
 * Entregas `rh`: UN correo por corrida, por flota y por conjunto de buzones, con un Excel por desglose (auditoría 30-nov-2026, C01/C02/C04).
 *
 *   · Se reclama la cola `rh` COMPLETA de la flota (no solo lo que tocó en el reclamo global de 150 filas) y un desglose sale solo si
 *     TODAS sus filas `rh` vivas están en la mano: nunca se parte un desglose entre correos.
 *   · Cada buzón recibe solo los desgloses que tienen fila para él (se agrupa por conjunto de buzones, no por unión).
 *   · Fusible: un desglose con una fila hermana que ya salió NO vuelve a salir; queda «sin confirmar» y se cuenta para la alerta.
 *   · Antes de enviar se marca el lote en todas sus filas (un UPDATE); después se anota en UNA sentencia (`anotarLote`).
 */
async function procesarLoteRh(
  filas: EntregaCorreo[], tope: number, deps: DependenciasEntregaCorreo,
  configDe: (tenantId: string) => Promise<ConfigCorreo>, resumen: ResumenEntregasCorreo,
): Promise<void> {
  const ahora = deps.ahora();
  const reprogramarTodas = (xs: EntregaCorreo[], cuando: Date, error: string | null | undefined): Promise<void> => devolverACola(xs, cuando, error, deps);
  /** F15: lo que el reloj (o el turno de la flota) no alcanzó vuelve a la cola sin gastar intento; sale en la siguiente pasada. Se cuenta. */
  const aplazar = async (xs: EntregaCorreo[], error?: string | null): Promise<void> => {
    if (xs.length === 0) return;
    await reprogramarTodas(xs, new Date(ahora.getTime() + ESPERA_APLAZADA_MS), error);
    resumen.aplazadasPorTiempo = (resumen.aplazadasPorTiempo ?? 0) + xs.length;
  };
  const sinConfirmar = async (xs: EntregaCorreo[], motivo: string): Promise<void> => {
    for (const x of xs) await deps.marcarFallida(x.tenantId, x.id, x.claimToken, `sin confirmar: ${motivo}; decide una persona`);
    resumen.sinConfirmar += xs.length;
  };
  /** Lo que no puede salir solo (sin token, ya aceptado por el proveedor) se resuelve como una entrega suelta. */
  const depurar = async (xs: EntregaCorreo[]): Promise<EntregaCorreo[]> => {
    const vivas: EntregaCorreo[] = [];
    for (const e of xs) {
      if (!e.claimToken) { resumen.errores += 1; logger.error('liqcorreo.sin_token', { entrega: e.id }); continue; }
      if (e.resendId) { await sinConfirmar([e], 'ya hay un envío aceptado por el proveedor'); continue; }
      vivas.push(e);
    }
    return vivas;
  };

  const vivas = await depurar(filas);
  const porFlota = new Map<string, EntregaCorreo[]>();
  for (const e of vivas) {
    const l = porFlota.get(e.tenantId);
    if (l) l.push(e); else porFlota.set(e.tenantId, [e]);
  }
  // F15: el reloj de la pasada se reparte entre las flotas. La de menos filas primero (termina pronto y el resto del reloj pasa a las demás), la
  // que más tiene al final; así una flota con miles de entregas no se come el reloj de las otras. Con una sola flota, es toda la pasada.
  const turnos = [...porFlota].sort((a, b) => a[1].length - b[1].length);
  for (const [indiceTurno, [tenantId, reclamadas]] of turnos.entries()) {
    let deFlota = reclamadas;
    if (resumen.sinCuota) { await esperarCuota(deFlota, ahora, TEXTO_CUOTA, deps, resumen); continue; }
    // 1. Interruptor, ventana y espera a que termine de llegar la corrida.
    const config = await configDe(tenantId);
    if (!config.activa) {
      await reprogramarTodas(deFlota, new Date(ahora.getTime() + ESPERA_FLOTA_APAGADA_MS), undefined);
      resumen.apagada += deFlota.length;
      continue;
    }
    const abre = inicioVentanaHoy(ahora, config.enviarDesdeHora);
    if (abre && ahora.getTime() < abre.getTime()) {
      await reprogramarTodas(deFlota, abre, undefined);
      resumen.fueraDeVentana += deFlota.length;
      continue;
    }
    // La más nueva de TODA la cola RH de la flota, no solo de lo reclamado (30-nov: la corrida llegó en dos tandas). C04: si esa
    // lectura falla, el lote NO sale con lo reclamado (eso partió la corrida del 30-nov): falla cerrado y espera unos minutos.
    let enCola: string | null = null;
    try {
      enCola = deps.masNuevaRhEnCola ? await deps.masNuevaRhEnCola(tenantId) : null;
    } catch (err) {
      logger.error('liqcorreo.cola_ilegible', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
      await reprogramarTodas(deFlota, new Date(ahora.getTime() + 2 * 60_000), undefined);
      resumen.esperandoLote = (resumen.esperandoLote ?? 0) + deFlota.length;
      continue;
    }
    const masNueva = Math.max(
      ...deFlota.map((e) => new Date(e.creadaEn).getTime()).filter(Number.isFinite),
      ...(enCola ? [new Date(enCola).getTime()].filter(Number.isFinite) : []),
    );
    if (Number.isFinite(masNueva) && ahora.getTime() - masNueva < ESPERA_LOTE_MS) {
      await reprogramarTodas(deFlota, new Date(masNueva + ESPERA_LOTE_MS), undefined);
      resumen.esperandoLote = (resumen.esperandoLote ?? 0) + deFlota.length;
      continue;
    }

    // F15: el turno de reloj de esta flota (su parte de lo que queda de la pasada, nunca menos de TURNO_MINIMO_MS ni más de lo que queda). Sin
    // reloj ni para empezar, no se reclama más cola ni se descarga nada: lo ya reclamado vuelve a la cola sin gastar intento.
    const alAbrirTurno = deps.ahora().getTime();
    const faltan = turnos.length - indiceTurno;
    const finTurno = faltan <= 1 ? tope : Math.min(tope, alAbrirTurno + Math.max(TURNO_MINIMO_MS, (tope - alAbrirTurno) / faltan));
    if (finTurno - alAbrirTurno < MARGEN_ENVIO_MS) {
      await aplazar(deFlota);
      continue;
    }

    // 2. C01: la corrida completa de la flota. Lo que el reclamo global no alcanzó se reclama aquí (mismo lease, mismas reglas).
    // R4-T5: `corridaEntera` = esta pasada tiene en la mano TODA la cola RH de la flota (nada sin reclamar, nada aparte). De eso depende que un
    // correo en partes pueda decir «parte i de N»: el total de la pasada solo es el de la corrida si no queda nada para otra pasada.
    let corridaEntera = true;
    if (deps.reclamarColaRh) {
      try {
        const ya = new Set(deFlota.map((e) => e.id));
        const listas = await deps.reclamarColaRh(tenantId, ahora);
        // Con tantas filas como el tope del reclamo, puede haber cola sin reclamar.
        if (listas.length >= TOPE_COLA_RH_POR_PASADA) corridaEntera = false;
        const extra = listas.filter((e) => !ya.has(e.id));
        resumen.reclamadas += extra.length;
        deFlota = [...deFlota, ...(await depurar(extra))];
      } catch (err) {
        corridaEntera = false; // sin el resto de la cola
        logger.warn('liqcorreo.cola_rh_sin_reclamar', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
      }
    }
    // 3. Las filas hermanas de cada desglose (todas las `rh` de su liquidación y generación) deciden si sale, espera o se detiene.
    let hermanas: EntregaCorreo[] | null = null;
    if (deps.leerEntregasRh) {
      try {
        hermanas = await deps.leerEntregasRh(tenantId, [...new Set(deFlota.map((e) => e.liquidacionExternaId))]);
      } catch (err) {
        logger.error('liqcorreo.cola_ilegible', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
        await reprogramarTodas(deFlota, new Date(ahora.getTime() + 2 * 60_000), undefined);
        resumen.esperandoLote = (resumen.esperandoLote ?? 0) + deFlota.length;
        continue;
      }
    }
    const propias = new Map<string, EntregaCorreo[]>();
    for (const e of deFlota) propias.set(llaveDesglose(e), [...(propias.get(llaveDesglose(e)) ?? []), e]);
    const listos: DesgloseLote[] = [];
    for (const [llave, mias] of propias) {
      const idsMias = new Set(mias.map((e) => e.id));
      const otras = (hermanas ?? []).filter((h) => h.rol === 'rh' && llaveDesglose(h) === llave && !idsMias.has(h.id));
      if (otras.some((h) => ESTADOS_YA_SALIO.has(h.estado) || h.resendId)) {
        // C04: fusible. Este desglose ya salió a RH en otro correo: no se repite una nómina.
        logger.error('liqcorreo.fusible_desglose_repetido', { tenant: tenantId, liquidacion: mias[0].liquidacionExternaId, filas: mias.length });
        resumen.duplicadosDetenidos = (resumen.duplicadosDetenidos ?? 0) + 1;
        await sinConfirmar(mias, 'este desglose ya salió a RH en otro correo de lote');
        continue;
      }
      const pendientes = otras.filter((h) => EN_COLA.has(h.estado));
      if (pendientes.length > 0) {
        // Una hermana sigue en cola sin estar en la mano (reintento, otro trabajador): el desglose espera completo, sin gastar intento.
        const cuando = Math.max(ahora.getTime() + 60_000, ...pendientes.map((h) => new Date(h.proximoIntentoEn).getTime()).filter(Number.isFinite));
        await reprogramarTodas(mias, new Date(cuando), undefined);
        resumen.esperandoLote = (resumen.esperandoLote ?? 0) + mias.length;
        corridaEntera = false; // este desglose sale en otra pasada, en otro correo
        continue;
      }
      listos.push({ llave, filas: mias, buzones: [...new Set(mias.map((e) => normal(e.correo)))].sort() });
    }

    // 4. Insumos: contexto y Excel de cada desglose (una sola descarga por desglose aunque vaya a varios buzones).
    // F15: con el reloj justo se descargan primero los desgloses de un correo de lote ya marcado (hay que repetirlo completo e idéntico) y luego
    // los más antiguos, y NO se empieza otra descarga si ya no quedaría margen para enviar y anotar lo descargado: ese desglose espera su turno.
    // Antes se descargaba toda la cola sin mirar el reloj y, si se cortaba la función antes de enviar, la siguiente pasada repetía lo mismo.
    const marcado = (d: DesgloseLote): boolean => d.filas.some((x) => leerMarcaLote(x.ultimoError) !== null);
    const llegada = (d: DesgloseLote): number => { const t = Date.parse(d.filas[0].creadaEn); return Number.isFinite(t) ? t : 0; };
    listos.sort((a, b) => Number(marcado(b)) - Number(marcado(a)) || llegada(a) - llegada(b));
    const insumos = await enParalelo(listos, async (d) => {
      const e = d.filas[0];
      // Un desglose de un correo ya marcado nunca se pospone: partir ese grupo lo dejaría «sin confirmar».
      if (!marcado(d) && finTurno - deps.ahora().getTime() < RESERVA_DESCARGA_MS) return { d, aplazado: true as const };
      try {
        if (!e.xlsxRuta) return { d, falla: 'la entrega no trae ruta del Excel' as string, reintentable: false };
        const ctx = await deps.leerContexto(tenantId, e.liquidacionExternaId);
        if (!ctx) return { d, falla: 'la liquidación de esta entrega ya no existe', reintentable: false };
        // Cancelada o reemplazada después de tomarla. Si va en un correo ya marcado, ese correo se repite completo: quitarla lo haría irrepetible.
        if (ctx.fueraDeTotales && !marcado(d)) return { d, fuera: true as const };
        const bytes = await deps.descargarXlsx(tenantId, e.xlsxRuta);
        if (e.xlsxSha256 && createHash('sha256').update(bytes).digest('hex') !== e.xlsxSha256) {
          return { d, falla: 'el Excel guardado no coincide con su huella; no se envía', reintentable: false };
        }
        const bitacora = ctx.bitacora && ctx.bitacora.trim() !== '' ? ctx.bitacora.trim() : bitacoraDeClave(ctx.claveExterna);
        // La generación 1 creada a mano es la de «Liberar y enviar» (`liberarEnvio`); un reenvío es generación > 1.
        return { d, ok: { item: { ctx, bitacora, ...(e.disparo === 'manual' && e.generacion === 1 ? { liberada: true } : {}) } as ItemLote, bytes } };
      } catch (err) {
        return { d, falla: `no se pudo leer el Excel: ${err instanceof Error ? err.message : String(err)}`, reintentable: true };
      }
    });
    const desgloses: Array<DesgloseLote & { item: ItemLote; bytes: Uint8Array }> = [];
    const aplazados: EntregaCorreo[] = [];
    for (const r of insumos) {
      if ('fuera' in r && r.fuera) { await reprogramarTodas(r.d.filas, ahora, undefined); continue; }
      if ('aplazado' in r && r.aplazado) { aplazados.push(...r.d.filas); continue; }
      if ('ok' in r && r.ok) { desgloses.push({ ...r.d, ...r.ok }); continue; }
      const f = r as { d: DesgloseLote; falla: string; reintentable: boolean };
      for (const x of f.d.filas) {
        if (f.reintentable) await falloReintentable(x, x.claimToken!, ahora, f.falla, false, deps, resumen);
        else { await deps.marcarFallida(x.tenantId, x.id, x.claimToken!, f.falla); resumen.fallidas += 1; }
      }
    }
    await aplazar(aplazados);

    // 5. Los correos: los que ya se intentaron (marca de lote) se repiten idénticos o quedan «sin confirmar»; los nuevos se agrupan
    //    por conjunto de buzones y se parten en MAX_ADJUNTOS_LOTE. Se numeran «parte i de N» SOLO si esta pasada lleva la corrida completa
    //    (R4-T5: el total se contaba por pasada y la siguiente decía «parte 1 de 2» después de «parte 1 de 6»); si no, «parte i» sin total.
    const orden = (a: { item: ItemLote }, b: { item: ItemLote }) =>
      (a.item.ctx.operadorNombre ?? a.item.bitacora).localeCompare(b.item.ctx.operadorNombre ?? b.item.bitacora, 'es') || a.item.bitacora.localeCompare(b.item.bitacora);
    const correos: Array<{ grupo: typeof desgloses; parte: number; partes: number; fecha: Date; llave: string; repetido: boolean }> = [];
    const marcados = new Map<string, typeof desgloses>();
    const nuevos = new Map<string, typeof desgloses>();
    for (const d of desgloses) {
      const marcas = d.filas.map((x) => leerMarcaLote(x.ultimoError));
      if (marcas.every((x) => x === null)) { nuevos.set(d.buzones.join(','), [...(nuevos.get(d.buzones.join(',')) ?? []), d]); continue; }
      const m0 = marcas[0];
      const k = m0 ? `${m0.llave}|${m0.parte}/${m0.partes}|${m0.desde.toISOString()}` : '';
      if (!m0 || marcas.some((x) => !x || `${x.llave}|${x.parte}/${x.partes}|${x.desde.toISOString()}` !== k)) {
        await sinConfirmar(d.filas, 'un correo de lote anterior pudo haber salido con este desglose');
        continue;
      }
      marcados.set(k, [...(marcados.get(k) ?? []), d]);
    }
    for (const grupo of marcados.values()) {
      const m = leerMarcaLote(grupo[0].filas[0].ultimoError)!;
      const buzones = [...new Set(grupo.flatMap((g) => g.buzones))].sort();
      const vigente = ahora.getTime() - m.desde.getTime() <= VIGENCIA_LLAVE_MS;
      if (!vigente || llaveLote(tenantId, grupo.map((g) => g.llave), buzones) !== m.llave) {
        logger.error('liqcorreo.lote_sin_confirmar', { tenant: tenantId, desgloses: grupo.length, vigente });
        await sinConfirmar(grupo.flatMap((g) => g.filas), 'un correo de lote anterior pudo haber salido y ya no se puede repetir idéntico');
        continue;
      }
      correos.push({ grupo: [...grupo].sort(orden), parte: m.parte, partes: m.partes, fecha: m.desde, llave: m.llave, repetido: true });
    }
    for (const grupo of nuevos.values()) {
      const ordenados = [...grupo].sort(orden);
      const partes = Math.ceil(ordenados.length / MAX_ADJUNTOS_LOTE);
      for (let p = 0; p < partes; p += 1) {
        const parte = ordenados.slice(p * MAX_ADJUNTOS_LOTE, (p + 1) * MAX_ADJUNTOS_LOTE);
        correos.push({ grupo: parte, parte: p + 1, partes, fecha: ahora, llave: llaveLote(tenantId, parte.map((g) => g.llave), parte[0].buzones), repetido: false });
      }
    }
    // La corrida no está entera en esta pasada si quedó cola sin reclamar o desgloses aparte (`corridaEntera`), si el reloj ya aplazó descargas o
    // si no alcanza para enviar todas las partes con el margen de cada una: la parte que se corte se renumeraría en la pasada siguiente.
    const corridaEnteraAqui = corridaEntera && aplazados.length === 0 && finTurno - deps.ahora().getTime() >= correos.length * MARGEN_ENVIO_MS;
    if (!corridaEnteraAqui) for (const c of correos) if (!c.repetido && c.partes > 1) c.partes = 0;

    // Lo que sale en TODA esta pasada (todas las partes): el «Enviadas» del bloque de la copia.
    const enviadasCorrida = correos.reduce((n, c) => n + c.grupo.length, 0);
    let resumenCorrida: Promise<ResumenCorrida | null> | undefined;
    // 6. Enviar cada correo: marca previa (un UPDATE), proveedor, anotación atómica (un RPC), liquidación `enviada` y copia sin adjuntos.
    // F27: el correo emisor de la flota manda si NO es una dirección del dominio de Likida (esas se sustituyen por la del sistema).
    const remitente = correoEmisorDeFlota(config.remitenteCorreo) ?? REMITENTE_LOTE_RH;
    const responderA = responderADeFlota(config) ?? REMITENTE_LOTE_RH;
    for (const c of correos) {
      const entregas = c.grupo.flatMap((g) => g.filas);
      const buzones = [...new Set(c.grupo.flatMap((g) => g.buzones))].sort();
      const textoMarca = marcaLote(c.fecha, c.llave, c.parte, c.partes);
      if (resumen.sinCuota) { await esperarCuota(entregas, ahora, TEXTO_CUOTA, deps, resumen); continue; }
      if (finTurno - deps.ahora().getTime() < MARGEN_ENVIO_MS) {
        // Sin reloj para enviar y anotar (el de la pasada o el turno de esta flota): espera a la siguiente pasada sin gastar intento (un repetido
        // conserva su marca).
        await aplazar(entregas, c.repetido ? textoMarca : undefined);
        continue;
      }
      const filasLote = entregas.map((x) => ({ id: x.id, claimToken: x.claimToken! }));
      if (deps.marcarLotePrevio) {
        let marcadas = 0;
        try { marcadas = await deps.marcarLotePrevio(tenantId, filasLote, textoMarca); } catch (err) {
          logger.error('liqcorreo.lote_sin_marca', { tenant: tenantId, err: err instanceof Error ? err.message : String(err) });
        }
        if (marcadas !== entregas.length) {
          // Sin la marca en TODAS las filas no se envía: un correo que sale sin marca no se puede reconocer después.
          resumen.errores += 1;
          await reprogramarTodas(entregas, new Date(ahora.getTime() + 60_000), undefined);
          continue;
        }
      }
      const items = c.grupo.map((g) => g.item);
      const nombres = nombresAdjuntosLote(items);
      const correo = armarCorreoLoteRh(items, c.fecha, c.parte, c.partes);
      // 1-dic-2026 (decisión del dueño): el lote a RH sale con la plantilla SOBRIA (sin logos ni tarjetas). El diseño corporativo con
      // imágenes hacía que Gmail lo clasificara en Promociones; el dato va en cada Excel adjunto.
      const res = await deps.enviar(buzones, correo, {
        idempotencyKey: c.llave,
        tenantId,
        // El correo emisor de la flota (`remitente_correo`) manda si está; si no, ventas@likida.ai. F27: `enviarCorreo` acepta cualquier
        // parte local del dominio de envío de Likida, así que una dirección de ese dominio elegida por la flota ya llega sustituida arriba.
        remitenteCorreo: remitente,
        // C10: las respuestas de RH van a quien configuró la flota («Responder a» o su correo emisor); ventas@ solo por omisión.
        replyTo: responderA,
        adjuntos: c.grupo.map((g, k) => ({ filename: nombres[k], content: aBase64(g.bytes), contentType: TIPO_XLSX_CORREO })),
        sobrio: true,
        ...opcionNombreRemitente(config),
      });
      if (res.ok) {
        const resendId = res.id || `sin-id-lote-${c.llave.slice(8, 20)}`;
        let anotadas = 0;
        try {
          anotadas = deps.anotarLote
            ? await deps.anotarLote(tenantId, filasLote, resendId, ahora)
            : await anotarFilaPorFila(entregas, resendId, ahora, deps);
        } catch (err) {
          logger.error('liqcorreo.enviada_sin_anotar', { tenant: tenantId, filas: entregas.length, err: err instanceof Error ? err.message : String(err) });
        }
        resumen.enviadas += anotadas;
        if (anotadas < entregas.length) {
          // C04: enviado pero sin anotar. Las filas conservan la marca del lote: la siguiente pasada NO las manda con otra llave.
          resumen.sinAnotar = (resumen.sinAnotar ?? 0) + (entregas.length - anotadas);
          logger.error('liqcorreo.enviada_sin_anotar', { tenant: tenantId, filas: entregas.length - anotadas });
        }
        // C07: la liquidación deja `pendiente` cuando su desglose salió a RH (misma transición que el operador). En canal `ambos`
        // la liquidación `pendiente` CON PDF es el trabajo de WhatsApp al operador (`trabajoPendiente`) y cerrarla aquí lo dejaría
        // sin su desglose (revisión 30-nov-2026): solo se cierra la que NO tiene PDF, que WhatsApp aparta sin mandar nada
        // (`intentarEntrega`, A37-S49-03) y que en modo «solo RH» o sin correo del operador se quedaba `pendiente` para siempre
        // (re-auditoría 1-dic-2026). El histórico lo cierra la mig. 1022 con las mismas reglas.
        const soloSinPdf = config.canal === 'ambos';
        for (const g of config.canal === 'correo' || soloSinPdf ? c.grupo : []) {
          const e = g.filas[0];
          try {
            const cambio = await deps.liquidacionEnviada(tenantId, e.liquidacionExternaId, ahora, soloSinPdf ? { soloSinPdf } : undefined);
            if (cambio) await deps.registrarEvento(tenantId, e.liquidacionExternaId, 'enviada', { canal: 'correo', rol: 'rh', generacion: e.generacion });
          } catch (err) {
            logger.warn('liqcorreo.liquidacion_sin_transicion', { liquidacion: e.liquidacionExternaId, err: err instanceof Error ? err.message : String(err) });
          }
        }
        resumen.correosLote = (resumen.correosLote ?? 0) + 1;
        logger.info('liqcorreo.lote_enviado', { tenant: tenantId, buzones: buzones.length, desgloses: c.grupo.length, parte: c.parte, partes: c.partes, repetido: c.repetido });
        // C10: la copia para la oficina es un aviso SIN adjuntos al correo emisor de la flota (ventas@ por omisión). Best-effort.
        if (!buzones.includes(normal(remitente))) {
          // 1-dic-2026: el bloque «recibidas · enviadas · retenidas». Se lee DESPUÉS del envío a RH y anotado (no lo retrasa), una vez por
          // flota y pasada; si falla o no hay reloj, la copia sale igual sin el bloque.
          let bloque: string[] | undefined;
          if (tope - deps.ahora().getTime() >= MARGEN_ENVIO_MS) {
            resumenCorrida ??= leerResumenCorrida(tenantId, ahora, deps);
            const r = await resumenCorrida;
            if (r) bloque = bloqueCorrida(r, Math.max(r.enviadasHoy ?? 0, enviadasCorrida));
          }
          await deps.enviar([remitente], armarCopiaLoteRh(correo, buzones.length, bloque), {
            idempotencyKey: `${c.llave}:copia`, tenantId, remitenteCorreo: remitente, replyTo: responderA, sobrio: true,
            ...opcionNombreRemitente(config),
          }).then((r) => { if (!r.ok) logger.warn('liqcorreo.copia_lote_no_salio', { tenant: tenantId, motivo: r.motivo }); })
            .catch(() => logger.warn('liqcorreo.copia_lote_no_salio', { tenant: tenantId, motivo: 'error' }));
        }
        continue;
      }
      if (res.motivo === 'rechazado' && res.cuota) {
        // El proveedor no lo aceptó. Uno nuevo suelta la marca que se acaba de escribir (saldrá como correo nuevo); un repetido conserva la suya.
        if (c.repetido) await esperarCuota(entregas, ahora, undefined, deps, resumen);
        else {
          await reprogramarTodas(entregas, esperaCuota(ahora, null), TEXTO_CUOTA);
          resumen.sinCuota = (resumen.sinCuota ?? 0) + entregas.length;
        }
        continue;
      }
      if (c.repetido && res.motivo === 'rechazado' && res.status === 409) {
        // La misma llave con otro cuerpo: el proveedor ya tiene un correo con esa llave. No se arriesga un segundo.
        await sinConfirmar(entregas, 'el proveedor ya tiene un correo de lote con esta llave');
        continue;
      }
      if (res.motivo === 'sin_configurar' || (res.motivo === 'rechazado' && esDeConfiguracion(res.status))) {
        const det = res.motivo === 'sin_configurar' ? 'correo no configurado' : `correo no configurado (${sinCorreos(res.detalle)})`;
        await reprogramarTodas(entregas, new Date(ahora.getTime() + ESPERA_CONFIG_MS), c.repetido ? `${textoMarca} ${det}` : det);
        resumen.sinConfigurar += entregas.length;
        continue;
      }
      if (res.motivo === 'red' || (c.repetido && esTransitorio(res.status))) {
        // Ambiguo (o un repetido cuyo original pudo haber salido): la marca del lote se queda y el reintento repite el MISMO correo
        // con la MISMA llave.
        for (const x of entregas) {
          const intentos = x.intentos + 1;
          if (intentos >= MAX_INTENTOS_CORREO) { await sinConfirmar([x], `el correo de lote quedó ambiguo ${MAX_INTENTOS_CORREO} veces`); continue; }
          await deps.reprogramar(x.tenantId, x.id, x.claimToken!, intentos, new Date(ahora.getTime() + esperaCorreoMs(intentos)), `${textoMarca} ${MARCA_AMBIGUO} ${sinCorreos(res.detalle)}`);
          resumen.reintentar += 1;
        }
        continue;
      }
      if (esTransitorio(res.status)) {
        // El proveedor NO aceptó (429/5xx): la marca se borra, el siguiente intento es un correo nuevo.
        for (const x of entregas) await falloReintentable(x, x.claimToken!, ahora, sinCorreos(res.detalle), false, deps, resumen);
        continue;
      }
      // Rechazo definitivo: las entregas quedan `fallida` visibles; RH es copia, no abre excepción del operador.
      for (const x of entregas) await deps.marcarFallida(x.tenantId, x.id, x.claimToken!, `rechazado: ${sinCorreos(res.detalle)}`);
      resumen.fallidas += entregas.length;
      logger.warn('liqcorreo.lote_rechazado', { tenant: tenantId, buzones: buzones.length, detalle: sinCorreos(res.detalle) });
    }
  }
}

/** Respaldo sin el RPC de anotación (base sin la 1016): fila por fila con `<id>/<fila>`. Devuelve cuántas quedaron anotadas. */
async function anotarFilaPorFila(entregas: EntregaCorreo[], resendId: string, ahora: Date, deps: DependenciasEntregaCorreo): Promise<number> {
  let n = 0;
  for (const x of entregas) {
    try { if (await deps.marcarEnviada(x.tenantId, x.id, x.claimToken!, idLoteDeFila(resendId, x.id), ahora)) n += 1; } catch (err) {
      logger.error('liqcorreo.enviada_sin_anotar', { entrega: x.id, err: err instanceof Error ? err.message : String(err) });
    }
  }
  return n;
}

async function procesarUna(
  e: EntregaCorreo, ahora: Date, sinTiempo: boolean, deps: DependenciasEntregaCorreo,
  configDe: (tenantId: string) => Promise<ConfigCorreo>, resumen: ResumenEntregasCorreo,
): Promise<void> {
  const token = e.claimToken;
  if (!token) {
    // El reclamo siempre trae token; sin él no hay candado para escribir.
    resumen.errores += 1;
    logger.error('liqcorreo.sin_token', { entrega: e.id });
    return;
  }

  // 1. Doble envío de un pago: lo ya aceptado por el proveedor no se reenvía solo.
  if (e.resendId) {
    await deps.marcarFallida(e.tenantId, e.id, token, 'sin confirmar: ya hay un envío aceptado por el proveedor; decide una persona');
    resumen.sinConfirmar += 1;
    return;
  }
  const ambiguo = (e.ultimoError ?? '').startsWith(MARCA_AMBIGUO);
  // Marcas anteriores a A37-S49-02 no traen `[desde …]`: caen a `proximoIntentoEn`, como antes.
  const desde = desdeAmbiguo(e.ultimoError) ?? new Date(e.proximoIntentoEn);
  if (ambiguo && ahora.getTime() - desde.getTime() > VIGENCIA_LLAVE_MS) {
    await deps.marcarFallida(e.tenantId, e.id, token, 'sin confirmar: el intento anterior quedó ambiguo y la llave de idempotencia ya venció; decide una persona');
    resumen.sinConfirmar += 1;
    return;
  }

  // 2. Ventana de envío (hora de México) y presupuesto de tiempo: se libera sin gastar intento.
  const config = await configDe(e.tenantId);
  // 1b. Interruptor «Activar el envío» (A35-A1-04). La pantalla de configuración promete que apagado «no sale ningún
  // correo aunque haya desgloses listos», pero ni `recibirDesglose` ni el RPC de reclamo lo miraban: en el alta, con los
  // contactos reales ya cargados, un `POST /desgloses` de prueba mandaba nóminas de verdad. Este es el punto único por
  // donde sale un correo (también el reenvío manual y la liberación de retenidas pasan por la cola), así que se corta
  // aquí, ANTES de descargar el Excel o llamar al proveedor. No se gasta intento ni se falla la fila: queda pendiente y
  // sale sola cuando alguien enciende el envío. (Sin fila de config el valor por defecto es `activa=false`: tampoco sale.)
  if (!config.activa) {
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, new Date(ahora.getTime() + ESPERA_FLOTA_APAGADA_MS), e.ultimoError);
    resumen.apagada += 1;
    return;
  }
  // 1c. «Responder a» obligatorio (A37-A1-04). El correo promete «Si algo no coincide, responde a este correo»; sin `replyTo` la
  // respuesta cae en el buzón de campañas (`avisos@`), donde se descarta sin que nadie de la flota la vea. Fail-closed: no se
  // manda un correo con una promesa falsa a una persona. Igual que apagada: no se gasta intento, la fila espera la configuración.
  // 0933: la dirección de respuesta es el «Responder a» o, si falta, el correo emisor de la flota (`responderAEfectivo`).
  const responderA = responderADeFlota(config);
  if (!responderA) {
    logger.warn('liqcorreo.sin_responder_a', { tenant: e.tenantId, entrega: e.id });
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, new Date(ahora.getTime() + ESPERA_FLOTA_APAGADA_MS), e.ultimoError);
    resumen.sinConfigurar += 1;
    return;
  }
  const abre = inicioVentanaHoy(ahora, config.enviarDesdeHora);
  if (abre && ahora.getTime() < abre.getTime()) {
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, abre, e.ultimoError);
    resumen.fueraDeVentana += 1;
    return;
  }
  if (sinTiempo) {
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, new Date(ahora.getTime() + 60_000), e.ultimoError);
    return;
  }

  // 3. Insumos del correo.
  if (!e.xlsxRuta) {
    await deps.marcarFallida(e.tenantId, e.id, token, 'la entrega no trae ruta del Excel');
    resumen.fallidas += 1;
    return;
  }
  const ctx = await deps.leerContexto(e.tenantId, e.liquidacionExternaId);
  if (!ctx) {
    await deps.marcarFallida(e.tenantId, e.id, token, 'la liquidación de esta entrega ya no existe');
    resumen.fallidas += 1;
    return;
  }

  // Cancelada o reemplazada después de tomarla: al soltarla, la base (1040) la deja `omitida`.
  if (ctx.fueraDeTotales) {
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, ahora, e.ultimoError);
    return;
  }

  let bytes: Uint8Array;
  try {
    bytes = await deps.descargarXlsx(e.tenantId, e.xlsxRuta);
  } catch (err) {
    await falloReintentable(e, token, ahora, `no se pudo leer el Excel: ${err instanceof Error ? err.message : String(err)}`, false, deps, resumen);
    return;
  }
  if (e.xlsxSha256 && createHash('sha256').update(bytes).digest('hex') !== e.xlsxSha256) {
    await deps.marcarFallida(e.tenantId, e.id, token, 'el Excel guardado no coincide con su huella; no se envía');
    resumen.fallidas += 1;
    return;
  }

  // 4. Enviar.
  const revision: RevisionCorreo | undefined = e.rol === 'revisor'
    ? {
      departamento: config.revisores.find((r) => r.correo.trim().toLowerCase() === e.correo.trim().toLowerCase())?.departamento ?? null,
      retenidoMotivo: ctx.retenidaMotivo ?? null,
    }
    : undefined;
  const { correo, nombreAdjunto } = armarCorreoDesglose(ctx, revision);
  // La marca es un adorno: si no se pudo leer, el desglose sale igual con el logo de Likida solamente.
  const marca: MarcaFlotaCorreo = deps.leerMarca ? await deps.leerMarca(e.tenantId).catch(() => ({})) : {};
  const res = await deps.enviar(e.correo, correo, {
    idempotencyKey: llaveIdempotencia(e),
    tenantId: e.tenantId,
    dominioEnvio: 'liquidaciones',
    adjuntos: [{ filename: nombreAdjunto, content: aBase64(bytes), contentType: TIPO_XLSX_CORREO }],
    corporativo: { ...(marca.logo ? { logoCliente: marca.logo } : {}), ...(marca.nombre ? { nombreCliente: marca.nombre } : {}) },
    ...opcionNombreRemitente(config),
    ...(responderA ? { replyTo: responderA } : {}),
  });

  // 5. Anotar el resultado (las seis ramas de ResultadoEnvio).
  if (res.ok) {
    const resendId = res.id || `sin-id-${e.id}`;
    const anotada = await deps.marcarEnviada(e.tenantId, e.id, token, resendId, ahora);
    if (!anotada) {
      // El proveedor aceptó pero el lease ya no es nuestro: NO se reintenta (ya salió). Queda para revisión.
      resumen.errores += 1;
      logger.error('liqcorreo.enviada_sin_anotar', { entrega: e.id, rol: e.rol, correo: enmascararCorreo(e.correo) });
      return;
    }
    resumen.enviadas += 1;
    if (e.rol === 'operador') {
      const cambio = await deps.liquidacionEnviada(e.tenantId, e.liquidacionExternaId, ahora);
      if (cambio) await deps.registrarEvento(e.tenantId, e.liquidacionExternaId, 'enviada', { canal: 'correo', rol: e.rol, generacion: e.generacion });
    }
    return;
  }

  if (res.motivo === 'sin_configurar') {
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, new Date(ahora.getTime() + ESPERA_CONFIG_MS), 'correo no configurado');
    resumen.sinConfigurar += 1;
    return;
  }

  if (res.motivo === 'red') {
    // Ambiguo: el POST pudo haberse aceptado. El reintento usa la misma llave.
    await falloReintentable(e, token, ahora, `${MARCA_AMBIGUO} ${sinCorreos(res.detalle)}`, true, deps, resumen);
    return;
  }

  // motivo === 'rechazado'
  if (res.cuota) {
    await esperarCuota([e], ahora, TEXTO_CUOTA, deps, resumen);
    return;
  }
  if (esDeConfiguracion(res.status)) {
    await deps.reprogramar(e.tenantId, e.id, token, e.intentos, new Date(ahora.getTime() + ESPERA_CONFIG_MS), `correo no configurado (${sinCorreos(res.detalle)})`);
    resumen.sinConfigurar += 1;
    return;
  }
  if (esTransitorio(res.status)) {
    await falloReintentable(e, token, ahora, sinCorreos(res.detalle), false, deps, resumen);
    return;
  }
  // 4xx del destinatario (o rechazo local: sin destinatario válido, adjunto demasiado grande): sin reintento.
  await deps.marcarFallida(e.tenantId, e.id, token, `rechazado: ${sinCorreos(res.detalle)}`);
  resumen.fallidas += 1;
  if (e.rol === 'archivo' || e.rol === 'revisor') {
    // El buzón de archivo («Enviados») y el del revisor son copias: que rebote no le pide nada al operador ni al coordinador, así que NO se
    // abre una excepción de ellos (el tipo `coordinador_sin_correo` mentiría). Queda la entrega `fallida` visible en el
    // detalle y este aviso en el log; un tipo de excepción propio exigiría una migración (ver notas de T-A1-26).
    logger.warn(e.rol === 'revisor' ? 'liqcorreo.revisor_rebotado' : 'liqcorreo.archivo_rebotado', { entrega: e.id, correo: enmascararCorreo(e.correo), detalle: sinCorreos(res.detalle) });
    return;
  }
  const tipo: TipoExcepcion = e.rol === 'operador' ? 'operador_sin_correo' : 'coordinador_sin_correo';
  await deps.abrirExcepcion(e.tenantId, ctx.claveExterna, tipo, {
    motivo: 'correo_invalido', rol: e.rol, correo: enmascararCorreo(e.correo), detalle: sinCorreos(res.detalle),
  }, ahora);
}

async function falloReintentable(
  e: EntregaCorreo, token: string, ahora: Date, detalle: string, ambiguo: boolean,
  deps: DependenciasEntregaCorreo, resumen: ResumenEntregasCorreo,
): Promise<void> {
  const intentos = e.intentos + 1;
  // El primer intento ambiguo manda: un fallo posterior (aunque ya no sea ambiguo) conserva el instante, porque el POST
  // original pudo haberse aceptado y la llave de idempotencia sigue siendo la misma.
  const desde = desdeAmbiguo(e.ultimoError) ?? (ambiguo ? ahora : null);
  const limpio = detalle.replace(/^ambiguo:\s*/, '');
  const texto = desde ? `${MARCA_AMBIGUO} [desde ${desde.toISOString()}] ${limpio}` : detalle;
  if (intentos >= MAX_INTENTOS_CORREO) {
    await deps.marcarFallida(e.tenantId, e.id, token, `${texto} (agotó ${MAX_INTENTOS_CORREO} intentos)`);
    resumen.fallidas += 1;
    return;
  }
  await deps.reprogramar(e.tenantId, e.id, token, intentos, new Date(ahora.getTime() + esperaCorreoMs(intentos)), texto);
  resumen.reintentar += 1;
}
