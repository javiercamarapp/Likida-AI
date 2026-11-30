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
//     se juntan por flota en UN correo a todos los buzones de RH (con copia oculta a ventas@likida.ai); se espera a que la corrida termine de llegar (ESPERA_LOTE_MS desde la entrega más nueva) y
//     sale un correo con hasta MAX_ADJUNTOS_LOTE Excel. Mismas reglas que una entrega suelta: interruptor, «Responder a», ventana,
//     huella del Excel, reintentos y nada de importes en el asunto ni en el cuerpo.
//   · PUNTO DE EXTENSIÓN del transporte del cliente (M365/Graph/SMTP, T-A1-27, NO construido): el envío sale por `EnvioCorreoPuerto`
//     (`dependenciasEntregaCorreo().enviar`, hoy Resend). Un transporte propio es otra función con esa misma firma que, si la flota
//     tiene `remitente_correo` y credenciales autorizadas por su TI, manda DESDE ese correo (para que llene su «Enviados») y devuelve
//     el mismo `ResultadoEnvio`; el resto —cola, lease, idempotencia, reintentos, ventana— no cambia. Ver docs/operacion/liquidacion-desglose-correo.md.
// ═══════════════════════════════════════════════════════════════════════════

import { hoyMx } from '@/lib/formato';
import { createHash } from 'node:crypto';
import { logger } from '@/lib/logger';
import { enviarCorreo, type OpcionesEnvio, type ResultadoEnvio } from '@/lib/correo/enviar';
import type { Correo } from '@/lib/correo/plantilla';
import { aInstanteMx } from '../peajes/formatos';
import { esPolizaProvisional, MARCA_POLIZA_PROVISIONAL } from './poliza_provisional';
import { bitacoraVisible } from './desglose_contrato';
import { leerLogoCliente, leerPorId, leerRazonSocial, registrarEvento, transicionar, type TipoEvento } from './repo';
import {
  abrirExcepcion, firmarXlsx, leerConfigCorreo, leerContactoOperador, leerDesglose, marcarEnviada, marcarFallida, masNuevaRhEnCola, reclamarEntregas, reprogramarEntrega,
  CONFIG_CORREO_POR_DEFECTO, responderAEfectivo,
  type ConfigCorreo, type EntregaCorreo, type TipoExcepcion,
} from './repo_correo';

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
/** El lote de RH sale desde el buzón comercial de Likida y las respuestas vuelven ahí (decisión del dueño, 28-nov-2026). */
export const REMITENTE_LOTE_RH = 'ventas@likida.ai';

// ── Puertos ─────────────────────────────────────────────────────────────────

/** Quién envía de verdad. Por omisión Resend (`enviarCorreo`); T-A1-27 aporta SMTP/Graph del cliente. */
export type EnvioCorreoPuerto = (para: string | string[], correo: Correo, op: OpcionesEnvio) => Promise<ResultadoEnvio>;

export interface ContextoLiquidacion {
  claveExterna: string; periodoDesde: string; periodoHasta: string;
  /** 0933: por qué el desglose quedó RETENIDO (sin cifras), o null/ausente = no retenido. Solo lo usa la copia del revisor. */
  retenidaMotivo?: string | null;
  /** El desglose se guardó con póliza provisional: el asunto y el cuerpo lo dicen (decisión del dueño). */
  polizaProvisional?: boolean;
  /** A37-A1-liquidaciones-10: la bitácora REAL del desglose (`liquidacion_desglose.bitacora`). Sin ella se infiere de la clave. */
  bitacora?: string;
  /** Nombre del operador: nombra el adjunto como lo hace la nómina del cliente («NOMBRE DEL OPERADOR.xlsx», 26-nov-2026). */
  operadorNombre?: string;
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
  reclamar: (limite: number, ahora: Date) => Promise<EntregaCorreo[]>;
  leerContexto: (tenantId: string, liquidacionId: string) => Promise<ContextoLiquidacion | null>;
  descargarXlsx: (tenantId: string, ruta: string) => Promise<Uint8Array>;
  /** La marca de la flota para la cabecera del correo (logo y razón social). Opcional: sin ella, el correo lleva solo el logo de Likida. */
  leerMarca?: (tenantId: string) => Promise<MarcaFlotaCorreo>;
  marcarEnviada: (tenantId: string, id: string, claimToken: string, resendId: string, ahora: Date) => Promise<boolean>;
  marcarFallida: (tenantId: string, id: string, claimToken: string | null, error: string) => Promise<boolean>;
  reprogramar: (tenantId: string, id: string, claimToken: string, intentos: number, proximo: Date, error: string | null) => Promise<boolean>;
  /** `true` si la liquidación pasó de `pendiente` a `enviada` en esta llamada. */
  liquidacionEnviada: (tenantId: string, liquidacionId: string, ahora: Date) => Promise<boolean>;
  registrarEvento: (tenantId: string, liquidacionId: string, tipo: TipoEvento, detalle?: Record<string, unknown>) => Promise<void>;
  abrirExcepcion: (tenantId: string, claveExterna: string, tipo: TipoExcepcion, detalle: Record<string, unknown>, ahora: Date) => Promise<unknown>;
  /** 28-nov-2026: las entregas `rh` salen en UN correo por corrida (lote). Las dependencias reales lo encienden. */
  agruparRh?: boolean;
  /**
   * 30-nov-2026: la entrega `rh` más nueva de la flota que sigue en cola (`pendiente` o `enviando`), reclamada o no. La espera del
   * lote se mide contra ella: si solo se miraran las filas reclamadas, una corrida que llega en dos tandas sale en dos correos.
   */
  masNuevaRhEnCola?: (tenantId: string) => Promise<string | null>;
}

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
}

const RESUMEN_VACIO = (): ResumenEntregasCorreo => ({
  reclamadas: 0, enviadas: 0, reintentar: 0, fallidas: 0, sinConfigurar: 0, fueraDeVentana: 0, apagada: 0, sinConfirmar: 0, errores: 0,
  esperandoLote: 0, correosLote: 0,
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

/** Asunto neutro y cuerpo de 3 líneas. NINGUNA cifra de dinero ni nombre de empresa: el dato va en el adjunto. */
export function armarCorreoDesglose(ctx: ContextoLiquidacion, revision?: RevisionCorreo): { correo: Correo; nombreAdjunto: string } {
  const bitacora = ctx.bitacora && ctx.bitacora.trim() !== '' ? ctx.bitacora.trim() : bitacoraDeClave(ctx.claveExterna);
  const rango = rangoCorto(ctx.periodoDesde, ctx.periodoHasta);
  // A37-A1-02: una clave terminada en `-R<n>` es la CORRECCIÓN de un desglose ya enviado: el operador debe saberlo de inmediato.
  const esCorreccion = /-R\d+$/.test(ctx.claveExterna);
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

/** Correo de lote para RH: asunto y cuerpo SIN importes; el dato va en cada Excel. `parte`/`partes` cuando la corrida no cabe en uno. */
export function armarCorreoLoteRh(items: ReadonlyArray<ItemLote>, ahora: Date, parte = 1, partes = 1): Correo {
  const n = items.length;
  const fecha = rangoCorto(hoyMx(ahora), hoyMx(ahora));
  const desde = items.map((i) => i.ctx.periodoDesde.slice(0, 10)).sort()[0] ?? '';
  const hasta = items.map((i) => i.ctx.periodoHasta.slice(0, 10)).sort().slice(-1)[0] ?? '';
  const correcciones = items.filter((i) => /-R\d+$/.test(i.ctx.claveExterna)).length;
  const provisionales = items.filter((i) => i.ctx.polizaProvisional === true).length;
  const sufijoParte = partes > 1 ? ` (parte ${parte} de ${partes})` : '';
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
      return r.ok ? r.valor : [];
    },
    leerContexto: async (tenantId, id) => {
      const l = await leerPorId(tenantId, id);
      if (!l) return null;
      // A37-A1-liquidaciones-10: la bitácora sale del encabezado del desglose; si no se puede leer, se infiere de la clave.
      let bitacora: string | undefined;
      let retenidaMotivo: string | null = null;
      let polizaProvisional = false;
      try {
        const d = await leerDesglose(tenantId, id);
        // 1003: el folio de origen (lo que conoce el operador) manda sobre el identificador interno.
        if (d.ok && d.valor?.bitacora) bitacora = bitacoraVisible(d.valor);
        if (d.ok && d.valor?.retenidaMotivo) retenidaMotivo = d.valor.retenidaMotivo;
        if (d.ok && esPolizaProvisional(d.valor?.poliza)) polizaProvisional = true;
      } catch { /* sin encabezado: se usa la clave */ }
      // El nombre solo nombra el adjunto: si no se puede leer, el desglose sale igual con `desglose-<bitácora>.xlsx`.
      const contacto = l.operadorId ? await leerContactoOperador(tenantId, l.operadorId).catch(() => null) : null;
      const operadorNombre = contacto?.ok ? contacto.valor?.nombre : undefined;
      return {
        claveExterna: l.claveExterna, periodoDesde: l.periodoDesde, periodoHasta: l.periodoHasta, retenidaMotivo,
        ...(polizaProvisional ? { polizaProvisional } : {}), ...(bitacora ? { bitacora } : {}), ...(operadorNombre ? { operadorNombre } : {}),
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
    liquidacionEnviada: (tenantId, id, ahora) =>
      // A37-S49-03: también desde 'fallida' (liquidaciones de desglose que el camino WhatsApp marcó así antes de este arreglo):
      // si el correo del operador salió, la verdad es 'enviada'.
      transicionar(tenantId, id, ['pendiente', 'fallida'], { estado: 'enviada', enviada_en: ahora.toISOString() }),
    registrarEvento,
    abrirExcepcion,
    agruparRh: true,
    masNuevaRhEnCola,
  };
}

// ── Servicio ────────────────────────────────────────────────────────────────

/**
 * Procesa hasta `limite` entregas listas. Nunca lanza por una fila: lo que falle queda contado en `errores` y en el log, y
 * la fila vuelve a salir cuando venza su lease (con la misma Idempotency-Key).
 */
export async function procesarEntregasCorreo(
  deps: DependenciasEntregaCorreo = dependenciasEntregaCorreo(),
  limite: number = LIMITE_POR_PASADA,
): Promise<ResumenEntregasCorreo> {
  const resumen = RESUMEN_VACIO();
  const inicio = deps.ahora();
  const tope = Math.max(1, Math.min(Math.trunc(limite), LIMITE_POR_PASADA));
  const todas = await deps.reclamar(deps.agruparRh ? LIMITE_RECLAMO_LOTE : tope, inicio);
  resumen.reclamadas = todas.length;
  // Lote de RH: esas filas salen juntas en un correo por buzón. Las demás siguen una por una, con el mismo tope de antes; lo que
  // pase del tope se libera para la siguiente pasada sin gastar intento.
  const lote = deps.agruparRh ? todas.filter((f) => f.rol === 'rh') : [];
  const sueltas = deps.agruparRh ? todas.filter((f) => f.rol !== 'rh') : todas;
  const filas = sueltas.slice(0, tope);
  for (const f of sueltas.slice(tope)) {
    if (f.claimToken) await deps.reprogramar(f.tenantId, f.id, f.claimToken, f.intentos, inicio, f.ultimoError).catch(() => false);
  }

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
      const agotado = ahora.getTime() - inicio.getTime() > PRESUPUESTO_MS;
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
      await procesarLoteRh(lote, inicio, deps, configDe, resumen);
    } catch (err) {
      resumen.errores += 1;
      logger.error('liqcorreo.lote_error', { filas: lote.length, err: err instanceof Error ? err.message : String(err) });
    }
  }
  if (resumen.reclamadas > 0) logger.info('liqcorreo.pasada', { ...resumen });
  return resumen;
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

/** Entregas `rh` reclamadas en esta pasada: un correo por flota y buzón, con todos los Excel de la corrida. */
async function procesarLoteRh(
  filas: EntregaCorreo[], inicio: Date, deps: DependenciasEntregaCorreo,
  configDe: (tenantId: string) => Promise<ConfigCorreo>, resumen: ResumenEntregasCorreo,
): Promise<void> {
  const ahora = deps.ahora();
  const reprogramarTodas = async (xs: EntregaCorreo[], cuando: Date, error: string | null | undefined): Promise<void> => {
    for (const x of xs) if (x.claimToken) await deps.reprogramar(x.tenantId, x.id, x.claimToken, x.intentos, cuando, error === undefined ? x.ultimoError : error);
  };

  // 1. Lo que no puede salir solo (sin token, ya aceptado por el proveedor) se resuelve como una entrega suelta.
  const vivas: EntregaCorreo[] = [];
  for (const e of filas) {
    if (!e.claimToken) { resumen.errores += 1; logger.error('liqcorreo.sin_token', { entrega: e.id }); continue; }
    if (e.resendId) {
      await deps.marcarFallida(e.tenantId, e.id, e.claimToken, 'sin confirmar: ya hay un envío aceptado por el proveedor; decide una persona');
      resumen.sinConfirmar += 1;
      continue;
    }
    vivas.push(e);
  }

  // 2. Por flota: interruptor, ventana y espera a que termine de llegar la corrida.
  const porFlota = new Map<string, EntregaCorreo[]>();
  for (const e of vivas) porFlota.set(e.tenantId, [...(porFlota.get(e.tenantId) ?? []), e]);
  for (const [tenantId, deFlota] of porFlota) {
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
    // La más nueva de TODA la cola RH de la flota, no solo de lo reclamado: el 30-nov la corrida llegó en dos tandas, la primera
    // cumplió su espera antes que la segunda y salió sola (20 de 31 desgloses).
    const enCola = deps.masNuevaRhEnCola ? await deps.masNuevaRhEnCola(tenantId).catch(() => null) : null;
    const masNueva = Math.max(
      ...deFlota.map((e) => new Date(e.creadaEn).getTime()).filter(Number.isFinite),
      ...(enCola ? [new Date(enCola).getTime()].filter(Number.isFinite) : []),
    );
    if (Number.isFinite(masNueva) && ahora.getTime() - masNueva < ESPERA_LOTE_MS) {
      await reprogramarTodas(deFlota, new Date(masNueva + ESPERA_LOTE_MS), undefined);
      resumen.esperandoLote = (resumen.esperandoLote ?? 0) + deFlota.length;
      continue;
    }

    // 3. Insumos: contexto y Excel de cada desglose (una sola descarga por archivo aunque vaya a varios buzones).
    const listas: Array<{ e: EntregaCorreo; item: ItemLote; bytes: Uint8Array }> = [];
    const cacheCtx = new Map<string, Promise<ContextoLiquidacion | null>>();
    const cacheXlsx = new Map<string, Promise<Uint8Array>>();
    const insumos = await enParalelo(deFlota, async (e) => {
      try {
        if (!e.xlsxRuta) return { e, falla: 'la entrega no trae ruta del Excel' as string, reintentable: false };
        if (!cacheCtx.has(e.liquidacionExternaId)) cacheCtx.set(e.liquidacionExternaId, deps.leerContexto(tenantId, e.liquidacionExternaId));
        const ctx = await cacheCtx.get(e.liquidacionExternaId)!;
        if (!ctx) return { e, falla: 'la liquidación de esta entrega ya no existe', reintentable: false };
        if (!cacheXlsx.has(e.xlsxRuta)) cacheXlsx.set(e.xlsxRuta, deps.descargarXlsx(tenantId, e.xlsxRuta));
        const bytes = await cacheXlsx.get(e.xlsxRuta)!;
        if (e.xlsxSha256 && createHash('sha256').update(bytes).digest('hex') !== e.xlsxSha256) {
          return { e, falla: 'el Excel guardado no coincide con su huella; no se envía', reintentable: false };
        }
        const bitacora = ctx.bitacora && ctx.bitacora.trim() !== '' ? ctx.bitacora.trim() : bitacoraDeClave(ctx.claveExterna);
        // La generación 1 creada a mano es la de «Liberar y enviar» (`liberarEnvio`); un reenvío es generación > 1.
        return { e, ok: { item: { ctx, bitacora, ...(e.disparo === 'manual' && e.generacion === 1 ? { liberada: true } : {}) }, bytes } };
      } catch (err) {
        return { e, falla: `no se pudo leer el Excel: ${err instanceof Error ? err.message : String(err)}`, reintentable: true };
      }
    });
    for (const r of insumos) {
      if ('ok' in r && r.ok) { listas.push({ e: r.e, ...r.ok }); continue; }
      const f = r as { e: EntregaCorreo; falla: string; reintentable: boolean };
      if (f.reintentable) await falloReintentable(f.e, f.e.claimToken!, ahora, f.falla, false, deps, resumen);
      else { await deps.marcarFallida(f.e.tenantId, f.e.id, f.e.claimToken!, f.falla); resumen.fallidas += 1; }
    }

    // 4. UN correo por corrida para TODOS los buzones de RH (en partes de MAX_ADJUNTOS_LOTE), con copia oculta a ventas@likida.ai
    //    para que la oficina lo vea en su bandeja. Ordenado por operador.
    const porLiq = new Map<string, { item: ItemLote; bytes: Uint8Array; entregas: EntregaCorreo[] }>();
    for (const l of listas) {
      const k = `${l.e.liquidacionExternaId}:g${l.e.generacion}`;
      const ya = porLiq.get(k);
      if (ya) ya.entregas.push(l.e);
      else porLiq.set(k, { item: l.item, bytes: l.bytes, entregas: [l.e] });
    }
    const desgloses = [...porLiq.values()].sort((a, b) =>
      (a.item.ctx.operadorNombre ?? a.item.bitacora).localeCompare(b.item.ctx.operadorNombre ?? b.item.bitacora, 'es') || a.item.bitacora.localeCompare(b.item.bitacora));
    const marca: MarcaFlotaCorreo = deps.leerMarca ? await deps.leerMarca(tenantId).catch(() => ({})) : {};
    const partes = Math.ceil(desgloses.length / MAX_ADJUNTOS_LOTE);
    for (let p = 0; p < partes; p += 1) {
      const grupo = desgloses.slice(p * MAX_ADJUNTOS_LOTE, (p + 1) * MAX_ADJUNTOS_LOTE);
      const entregas = grupo.flatMap((g) => g.entregas);
      const buzones = [...new Set(entregas.map((x) => x.correo.trim().toLowerCase()))].sort();
      if (deps.ahora().getTime() - inicio.getTime() > PRESUPUESTO_MS) {
        await reprogramarTodas(entregas, new Date(ahora.getTime() + 60_000), undefined);
        continue;
      }
      const items = grupo.map((g) => g.item);
      const nombres = nombresAdjuntosLote(items);
      const correo = armarCorreoLoteRh(items, ahora, p + 1, partes);
      const llave = `liqlote:${createHash('sha256').update(entregas.map((x) => `${x.id}:g${x.generacion}`).sort().join('|')).digest('hex').slice(0, 32)}`;
      const res = await deps.enviar(buzones, correo, {
        idempotencyKey: llave,
        tenantId,
        // El correo emisor de la flota (`remitente_correo`) manda si está; si no, ventas@likida.ai. `enviarCorreo` solo acepta el dominio
        // de envío de Likida o su dominio padre, así que una flota no puede poner un remitente ajeno.
        remitenteCorreo: config.remitenteCorreo ?? REMITENTE_LOTE_RH,
        replyTo: REMITENTE_LOTE_RH,
        bcc: [REMITENTE_LOTE_RH],
        adjuntos: grupo.map((g, k) => ({ filename: nombres[k], content: aBase64(g.bytes), contentType: TIPO_XLSX_CORREO })),
        corporativo: { ...(marca.logo ? { logoCliente: marca.logo } : {}), ...(marca.nombre ? { nombreCliente: marca.nombre } : {}) },
        ...(config.remitenteNombre ? { remitenteNombre: config.remitenteNombre } : {}),
      });
      if (res.ok) {
        const resendId = res.id || `sin-id-lote-${llave.slice(8, 20)}`;
        // `resend_id` es único en la tabla (el webhook casa por él). Un correo de lote cubre muchas filas: la primera lleva el id
        // del proveedor (la que actualiza el webhook) y las demás el id con su propia fila como sufijo. El 30-nov todas llevaban el
        // mismo id: la segunda anotación chocaba con el índice, la pasada se cortaba y las filas sin anotar volvían a salir cada 5 min.
        // Cada anotación va en su propio try: una fila que falla no deja a las demás sin anotar.
        for (const [k, x] of entregas.entries()) {
          const idFila = k === 0 ? resendId : idLoteDeFila(resendId, x.id);
          try {
            const anotada = await deps.marcarEnviada(x.tenantId, x.id, x.claimToken!, idFila, ahora);
            if (anotada) resumen.enviadas += 1;
            else { resumen.errores += 1; logger.error('liqcorreo.enviada_sin_anotar', { entrega: x.id, rol: x.rol, correo: enmascararCorreo(x.correo) }); }
          } catch (err) {
            resumen.errores += 1;
            logger.error('liqcorreo.enviada_sin_anotar', {
              entrega: x.id, rol: x.rol, correo: enmascararCorreo(x.correo), err: err instanceof Error ? err.message : String(err),
            });
          }
        }
        resumen.correosLote = (resumen.correosLote ?? 0) + 1;
        logger.info('liqcorreo.lote_enviado', { tenant: tenantId, buzones: buzones.length, desgloses: grupo.length, parte: p + 1, partes });
        continue;
      }
      if (res.motivo === 'sin_configurar' || (res.motivo === 'rechazado' && esDeConfiguracion(res.status))) {
        const det = res.motivo === 'sin_configurar' ? 'correo no configurado' : `correo no configurado (${sinCorreos(res.detalle)})`;
        await reprogramarTodas(entregas, new Date(ahora.getTime() + ESPERA_CONFIG_MS), det);
        resumen.sinConfigurar += entregas.length;
        continue;
      }
      if (res.motivo === 'red') {
        for (const x of entregas) await falloReintentable(x, x.claimToken!, ahora, `${MARCA_AMBIGUO} ${sinCorreos(res.detalle)}`, true, deps, resumen);
        continue;
      }
      if (esTransitorio(res.status)) {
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
  const responderA = responderAEfectivo(config);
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
    ...(config.remitenteNombre ? { remitenteNombre: config.remitenteNombre } : {}),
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
